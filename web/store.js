// 設定與觀看紀錄，全部只存在本機。
import { DEFAULT_CHANNELS } from './channels.js';

const read = (key, fallback) => {
  try { return Object.assign(fallback, JSON.parse(localStorage.getItem(key) || '{}')); } catch { return fallback; }
};
const write = (key, value) => localStorage.setItem(key, JSON.stringify(value));

export const settings = read('settings', {
  quality: 'eco',     // eco = 720p, sharp = 1080p
  idleHours: 4,       // 沒人碰多久後詢問「還在看嗎」，0 = 不問
  order: [],          // 頻道 id 順序
  hidden: [],         // 隱藏的頻道 id
  custom: [],         // 家人加的頻道
  last: null,         // 上次看的頻道 id
});
const seen = read('progress', {});

export const saveSettings = () => write('settings', settings);

/** 所有頻道（含隱藏），依家人排的順序；新版新增的預設頻道接在後面。 */
export function allChannels() {
  const byId = new Map([...DEFAULT_CHANNELS, ...settings.custom].map(c => [c.id, c]));
  const out = [];
  for (const id of settings.order) if (byId.has(id)) { out.push(byId.get(id)); byId.delete(id); }
  return [...out, ...byId.values()];
}

/** 長輩看得到的頻道，num = 台號。 */
export const channels = () => allChannels().filter(c => !settings.hidden.includes(c.id)).map((c, i) => ({ ...c, num: i + 1 }));

export const progress = id => seen[id];
export function setProgress(id, video, time) {
  seen[id] = { video, time };
  write('progress', seen);
}

export function resetAll() {
  localStorage.clear();
}
