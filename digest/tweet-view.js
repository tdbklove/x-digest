// 推文的畫面：把推文資料變成 HTML 元素
// 規則：create 開頭的函式都會回傳一個元素；回傳 null 代表這則推文不需要這一塊

import { createElement, createLink, formatRelativeTime, formatDateTime } from "./helpers.js";
import { getReposters, getRepostText } from "./filter.js";
import { translation, canTranslate, toggleTweetTranslation } from "./translate.js";
import { hasMedia, hasPendingMedia, downloadTweets } from "./download.js";

// ---------- 放大圖片或影片 ----------

/** 放大顯示一張圖片或一部影片 */
function openLightbox(url, isVideo) {
  const lightbox = document.querySelector("#lightbox");
  const image = lightbox.querySelector("img");
  const video = lightbox.querySelector("video");

  image.hidden = isVideo;
  video.hidden = !isVideo;
  if (isVideo) {
    video.src = url;
    video.play();
  } else {
    image.src = url;
  }
  lightbox.hidden = false;
}

/** 關閉放大的圖片或影片 */
export function closeLightbox() {
  const lightbox = document.querySelector("#lightbox");
  lightbox.querySelector("video").pause();
  lightbox.hidden = true;
}

// ---------- 推文的各個部分 ----------

/** 把內文裡的網址、@帳號、#標籤變成可以點的連結 */
function createRichText(text) {
  const fragment = document.createDocumentFragment(); // 暫時裝元素的容器

  // 用 | 分成三種：網址、@帳號、#標籤（\p{L} 是任何語言的文字，\p{N} 是數字）
  const pattern = /https?:\/\/[^\s]+|@\w{1,15}|#[\p{L}\p{N}_]+/gu;
  let lastIndex = 0; // 處理到內文的第幾個字

  for (const match of text.matchAll(pattern)) {
    const word = match[0];
    let url;
    if (word.startsWith("@")) {
      url = `https://x.com/${word.slice(1)}`;
    } else if (word.startsWith("#")) {
      url = `https://x.com/hashtag/${encodeURIComponent(word.slice(1))}`;
    } else {
      url = word.replace(/…$/, ""); // 太長的網址，X 會在最後加上 …
    }

    fragment.append(text.slice(lastIndex, match.index)); // 連結前面的一般文字
    fragment.append(createElement("a", { href: url, target: "_blank", rel: "noopener" }, word));
    lastIndex = match.index + word.length;
  }

  fragment.append(text.slice(lastIndex)); // 最後剩下的文字
  return fragment;
}

/** 「小明 已轉發」那一行，2 位以上朋友轉發時會用粉紅色標示 */
function createRepostLine(tweet) {
  const text = getRepostText(tweet);
  if (text === "") return null;

  const reposters = getReposters(tweet);
  const className = reposters.length >= 2 ? "ctx hot" : "ctx";
  const allNames = reposters.map((person) => `${person.name} ${person.handle}`.trim()).join("\n");
  return createElement("div", { class: className, title: allNames }, `↻ ${text}`);
}

/** 滑鼠移到時間上會看到的說明 */
function getTimeTooltip(tweet) {
  const lines = [`發文：${formatDateTime(tweet.time)}`];
  if (tweet.collectedAt) lines.push(`蒐集：${formatDateTime(tweet.collectedAt)}`);
  if (tweet.source) lines.push(`來源：${tweet.source}`);
  return lines.join("\n");
}

/** 建立「翻譯」或「顯示原文」按鈕；不需要翻譯的推文沒有按鈕 */
function createTranslateButton(tweet) {
  if (!canTranslate(tweet)) return null;

  const isShown = translation.shownUrls.has(tweet.url);
  const button = createElement("button", { class: "tr-btn" }, isShown ? "顯示原文" : "翻譯");
  button.addEventListener("click", () => toggleTweetTranslation(tweet, button));
  return button;
}

/** 建立「下載」按鈕，全部下載過就顯示「✓ 已下載」 */
function createDownloadButton(tweet) {
  if (!hasMedia(tweet)) return null;

  let className = "dl-btn";
  let title = "下載這則的圖片與影片";
  let text = "下載";
  if (!hasPendingMedia(tweet)) {
    className = "dl-btn done";
    title = "已下載過";
    text = "✓ 已下載";
  }
  return createElement("button", { class: className, title: title, onclick: () => downloadTweets([tweet]) }, text);
}

/** 打開 X 上的原貼文，方便按讚、收藏或回覆 */
function createOpenLink(tweet) {
  const link = createLink("open-link", tweet.url, "在 X 開啟");
  link.title = "開啟原貼文，可以按讚、收藏或回覆";
  return link;
}

/** 推文最上面那一列：名字、帳號、時間和按鈕 */
function createTweetHeader(tweet, showAuthor) {
  const header = createElement("div", { class: "meta" });

  if (showAuthor) {
    const account = tweet.handle.slice(1); // 去掉開頭的 @
    header.append(createElement("span", { class: "name" }, tweet.name));
    header.append(createLink("handle", `https://x.com/${account}`, tweet.handle));
  }

  const timeLink = createLink("time", tweet.url, `· ${formatRelativeTime(tweet.time)}`);
  timeLink.title = getTimeTooltip(tweet);
  header.append(timeLink);

  header.append(
    createElement(
      "span",
      { class: "tweet-actions" },
      createTranslateButton(tweet),
      createDownloadButton(tweet),
      createOpenLink(tweet)
    )
  );
  return header;
}

/** 建立譯文區塊；還沒翻譯就回傳 null */
function createTranslation(tweet) {
  const result = translation.results.get(tweet.url);
  if (!translation.shownUrls.has(tweet.url) || result === undefined) return null;

  const box = createElement("div", { class: "translation" });
  box.append(createElement("span", { class: "tr-label" }, "譯文"));
  if (result.text) box.append(createElement("p", { class: "text" }, result.text));
  if (result.quote) box.append(createElement("div", { class: "quote" }, result.quote));
  return box;
}

/** 建立一張圖片，點了會放大 */
function createImage(imageUrl) {
  return createElement("img", {
    src: imageUrl,
    loading: "lazy", // 捲到附近才載入，頁面比較快
    alt: "",
    onclick: () => openLightbox(imageUrl, false),
  });
}

/** 建立一部影片：能直接播放就放播放器，不能就放封面和連到 X 的連結 */
function createVideo(tweet, video) {
  const box = createElement("div", { class: "vid" });

  if (video.src) {
    // 有網址的影片（GIF 類）可以直接播放
    const player = createElement("video", { src: video.src, poster: video.poster, preload: "none" });
    player.controls = true;
    player.loop = true;
    player.muted = true;
    box.append(player);
    return box;
  }

  // 其他影片只有封面，點了會到 X 上播放
  if (video.poster) {
    box.append(createElement("img", { src: video.poster, loading: "lazy", alt: "" }));
  }
  box.append(createLink("play", tweet.url, "到 X 上播放"));
  return box;
}

/** 圖片與影片區塊，最多顯示 4 個 */
function createMedia(tweet) {
  if (!hasMedia(tweet)) return null;

  const images = tweet.images.map((imageUrl) => createImage(imageUrl));
  const videos = tweet.videos.map((video) => createVideo(tweet, video));
  const items = [...images, ...videos].slice(0, 4);
  return createElement("div", { class: `media n${items.length}` }, items); // n1～n4 決定排版
}

// ---------- 一則完整的推文 ----------

/**
 * 建立一則完整的推文。
 * showAuthor 是 false 時不顯示頭像和名字（用在「依作者」，因為上面已經有作者了）
 */
function createTweet(tweet, showAuthor) {
  const body = createElement("div");
  body.append(createTweetHeader(tweet, showAuthor));
  if (tweet.text) {
    body.append(createElement("p", { class: "text" }, createRichText(tweet.text)));
  }
  if (tweet.quoteText) {
    body.append(createElement("div", { class: "quote" }, createRichText(tweet.quoteText)));
  }

  const translationBox = createTranslation(tweet);
  if (translationBox !== null) body.append(translationBox);

  const media = createMedia(tweet);
  if (media !== null) body.append(media);

  if (tweet.card) {
    body.append(createLink("card", tweet.card.url, `🔗 ${tweet.card.url}`));
  }
  if (tweet.metrics) {
    body.append(createElement("div", { class: "metrics" }, tweet.metrics));
  }

  let avatar = createElement("span"); // 空的元素，用來保留頭像的位置
  if (showAuthor) {
    avatar = createElement("img", { class: "avatar", src: tweet.avatar || "", alt: "", loading: "lazy" });
  }
  return createElement("article", { class: "tweet" }, createRepostLine(tweet), avatar, body);
}

// ---------- 三種檢視方式 ----------

/** 建立「清單」檢視：推文一則一則往下排 */
export function createListView(tweets) {
  const items = tweets.map((tweet) => createTweet(tweet, true));
  return createElement("div", { class: "list" }, items);
}

/** 建立「依作者」檢視：同一位作者的推文放在一起 */
export function createAuthorView(tweets) {
  // 把推文依帳號分組：帳號 → 這個人的推文
  const groups = new Map();
  for (const tweet of tweets) {
    if (!groups.has(tweet.handle)) {
      groups.set(tweet.handle, []);
    }
    groups.get(tweet.handle).push(tweet);
  }

  // 推文多的作者排前面
  const sortedGroups = [...groups.values()].sort((a, b) => b.length - a.length);

  const list = createElement("div", { class: "list" });
  for (const group of sortedGroups) {
    const author = group[0]; // 同一組作者都一樣，用第一則的資料就好
    const title = createElement(
      "h2",
      {},
      createElement("img", { src: author.avatar || "", alt: "" }),
      author.name,
      createElement("small", {}, `${author.handle} · ${group.length} 則`)
    );
    const items = group.map((tweet) => createTweet(tweet, false));
    list.append(createElement("section", { class: "author-group" }, title, items));
  }
  return list;
}

/** 圖片牆裡每張圖下方的文字：作者名字和推文開頭 */
function createGalleryCaption(tweet) {
  const shortText = (tweet.text || "").slice(0, 80);
  const authorLink = createElement("a", { href: tweet.url, target: "_blank", rel: "noopener" }, tweet.name);
  return createElement("figcaption", {}, authorLink, " ", shortText);
}

/** 建立「圖片牆」檢視：只顯示圖片和影片封面 */
export function createGalleryView(tweets) {
  const gallery = createElement("div", { class: "gallery" });

  for (const tweet of tweets) {
    for (const imageUrl of tweet.images) {
      gallery.append(
        createElement("figure", {}, createImage(imageUrl), createGalleryCaption(tweet), createOpenLink(tweet))
      );
    }

    for (const video of tweet.videos) {
      const poster = createElement("img", { src: video.poster || "", loading: "lazy", alt: "" });
      poster.addEventListener("click", () => {
        if (video.src) {
          openLightbox(video.src, true);
        } else {
          window.open(tweet.url, "_blank");
        }
      });
      const badge = createElement("span", { class: "badge" }, "影片");
      gallery.append(createElement("figure", {}, badge, poster, createGalleryCaption(tweet), createOpenLink(tweet)));
    }
  }

  if (gallery.children.length === 0) {
    return createElement("p", { class: "empty" }, "這個篩選條件下沒有圖片或影片。");
  }
  return gallery;
}
