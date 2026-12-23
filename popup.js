const $ = (id) => document.getElementById(id);

const STATE_TEXT = {
  running: "蒐集中…",
  done: "完成！",
  stopped: "已停止",
  "no-more": "捲不出新推文了（可能到底或被限流）",
};

async function getXTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !/^https:\/\/(x|twitter)\.com\//.test(tab.url || "")) return null;
  return tab;
}

async function send(tab, msg) {
  try {
    return await chrome.tabs.sendMessage(tab.id, msg);
  } catch {
    // 擴充功能剛安裝時，已開著的分頁還沒有內容腳本：補注入一次
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["retention.js", "content.js"] });
    return await chrome.tabs.sendMessage(tab.id, msg);
  }
}

function render({ status, tweets = [] }) {
  const el = $("status");
  if (!status) {
    el.textContent = tweets.length ? `目前已存 ${tweets.length} 則` : "尚未開始";
    $("start").disabled = false;
    return;
  }
  const got = status.count - (status.startCount || 0);
  const running = status.state === "running";
  el.innerHTML = "";
  const line = document.createElement("div");
  line.textContent = `${STATE_TEXT[status.state] || status.state}　本次新增 ${got} / ${status.target} 則（目前共存 ${tweets.length} 則）`;
  el.append(line);
  if (running) {
    const p = document.createElement("progress");
    p.max = status.target;
    p.value = got;
    el.append(p);
  }
  $("start").disabled = running;
  $("stop").disabled = !running;
}

// ---------- 設定：改了就存，下次打開沿用 ----------
function readSettings() {
  return {
    maxTweets: Math.max(10, +$("max").value || 100),
    delay: Math.max(600, +$("delay").value || 1500),
    append: $("append").checked,
    keepDays: normalizeKeepDays($("keepDays").value),
  };
}

function showSettings(s) {
  $("max").value = s.maxTweets;
  $("delay").value = s.delay;
  $("append").checked = s.append;
  $("keepDays").value = s.keepDays;
  $("keepHint").textContent = s.keepDays === 0
    ? "永久保留，不自動刪除"
    : `超過 ${s.keepDays} 天沒再捲到的推文會自動刪除（填 0 = 永久保留）`;
}

async function saveSettings() {
  const settings = readSettings();
  showSettings(settings);
  await chrome.storage.local.set({ settings });
  return settings;
}

async function loadSettings() {
  const { settings } = await chrome.storage.local.get("settings");
  showSettings({ ...readSettings(), ...settings });
}
["max", "delay", "append", "keepDays"].forEach((id) => ($(id).onchange = saveSettings));

async function refresh() {
  render(await chrome.storage.local.get(["status", "tweets"]));
}

$("start").onclick = async () => {
  const options = await saveSettings();
  const tab = await getXTab();
  if (!tab) {
    $("status").textContent = "請先切到 x.com 的分頁再按開始。";
    return;
  }
  await send(tab, {
    type: "start",
    options,
  });
};

$("stop").onclick = async () => {
  const tab = await getXTab();
  if (tab) await send(tab, { type: "stop" });
};

$("open").onclick = () => chrome.tabs.create({ url: chrome.runtime.getURL("digest.html") });

$("clear").onclick = async () => {
  if (!confirm("確定要清除所有已蒐集的推文嗎？")) return;
  await chrome.storage.local.remove(["tweets", "status"]);
  refresh();
};

chrome.storage.onChanged.addListener((_c, area) => area === "local" && refresh());
loadSettings();
refresh();
