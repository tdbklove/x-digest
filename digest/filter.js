// 篩選與排序：決定哪些推文要顯示、用什麼順序

import { REPOST_PATTERN } from "./shared-rules.js";

// 沒有篩選時的樣子
export const EMPTY_FILTER = {
  scope: "all", // 蒐集時間：all 全部、latest 最近一次
  type: "all", // 內容：all 不限、image 有圖片、video 有影片、text 純文字
  repost: "all", // 轉發：all 不限、original 不看轉發、circle 2 位以上朋友轉發
  author: "", // 作者帳號，空字串代表所有作者
  keyword: "", // 搜尋文字
};

// 整個摘要頁目前的狀態。改了狀態之後呼叫 render()，畫面就會更新
export const state = {
  tweets: [], // 所有蒐集到的推文
  filter: { ...EMPTY_FILTER }, // { ...物件 } 是複製一份，避免改到原本的 EMPTY_FILTER
  view: "list", // 檢視方式：list 清單、author 依作者、gallery 圖片牆
  sort: "new", // 排序：new 最新在前、old 最舊在前、circle 最多朋友轉發在前
  latestSession: 0, // 最近一次蒐集的編號
};

// ---------- 轉發 ----------

/** 找出轉發這則推文的朋友 */
export function getReposters(tweet) {
  if (tweet.reposters && tweet.reposters.length > 0) {
    return tweet.reposters;
  }
  // 比較早蒐集的推文沒有 reposters，改從「小明 已轉發」這行文字取出名字
  const context = tweet.context || "";
  if (REPOST_PATTERN.test(context)) {
    const name = context.replace(REPOST_PATTERN, "").trim();
    return [{ name: name, handle: "" }];
  }
  return [];
}

/** 這則推文是不是別人轉發的 */
function isRepost(tweet) {
  if (getReposters(tweet).length > 0) return true;
  return /轉發|轉推|reposted|Retweeted/i.test(tweet.context || "");
}

/** 推文上方那行小字，例如「小明、小華 等 3 人已轉發」 */
export function getRepostText(tweet) {
  const names = getReposters(tweet).map((person) => person.name || person.handle);
  if (names.length === 0) return tweet.context || "";
  if (names.length <= 2) return `${names.join("、")} 已轉發`;
  return `${names[0]}、${names[1]} 等 ${names.length} 人已轉發`;
}

// ---------- 篩選 ----------

/** 檢查一則推文符不符合條件：只要有一項不符合就回傳 false */
function matchesFilter(tweet, filter) {
  const hasImage = tweet.images.length > 0;
  const hasVideo = tweet.videos.length > 0;

  if (filter.scope === "latest") {
    if (state.latestSession === 0) return false;
    if (tweet.session !== state.latestSession) return false;
  }

  if (filter.type === "image" && !hasImage) return false;
  if (filter.type === "video" && !hasVideo) return false;
  if (filter.type === "text" && (hasImage || hasVideo)) return false;

  if (filter.repost === "original" && isRepost(tweet)) return false;
  if (filter.repost === "circle" && getReposters(tweet).length < 2) return false;

  if (filter.author !== "" && tweet.handle !== filter.author) return false;

  // 全部轉成小寫再比對，搜尋時就不分大小寫
  const keyword = filter.keyword.trim().toLowerCase();
  const searchText = `${tweet.text} ${tweet.quoteText} ${tweet.name} ${tweet.handle}`.toLowerCase();
  return searchText.includes(keyword);
}

/**
 * 算出「如果改選這個選項，會有幾則推文」，顯示在篩選按鈕旁邊
 * [group]: value 的意思是用變數當欄位名稱，group 是 "type" 就會改到 type
 */
export function countIfSelected(group, value) {
  const filter = { ...state.filter, [group]: value };
  return state.tweets.filter((tweet) => matchesFilter(tweet, filter)).length;
}

/** 目前有沒有使用任何篩選條件 */
export function isFilterActive() {
  for (const name in EMPTY_FILTER) {
    if (state.filter[name] !== EMPTY_FILTER[name]) return true;
  }
  return false;
}

// ---------- 排序 ----------
// 給 sort() 用的比較函式：回傳負數代表 a 排前面，正數代表 b 排前面

/** 排序用：新的排前面 */
function compareNewestFirst(a, b) {
  return new Date(b.time) - new Date(a.time);
}

/** 排序用：舊的排前面 */
export function compareOldestFirst(a, b) {
  return new Date(a.time) - new Date(b.time);
}

/** 排序用：越多朋友轉發的排越前面 */
function compareMostReposted(a, b) {
  const difference = getReposters(b).length - getReposters(a).length;
  if (difference !== 0) return difference;
  return compareNewestFirst(a, b); // 人數一樣就比時間
}

/** 取得目前要顯示的推文：先篩選，再排序 */
export function getVisibleTweets() {
  const tweets = state.tweets.filter((tweet) => matchesFilter(tweet, state.filter));

  if (state.sort === "circle") {
    tweets.sort(compareMostReposted);
  } else if (state.sort === "old") {
    tweets.sort(compareOldestFirst);
  } else {
    tweets.sort(compareNewestFirst);
  }
  return tweets;
}
