// 從 YouTube 網頁找出「現在該播哪支影片」。純文字解析，不需要 API 金鑰。
import * as host from './host.js';

const YT = 'https://www.youtube.com';
const NOT_TV = /地震|監測|監視|即時影像|觀測|空拍|速報/;   // 電視台附設的監測畫面，不是節目
const LIVE_TTL = 10 * 60 * 1000;
const liveCache = new Map();

const unescapeJson = s => { try { return JSON.parse(`"${s}"`); } catch { return s; } };
const unescapeHtml = s => {
  const t = document.createElement('textarea');
  t.innerHTML = s;
  return t.value;
};

/** 頻道「直播」分頁 → [{id, title}]，只含正在直播的。 */
export function parseLiveStreams(html) {
  const ids = new Set();
  const badge = /"THUMBNAIL_OVERLAY_BADGE_STYLE_LIVE","animationActivationTargetId":"([\w-]{11})"/g;
  for (let m; (m = badge.exec(html));) ids.add(m[1]);
  const out = [];
  for (const part of html.split('"lockupViewModel":').slice(1)) {
    const id = (part.match(/"contentId":"([\w-]{11})"/) || part.match(/"videoId":"([\w-]{11})"/) || [])[1];
    if (!id || !ids.delete(id)) continue;
    const title = (part.match(/"title":\{"content":"((?:[^"\\]|\\.)*)"/) || [])[1] || '';
    out.push({ id, title: unescapeJson(title) });
  }
  return out;
}

/** 去掉監測畫面，把最像「主頻道」的排前面。 */
export function rankLive(streams, match) {
  const tv = streams.filter(s => !NOT_TV.test(s.title));
  if (!match) return tv;
  const re = new RegExp(match);
  return [...tv.filter(s => re.test(s.title)), ...tv.filter(s => !re.test(s.title))];
}

/** 頻道的 /live 頁面 → 正在直播的影片，沒有則 null。 */
export function parseLivePage(html) {
  const id = (html.match(/<link rel="canonical" href="https:\/\/www\.youtube\.com\/watch\?v=([\w-]{11})"/) || [])[1];
  if (!id || !/"isLive":true/.test(html)) return null;
  const title = (html.match(/<meta name="title" content="([^"]*)"/) || [])[1] || '';
  return { id, title: unescapeHtml(title) };
}

const blocked = new Set();      // 不准嵌入播放的直播，這次開機內不再嘗試
export const block = id => blocked.add(id);

/** 這個頻道正在直播的影片 id，依優先順序；沒有則為空陣列。 */
export async function findLives(ch) {
  if (!host.isNative) return [];
  const hit = liveCache.get(ch.id);
  if (hit && Date.now() - hit.at < LIVE_TTL) return hit.ids.filter(id => !blocked.has(id));
  const base = `${YT}/channel/${ch.yt}`;
  let lives = parseLiveStreams(await host.fetchText(`${base}/streams`));
  if (!lives.length) {
    const live = parseLivePage(await host.fetchText(`${base}/live`));
    if (live) lives = [live];
  }
  const ids = rankLive(lives, ch.match).map(s => s.id);
  if (ids.length) liveCache.set(ch.id, { ids, at: Date.now() });
  return ids.filter(id => !blocked.has(id));
}

export const forgetLive = ch => liveCache.delete(ch.id);

/** 頻道的「影片」清單，UULF 前綴 = 不含 Shorts 與直播。 */
export const uploadsList = ch => ch.list || (ch.yt && 'UULF' + ch.yt.slice(2));

/**
 * 家人設定用：把貼上的網址或輸入的名稱變成可加入的頻道候選。
 * 回傳 [{name, note, yt|list|video, live?}]
 */
export async function lookup(text) {
  text = text.trim();
  let url = null;
  try { url = new URL(/^https?:/.test(text) ? text : /^(www\.|m\.)?(youtube\.com|youtu\.be)\//.test(text) ? 'https://' + text : ''); } catch { /* 不是網址 */ }

  if (url) {
    if (!/(^|\.)(youtube\.com|youtu\.be)$/.test(url.hostname)) throw new Error('目前只支援 YouTube 的網址');
    const list = url.searchParams.get('list');
    const video = url.searchParams.get('v') || (url.hostname.endsWith('youtu.be') ? url.pathname.slice(1) : (url.pathname.match(/^\/(?:live|shorts|embed)\/([\w-]{11})/) || [])[1]);
    if (list && /^[\w-]+$/.test(list)) {
      const html = await host.fetchText(`${YT}/playlist?list=${list}`);
      return [{ name: metaTitle(html) || '播放清單', note: '播放清單', list }];
    }
    if (video && /^[\w-]{11}$/.test(video)) {
      const html = await host.fetchText(`${YT}/watch?v=${video}`);
      return [{ name: metaTitle(html) || '影片', note: '單一影片或直播', video }];
    }
    if (/^\/(@|channel\/|c\/|user\/)/.test(url.pathname)) return [await channelFrom(url.pathname)];
    throw new Error('看不懂這個網址，請貼頻道、影片或播放清單的網址');
  }
  if (text.startsWith('@')) return [await channelFrom('/' + text)];
  return parseChannelSearch(await host.fetchText(`${YT}/results?sp=EgIQAg%253D%253D&search_query=${encodeURIComponent(text)}`));
}

async function channelFrom(path) {
  const seg = path.split('/').filter(Boolean);
  const base = '/' + (seg[0].startsWith('@') ? seg[0] : seg.slice(0, 2).join('/'));
  const html = await host.fetchText(YT + base);
  const yt = (html.match(/<link rel="canonical" href="https:\/\/www\.youtube\.com\/channel\/(UC[\w-]{22})"/) || [])[1];
  if (!yt) throw new Error('找不到這個頻道');
  return { name: metaTitle(html) || '頻道', note: '頻道', yt, live: true };
}

const metaTitle = html => unescapeHtml((html.match(/<meta property="og:title" content="([^"]*)"/) || html.match(/<meta name="title" content="([^"]*)"/) || [])[1] || '');

export function parseChannelSearch(html) {
  const out = [];
  for (const part of html.split('"channelRenderer":').slice(1)) {
    const m = part.match(/^\{"channelId":"(UC[\w-]{22})","title":\{"simpleText":"((?:[^"\\]|\\.)*)"/);
    if (!m) continue;
    const subs = (part.match(/"videoCountText":\{.{0,160}?"simpleText":"([^"]+)"/) || [])[1] || '';
    out.push({ name: unescapeJson(m[2]), note: subs, yt: m[1], live: true });
    if (out.length === 5) break;
  }
  return out;
}
