// 播放器：包住 YouTube IFrame Player，對外只有 tune / stop / 事件。
import * as yt from './youtube.js';
import * as store from './store.js';

const START_TIMEOUT = 25000;   // 這麼久還沒畫面就當作這台沒訊號
const STALL_TIMEOUT = 30000;   // 看到一半卡住這麼久就重新接上
const MAX_SKIPS = 25;

let api = null;
let player = null;
let token = 0;                 // 每次轉台遞增，舊的非同步結果自動作廢
let cur = null;                // {ch, mode: 'live'|'list'|'video', video, lives, skips, started, seekTo}
let timer = 0;
let saver = 0;
let playerVolume = 100;

export const events = { playing() {}, failed() {} };

function loadApi() {
  if (api) return api;
  api = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    const fail = () => { api = null; s.remove(); reject(new Error('YouTube API 載入失敗')); };
    const t = setTimeout(fail, 15000);
    window.onYouTubeIframeAPIReady = () => { clearTimeout(t); resolve(); };
    s.src = 'https://www.youtube.com/iframe_api';
    s.onerror = () => { clearTimeout(t); fail(); };
    document.head.append(s);
  });
  return api;
}

function removePlayer() {
  if (!player) return;
  try { player.yt.destroy(); } catch { /* 還沒就緒 */ }
  player = null;
  document.getElementById('screen').innerHTML = '';
}

/** 每次都用全新的播放器：沿用舊的會收到上一台殘留的事件，長時間累積也比較吃記憶體。 */
async function newPlayer() {
  await loadApi();
  removePlayer();
  document.getElementById('screen').innerHTML = '<div id="yt"></div>';
  fit();
  const holder = {};
  player = holder;
  holder.ready = new Promise(resolve => {
    holder.yt = new YT.Player('yt', {
      width: '100%', height: '100%',
      playerVars: {
        autoplay: 1, controls: 0, disablekb: 1, fs: 0, rel: 0, playsinline: 1,
        iv_load_policy: 3, cc_load_policy: 0, hl: 'zh-TW', origin: location.origin,
      },
      events: {
        onReady: resolve,
        onStateChange: e => { if (player === holder) onState(e.data); },
        onError: e => { if (player === holder) onError(e.data); },
      },
    });
  });
  return holder.ready;
}

/**
 * 省電關鍵：YouTube 依播放器的像素大小挑畫質。把播放器做成 720p（或 1080p）大小
 * 再用 GPU 放大到全螢幕，就不會在高解析螢幕上解碼 1440p / 4K。
 */
let bar = 0;                   // 底部選單佔掉的高度
export function setBar(height) { bar = height; fit(); }

export function fit() {
  const el = document.getElementById('screen');
  const lines = store.settings.quality === 'sharp' ? 1080 : 720;
  const h = Math.min(innerHeight, lines / devicePixelRatio);
  const scale = innerHeight / h;
  // 選單出現時，把畫面縮到選單上方。只改 transform，播放器大小不變，所以不會重新載入或換畫質
  const free = innerHeight - bar;
  const k = Math.min(1, free / Math.min(innerHeight, innerWidth * 9 / 16));
  const x = innerWidth * (1 - k) / 2;
  const y = bar ? (free - innerHeight * k) / 2 : 0;
  el.style.width = innerWidth / scale + 'px';
  el.style.height = h + 'px';
  el.style.transform = `translate(${x}px, ${y}px) scale(${scale * k})`;
}

export async function tune(ch) {
  const my = ++token;
  save.stop();                 // 要在清掉 cur 之前，才存得到進度
  cur = null;
  arm(START_TIMEOUT + 10000, () => fail());
  try {
    removePlayer();            // 先停掉上一台，找片源時才不會繼續耗電、出聲
    if (ch.video) { await start({ ch, mode: 'video', video: ch.video }); return; }
    const lives = ch.live ? await yt.findLives(ch).catch(() => []) : [];
    if (my === token) await playNext(ch, lives);
  } catch {
    if (my === token) fail();
  }
}

/** 依序試每個直播，都不行就播頻道的影片。 */
function playNext(ch, lives) {
  if (lives.length) return start({ ch, mode: 'live', video: lives[0], lives: lives.slice(1) });
  if (yt.uploadsList(ch)) return start({ ch, mode: 'list' });
  fail();
}

async function start(what) {
  const my = token;
  cur = null;
  arm(START_TIMEOUT, () => fail());
  await newPlayer();
  if (my !== token) return;
  cur = { ...what, skips: 0, started: false, cued: false, seekTo: 0 };
  arm(START_TIMEOUT, onStuck);
  player.yt.setVolume(playerVolume);
  player.yt.unMute();
  if (cur.video) player.yt.loadVideoById(cur.video);
  else player.yt.cuePlaylist({ listType: 'playlist', list: yt.uploadsList(cur.ch) });
}

/** 清單載入後：接續上次看到的地方，音樂則隨機挑一首。 */
function startList() {
  const ids = player.yt.getPlaylist() || [];
  if (!ids.length) { fail(); return; }
  let index = 0;
  const last = store.progress(cur.ch.id);
  if (cur.ch.random) index = Math.floor(Math.random() * ids.length);
  else if (last && ids.includes(last.video)) { index = ids.indexOf(last.video); cur.seekTo = last.time; }
  player.yt.setLoop(true);
  player.yt.playVideoAt(index);
}

function onState(s) {
  if (!cur) return;
  const S = YT.PlayerState;
  if (s === S.CUED && cur.mode === 'list' && !cur.cued) {
    cur.cued = true;
    startList();
  } else if (s === S.PLAYING) {
    if (cur.mode === 'list') {
      const d = player.yt.getDuration();
      if (d > 0 && d < (cur.ch.minSec || 0) && cur.skips < MAX_SKIPS) { skip(); return; }
      if (cur.seekTo) {
        if (cur.seekTo < d - 60) player.yt.seekTo(cur.seekTo, true);
        cur.seekTo = 0;
      }
      cur.skips = 0;
      save.start();
    }
    clearTimeout(timer);
    cur.started = true;
    events.playing(cur.ch);
  } else if (s === S.BUFFERING) {
    if (cur.started) arm(STALL_TIMEOUT, onStuck);
  } else if (s === S.PAUSED) {
    // 我們的介面沒有暫停，會暫停都是意外（例如誤觸鍵盤媒體鍵），自動接回去
    const my = token;
    setTimeout(() => { if (my === token && cur && player.yt.getPlayerState() === S.PAUSED) player.yt.playVideo(); }, 1500);
  } else if (s === S.ENDED) {
    if (cur.mode === 'video') player.yt.seekTo(0, true);
    else if (cur.mode === 'live') { yt.forgetLive(cur.ch); tune(cur.ch); }
    // list 會自動播下一支
  }
}

function skip() {
  cur.skips++;
  arm(START_TIMEOUT, onStuck);
  player.yt.nextVideo();
}

function onError(code) {
  if (!cur) return;
  if (code === 101 || code === 150) yt.block(cur.video);
  if (cur.mode === 'list' && cur.cued && cur.skips < MAX_SKIPS) skip();
  else onStuck();
}

function onStuck() {
  if (!cur) { fail(); return; }
  const { ch, mode, started, lives } = cur;
  if (started) { yt.forgetLive(ch); tune(ch); }          // 看到一半斷了：重新接
  else if (mode === 'live') playNext(ch, lives).catch(() => fail());
  else fail();
}

function fail() {
  stop();
  events.failed();
}

/** 停播並移除播放器，待機時不留任何影像解碼或連線。 */
export function stop() {
  token++;
  clearTimeout(timer);
  save.stop();
  cur = null;
  removePlayer();
}

export function setVolume(v) {
  playerVolume = v;
  if (player && player.yt.setVolume) player.yt.setVolume(v);
}

export function info() {
  if (!cur || !player || !player.yt.getVideoData) return null;
  const y = player.yt;
  return {
    channel: cur.ch.id, mode: cur.mode, started: cur.started, state: y.getPlayerState(),
    quality: y.getPlaybackQuality(), time: y.getCurrentTime(), duration: y.getDuration(), video: y.getVideoData(),
  };
}

function arm(ms, fn) {
  clearTimeout(timer);
  const my = token;
  timer = setTimeout(() => { if (my === token) fn(); }, ms);
}

const save = {
  now() {
    if (!cur || cur.mode !== 'list' || cur.ch.random || !cur.started) return;
    const d = player.yt.getVideoData();
    if (d && d.video_id) store.setProgress(cur.ch.id, d.video_id, Math.floor(player.yt.getCurrentTime()));
  },
  start() { clearInterval(saver); saver = setInterval(save.now, 60000); },
  stop() { try { save.now(); } catch { /* 播放器已移除 */ } clearInterval(saver); },
};
