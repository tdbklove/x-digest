// 匯出：把目前顯示的推文存成 Markdown 或 JSON 檔

import { createElement, formatDateTime } from "./helpers.js";
import { getRepostText, getVisibleTweets } from "./filter.js";

function saveTextFile(filename, content, type) {
  // 先把文字變成一個暫時的網址，再用程式點一下連結來下載
  const blob = new Blob([content], { type: type });
  const url = URL.createObjectURL(blob);
  const link = createElement("a", { href: url, download: filename });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000); // 用完釋放記憶體
}

// 檔名用的時間，例如 2026-12-24-09-30
function getTimestamp() {
  return new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
}

function tweetToMarkdown(tweet) {
  const lines = [`### ${tweet.name} (${tweet.handle}) — ${formatDateTime(tweet.time)}`];

  const repostText = getRepostText(tweet);
  if (repostText) {
    lines.push(`> ↻ ${repostText}`);
  }
  if (tweet.text) {
    lines.push("", tweet.text);
  }
  if (tweet.quoteText) {
    // Markdown 的引用，每一行開頭都要加上 >
    const quoteLines = tweet.quoteText.split("\n").map((line) => `> ${line}`);
    lines.push("", quoteLines.join("\n"));
  }
  for (const imageUrl of tweet.images) {
    lines.push("", `![](${imageUrl})`);
  }
  for (const video of tweet.videos) {
    lines.push("", `[影片](${video.src || tweet.url})`);
  }
  lines.push("", `[原文](${tweet.url})`, "", "---");
  return lines.join("\n");
}

export function exportMarkdown() {
  const content = getVisibleTweets().map(tweetToMarkdown).join("\n\n");
  saveTextFile(`x-digest-${getTimestamp()}.md`, `# X 河道摘要\n\n${content}\n`, "text/markdown");
}

export function exportJson() {
  const content = JSON.stringify(getVisibleTweets(), null, 2); // 2 是縮排的空格數
  saveTextFile(`x-digest-${getTimestamp()}.json`, content, "application/json");
}
