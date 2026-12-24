// 摘要頁的起點：設定每個按鈕按下去要做什麼，然後載入推文
// digest.html 只載入這個檔案，其他檔案都由 import 帶進來

import { pruneTweets, isCollecting } from "./shared-rules.js";
import { isExtension } from "./helpers.js";
import { EMPTY_FILTER, state } from "./filter.js";
import { detectAllLanguages, toggleAutoTranslation } from "./translate.js";
import { loadDownloadHistory, handleDownloadAllClick } from "./download.js";
import { closeLightbox } from "./tweet-view.js";
import { render } from "./page-view.js";
import { exportMarkdown, exportJson } from "./export.js";
import { getDemoTweets } from "./demo-data.js";

// ---------- 改變篩選與檢視 ----------

/** 畫面更新後回到最上面，從第一則開始看 */
function renderFromTop() {
  render();
  window.scrollTo(0, 0);
}

let searchTimer; // 搜尋用的計時器

/** 清除所有篩選條件和搜尋文字 */
function clearFilters() {
  clearTimeout(searchTimer);
  document.querySelector("#q").value = "";
  state.filter = { ...EMPTY_FILTER };
  renderFromTop();
}

/** 在搜尋框打字時執行 */
function handleSearchInput(event) {
  // 每打一個字就重新計時，停下來 0.2 秒才搜尋，打字才不會卡
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    state.filter.keyword = event.target.value;
    renderFromTop();
  }, 200);
}

/** 視窗較窄時，展開或收起左欄 */
function togglePanel() {
  const button = document.querySelector("#togglePanel");
  const isOpen = document.querySelector("#panel").classList.toggle("open");
  button.setAttribute("aria-expanded", isOpen);
  if (isOpen) {
    button.textContent = "收起篩選與工具";
    window.scrollTo(0, 0);
  } else {
    button.textContent = "篩選與工具";
  }
}

// ---------- 綁定事件 ----------

/** 設定左欄篩選區：篩選按鈕、作者選單、搜尋框、清除篩選 */
function setupFilters() {
  for (const button of document.querySelectorAll("[data-group]")) {
    button.addEventListener("click", () => {
      state.filter[button.dataset.group] = button.dataset.value;
      renderFromTop();
    });
  }

  document.querySelector("#author").addEventListener("change", (event) => {
    state.filter.author = event.target.value;
    renderFromTop();
  });
  document.querySelector("#q").addEventListener("input", handleSearchInput);
  document.querySelector("#clearFilters").addEventListener("click", clearFilters);
}

/** 設定左欄工具區：翻譯、下載、匯出按鈕 */
function setupTools() {
  document.querySelector("#autoTr").addEventListener("click", toggleAutoTranslation);
  document.querySelector("#dlAll").addEventListener("click", handleDownloadAllClick);
  document.querySelector("#exportMd").addEventListener("click", exportMarkdown);
  document.querySelector("#exportJson").addEventListener("click", exportJson);
}

/** 設定右側上方的工具列：檢視方式、排序 */
function setupToolbar() {
  document.querySelector("#togglePanel").addEventListener("click", togglePanel);

  for (const button of document.querySelectorAll("[data-view]")) {
    button.addEventListener("click", () => {
      state.view = button.dataset.view;
      renderFromTop();
    });
  }

  // 排序方式存在 localStorage，下次打開會沿用
  const sortSelect = document.querySelector("#sort");
  state.sort = localStorage.getItem("xdigest-sort") || "new";
  sortSelect.value = state.sort;
  sortSelect.addEventListener("change", () => {
    state.sort = sortSelect.value;
    localStorage.setItem("xdigest-sort", state.sort);
    renderFromTop();
  });

  // 「依作者」的作者名稱要貼在工具列下方。工具列高度會變，
  // 所以高度一改變，就更新 CSS 變數 --toolbar-h
  const toolbar = document.querySelector("#toolbar");
  const observer = new ResizeObserver(() => {
    document.documentElement.style.setProperty("--toolbar-h", `${toolbar.offsetHeight}px`);
  });
  observer.observe(toolbar);
}

/** 設定放大圖片的視窗：點一下或按 Esc 就關閉 */
function setupLightbox() {
  document.querySelector("#lightbox").addEventListener("click", closeLightbox);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeLightbox();
  });
}

// ---------- 載入推文 ----------

/** 刪掉超過保留天數的推文 */
async function removeExpiredTweets(tweets, status, settings) {
  // 正在蒐集時先不刪，不然會和蒐集程式互相覆蓋資料
  if (isCollecting(status)) return tweets;

  const keptTweets = pruneTweets(tweets, settings.keepDays);
  if (keptTweets.length !== tweets.length) {
    await chrome.storage.local.set({ tweets: keptTweets });
  }
  return keptTweets;
}

/** 載入推文到 state；不是從擴充功能打開時，改用示範資料 */
async function loadTweets() {
  if (!isExtension) {
    state.tweets = getDemoTweets();
    return;
  }
  const saved = await chrome.storage.local.get(["tweets", "status", "settings"]);
  const status = saved.status || {}; // 第一次使用時還沒有資料，就用空的
  state.latestSession = status.session || 0;
  state.tweets = await removeExpiredTweets(saved.tweets || [], status, saved.settings || {});
}

/** 摘要頁開著時又蒐集到新推文，就自動更新 */
async function handleStorageChange(changes, areaName) {
  if (areaName !== "local") return;

  if (changes.status) {
    const status = changes.status.newValue || {};
    state.latestSession = status.session || 0;
  }
  if (changes.tweets) {
    state.tweets = changes.tweets.newValue || [];
    await detectAllLanguages(state.tweets);
    render();
  }
}

/** 摘要頁的起點，打開頁面時執行一次 */
async function start() {
  setupFilters();
  setupTools();
  setupToolbar();
  setupLightbox();

  if (isExtension) {
    chrome.storage.onChanged.addListener(handleStorageChange);
  }
  await loadTweets();
  await loadDownloadHistory();
  await detectAllLanguages(state.tweets);
  render();
}

start();
