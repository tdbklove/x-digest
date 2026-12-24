// 小工具：其他檔案都會用到的共用函式

// 這個頁面是不是在擴充功能裡打開的（用 Live Server 預覽時，沒有 chrome.storage）
export const isExtension = typeof chrome !== "undefined" && chrome.storage !== undefined;

/**
 * 建立一個 HTML 元素。
 *
 * 屬性名稱是 onclick 時，值要放函式；children 可以放文字、元素或陣列，null 會被略過。
 * 文字是用 append 放進去的，不會被當成 HTML 執行，所以推文裡有奇怪的內容也很安全。
 *
 * @example
 * createElement("a", { class: "link", href: "https://x.com" }, "連結文字")
 */
export function createElement(tagName, attributes = {}, ...children) {
  const element = document.createElement(tagName);

  for (const name in attributes) {
    const value = attributes[name];
    if (name === "class") {
      element.className = value;
    } else if (name === "onclick") {
      element.addEventListener("click", value);
    } else {
      element.setAttribute(name, value);
    }
  }

  // flat() 會把陣列攤平：[a, [b, c]] 變成 [a, b, c]
  for (const child of children.flat()) {
    if (child !== null) {
      element.append(child);
    }
  }
  return element;
}

/** 建立一個會在新分頁打開的連結 */
export function createLink(className, url, text) {
  return createElement("a", { class: className, href: url, target: "_blank", rel: "noopener" }, text);
}

/** 顯示狀態訊息；傳空字串就會把那一行藏起來 */
export function showStatus(elementId, message) {
  const element = document.getElementById(elementId);
  element.textContent = message;
  element.hidden = message === "";
}

/** 把時間變成「5 分鐘前」這種寫法 */
export function formatRelativeTime(timeText) {
  if (!timeText) return "";

  const MINUTE = 60;
  const HOUR = 60 * MINUTE;
  const DAY = 24 * HOUR;
  const date = new Date(timeText);
  const seconds = (Date.now() - date.getTime()) / 1000;

  if (seconds < MINUTE) return "剛剛";
  if (seconds < HOUR) return `${Math.floor(seconds / MINUTE)} 分鐘前`;
  if (seconds < DAY) return `${Math.floor(seconds / HOUR)} 小時前`;
  if (seconds < 7 * DAY) return `${Math.floor(seconds / DAY)} 天前`;
  return date.toLocaleDateString("zh-TW");
}

/** 把時間變成台灣習慣的日期時間格式 */
export function formatDateTime(time) {
  return new Date(time).toLocaleString("zh-TW");
}

/** 從推文網址取出推文 ID，例如 https://x.com/NASA/status/123 會得到 "123" */
export function getTweetId(url) {
  const match = url.match(/\/status\/(\d+)/);
  if (match === null) return "";
  return match[1];
}
