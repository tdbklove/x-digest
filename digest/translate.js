// 翻譯：使用 Chrome 內建的 Translator API，在自己的電腦上翻譯，不會上傳
//
// Map 像一本字典，用 key 查 value；Set 是不會重複的清單。
// 下面的 key 都是推文網址，因為每則推文的網址都不一樣。

import { isExtension, showStatus } from "./helpers.js";
import { getVisibleTweets } from "./filter.js";
import { render } from "./page-view.js";

export const translation = {
  isSupported: "Translator" in window, // Chrome 138 以上的桌面版才有
  isAutoOn: localStorage.getItem("xdigest-autotr") === "1", // 有沒有開啟「翻譯全部」
  isRunning: false, // 是不是正在翻譯全部
  hasFailed: false, // 出錯後先停下來，避免一直重試
  languages: new Map(), // 推文網址 → 語言代碼，例如 "ko"
  results: new Map(), // 推文網址 → { text, quote } 翻好的內容
  shownUrls: new Set(), // 目前正在顯示譯文的推文
  busyUrls: new Set(), // 正在翻譯中的推文
  translators: new Map(), // 語言代碼 → 翻譯器
};

// ---------- 判斷語言 ----------

/** 看文字裡有哪一種字母，猜出語言。\uac00-\ud7af 是韓文字的範圍，其他以此類推 */
function guessLanguage(text) {
  if (/[\uac00-\ud7af]/.test(text)) return "ko"; // 韓文
  if (/[\u3040-\u30ff]/.test(text)) return "ja"; // 日文假名
  if (/[\u4e00-\u9fff]/.test(text)) return "zh"; // 漢字
  if (/[a-z]{3}/i.test(text)) return "en"; // 連續三個英文字母
  return "und"; // und 是 undetermined，代表無法判斷
}

/** 判斷一段文字是什麼語言，回傳語言代碼，例如 "ko" */
async function detectLanguage(text) {
  if (text.trim() === "") return "und";

  // 韓文和日文假名很好認，猜了就準
  const guess = guessLanguage(text);
  if (guess === "ko" || guess === "ja") return guess;

  // 其他語言（例如法文、英文）請 Chrome 幫忙判斷
  if (isExtension && chrome.i18n) {
    try {
      // 先拿掉網址、@帳號和 #標籤，免得影響判斷
      const cleanText = text.replace(/https?:\/\/\S+|[@#]\S+/g, "");
      const result = await chrome.i18n.detectLanguage(cleanText);
      if (result.languages.length > 0 && result.languages[0].language !== "und") {
        // "zh-TW" 用 - 切開後取第一段，得到 "zh"
        return result.languages[0].language.split("-")[0];
      }
    } catch (error) {
      console.warn("Chrome 無法判斷語言，改用猜的", error);
    }
  }
  return guess;
}

/** 判斷所有推文的語言，已經判斷過的會略過 */
export async function detectAllLanguages(tweets) {
  for (const tweet of tweets) {
    if (!translation.languages.has(tweet.url)) {
      const language = await detectLanguage(`${tweet.text}\n${tweet.quoteText}`);
      translation.languages.set(tweet.url, language);
    }
  }
}

/** 這則推文能不能翻譯：Chrome 要支援，而且推文不是中文 */
export function canTranslate(tweet) {
  if (!translation.isSupported) return false;
  const language = translation.languages.get(tweet.url);
  return language !== undefined && language !== "und" && language !== "zh";
}

/** 把語言代碼變成中文名稱，例如 "ko" 變成「韓文」 */
function getLanguageName(code) {
  const names = new Intl.DisplayNames(["zh-Hant"], { type: "language" });
  return names.of(code);
}

// ---------- 準備翻譯器 ----------

/**
 * 問 Chrome 能不能翻譯。它偶爾會一直不回應，所以最多等 15 秒
 * Promise.race 會採用「先完成」的那一個
 */
function checkAvailability(languagePair) {
  const timeLimit = new Promise((resolve, reject) => {
    setTimeout(() => reject(new Error("翻譯功能沒有回應，請確認 Chrome 是 138 以上的桌面版")), 15000);
  });
  return Promise.race([Translator.availability(languagePair), timeLimit]);
}

/** 建立某個語言翻成中文的翻譯器，第一次使用會先下載翻譯模型 */
async function createTranslator(sourceLanguage) {
  const languageName = getLanguageName(sourceLanguage);

  // 優先翻成繁體中文，不支援才改用一般中文
  for (const targetLanguage of ["zh-Hant", "zh"]) {
    const languagePair = { sourceLanguage: sourceLanguage, targetLanguage: targetLanguage };
    const availability = await checkAvailability(languagePair);
    if (availability === "unavailable") {
      continue; // 跳過這個，試下一個
    }
    if (availability !== "available") {
      showStatus("trStatus", `正在下載「${languageName}」翻譯模型…第一次需要等一下`);
    }

    return Translator.create({
      ...languagePair,
      monitor(download) {
        download.addEventListener("downloadprogress", (event) => {
          const percent = Math.round(event.loaded * 100);
          showStatus("trStatus", `正在下載「${languageName}」翻譯模型 ${percent}%`);
        });
      },
    });
  }
  throw new Error(`Chrome 不支援把「${languageName}」翻成中文`);
}

/** 同一種語言只建立一次翻譯器，之後重複使用 */
async function getTranslator(language) {
  if (!translation.translators.has(language)) {
    // 這裡故意不寫 await，先把「建立中」的翻譯器存起來，
    // 這樣同時按好幾則翻譯時，大家會等同一個，不會重複建立
    translation.translators.set(language, createTranslator(language));
  }
  try {
    return await translation.translators.get(language);
  } catch (error) {
    translation.translators.delete(language); // 失敗就刪掉，下次可以重試
    throw error;
  }
}

// ---------- 翻譯推文 ----------

/** 翻譯一則推文和它引用的內容，結果存到 translation.results */
async function translateTweet(tweet) {
  if (translation.results.has(tweet.url)) return; // 已經翻過
  if (translation.busyUrls.has(tweet.url)) return; // 正在翻

  translation.busyUrls.add(tweet.url);
  try {
    const language = translation.languages.get(tweet.url);
    const translator = await getTranslator(language);
    const result = { text: "", quote: "" };
    if (tweet.text) {
      result.text = await translator.translate(tweet.text);
    }
    if (tweet.quoteText) {
      result.quote = await translator.translate(tweet.quoteText);
    }
    translation.results.set(tweet.url, result);
  } finally {
    // finally 裡的程式不管成功或失敗都會執行
    translation.busyUrls.delete(tweet.url);
  }
}

/** 按下某一則推文的「翻譯」或「顯示原文」 */
export async function toggleTweetTranslation(tweet, button) {
  if (translation.shownUrls.has(tweet.url)) {
    translation.shownUrls.delete(tweet.url);
    render();
    return;
  }

  button.textContent = "翻譯中…";
  try {
    await translateTweet(tweet);
    translation.shownUrls.add(tweet.url);
    showStatus("trStatus", "");
  } catch (error) {
    showStatus("trStatus", `翻譯失敗：${error.message}`);
  }
  render();
}

/** 找出目前顯示的推文裡，還沒翻譯的外文推文 */
function getUntranslatedTweets() {
  return getVisibleTweets().filter((tweet) => {
    return canTranslate(tweet) && !translation.shownUrls.has(tweet.url);
  });
}

/** 把目前顯示的外文推文一則一則翻完 */
export async function translateVisibleTweets() {
  if (translation.isRunning || translation.hasFailed) return;
  translation.isRunning = true;

  try {
    let tweets = getUntranslatedTweets();
    while (translation.isAutoOn && tweets.length > 0) {
      let doneCount = 0;
      for (const tweet of tweets) {
        if (!translation.isAutoOn) break; // 翻到一半被關掉
        await translateTweet(tweet);
        translation.shownUrls.add(tweet.url);
        doneCount++;
        showStatus("trStatus", `翻譯中 ${doneCount} / ${tweets.length}`);
        if (doneCount % 5 === 0) render(); // 每翻 5 則更新一次畫面
      }
      render();
      // 翻譯期間可能換了篩選或有新推文，所以再檢查一次
      tweets = getUntranslatedTweets();
    }
    showStatus("trStatus", "");
  } catch (error) {
    translation.hasFailed = true;
    showStatus("trStatus", `翻譯失敗：${error.message}`);
  }
  translation.isRunning = false;
}

/** 開啟或關閉「翻譯全部」，並記住選擇 */
export function toggleAutoTranslation() {
  translation.isAutoOn = !translation.isAutoOn;
  translation.hasFailed = false;
  if (translation.isAutoOn) {
    localStorage.setItem("xdigest-autotr", "1");
  } else {
    localStorage.setItem("xdigest-autotr", "0");
    translation.shownUrls.clear();
    showStatus("trStatus", "");
  }
  render(); // 開啟時，render() 會接著開始翻譯
}
