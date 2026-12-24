// 控制面板：點擴充功能圖示時出現的小視窗

// 先把會用到的元素找出來
const maxInput = document.querySelector("#max");
const delayInput = document.querySelector("#delay");
const appendInput = document.querySelector("#append");
const keepDaysInput = document.querySelector("#keepDays");
const startButton = document.querySelector("#start");
const stopButton = document.querySelector("#stop");
const openButton = document.querySelector("#open");
const clearButton = document.querySelector("#clear");
const statusBox = document.querySelector("#status");

// 蒐集狀態對應的文字，狀態名稱是 content.js 存的
const STATUS_TEXT = {
  running: "蒐集中…",
  done: "完成！",
  stopped: "已停止",
  "no-more": "捲不出新推文了（可能到底或被限流）",
};

// ---------- 和 X 分頁溝通 ----------

/** 取得目前的分頁；如果不是 X 就回傳 null */
async function getXTab() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const tab = tabs[0];
  if (!tab || !tab.url) return null;

  const isX = tab.url.startsWith("https://x.com/") || tab.url.startsWith("https://twitter.com/");
  return isX ? tab : null;
}

/** 傳訊息給 X 分頁裡的 content.js */
async function sendToTab(tab, message) {
  try {
    await chrome.tabs.sendMessage(tab.id, message);
  } catch (error) {
    // 擴充功能剛安裝時，已經開著的分頁還沒有 content.js，所以先載入再傳一次
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["shared.js", "content.js"],
    });
    await chrome.tabs.sendMessage(tab.id, message);
  }
}

// ---------- 設定 ----------

/** 讀取輸入框的數字；沒填就用預設值，太小就用最小值 */
function readNumber(input, defaultValue, minValue) {
  const number = Number(input.value) || defaultValue;
  return Math.max(number, minValue);
}

/** 讀取控制面板上目前填的設定 */
function readSettings() {
  return {
    maxTweets: readNumber(maxInput, 100, 10),
    delay: readNumber(delayInput, 1500, 600),
    append: appendInput.checked,
    keepDays: normalizeKeepDays(keepDaysInput.value),
  };
}

/** 把設定顯示到控制面板的輸入框，並更新說明文字 */
function showSettings(settings) {
  maxInput.value = settings.maxTweets;
  delayInput.value = settings.delay;
  appendInput.checked = settings.append;
  keepDaysInput.value = settings.keepDays;

  // 不保留舊推文時，提醒會被取代
  document.querySelector("#appendHint").hidden = settings.append;

  const keepHint = document.querySelector("#keepHint");
  if (settings.keepDays === 0) {
    keepHint.textContent = "永久保留，不會自動刪除";
  } else {
    keepHint.textContent = `超過 ${settings.keepDays} 天沒再捲到的推文會自動刪除。填 0 就永久保留。`;
  }
}

/** 儲存目前的設定，並回傳存好的內容 */
async function saveSettings() {
  const settings = readSettings();
  showSettings(settings); // 數字可能被修正過，重新顯示一次
  await chrome.storage.local.set({ settings: settings });
  return settings;
}

/** 打開控制面板時，載入上次存的設定 */
async function loadSettings() {
  const saved = await chrome.storage.local.get("settings");
  // 先用畫面上的預設值，再用存過的設定蓋過去
  showSettings({ ...readSettings(), ...saved.settings });
}

// ---------- 顯示蒐集狀態 ----------

/** 顯示蒐集狀態的文字；正在蒐集時多顯示一條進度條 */
function showStatusMessage(status, collecting) {
  statusBox.replaceChildren(); // 清空
  if (!status.state) return; // 還沒蒐集過

  let text = STATUS_TEXT[status.state];
  if (status.state === "running" && !collecting) {
    text = "上次蒐集中斷了";
  }
  const newCount = status.count - status.startCount;

  const line = document.createElement("div");
  line.textContent = `${text}　新增 ${newCount} / ${status.target} 則`;
  statusBox.append(line);

  if (collecting) {
    const progressBar = document.createElement("progress");
    progressBar.max = status.target;
    progressBar.value = newCount;
    statusBox.append(progressBar);
  }
}

/** 讀取最新資料，更新按鈕和蒐集狀態 */
async function render() {
  const saved = await chrome.storage.local.get(["status", "tweets"]);
  const status = saved.status || {};
  const tweets = saved.tweets || [];

  // 開始和停止只顯示一個
  const collecting = isCollecting(status);
  startButton.hidden = collecting;
  stopButton.hidden = !collecting;

  if (tweets.length > 0) {
    openButton.textContent = `開啟摘要頁（${tweets.length} 則）`;
  } else {
    openButton.textContent = "開啟摘要頁";
  }
  showStatusMessage(status, collecting);
}

// ---------- 按鈕 ----------

/** 按下「開始蒐集」：先存設定，再通知 X 分頁開始 */
async function handleStartClick() {
  const settings = await saveSettings();
  const tab = await getXTab();
  if (tab === null) {
    statusBox.textContent = "請先切到 x.com 的分頁再按開始。";
    return;
  }
  await sendToTab(tab, { type: "start", options: settings });
}

/** 按下「停止蒐集」：通知 X 分頁停下來 */
async function handleStopClick() {
  const tab = await getXTab();
  if (tab === null) {
    statusBox.textContent = "請先切到正在蒐集的 X 分頁，再按停止。";
    return;
  }
  await sendToTab(tab, { type: "stop" });
}

/** 按下「開啟摘要頁」：在新分頁打開 digest.html */
function handleOpenClick() {
  chrome.tabs.create({ url: chrome.runtime.getURL("digest.html") });
}

/** 按下「清除所有推文」：先確認，再刪除推文和蒐集狀態 */
async function handleClearClick() {
  const question = "確定要清除所有已蒐集的推文嗎？清除後無法復原，已下載的圖片和影片不受影響。";
  if (confirm(question)) {
    await chrome.storage.local.remove(["tweets", "status"]);
  }
}

// ---------- 開始執行 ----------

startButton.addEventListener("click", handleStartClick);
stopButton.addEventListener("click", handleStopClick);
openButton.addEventListener("click", handleOpenClick);
clearButton.addEventListener("click", handleClearClick);

// 設定一改就存，下次打開會沿用
for (const input of [maxInput, delayInput, appendInput, keepDaysInput]) {
  input.addEventListener("change", saveSettings);
}

// 蒐集時資料會一直更新，資料一變就重新顯示
chrome.storage.onChanged.addListener(render);

loadSettings();
render();
