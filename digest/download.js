// 下載：把圖片和影片存到「下載資料夾/x-digest/作者帳號_推文ID_序號.副檔名」

import { isExtension, showStatus, getTweetId } from "./helpers.js";
import { getVisibleTweets } from "./filter.js";
import { render, renderTools } from "./page-view.js";

export const downloads = {
  finishedKeys: new Set(), // 下載過的檔案代號，用來略過重複下載
  isRunning: false,
  isCancelled: false,
};

// ---------- 記住下載過的檔案 ----------

/** 打開摘要頁時，載入以前下載過的檔案代號 */
export async function loadDownloadHistory() {
  if (!isExtension) return;
  const saved = await chrome.storage.local.get("downloaded");
  downloads.finishedKeys = new Set(saved.downloaded || []);
}

/** 把下載過的檔案代號存起來，下次打開還會記得 */
async function saveDownloadHistory() {
  if (!isExtension) return;
  // Set 不能直接存，要先用 [...set] 變成陣列
  await chrome.storage.local.set({ downloaded: [...downloads.finishedKeys] });
}

/** 每張圖片的代號，例如 "photo:HZyL7pkWYAAJuuC" */
function getImageKey(imageUrl) {
  const match = imageUrl.match(/\/media\/([\w-]+)/);
  if (match === null) return `photo:${imageUrl}`;
  return `photo:${match[1]}`;
}

/** 每部影片的代號，例如 "video:123456_0"（推文 ID 加上第幾部，從 0 開始） */
function getVideoKey(tweet, index) {
  return `video:${getTweetId(tweet.url)}_${index}`;
}

/** 還沒下載的圖片網址 */
function getPendingImages(tweet) {
  return tweet.images.filter((imageUrl) => !downloads.finishedKeys.has(getImageKey(imageUrl)));
}

/** 還沒下載的影片 */
function getPendingVideos(tweet) {
  return tweet.videos.filter((video, index) => !downloads.finishedKeys.has(getVideoKey(tweet, index)));
}

/** 這則推文有沒有圖片或影片 */
export function hasMedia(tweet) {
  return tweet.images.length > 0 || tweet.videos.length > 0;
}

/** 這則推文還有沒有沒下載的圖片或影片 */
export function hasPendingMedia(tweet) {
  return getPendingImages(tweet).length > 0 || getPendingVideos(tweet).length > 0;
}

/** 算出還有多少沒下載，回傳「8 張圖片、2 部影片」；都沒有就回傳空字串 */
export function getPendingMediaText(tweets) {
  let imageCount = 0;
  let videoCount = 0;
  for (const tweet of tweets) {
    imageCount += getPendingImages(tweet).length;
    videoCount += getPendingVideos(tweet).length;
  }

  const parts = [];
  if (imageCount > 0) parts.push(`${imageCount} 張圖片`);
  if (videoCount > 0) parts.push(`${videoCount} 部影片`);
  return parts.join("、");
}

// ---------- 找出檔案網址 ----------

/** 同一部影片有好幾種畫質，挑出畫質最高（bitrate 最大）的 MP4 */
function findBestMp4(media) {
  let best = null;
  for (const variant of media.video_info.variants) {
    if (variant.content_type !== "video/mp4") continue;
    if (best === null || (variant.bitrate || 0) > (best.bitrate || 0)) {
      best = variant;
    }
  }
  if (best === null) return "";
  return best.url;
}

/** 從 X 回傳的媒體清單裡，取出每部影片的 MP4 網址 */
function getMp4Urls(mediaList) {
  const urls = [];
  for (const media of mediaList || []) {
    if (media.type === "video" || media.type === "animated_gif") {
      const url = findBestMp4(media);
      if (url !== "") urls.push(url);
    }
  }
  return urls;
}

/**
 * 網頁上的影片是串流，沒辦法直接存檔，
 * 所以改向 X 提供給「嵌入推文」用的公開網址查詢 MP4 在哪裡
 */
async function fetchVideoUrls(tweetId) {
  // 這個網址要附上一組 token，算法是 X 規定的（和官方套件 react-tweet 相同），照著算就好
  const token = ((Number(tweetId) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, "");
  const response = await fetch(`https://cdn.syndication.twimg.com/tweet-result?id=${tweetId}&token=${token}&lang=en`);
  if (!response.ok) {
    throw new Error(`查詢影片失敗（HTTP ${response.status}）`);
  }

  const data = await response.json();
  if (!data.id_str) {
    throw new Error("這則推文無法公開查詢（可能是敏感內容、私人帳號或已刪除）");
  }

  const urls = getMp4Urls(data.mediaDetails);
  if (urls.length === 0 && data.quoted_tweet) {
    return getMp4Urls(data.quoted_tweet.mediaDetails); // 影片在被引用的推文裡
  }
  return urls;
}

/**
 * 組出存檔的位置和檔名，例如 "x-digest/NASA_123456_1.jpg"
 * 作者帳號放最前面，檔案依名稱排序時，同一位作者的就會排在一起
 */
function getFilename(tweet, number, extension) {
  const account = tweet.handle.replace("@", "") || "unknown";
  // 只留英文、數字、底線、點和減號，其他換成底線，避免出現檔名不能用的符號
  const safeAccount = account.replace(/[^\w.-]/g, "_");
  return `x-digest/${safeAccount}_${getTweetId(tweet.url)}_${number}.${extension}`;
}

/** 列出一則推文要下載的圖片，每個檔案是 { key, url, filename } */
function getImageFiles(tweet) {
  const files = [];
  tweet.images.forEach((imageUrl, index) => {
    const key = getImageKey(imageUrl);
    if (downloads.finishedKeys.has(key)) return;

    const url = new URL(imageUrl);
    let extension = url.searchParams.get("format") || "jpg";
    if (extension === "webp") extension = "jpg";
    url.searchParams.set("name", "orig"); // orig 是原尺寸

    files.push({
      key: key,
      url: url.toString(),
      filename: getFilename(tweet, index + 1, extension),
    });
  });
  return files;
}

/** 列出一則推文要下載的影片 */
async function getVideoFiles(tweet) {
  const pendingVideos = getPendingVideos(tweet);
  if (pendingVideos.length === 0) return [];

  const tweetId = getTweetId(tweet.url);
  let urls = tweet.videos.map((video) => video.src); // GIF 類的影片本來就有網址
  const needsLookup = pendingVideos.some((video) => !video.src);
  if (needsLookup) {
    urls = await fetchVideoUrls(tweetId);
  }

  const files = [];
  tweet.videos.forEach((video, index) => {
    const key = getVideoKey(tweet, index);
    const url = urls[index] || video.src;
    if (downloads.finishedKeys.has(key) || !url) return;

    const number = tweet.images.length + index + 1; // 編號接在圖片後面
    files.push({ key: key, url: url, filename: getFilename(tweet, number, "mp4") });
  });
  return files;
}

// ---------- 下載 ----------

/** 下載一個檔案，等到真的存完才結束 */
async function downloadFile(file) {
  const downloadId = await chrome.downloads.download({
    url: file.url,
    filename: file.filename,
    conflictAction: "uniquify", // 檔名重複時自動加上 (1)
    saveAs: false,
  });

  // Chrome 用「事件」通知下載進度，這裡包成 Promise，外面就能用 await 等它
  await new Promise((resolve, reject) => {
    /** 收到下載進度的通知時執行：完成或失敗就結束等待 */
    function handleChange(change) {
      if (change.id !== downloadId || !change.state) return; // 不是這個檔案的通知

      if (change.state.current === "complete") {
        chrome.downloads.onChanged.removeListener(handleChange);
        resolve();
      } else if (change.state.current === "interrupted") {
        chrome.downloads.onChanged.removeListener(handleChange);
        const reason = change.error ? change.error.current : "下載中斷";
        reject(new Error(reason));
      }
    }
    chrome.downloads.onChanged.addListener(handleChange);
  });
}

/** 依序下載多個檔案，並把存好的數量記到 progress */
async function downloadFiles(files, progress) {
  for (const file of files) {
    if (downloads.isCancelled) return;
    await downloadFile(file);
    downloads.finishedKeys.add(file.key);
    progress.fileCount++;
  }
}

/** 下載多則推文的圖片和影片，過程中會更新進度，最後顯示結果 */
export async function downloadTweets(tweets) {
  if (downloads.isRunning) return;
  if (!isExtension || !chrome.downloads) {
    showStatus("dlStatus", "要在擴充功能裡開啟摘要頁才能下載");
    return;
  }

  downloads.isRunning = true;
  downloads.isCancelled = false;
  renderTools(getVisibleTweets()); // 按鈕換成「取消下載」

  const waitingTweets = [...tweets];
  const progress = { tweetCount: 0, fileCount: 0, errors: [] };

  /** 一個「工人」：一直從清單拿下一則推文來下載，直到拿完或被取消 */
  async function work() {
    while (waitingTweets.length > 0 && !downloads.isCancelled) {
      const tweet = waitingTweets.shift(); // 拿出第一則
      try {
        // 先存圖片再查影片，這樣影片查不到時，圖片還是會存到
        await downloadFiles(getImageFiles(tweet), progress);
        const videoFiles = await getVideoFiles(tweet);
        await downloadFiles(videoFiles, progress);
        if (!downloads.isCancelled && hasPendingMedia(tweet)) {
          throw new Error("找不到影片檔案網址");
        }
      } catch (error) {
        progress.errors.push(`${tweet.handle}：${error.message}`);
      }

      progress.tweetCount++;
      if (progress.tweetCount % 5 === 0) render(); // 更新「已下載」標示
      let message = `下載中… ${progress.tweetCount} / ${tweets.length} 則推文，已存 ${progress.fileCount} 個檔案`;
      if (progress.errors.length > 0) message += `，失敗 ${progress.errors.length} 則`;
      showStatus("dlStatus", message);
    }
  }

  // 三個工人同時做，比一個快，也不會快到被 X 擋下來
  await Promise.all([work(), work(), work()]);

  await saveDownloadHistory();
  downloads.isRunning = false;
  showDownloadResult(progress);
  render();
}

/** 下載結束後，顯示存了幾個檔案、有幾則失敗 */
function showDownloadResult(progress) {
  let message = downloads.isCancelled ? "已取消" : "下載完成";
  message += `：存了 ${progress.fileCount} 個檔案到「下載/x-digest」`;
  if (progress.errors.length > 0) {
    const firstErrors = progress.errors.slice(0, 3).join("；"); // 最多列出 3 個原因
    message += `；${progress.errors.length} 則失敗（再按一次會重試）：${firstErrors}`;
  }
  showStatus("dlStatus", message);
}

/** 按下左欄的下載按鈕：下載中就取消，否則先確認再下載 */
export function handleDownloadAllClick() {
  if (downloads.isRunning) {
    downloads.isCancelled = true;
    renderTools(getVisibleTweets());
    return;
  }

  const tweets = getVisibleTweets().filter(hasPendingMedia);
  if (tweets.length === 0) return;

  const question =
    `要下載目前篩選出的 ${tweets.length} 則推文中的 ${getPendingMediaText(tweets)}嗎？\n\n` +
    "會存到「下載資料夾/x-digest」，檔名開頭是作者帳號，下載過的會自動略過。\n" +
    "影片是最高畫質，檔案可能比較大。";
  if (confirm(question)) {
    downloadTweets(tweets);
  }
}
