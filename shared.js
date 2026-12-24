// 共用的規則：控制面板、蒐集程式（content.js）和摘要頁都會載入這個檔案
//
// 這裡用 var 而不是 const，因為這個檔案可能會被載入同一個頁面兩次，
// const 重複宣告會出錯，var 不會。

// 用來找出「小明 已轉發」這種文字結尾的「已轉發」，中文和英文介面都支援
var REPOST_PATTERN = /\s*(已轉發|已轉貼|已轉推|轉發了|轉推了|reposted|retweeted)\s*$/i;

var DEFAULT_KEEP_DAYS = 7;
var MAX_KEEP_DAYS = 3650;
var ONE_DAY = 24 * 60 * 60 * 1000; // 一天有幾毫秒

/** 檢查保留天數：0 是永久保留；沒填或不合理就用預設的 7 天，避免誤刪 */
function normalizeKeepDays(value) {
  if (value === "" || value === null || value === undefined) return DEFAULT_KEEP_DAYS;

  const days = Math.floor(Number(value));
  if (Number.isNaN(days) || days < 0) return DEFAULT_KEEP_DAYS;
  return Math.min(days, MAX_KEEP_DAYS);
}

/** 留下還沒過期的推文。從最後一次蒐集到的時間算起，不是發文時間 */
function pruneTweets(tweets, keepDays) {
  const days = normalizeKeepDays(keepDays);
  if (days === 0) return tweets;

  const oldestAllowed = Date.now() - days * ONE_DAY;
  return tweets.filter((tweet) => {
    const lastSeen = Math.max(tweet.collectedAt || 0, tweet.session || 0);
    if (lastSeen === 0) return true; // 沒有時間紀錄就不刪
    return lastSeen >= oldestAllowed;
  });
}

/**
 * 現在是不是正在蒐集。蒐集時每捲一次就會更新 updatedAt，
 * 超過 30 秒沒更新，代表 X 分頁被關掉或重新整理了
 */
function isCollecting(status) {
  return status.state === "running" && Date.now() - status.updatedAt < 30 * 1000;
}
