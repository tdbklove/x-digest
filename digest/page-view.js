// 整個頁面的畫面：左欄、工具列和推文區
// 只要資料或篩選有變，就呼叫最下面的 render()，它會依照 state 重新畫一次

import { createElement } from "./helpers.js";
import {
  state,
  countIfSelected,
  isFilterActive,
  compareOldestFirst,
  getVisibleTweets,
} from "./filter.js";
import { translation, canTranslate, translateVisibleTweets } from "./translate.js";
import { downloads, hasMedia, getPendingMediaText } from "./download.js";
import { createListView, createAuthorView, createGalleryView } from "./tweet-view.js";

// ---------- 左欄上半：統計與篩選 ----------

/** 更新左上角的統計：共幾則、幾位作者、發文時間範圍 */
function renderStats() {
  const stats = document.querySelector("#stats");
  if (state.tweets.length === 0) {
    stats.textContent = "還沒有推文";
    return;
  }

  const handles = new Set(state.tweets.map((tweet) => tweet.handle)); // Set 會自動去掉重複的
  let text = `共 ${state.tweets.length} 則，${handles.size} 位作者`;

  const oldestFirst = state.tweets.filter((tweet) => tweet.time).sort(compareOldestFirst);
  if (oldestFirst.length > 0) {
    const firstDay = new Date(oldestFirst[0].time).toLocaleDateString("zh-TW");
    const lastDay = new Date(oldestFirst[oldestFirst.length - 1].time).toLocaleDateString("zh-TW");
    text += `，發文時間 ${firstDay} 到 ${lastDay}`;
  }
  stats.textContent = text;
}

/**
 * 篩選按鈕：標示目前選了哪一個，並更新旁邊的則數
 * 按鈕的 data-group 和 data-value 寫在 digest.html 裡
 */
function renderFilterButtons() {
  for (const button of document.querySelectorAll("[data-group]")) {
    const group = button.dataset.group;
    const value = button.dataset.value;
    const isSelected = state.filter[group] === value;
    button.setAttribute("aria-pressed", isSelected);
    button.querySelector(".n").textContent = countIfSelected(group, value);
  }
  document.querySelector("#clearFilters").hidden = !isFilterActive();
}

let lastAuthorList = ""; // 上一次畫的作者名單

/** 更新作者選單，推文多的作者排前面 */
function renderAuthorSelect() {
  // 統計每位作者有幾則：帳號 → { handle, name, count }
  const authors = new Map();
  for (const tweet of state.tweets) {
    if (!authors.has(tweet.handle)) {
      authors.set(tweet.handle, { handle: tweet.handle, name: tweet.name || tweet.handle, count: 0 });
    }
    authors.get(tweet.handle).count++;
  }
  const sortedAuthors = [...authors.values()].sort((a, b) => b.count - a.count);

  // 名單有變才重畫，不然選單打開到一半會被關掉
  const select = document.querySelector("#author");
  const authorList = JSON.stringify(sortedAuthors);
  if (authorList !== lastAuthorList || select.options.length === 0) {
    select.replaceChildren(createElement("option", { value: "" }, "所有作者"));
    for (const author of sortedAuthors) {
      select.append(createElement("option", { value: author.handle }, `${author.name}（${author.count}）`));
    }
    lastAuthorList = authorList;
  }
  select.value = state.filter.author;
}

/** 如果選中的作者已經沒有推文（例如被自動清理），就改回所有作者 */
function resetMissingAuthor() {
  const authorExists = state.tweets.some((tweet) => tweet.handle === state.filter.author);
  if (!authorExists) {
    state.filter.author = "";
  }
}

// ---------- 左欄下半：翻譯、下載、匯出 ----------

/** 更新翻譯按鈕的文字，以及能不能按 */
function renderTranslateTool(tweets) {
  const button = document.querySelector("#autoTr");
  if (!translation.isSupported) {
    button.disabled = true;
    button.textContent = "無法翻譯";
    document.querySelector("#trHint").textContent = "需要 Chrome 138 以上的桌面版";
    return;
  }

  const count = tweets.filter(canTranslate).length;
  button.setAttribute("aria-pressed", translation.isAutoOn);
  button.disabled = false;
  if (translation.isAutoOn) {
    button.textContent = "關閉翻譯，顯示原文";
  } else if (count > 0) {
    button.textContent = `翻譯 ${count} 則外文推文`;
  } else {
    button.textContent = "沒有外文推文可翻譯";
    button.disabled = true;
  }
}

/** 更新下載按鈕的文字，以及能不能按 */
function renderDownloadTool(tweets) {
  const button = document.querySelector("#dlAll");
  const pendingText = getPendingMediaText(tweets);

  button.disabled = false;
  if (downloads.isRunning && downloads.isCancelled) {
    button.textContent = "取消中…";
    button.disabled = true;
  } else if (downloads.isRunning) {
    button.textContent = "取消下載";
  } else if (pendingText !== "") {
    button.textContent = `下載 ${pendingText}`;
  } else if (tweets.some(hasMedia)) {
    button.textContent = "圖片與影片都下載過了";
    button.disabled = true;
  } else {
    button.textContent = "沒有圖片或影片可下載";
    button.disabled = true;
  }
}

/** 更新左欄下半的翻譯、下載和匯出按鈕 */
export function renderTools(tweets) {
  renderTranslateTool(tweets);
  renderDownloadTool(tweets);
  document.querySelector("#exportMd").disabled = tweets.length === 0;
  document.querySelector("#exportJson").disabled = tweets.length === 0;
}

// ---------- 右側 ----------

/** 更新右側上方的則數，並標示目前的檢視方式 */
function renderToolbar(tweets) {
  const resultCount = document.querySelector("#resultCount");
  if (isFilterActive()) {
    resultCount.textContent = `顯示 ${tweets.length} 則，共 ${state.tweets.length} 則`;
  } else {
    resultCount.textContent = `顯示全部 ${tweets.length} 則`;
  }

  for (const button of document.querySelectorAll("[data-view]")) {
    button.setAttribute("aria-pressed", state.view === button.dataset.view);
  }
}

/** 推文區的「清除篩選」和左欄的是同一個功能，所以直接幫使用者按左欄那顆 */
function clickClearFilters() {
  document.querySelector("#clearFilters").click();
}

/** 決定推文區要放什麼 */
function createMainContent(tweets) {
  if (state.tweets.length === 0) {
    const text = "還沒有推文。到 x.com 打開河道，點擴充功能圖示，再按「開始蒐集」。";
    return createElement("p", { class: "empty" }, text);
  }
  if (tweets.length === 0) {
    return createElement(
      "div",
      { class: "empty" },
      createElement("p", {}, "沒有符合篩選條件的推文。"),
      createElement("button", { class: "link", onclick: clickClearFilters }, "清除篩選")
    );
  }
  if (state.view === "author") return createAuthorView(tweets);
  if (state.view === "gallery") return createGalleryView(tweets);
  return createListView(tweets);
}

/** 重新畫整個頁面 */
export function render() {
  resetMissingAuthor();
  const tweets = getVisibleTweets();

  renderStats();
  renderFilterButtons();
  renderAuthorSelect();
  renderTools(tweets);
  renderToolbar(tweets);
  document.querySelector("#main").replaceChildren(createMainContent(tweets));

  if (translation.isAutoOn && translation.isSupported) {
    translateVisibleTweets();
  }
}
