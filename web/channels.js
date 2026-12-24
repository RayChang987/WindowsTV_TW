// 預設頻道表。順序就是台號。
//   yt     YouTube 頻道 ID
//   live   true = 先找 24 小時直播，找不到才改播該頻道的影片
//   match  頻道同時有多個直播時，優先挑標題符合的那個
//   minSec 播影片時，略過比這短的（預告、精華）
//   random 每次從隨機一首開始（適合音樂）
// 注意：台視新聞禁止在 YouTube 以外播放（錯誤 150），所以沒有收錄。
export const CATEGORIES = [
  { id: 'news',  name: '新聞' },
  { id: 'drama', name: '戲劇' },
  { id: 'show',  name: '綜藝' },
  { id: 'life',  name: '生活' },
  { id: 'music', name: '歌曲' },
  { id: 'mine',  name: '家人加的' },
];

export const DEFAULT_CHANNELS = [
  { id: 'ftvnews',  cat: 'news',  name: '民視新聞', yt: 'UC2VmWn8dAqkzlQqvy02E1PA', live: true, match: '24 ?(小時|[hH])|頻道' },
  { id: 'ctvnews',  cat: 'news',  name: '中視新聞', yt: 'UCmH4q-YjeazayYCVHHkGAMA', live: true, match: '24 ?(小時|[hH])' },
  { id: 'ctsnews',  cat: 'news',  name: '華視新聞', yt: 'UCDCJyLpbfgeVE9iZiEam-Kg', live: true, match: '新聞直播' },
  { id: 'ptsnews',  cat: 'news',  name: '公視新聞', yt: 'UCexpzYDEnfmAvPSfG4xbcjA', live: true, match: '24 ?(小時|[hH])' },
  { id: 'tvbs',     cat: 'news',  name: 'TVBS 新聞', yt: 'UC5nwNW4KdC0SzrhF9BXEYOQ', live: true, match: '24 ?(小時|[hH])' },
  { id: 'setnews',  cat: 'news',  name: '三立新聞', yt: 'UC2TuODJhC03pLgd6MpWP0iw', live: true, match: '三立新聞' },
  { id: 'ebcnews',  cat: 'news',  name: '東森新聞', yt: 'UCR3asjvr_WAaxwJYEDV_Bfw', live: true, match: '24 ?(小時|[hH])' },
  { id: 'ctinews',  cat: 'news',  name: '中天新聞', yt: 'UCpu3bemTQwAU8PqM4kJdoEQ', live: true, match: '24 ?(小時|[hH])' },
  { id: 'global',   cat: 'news',  name: '寰宇新聞', yt: 'UCp2f7tGJGN6R9Muxipem8Nw', live: true, match: '24 ?(小時|[hH])|寰宇新聞台' },
  { id: 'mnews',    cat: 'news',  name: '鏡新聞',   yt: 'UC4LjkybVKXCDlneVXlKAbmw', live: true, match: '24 ?(小時|[hH])' },

  { id: 'ftvdrama', cat: 'drama', name: '民視戲劇', yt: 'UCiMiEL1XRXANaypB2wEdr5w', live: true, minSec: 480 },
  { id: 'ctsdrama', cat: 'drama', name: '包青天',   yt: 'UCwaaEghUjz2Xb23yxm85rCw', live: true, match: '包青天', minSec: 600 },
  { id: 'setdrama', cat: 'drama', name: '三立台劇', yt: 'UCt0H6f2yOF26wi_Ng8HssJQ', live: true, minSec: 1800 },
  { id: 'daaidrama', cat: 'drama', name: '大愛劇場', yt: 'UCWiS6QxFGFK-LKwwHzSsmHQ', minSec: 1500 },
  { id: 'ctsold',   cat: 'drama', name: '華視老戲', yt: 'UC0Zi0dK3QPXLblM6lQwtbag', minSec: 1500 },
  { id: 'ptstaigi', cat: 'drama', name: '公視台語台', yt: 'UCX6SRupi5lTDbIFJEOpReCQ', live: true, minSec: 600 },

  { id: 'jungle',   cat: 'show',  name: '綜藝大集合', yt: 'UCU7fH2nrs8HNAfWBp9iQASA', live: true, match: '大集合', minSec: 900 },
  { id: 'ctvclassic', cat: 'show', name: '豬哥亮秀', yt: 'UCcpJdrLttBz5bDBormbgwiw', live: true, match: '豬哥亮|豬王', minSec: 900 },
  { id: 'zhuge',    cat: 'show',  name: '豬哥會社', yt: 'UCAdqIKWKOCzugzxdqPAh0zA', minSec: 900 },
  { id: 'mrplayer', cat: 'show',  name: '綜藝玩很大', yt: 'UCQU5uVTG8h9LToACKrm1LMA', minSec: 900 },

  { id: 'supertaste', cat: 'life', name: '食尚玩家', yt: 'UC00wMIWR48SYidE6jmpL7Qg', minSec: 900 },
  { id: 'health',   cat: 'life',  name: '健康2.0',  yt: 'UCAqzHNzLTC6Vm5UYE7xw_2A', minSec: 480 },
  { id: 'cooking',  cat: 'life',  name: '阿慶師做菜', yt: 'UC-SP7S0UGHLs_Miu4_0ccNg', minSec: 300 },
  { id: 'discovery', cat: 'life', name: 'Discovery', yt: 'UCsNBl_rgThimjxCyU0MAaPQ', minSec: 900 },
  { id: 'animal',   cat: 'life',  name: '動物星球', yt: 'UCypzlOdJyyOR2NhKv0o3zig', minSec: 300 },
  { id: 'island',   cat: 'life',  name: '我們的島', yt: 'UCiNrmbGfxRnzVVqg4a9banQ', minSec: 600 },
  { id: 'daai',     cat: 'life',  name: '大愛電視', yt: 'UClrEYreVkBee7ZQYei_6Jqg', live: true, minSec: 900 },

  { id: 'haoji',    cat: 'music', name: '台語歌',   yt: 'UCd7PrpU3WR60jMEZu4rCqzg', minSec: 150, random: true },
  { id: 'fengfeifei', cat: 'music', name: '鳳飛飛', yt: 'UCjVrThC9h17nPo14Udk8KmQ', minSec: 120, random: true },
  { id: 'teresa',   cat: 'music', name: '鄧麗君',   yt: 'UCTZbyOkKg3i_doibCL6MQqQ', minSec: 120, random: true },
  { id: 'feiyuqing', cat: 'music', name: '費玉清',  yt: 'UCF8MyqBs8dZ-MYtzbYVFJlg', minSec: 120, random: true },
  { id: 'opera',    cat: 'music', name: '歌仔戲',   yt: 'UCM4528mc1G9asFx5Dkb8uUA', minSec: 180 },
  { id: 'enka',     cat: 'music', name: '日本演歌', yt: 'UCwjqcOoxDNR0TLZ3wd-_udw', minSec: 120, random: true },
];
