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
  $("open").textContent = tweets.length ? `開啟摘要頁（${tweets.length} 則）` : "開啟摘要頁";
  // 蒐集時每次捲動都會更新時間；超過 30 秒沒更新，代表分頁被關掉或重新整理了
  const running = status?.state === "running" && Date.now() - status.updatedAt < 30000;
  $("start").hidden = running;
  $("stop").hidden = !running;
  const el = $("status");
  el.replaceChildren();
  if (!status) return;
  const got = status.count - (status.startCount || 0);
  const text = status.state === "running" && !running ? "上次蒐集中斷了" : STATE_TEXT[status.state] || status.state;
  const line = document.createElement("div");
  line.textContent = `${text}　新增 ${got} / ${status.target} 則`;
  el.append(line);
  if (running) {
    const p = document.createElement("progress");
    p.max = status.target;
    p.value = got;
    el.append(p);
  }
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
  $("appendHint").hidden = s.append;
  $("keepDays").value = s.keepDays;
  $("keepHint").textContent = s.keepDays === 0
    ? "永久保留，不會自動刪除"
    : `超過 ${s.keepDays} 天沒再捲到的推文會自動刪除。填 0 就永久保留。`;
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
  if (!tab) {
    $("status").textContent = "請先切到正在蒐集的 X 分頁，再按停止。";
    return;
  }
  await send(tab, { type: "stop" });
};

$("open").onclick = () => chrome.tabs.create({ url: chrome.runtime.getURL("digest.html") });

$("clear").onclick = async () => {
  if (!confirm("確定要清除所有已蒐集的推文嗎？清除後無法復原，已下載的圖片和影片不受影響。")) return;
  await chrome.storage.local.remove(["tweets", "status"]);
  refresh();
};

chrome.storage.onChanged.addListener((_c, area) => area === "local" && refresh());
loadSettings();
refresh();
