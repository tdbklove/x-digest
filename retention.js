// X 河道摘要 — 自動清理規則（控制面板、內容腳本、摘要頁共用）
// 用 var／function 宣告：內容腳本可能被重複注入，const 會因重複宣告而出錯
var DEFAULT_KEEP_DAYS = 7;

// 保留天數：0 = 永久保留；沒設定或不合理的值一律用預設，避免誤刪
function normalizeKeepDays(value) {
  if (value === "" || value === null || value === undefined) return DEFAULT_KEEP_DAYS;
  const n = Math.floor(Number(value));
  return Number.isFinite(n) && n >= 0 ? Math.min(n, 3650) : DEFAULT_KEEP_DAYS;
}

// 從「最後一次蒐集到」起算（不是發文時間），又捲到的推文會重新計時
function pruneTweets(tweets, keepDays, now = Date.now()) {
  const days = normalizeKeepDays(keepDays);
  if (days === 0) return tweets;
  const cutoff = now - days * 86400000;
  return tweets.filter((t) => {
    const seen = Math.max(t.collectedAt || 0, t.session || 0);
    return !seen || seen >= cutoff; // 沒有時間紀錄的不刪
  });
}
