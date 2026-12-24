// 畫面與操作。原則：打開就有節目、每個畫面都只有幾顆大按鈕、按錯不會壞。
import { CATEGORIES } from './channels.js';
import * as host from './host.js';
import * as player from './player.js';
import * as store from './store.js';
import { lookup } from './youtube.js';

const $ = id => document.getElementById(id);
const settings = store.settings;

const REMOTE_MS = 6000;        // 遙控器顯示多久
const ZAP_MS = 600;            // 連按換台時，停下來才真正載入
const STILL_SECONDS = 60;
const VOL_STEP = 6;

let view = 'watch';            // watch | guide | settings | still | standby
let channels = store.channels();
let current = channels.find(c => c.id === settings.last) || channels[0];
let failures = 0;
let direction = 1;
const timers = {};

function later(name, ms, fn) { clearTimeout(timers[name]); timers[name] = setTimeout(fn, ms); }
function cancel(name) { clearTimeout(timers[name]); }

// ───────── 畫面切換 ─────────
function show(next) {
  view = next;
  document.body.dataset.view = next;
  for (const id of ['guide', 'settings', 'still', 'standby']) $(id).hidden = id !== next;
  if (next !== 'watch') { setRemote(false); rest(false); }
  if (next !== 'standby') cancel('clock');
}
const rest = on => document.body.classList.toggle('resting', on);

// ───────── 換台 ─────────
function setCover(msg, retry = false) {
  const c = $('cover');
  c.querySelector('.cover-num').textContent = current.num;
  c.querySelector('.cover-name').textContent = current.name;
  c.querySelector('.cover-msg').textContent = msg;
  $('retry').hidden = !retry;
  c.hidden = false;
}

function go(ch, delay = 0) {
  if (!ch) return;
  current = ch;
  settings.last = ch.id;
  store.saveSettings();
  setCover('馬上就來');
  $('remote').querySelector('.now-num').textContent = ch.num;
  $('remote').querySelector('.now-name').textContent = ch.name;
  host.keepAwake(true);
  cancel('autonext');
  later('tune', delay, () => player.tune(ch));
}

function zap(step, delay = ZAP_MS) {
  direction = step;
  const i = channels.findIndex(c => c.id === current.id);
  go(channels[(i + step + channels.length) % channels.length], delay);
}

const userZap = step => { failures = 0; zap(step); };

player.events.playing = () => {
  failures = 0;
  $('cover').hidden = true;
  if (view === 'watch' && $('remote').hidden) rest(true);
};

player.events.failed = () => {
  if (view === 'standby') return;
  failures++;
  if (!navigator.onLine) giveUp('網路沒有連上，請家人看一下');
  else if (failures >= 3) giveUp('現在收不到節目，等一下再試試看');
  else {
    setCover('這一台現在沒有節目，幫您換下一台');
    later('autonext', 3000, () => zap(direction, 0));
  }
};

function giveUp(msg) {
  setCover(msg, true);
  rest(false);
  host.keepAwake(false);       // 沒東西看就讓螢幕照常休息
}

function retry() { failures = 0; go(current); }
addEventListener('online', () => { if (!$('retry').hidden && view !== 'standby') retry(); });

// ───────── 開關電視 ─────────
function turnOn() {
  failures = 0;
  show('watch');
  go(current);
  wakeVolume();
  touchIdle();
  showRemote();
}

function turnOff() {
  cancel('tune'); cancel('autonext'); cancel('idle'); clearInterval(timers.still);
  player.stop();
  host.keepAwake(false);
  $('cover').hidden = true;
  show('standby');
  tick();
}

function tick() {
  const d = new Date();
  $('clock').textContent = `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
  $('date').textContent = `${d.getMonth() + 1} 月 ${d.getDate()} 日　星期${'日一二三四五六'[d.getDay()]}`;
  later('clock', 60000 - (d.getTime() % 60000) + 50, tick);
}

// 螢幕鎖定、電腦睡眠、視窗縮到最小：停播。回來時自動接上。
let suspended = false;
function background() {
  if (suspended || view === 'standby') return;
  suspended = true;
  cancel('tune'); cancel('autonext');
  player.stop();
  host.keepAwake(false);
}
function foreground() {
  if (!suspended) return;
  suspended = false;
  if (view === 'standby') return;
  failures = 0;
  go(current, 1500);           // 剛喚醒時網路要一點時間
  touchIdle();
}
host.on('background', background);
host.on('foreground', foreground);
if (!host.isNative) document.addEventListener('visibilitychange', () => (document.hidden ? background : foreground)());

// ───────── 太久沒人動 ─────────
function touchIdle() {
  if (!settings.idleHours) { cancel('idle'); return; }
  later('idle', settings.idleHours * 3600000, askStill);
}

function askStill() {
  if (view === 'standby' || suspended) return;
  show('still');
  $('still-yes').focus();
  let left = STILL_SECONDS;
  $('still-sec').textContent = left;
  clearInterval(timers.still);
  timers.still = setInterval(() => {
    $('still-sec').textContent = --left;
    if (left <= 0) turnOff();
  }, 1000);
}

function stillHere() {
  clearInterval(timers.still);
  show('watch');
  touchIdle();
  rest(true);
}

// ───────── 遙控器 ─────────
function setRemote(on) {
  $('remote').hidden = !on;
  layout();
}
/** 選單佔多高，電視畫面就讓出多高。 */
function layout() {
  const bar = $('remote').offsetHeight;
  document.body.style.setProperty('--bar', bar + 'px');
  player.setBar(bar);
}
addEventListener('resize', layout);

function showRemote() {
  if (view !== 'watch') return;
  if ($('remote').hidden) setRemote(true);
  rest(false);
  later('remote', REMOTE_MS, hideRemote);
}
function hideRemote() {
  cancel('remote');
  setRemote(false);
  if (view === 'watch' && $('retry').hidden) rest(true);
  if (document.activeElement) document.activeElement.blur();
}

// ───────── 聲音 ─────────
let softVolume = 100;          // 外殼不支援系統音量時，改調播放器音量
let volumeQueue = Promise.resolve();

function changeVolume(step) {
  volumeQueue = volumeQueue.then(async () => {
    let level;
    try {
      const v = await host.getVolume();
      level = Math.max(0, Math.min(100, (v.muted && step > 0 ? Math.max(v.level, 10) : v.level) + step));
      await host.setVolume(level);
    } catch {
      level = softVolume = Math.max(0, Math.min(100, softVolume + step));
      player.setVolume(level);
    }
    $('volume').querySelector('i').style.width = level + '%';
    $('volume').querySelector('b').textContent = Math.round(level);
    $('volume').hidden = false;
    later('volume', 2000, () => { $('volume').hidden = true; });
  });
}

/** 開電視時如果是靜音或幾乎沒聲音，調到聽得見。 */
async function wakeVolume() {
  try {
    const v = await host.getVolume();
    if (v.muted || v.level < 15) await host.setVolume(Math.max(v.level, 30));
  } catch { /* 平台不支援 */ }
}

// ───────── 選台 ─────────
let tab = 'news';

function openGuide() {
  tab = current.cat;
  show('guide');
  drawGuide();
  const c = $('cards').querySelector('.current') || $('cards').querySelector('button');
  if (c) c.focus();
}

function drawGuide() {
  const cats = CATEGORIES.filter(k => channels.some(c => c.cat === k.id));
  if (!cats.some(k => k.id === tab)) tab = cats[0].id;
  $('tabs').replaceChildren(...cats.map(k => {
    const b = button(k.name, () => { tab = k.id; drawGuide(); $('tabs').querySelector('[aria-selected=true]').focus(); });
    b.style.setProperty('--c', `var(--${k.id})`);
    b.setAttribute('aria-selected', k.id === tab);
    return b;
  }));
  $('cards').replaceChildren(...channels.filter(c => c.cat === tab).map(c => {
    const b = button('', () => {
      show('watch');
      failures = 0;
      if (c.id !== current.id || !$('cover').hidden) go(c);
      showRemote();
    });
    b.style.setProperty('--c', `var(--${c.cat})`);
    const num = document.createElement('b');
    num.textContent = c.num;
    const name = document.createElement('span');
    name.textContent = c.name;
    if (c.id === current.id) {
      b.className = 'current';
      const s = document.createElement('small');
      s.textContent = '正在看';
      name.append(s);
    }
    b.append(num, name);
    return b;
  }));
  $('cards').classList.toggle('dense', $('cards').childElementCount > 9);
  $('cards').scrollTop = 0;
}

function button(text, fn, cls = '') {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = text;
  b.className = cls;
  b.onclick = fn;
  return b;
}

function closePage() { show('watch'); showRemote(); }

// ───────── 數字鍵選台 ─────────
let digits = '';
function typeDigit(d) {
  digits = (digits + d).slice(-2);
  $('digits').textContent = digits;
  $('digits').hidden = false;
  later('digits', 1500, () => {
    const ch = channels[Number(digits) - 1];
    digits = '';
    $('digits').hidden = true;
    if (ch && view !== 'standby') { failures = 0; show('watch'); go(ch); }
  });
}

// ───────── 家人設定 ─────────
async function openSettings() {
  show('settings');
  $('add-text').value = '';
  $('add-result').replaceChildren();
  drawSettings();
  $('native-only').hidden = !host.isNative;
  if (host.isNative) {
    const on = await host.getAutostart().catch(() => false);
    press($('autostart'), String(on));
  }
}

const press = (group, val) => group.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', b.dataset.val === val));

function drawSettings() {
  document.querySelectorAll('.choice[data-key]').forEach(g => press(g, String(settings[g.dataset.key])));
  const all = store.allChannels();
  const visible = store.channels();
  $('ch-list').replaceChildren(...all.map((c, i) => {
    const li = document.createElement('li');
    const hid = settings.hidden.includes(c.id);
    li.className = 'row' + (hid ? ' hid' : '');
    const num = document.createElement('b');
    num.textContent = hid ? '' : visible.find(v => v.id === c.id).num;
    const name = document.createElement('span');
    name.textContent = c.name;
    const up = button('往前', () => move(all, i, -1), 'mid');
    const down = button('往後', () => move(all, i, 1), 'mid');
    up.disabled = i === 0;
    down.disabled = i === all.length - 1;
    li.append(num, name, up, down);
    if (c.cat === 'mine') li.append(button('刪除', () => {
      settings.custom = settings.custom.filter(x => x.id !== c.id);
      settings.hidden = settings.hidden.filter(x => x !== c.id);
      changed();
    }, 'mid'));
    li.append(button(hid ? '顯示' : '隱藏', () => {
      settings.hidden = hid ? settings.hidden.filter(x => x !== c.id) : [...settings.hidden, c.id];
      changed();
    }, 'mid'));
    return li;
  }));
}

function move(all, i, d) {
  const ids = all.map(c => c.id);
  [ids[i], ids[i + d]] = [ids[i + d], ids[i]];
  settings.order = ids;
  changed();
}

/** 頻道表有變動：存檔、重編台號；至少留一台。 */
function changed() {
  if (!store.channels().length) settings.hidden.pop();
  store.saveSettings();
  channels = store.channels();
  drawSettings();
}

function closeSettings() {
  const same = channels.find(c => c.id === current.id);
  show('watch');
  if (!same) go(channels[0]);
  else {
    current = same;
    $('remote').querySelector('.now-num').textContent = same.num;
    $('remote').querySelector('.now-name').textContent = same.name;
  }
  showRemote();
}

$('add').onsubmit = async e => {
  e.preventDefault();
  const text = $('add-text').value;
  const out = $('add-result');
  if (!text.trim()) return;
  out.textContent = '尋找中…';
  try {
    if (!host.isNative) throw new Error('這個功能要在 App 裡才能用');
    const found = await lookup(text);
    if (!found.length) { out.textContent = '找不到，換個名稱試試看'; return; }
    out.replaceChildren(...found.map(f => {
      const row = document.createElement('div');
      row.className = 'row';
      const name = document.createElement('span');
      name.textContent = f.name + ' ';
      const note = document.createElement('em');
      note.textContent = f.note;
      name.append(note);
      row.append(name, button('加入', () => {
        const { note: _, ...ch } = f;
        settings.custom.push({ ...ch, id: 'u' + Date.now(), cat: 'mine', name: f.name.slice(0, 20) });
        changed();
        out.textContent = `已加入「${f.name}」`;
        $('add-text').value = '';
        $('ch-list').scrollTop = $('ch-list').scrollHeight;
      }, 'mid primary'));
      return row;
    }));
  } catch (err) {
    out.textContent = err.message || '尋找失敗，請檢查網路';
  }
};

document.querySelectorAll('.choice[data-key]').forEach(g => g.addEventListener('click', e => {
  const val = e.target.dataset.val;
  if (val === undefined) return;
  settings[g.dataset.key] = g.dataset.key === 'idleHours' ? Number(val) : val;
  store.saveSettings();
  press(g, val);
  player.fit();
  touchIdle();
}));
$('autostart').onclick = async e => {
  const val = e.target.dataset.val;
  if (val === undefined) return;
  try { await host.setAutostart(val === 'true'); press($('autostart'), val); } catch (err) { $('add-result').textContent = err.message; }
};
$('quit').onclick = () => { player.stop(); host.quit(); };
let resetArmed = false;
$('reset').onclick = () => {
  if (!resetArmed) {
    resetArmed = true;
    $('reset').textContent = '再按一次，清除所有設定';
    later('reset', 5000, () => { resetArmed = false; $('reset').textContent = '全部恢復原狀'; });
    return;
  }
  player.stop();
  store.resetAll();
  location.reload();
};

// 長按 3 秒才進設定，長輩不會誤入
const holdStart = () => later('hold', 3000, openSettings);
const holdEnd = () => cancel('hold');
$('settings-open').addEventListener('pointerdown', holdStart);
for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) $('settings-open').addEventListener(ev, holdEnd);

// ───────── 按鈕 ─────────
const bind = (id, fn) => { $(id).onclick = fn; };
bind('prev', () => userZap(-1));
bind('next', () => userZap(1));
bind('vol-up', () => changeVolume(VOL_STEP));
bind('vol-down', () => changeVolume(-VOL_STEP));
bind('guide-open', openGuide);
bind('guide-close', closePage);
bind('settings-close', closeSettings);
bind('off', turnOff);
bind('on', turnOn);
bind('retry', retry);
bind('still-yes', stillHere);

// ───────── 滑鼠、觸控、鍵盤 ─────────
let mx = null, my = null;
function activity(e) {
  if (e.type === 'pointermove') {
    // 桌子震動、滑鼠漂移不算
    if (mx !== null && Math.hypot(e.screenX - mx, e.screenY - my) < 12) return;
    const first = mx === null;
    mx = e.screenX; my = e.screenY;
    if (first) return;
  }
  if (view === 'still' || view === 'standby') return;
  touchIdle();
  if (e.type === 'pointerdown') {
    mx = e.screenX; my = e.screenY;
    if (e.target === $('touch') && !$('remote').hidden) { hideRemote(); return; }   // 點畫面 = 收起選單
  }
  showRemote();
}
addEventListener('pointermove', activity);
addEventListener('pointerdown', activity);
addEventListener('wheel', e => { if (view === 'watch') e.preventDefault(); }, { passive: false });
addEventListener('contextmenu', e => e.preventDefault());

addEventListener('keydown', e => {
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  const k = e.key;
  if (view === 'standby') { if (!e.repeat) { e.preventDefault(); turnOn(); } return; }
  if (view === 'still') { if (!e.repeat) { e.preventDefault(); stillHere(); } return; }
  touchIdle();
  if (view === 'settings') { if (k === 'Escape') closeSettings(); return; }

  if (/^[0-9]$/.test(k)) { typeDigit(k); return; }
  if (k === 'PageUp' || k === 'PageDown') { e.preventDefault(); if (view !== 'watch') show('watch'); userZap(k === 'PageUp' ? -1 : 1); showRemote(); return; }

  if (view === 'guide') {
    if (k === 'Escape' || k === 'Backspace') { e.preventDefault(); closePage(); }
    else if (k.startsWith('Arrow')) { e.preventDefault(); moveFocus(k); }
    return;
  }
  switch (k) {
    case 'ArrowUp': e.preventDefault(); if (!e.repeat) { userZap(-1); showRemote(); } break;
    case 'ArrowDown': e.preventDefault(); if (!e.repeat) { userZap(1); showRemote(); } break;
    case 'ArrowLeft': e.preventDefault(); changeVolume(-VOL_STEP); break;
    case 'ArrowRight': e.preventDefault(); changeVolume(VOL_STEP); break;
    case 'Enter': case ' ':
      if (document.activeElement && document.activeElement.tagName === 'BUTTON') { showRemote(); break; }
      e.preventDefault();
      if (!$('retry').hidden) retry(); else openGuide();
      break;
    default: showRemote();
  }
});

/** 方向鍵移到該方向最近的按鈕。 */
function moveFocus(key) {
  const from = document.activeElement.getBoundingClientRect();
  const horizontal = key === 'ArrowLeft' || key === 'ArrowRight';
  const sign = key === 'ArrowRight' || key === 'ArrowDown' ? 1 : -1;
  const mid = r => [r.left + r.width / 2, r.top + r.height / 2];
  const [fx, fy] = mid(from);
  let best = null, bestScore = Infinity;
  for (const b of $('guide').querySelectorAll('button:not(.quiet)')) {
    if (b === document.activeElement) continue;
    const [x, y] = mid(b.getBoundingClientRect());
    const along = (horizontal ? x - fx : y - fy) * sign;
    const across = Math.abs(horizontal ? y - fy : x - fx);
    if (along < 5 || (horizontal && across > from.height / 2)) continue;
    const score = along * 3 + across;
    if (score < bestScore) { bestScore = score; best = b; }
  }
  if (best) { best.focus(); best.scrollIntoView({ block: 'nearest' }); }
}

// 點到影片時鍵盤焦點不能跑進 YouTube
addEventListener('blur', () => setTimeout(() => { if (document.activeElement && document.activeElement.tagName === 'IFRAME') { document.activeElement.blur(); focus(); } }));

// ───────── 電量 ─────────
if (navigator.getBattery) navigator.getBattery().then(b => {
  const check = () => { $('battery').hidden = b.charging || b.level > 0.2; };
  b.addEventListener('chargingchange', check);
  b.addEventListener('levelchange', check);
  check();
});

// 測試用
window.__tv = { info: player.info, view: () => view, channels: () => channels, current: () => current, tune: id => go(channels.find(c => c.id === id)), askStill, background, foreground, changeVolume };

turnOn();
