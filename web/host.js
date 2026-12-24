// 與原生外殼溝通的唯一窗口。要支援新平台（iPad），外殼只需實作這裡列出的方法。
// 訊息格式：送出 {id, method, args}；外殼回覆 {id, result} 或 {id, error}；
// 外殼主動通知 {event: 'background' | 'foreground'}。
const webview = window.chrome && window.chrome.webview;                       // Windows (WebView2)
const wk = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.host; // iOS (WKWebView)

const pending = new Map();
const listeners = new Map();
let seq = 0;

export const isNative = !!(webview || wk);

function receive(msg) {
  if (msg.event) { (listeners.get(msg.event) || []).forEach(f => f()); return; }
  const p = pending.get(msg.id);
  if (!p) return;
  pending.delete(msg.id);
  if (msg.error) p.reject(new Error(msg.error)); else p.resolve(msg.result);
}

if (webview) webview.addEventListener('message', e => receive(e.data));
if (wk) window.__hostReceive = receive;

function call(method, ...args) {
  if (!isNative) return Promise.reject(new Error('no native host'));
  return new Promise((resolve, reject) => {
    const msg = { id: ++seq, method, args };
    pending.set(msg.id, { resolve, reject });
    if (webview) webview.postMessage(msg); else wk.postMessage(msg);
  });
}

export function on(event, fn) {
  if (!listeners.has(event)) listeners.set(event, []);
  listeners.get(event).push(fn);
}

/** 讀取 youtube.com 的網頁文字（瀏覽器本身受 CORS 限制做不到）。 */
export const fetchText = url => call('fetchText', url);

/** 系統音量 0-100；平台不支援時會 reject。設定音量時一併解除靜音。 */
export const getVolume = () => call('getVolume');      // {level, muted}
export const setVolume = level => call('setVolume', level);

export const getAutostart = () => call('getAutostart');
export const setAutostart = on => call('setAutostart', on);
export const quit = () => call('quit');

let wakeLock = null;
let awake = false;
/** 看電視時螢幕不熄滅；沒在看時交還給系統省電。 */
export async function keepAwake(want) {
  if (want === awake) return;
  awake = want;
  if (isNative) { call('keepAwake', want).catch(() => {}); return; }
  try {
    if (want) wakeLock = await navigator.wakeLock.request('screen');
    else if (wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch { /* 瀏覽器不支援就算了 */ }
}
