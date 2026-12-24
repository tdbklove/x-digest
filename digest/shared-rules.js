// 轉接用：把 shared.js 的內容變成可以 import 的形式
//
// shared.js 也會在 X 頁面上執行（跟著 content.js 一起載入），那裡不能用 import／export，
// 所以 shared.js 維持一般寫法，由 digest.html 先載入，再從這裡轉交給摘要頁的其他檔案。
// 用 var 和 function 宣告在最外層的東西，都可以從 window 取得。

export const REPOST_PATTERN = window.REPOST_PATTERN;
export const pruneTweets = window.pruneTweets;
export const isCollecting = window.isCollecting;
