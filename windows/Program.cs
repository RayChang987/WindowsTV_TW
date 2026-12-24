// Windows 外殼：一個全螢幕視窗 + WebView2，加上網頁做不到的幾件事。
// 用 Windows 內建的 C# 5 編譯器建置（見 build.ps1），所以不使用較新的語法。
using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Win32;

static class Program
{
    [STAThread]
    static void Main(string[] args)
    {
        // --test=N：靜音、不碰系統音量與開機設定、獨立資料夾、除錯埠 9333+N（可同時開多個）；再加 --sound 則不靜音
        int test = args.Length > 0 && args[0].StartsWith("--test") ? 0 : -1;
        if (test == 0 && args[0].StartsWith("--test=")) test = int.Parse(args[0].Substring(7));
        bool first;
        using (new Mutex(true, test >= 0 ? "EasyTV.Test" + test : "EasyTV", out first))
        {
            if (!first) return;
            ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12 | (SecurityProtocolType)12288;
            Application.EnableVisualStyles();
            Application.Run(new TvWindow(test));
        }
    }
}

class TvWindow : Form
{
    const string Origin = "https://easytv.example";
    const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";

    readonly bool test;
    readonly int testId;
    readonly WebView2 web = new WebView2();
    readonly HttpClient http;
    readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
    double testVolume = 50;
    bool testMuted;
    bool inBackground;

    public TvWindow(int testId)
    {
        this.testId = testId;
        test = testId >= 0;
        Text = "電視";
        BackColor = Color.Black;
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.Manual;
        Bounds = Screen.PrimaryScreen.Bounds;
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);

        http = new HttpClient(new HttpClientHandler { AutomaticDecompression = DecompressionMethods.GZip | DecompressionMethods.Deflate });
        http.Timeout = TimeSpan.FromSeconds(15);
        http.DefaultRequestHeaders.TryAddWithoutValidation("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36");
        http.DefaultRequestHeaders.TryAddWithoutValidation("Accept-Language", "zh-TW,zh;q=0.9");

        web.Dock = DockStyle.Fill;
        web.DefaultBackgroundColor = Color.Black;
        Controls.Add(web);

        Load += async delegate { await StartWeb(); };
        Resize += delegate { SetBackground(WindowState == FormWindowState.Minimized); };
        SystemEvents.DisplaySettingsChanged += OnDisplayChanged;
        SystemEvents.SessionSwitch += OnSessionSwitch;
        SystemEvents.PowerModeChanged += OnPowerMode;
    }

    async Task StartWeb()
    {
        try
        {
            string data = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), test ? "EasyTV-test" + testId : "EasyTV");
            string flags = "--autoplay-policy=no-user-gesture-required";
            if (test && Array.IndexOf(Environment.GetCommandLineArgs(), "--sound") < 0) flags += " --mute-audio";
            if (test) flags += " --remote-debugging-port=" + (9333 + testId);
            var env = await CoreWebView2Environment.CreateAsync(null, data, new CoreWebView2EnvironmentOptions(flags, "zh-TW"));
            await web.EnsureCoreWebView2Async(env);
        }
        catch (Exception ex)
        {
            MessageBox.Show("無法啟動電視。這台電腦可能缺少 Microsoft Edge WebView2 Runtime，請家人到 Microsoft 網站下載安裝。\n\n" + ex.Message, "電視");
            Close();
            return;
        }

        var core = web.CoreWebView2;
        var s = core.Settings;
        s.AreDefaultContextMenusEnabled = false;
        s.AreDevToolsEnabled = test;
        s.AreBrowserAcceleratorKeysEnabled = false;
        s.IsZoomControlEnabled = false;
        s.IsPinchZoomEnabled = false;
        s.IsSwipeNavigationEnabled = false;
        s.IsStatusBarEnabled = false;
        s.IsPasswordAutosaveEnabled = false;
        s.IsGeneralAutofillEnabled = false;

        core.SetVirtualHostNameToFolderMapping("easytv.example", Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "web"), CoreWebView2HostResourceAccessKind.Deny);

        // 永遠留在電視畫面：不開新視窗、不離開、不下載、不跳權限詢問
        core.NewWindowRequested += delegate(object o, CoreWebView2NewWindowRequestedEventArgs e) { e.Handled = true; };
        core.NavigationStarting += delegate(object o, CoreWebView2NavigationStartingEventArgs e) { if (!IsOurs(e.Uri)) e.Cancel = true; };
        core.DownloadStarting += delegate(object o, CoreWebView2DownloadStartingEventArgs e) { e.Cancel = true; };
        core.PermissionRequested += delegate(object o, CoreWebView2PermissionRequestedEventArgs e) { e.State = CoreWebView2PermissionState.Deny; };
        core.WebMessageReceived += OnMessage;
        core.ProcessFailed += OnProcessFailed;

        core.Navigate(Origin + "/index.html");
        web.Focus();
    }

    static bool IsOurs(string uri) { return uri.StartsWith(Origin + "/", StringComparison.OrdinalIgnoreCase); }

    // 長輩不會重開程式，所以當掉要自己復原
    void OnProcessFailed(object sender, CoreWebView2ProcessFailedEventArgs e)
    {
        if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited)
        {
            Close();
            if (!test) Application.Restart();
        }
        else if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited ||
                 e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessUnresponsive ||
                 e.ProcessFailedKind == CoreWebView2ProcessFailedKind.FrameRenderProcessExited)
        {
            BeginInvoke((Action)delegate { web.CoreWebView2.Navigate(Origin + "/index.html"); });
        }
    }

    // ───── 網頁 ↔ 外殼 ─────

    async void OnMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (!IsOurs(e.Source)) return;
        var reply = new Dictionary<string, object>();
        try
        {
            var msg = json.Deserialize<Dictionary<string, object>>(e.WebMessageAsJson);
            reply["id"] = msg["id"];
            var args = (System.Collections.ArrayList)msg["args"];
            reply["result"] = await Dispatch((string)msg["method"], args);
        }
        catch (Exception ex) { reply["error"] = ex.Message; }
        Post(reply);
    }

    void Post(object o)
    {
        if (!IsDisposed && web.CoreWebView2 != null) web.CoreWebView2.PostWebMessageAsJson(json.Serialize(o));
    }

    async Task<object> Dispatch(string method, System.Collections.ArrayList a)
    {
        switch (method)
        {
            case "fetchText":
                var url = new Uri((string)a[0]);
                if (url.Scheme != "https" || url.Host != "www.youtube.com") throw new InvalidOperationException("不允許的網址");
                return await http.GetStringAsync(url);
            case "getVolume":
                double level = testVolume; bool muted = testMuted;
                if (!test) SystemVolume.Get(out level, out muted);
                return new { level = level, muted = muted };
            case "setVolume":
                double v = Math.Max(0, Math.Min(100, Convert.ToDouble(a[0])));
                if (test) { testVolume = v; testMuted = false; } else SystemVolume.Set(v);
                return null;
            case "keepAwake":
                KeepAwake((bool)a[0]);
                return null;
            case "getAutostart":
                using (var k = Registry.CurrentUser.OpenSubKey(RunKey)) return k != null && k.GetValue("EasyTV") != null;
            case "setAutostart":
                if (test) return null;
                using (var k = Registry.CurrentUser.CreateSubKey(RunKey))
                {
                    if ((bool)a[0]) k.SetValue("EasyTV", "\"" + Application.ExecutablePath + "\"");
                    else k.DeleteValue("EasyTV", false);
                }
                return null;
            case "quit":
                BeginInvoke((Action)Close);
                return null;
        }
        throw new InvalidOperationException("未知的方法 " + method);
    }

    // ───── 省電與背景 ─────

    [DllImport("kernel32.dll")]
    static extern uint SetThreadExecutionState(uint flags);

    static void KeepAwake(bool on)
    {
        const uint Continuous = 0x80000000, System = 1, Display = 2;
        SetThreadExecutionState(on ? Continuous | System | Display : Continuous);
    }

    void SetBackground(bool on)
    {
        if (on == inBackground) return;
        inBackground = on;
        Post(new Dictionary<string, object> { { "event", on ? "background" : "foreground" } });
    }

    void OnUi(Action a) { if (IsHandleCreated && !IsDisposed) BeginInvoke(a); }
    void OnDisplayChanged(object o, EventArgs e) { OnUi(delegate { if (WindowState == FormWindowState.Normal) Bounds = Screen.PrimaryScreen.Bounds; }); }
    void OnSessionSwitch(object o, SessionSwitchEventArgs e)
    {
        if (e.Reason == SessionSwitchReason.SessionLock) OnUi(delegate { SetBackground(true); });
        if (e.Reason == SessionSwitchReason.SessionUnlock) OnUi(delegate { SetBackground(WindowState == FormWindowState.Minimized); });
    }
    void OnPowerMode(object o, PowerModeChangedEventArgs e)
    {
        if (e.Mode == PowerModes.Suspend) OnUi(delegate { SetBackground(true); });
        if (e.Mode == PowerModes.Resume) OnUi(delegate { SetBackground(WindowState == FormWindowState.Minimized); });
    }

    protected override void OnFormClosed(FormClosedEventArgs e)
    {
        SystemEvents.DisplaySettingsChanged -= OnDisplayChanged;
        SystemEvents.SessionSwitch -= OnSessionSwitch;
        SystemEvents.PowerModeChanged -= OnPowerMode;
        KeepAwake(false);
        base.OnFormClosed(e);
    }
}

// ───── 系統音量（Core Audio）─────

static class SystemVolume
{
    public static void Get(out double level, out bool muted)
    {
        var v = Open();
        float f;
        Marshal.ThrowExceptionForHR(v.GetMasterVolumeLevelScalar(out f));
        Marshal.ThrowExceptionForHR(v.GetMute(out muted));
        level = Math.Round(f * 100);
    }

    public static void Set(double level)
    {
        var v = Open();
        var ctx = Guid.Empty;
        Marshal.ThrowExceptionForHR(v.SetMasterVolumeLevelScalar((float)(level / 100), ref ctx));
        Marshal.ThrowExceptionForHR(v.SetMute(false, ref ctx));
    }

    // 每次重新取得，插拔耳機或換喇叭後才會調到對的裝置
    static IAudioEndpointVolume Open()
    {
        var devices = (IMMDeviceEnumerator)new MMDeviceEnumerator();
        IMMDevice device;
        Marshal.ThrowExceptionForHR(devices.GetDefaultAudioEndpoint(0, 1, out device));
        var iid = typeof(IAudioEndpointVolume).GUID;
        object o;
        Marshal.ThrowExceptionForHR(device.Activate(ref iid, 23, IntPtr.Zero, out o));
        return (IAudioEndpointVolume)o;
    }

    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
    class MMDeviceEnumerator { }

    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDeviceEnumerator
    {
        [PreserveSig] int EnumAudioEndpoints(int flow, int mask, out IntPtr devices);
        [PreserveSig] int GetDefaultAudioEndpoint(int flow, int role, out IMMDevice device);
    }

    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDevice
    {
        [PreserveSig] int Activate(ref Guid iid, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object o);
    }

    [ComImport, Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioEndpointVolume
    {
        [PreserveSig] int RegisterControlChangeNotify(IntPtr p);
        [PreserveSig] int UnregisterControlChangeNotify(IntPtr p);
        [PreserveSig] int GetChannelCount(out uint count);
        [PreserveSig] int SetMasterVolumeLevel(float db, ref Guid ctx);
        [PreserveSig] int SetMasterVolumeLevelScalar(float level, ref Guid ctx);
        [PreserveSig] int GetMasterVolumeLevel(out float db);
        [PreserveSig] int GetMasterVolumeLevelScalar(out float level);
        [PreserveSig] int SetChannelVolumeLevel(uint ch, float db, ref Guid ctx);
        [PreserveSig] int SetChannelVolumeLevelScalar(uint ch, float level, ref Guid ctx);
        [PreserveSig] int GetChannelVolumeLevel(uint ch, out float db);
        [PreserveSig] int GetChannelVolumeLevelScalar(uint ch, out float level);
        [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid ctx);
        [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
    }
}
