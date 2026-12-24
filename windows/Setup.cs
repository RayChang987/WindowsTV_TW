// 單一檔案安裝程式：程式本體以 zip 內嵌在這個 exe 裡。
// 裝到使用者自己的資料夾，不需要系統管理員權限。加 --uninstall 則是解除安裝。
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

static class Setup
{
    const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
    const string WebView2Url = "https://go.microsoft.com/fwlink/p/?LinkId=2124703";   // 微軟官方安裝程式

    // --test：全部用另一組名稱、不跳視窗、不啟動，測試時不會碰到真正安裝的那份
    static bool test;
    static string Id { get { return test ? "EasyTV-setuptest" : "EasyTV"; } }
    static string Title { get { return test ? "電視（安裝測試）" : "電視"; } }
    static string Dir { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", Id); } }
    static string App { get { return Path.Combine(Dir, "EasyTV.exe"); } }
    static string Uninstaller { get { return Path.Combine(Dir, "Uninstall.exe"); } }
    static string UninstallKey { get { return @"Software\Microsoft\Windows\CurrentVersion\Uninstall\" + Id; } }
    static string[] Shortcuts
    {
        get
        {
            return new[] {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), Title + ".lnk"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), Title + ".lnk") };
        }
    }

    [STAThread]
    static int Main(string[] args)
    {
        test = Array.IndexOf(args, "--test") >= 0;
        bool uninstall = Array.IndexOf(args, "--uninstall") >= 0;
        Application.EnableVisualStyles();
        try
        {
            if (uninstall)
            {
                if (!test && MessageBox.Show("要從這台電腦移除「電視」嗎？", "電視", MessageBoxButtons.YesNo) != DialogResult.Yes) return 0;
                Uninstall();
                if (!test) MessageBox.Show("已經移除。", "電視");
            }
            else if (test) Install(false);
            else Application.Run(new SetupWindow());
            return 0;
        }
        catch (Exception ex)
        {
            if (test) File.WriteAllText(Path.Combine(Path.GetTempPath(), Id + ".log"), ex.ToString());
            else MessageBox.Show("沒有完成：" + ex.Message, "電視", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }

    public static void Install(bool autostart)
    {
        CloseRunning();
        Directory.CreateDirectory(Dir);
        using (var s = Assembly.GetExecutingAssembly().GetManifestResourceStream("payload.zip"))
        using (var zip = new ZipArchive(s, ZipArchiveMode.Read))
        {
            foreach (var e in zip.Entries)
            {
                string name = e.FullName.Replace('/', '\\');
                if (name.EndsWith("\\")) continue;
                string to = Path.Combine(Dir, name);
                Directory.CreateDirectory(Path.GetDirectoryName(to));
                Retry(delegate { e.ExtractToFile(to, true); });
            }
        }
        string self = Assembly.GetExecutingAssembly().Location;
        if (!string.Equals(self, Uninstaller, StringComparison.OrdinalIgnoreCase)) Retry(delegate { File.Copy(self, Uninstaller, true); });

        foreach (string path in Shortcuts) CreateShortcut(path);
        using (var k = Registry.CurrentUser.CreateSubKey(UninstallKey))
        {
            k.SetValue("DisplayName", Title);
            k.SetValue("DisplayIcon", App);
            k.SetValue("DisplayVersion", "1.0");
            k.SetValue("InstallLocation", Dir);
            k.SetValue("UninstallString", "\"" + Uninstaller + "\" --uninstall" + (test ? " --test" : ""));
            k.SetValue("NoModify", 1);
            k.SetValue("NoRepair", 1);
        }
        SetAutostart(autostart);
    }

    /// 防毒掃描或剛關閉的程式會短暫鎖住檔案，等一下再試（最多約 15 秒）
    static void Retry(Action write)
    {
        for (int i = 0; ; i++)
        {
            try { write(); return; }
            catch (IOException) { if (i == 30) throw; }
            catch (UnauthorizedAccessException) { if (i == 30) throw; }
            Thread.Sleep(500);
        }
    }

    static void Uninstall()
    {
        CloseRunning();
        SetAutostart(false);
        foreach (string path in Shortcuts) if (File.Exists(path)) File.Delete(path);
        Registry.CurrentUser.DeleteSubKeyTree(UninstallKey, false);
        // 自己還在執行，刪不掉自己：交給 cmd 在幾秒後刪除整個安裝資料夾
        if (Directory.Exists(Dir))
            Process.Start(new ProcessStartInfo("cmd.exe", "/c ping -n 4 127.0.0.1 >nul & rmdir /s /q \"" + Dir + "\"") { CreateNoWindow = true, UseShellExecute = false, WorkingDirectory = Path.GetTempPath() });
    }

    /// 更新或移除前，先關掉從安裝資料夾執行的那個電視
    static void CloseRunning()
    {
        foreach (var p in Process.GetProcessesByName("EasyTV"))
        {
            string path;
            try { path = p.MainModule.FileName; } catch { continue; }
            if (!string.Equals(path, App, StringComparison.OrdinalIgnoreCase)) continue;
            p.CloseMainWindow();
            if (!p.WaitForExit(8000)) throw new InvalidOperationException("電視還開著，請先關掉再試一次");
            Thread.Sleep(500);
        }
    }

    static void SetAutostart(bool on)
    {
        using (var k = Registry.CurrentUser.CreateSubKey(RunKey))
        {
            if (on) k.SetValue(Id, "\"" + App + "\"");
            else k.DeleteValue(Id, false);
        }
    }

    public static bool AutostartEnabled()
    {
        using (var k = Registry.CurrentUser.OpenSubKey(RunKey)) return k != null && k.GetValue(Id) != null;
    }

    static void CreateShortcut(string path)
    {
        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
        dynamic link = shell.CreateShortcut(path);
        link.TargetPath = App;
        link.WorkingDirectory = Dir;
        link.Save();
    }

    public static bool HasWebView2()
    {
        const string client = @"Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}";
        foreach (var key in new[] { @"HKEY_LOCAL_MACHINE\SOFTWARE\WOW6432Node\" + client, @"HKEY_LOCAL_MACHINE\SOFTWARE\" + client, @"HKEY_CURRENT_USER\Software\" + client })
        {
            var v = Registry.GetValue(key, "pv", null) as string;
            if (!string.IsNullOrEmpty(v) && v != "0.0.0.0") return true;
        }
        return false;
    }

    public static void OpenWebView2Download() { Process.Start(WebView2Url); }
    public static void Launch() { Process.Start(new ProcessStartInfo(App) { WorkingDirectory = Dir }); }
}

class SetupWindow : Form
{
    public SetupWindow()
    {
        SuspendLayout();
        AutoScaleDimensions = new SizeF(96, 96);
        AutoScaleMode = AutoScaleMode.Dpi;
        Text = "安裝電視";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        Font = new Font("Microsoft JhengHei UI", 12);
        ClientSize = new Size(460, 250);
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = false;
        StartPosition = FormStartPosition.CenterScreen;
        BackColor = Color.White;

        var title = new Label { Text = "把這台電腦變成電視", Font = new Font(Font.FontFamily, 20, FontStyle.Bold), Location = new Point(24, 22), Size = new Size(412, 44) };
        var note = new Label { Text = "安裝後，桌面會出現「電視」。需要連上網路才能看。", Location = new Point(26, 76), Size = new Size(412, 28) };
        var auto = new CheckBox { Text = "電腦開機後自動打開電視", Checked = Setup.AutostartEnabled(), Location = new Point(28, 114), Size = new Size(400, 32) };
        var go = new Button { Text = "安裝", Font = new Font(Font.FontFamily, 16, FontStyle.Bold), Location = new Point(28, 166), Size = new Size(404, 60), BackColor = Color.FromArgb(255, 200, 61), FlatStyle = FlatStyle.Flat };
        go.FlatAppearance.BorderSize = 0;
        go.Click += delegate
        {
            go.Enabled = false;
            go.Text = "安裝中…";
            Refresh();
            try
            {
                Setup.Install(auto.Checked);
                if (Setup.HasWebView2()) Setup.Launch();
                else
                {
                    MessageBox.Show(this, "電視裝好了，但這台電腦還缺一個微軟的元件（WebView2）。\n\n按「確定」會開啟微軟的下載，裝完後再點桌面的「電視」。", "還差一步");
                    Setup.OpenWebView2Download();
                }
                Close();
            }
            catch (Exception ex)
            {
                MessageBox.Show(this, "沒有完成：" + ex.Message, "安裝電視", MessageBoxButtons.OK, MessageBoxIcon.Error);
                go.Text = "再試一次";
                go.Enabled = true;
            }
        };
        Controls.AddRange(new Control[] { title, note, auto, go });
        AcceptButton = go;
        ResumeLayout(false);
    }
}
