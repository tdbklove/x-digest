// 蒐集程式：在 x.com 頁面上執行，自動往下捲並把看到的推文記下來
//
// 流程：控制面板按「開始蒐集」→ collectTweets() → 重複「讀取畫面上的推文 → 存檔 → 往下捲」

// 最外面這層 (() => { ... })() 會立刻執行，並讓裡面的變數不會和其他程式撞名
(() => {
  // 這個檔案可能被載入兩次，第二次就直接結束，避免同時有兩個在捲動
  if (window.__xDigestLoaded) return;
  window.__xDigestLoaded = true;

  const MIN_VISIBLE_PIXELS = 60; // 推文至少要露出這麼多才算看到
  const MAX_EMPTY_SCROLLS = 8; // 連續捲幾次都沒有新推文就停止

  let isRunning = false;
  let collectedTweets = new Map(); // 推文網址 → 推文資料；用網址當 key 就不會重複
  let session = 0; // 這次蒐集的編號（用開始時間當編號）
  let source = ""; // 從哪個頁面蒐集的，例如「/home · 追蹤中」

  // ---------- 小工具 ----------

  /** 等待一段時間，用法：await sleep(1000) */
  function sleep(milliseconds) {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
  }

  /**
   * 依序嘗試多個選擇器，回傳第一個找到的元素
   * X 改版後網頁結構不同，所以很多地方要同時準備新版和舊版的選擇器
   */
  function findFirst(parent, selectors) {
    for (const selector of selectors) {
      const element = parent.querySelector(selector);
      if (element !== null) return element;
    }
    return null;
  }

  /** 取出元素裡的文字。不直接用 textContent，是因為 X 的表情符號是圖片，會漏掉 */
  function getText(element) {
    if (!element) return "";

    let text = "";
    for (const node of element.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) {
        text += node.textContent;
      } else if (node.nodeName === "IMG") {
        text += node.alt || ""; // 表情符號寫在圖片的 alt 裡
      } else if (node.nodeName === "BR") {
        text += "\n";
      } else {
        text += getText(node); // 裡面還有別的元素，就用同一個函式繼續往內找
      }
    }
    return text;
  }

  /** 取出元素裡的文字，並去掉頭尾的空白和換行 */
  function getTrimmedText(element) {
    return getText(element).trim();
  }

  // ---------- 讀取一則推文的各個部分 ----------
  // 選擇器說明：[id$="-text"] 是「id 結尾為 -text」的元素（X 新版），
  // [data-testid="..."] 是 X 舊版的寫法

  /**
   * 推文 ID 裡面藏著發文時間：去掉最後 22 個位元，再加上 X 規定的起算時間
   * 數字太大，一般的數字會不準，所以用 BigInt（數字後面加 n）
   */
  function getTimeFromUrl(url) {
    const match = url.match(/\/status\/(\d+)/);
    if (match === null) return "";
    const milliseconds = (BigInt(match[1]) >> 22n) + 1288834974657n;
    return new Date(Number(milliseconds)).toISOString();
  }

  /** 讀取推文的網址；找不到就回傳空字串（通常是廣告） */
  function readTweetUrl(article) {
    let link = article.querySelector('a[id$="-time"][href*="/status/"]');
    if (link === null) {
      const oldTime = article.querySelector("time");
      if (oldTime !== null) {
        link = oldTime.closest('a[href*="/status/"]');
      }
    }
    if (link === null) return "";
    return link.href;
  }

  /** 讀取發文時間。舊版網頁直接寫在 <time> 裡，新版要從推文 ID 算出來 */
  function readTime(article, url) {
    const oldTime = article.querySelector("time");
    if (oldTime !== null && oldTime.getAttribute("datetime")) {
      return oldTime.getAttribute("datetime");
    }
    return getTimeFromUrl(url);
  }

  /** 讀取作者的名字、帳號和頭像，回傳 { name, handle, avatar } */
  function readAuthor(article, url) {
    const author = { name: "", handle: "", avatar: "" };

    const block = findFirst(article, ['[id$="-author"]', '[data-testid="User-Name"]']);
    if (block !== null) {
      const texts = [...block.querySelectorAll("span, div")].map((element) => element.textContent.trim());
      author.handle = texts.find((text) => /^@\w+$/.test(text)) || ""; // 找出像 @NASA 的文字

      const nameLink = block.querySelector("a");
      if (nameLink !== null) {
        author.name = getTrimmedText(nameLink);
      } else {
        author.name = texts[0] || "";
      }
    }

    if (author.handle === "") {
      // 找不到帳號就從網址取：https://x.com/NASA/status/123 用 / 切開，第 4 段是 NASA
      author.handle = `@${url.split("/")[3]}`;
    }

    const avatar = findFirst(article, [
      "[data-post-avatar] img",
      '[data-testid="Tweet-User-Avatar"] img',
      'img[src*="profile_images"]',
    ]);
    if (avatar !== null) {
      author.avatar = avatar.src;
    }
    return author;
  }

  /** 讀取推文裡所有圖片的網址，重複的只留一個 */
  function readImages(attachments) {
    const urls = [];
    for (const image of attachments.querySelectorAll('img[src*="pbs.twimg.com/media"]')) {
      const url = new URL(image.src);
      if (url.searchParams.has("name")) {
        url.searchParams.set("name", "large"); // 換成比較大的尺寸
      }
      if (!urls.includes(url.toString())) {
        urls.push(url.toString());
      }
    }
    return urls;
  }

  /** 讀取推文裡所有影片，每部影片是 { poster, src }，也就是封面和影片網址 */
  function readVideos(article) {
    const videos = [];
    for (const video of article.querySelectorAll("video")) {
      const sourceElement = video.querySelector("source");
      let url = video.currentSrc || video.src;
      if (!url && sourceElement !== null) {
        url = sourceElement.src;
      }
      // blob: 開頭的網址離開頁面就失效，存了也沒用
      if (url.startsWith("blob:")) {
        url = "";
      }
      videos.push({ poster: video.poster, src: url });
    }
    return videos;
  }

  /** 連結預覽卡片（貼網址時出現的那種），沒有就回傳 null */
  function readLinkCard(article, attachments) {
    const oldCard = article.querySelector('[data-testid="card.wrapper"]');
    let link = null;
    if (oldCard !== null) {
      link = oldCard.querySelector("a[href]");
    }
    if (link === null && attachments !== article) {
      link = attachments.querySelector('a[href^="http"]:not([href*="x.com"])'); // 連到 X 以外的連結
    }
    if (link === null) return null;

    const image = (oldCard || link).querySelector("img");
    return { url: link.href, image: image === null ? "" : image.src };
  }

  /** 推文上方的小字，例如「小明 已轉發」 */
  function findContextElement(article) {
    return findFirst(article, ['[id$="-social"]', '[data-testid="socialContext"]']);
  }

  /** 讀取推文上方的小字；「已釘選」不需要顯示，所以回傳空字串 */
  function readContext(article) {
    const text = getTrimmedText(findContextElement(article));
    if (text === "已釘選" || text === "Pinned") return "";
    return text;
  }

  /** 是誰轉發的。回傳陣列，因為之後可能會加上其他也轉發的朋友 */
  function readReposters(article) {
    const context = readContext(article);
    if (!REPOST_PATTERN.test(context)) return [];

    const element = findContextElement(article);
    const link = element.querySelector('a[href^="/"]') || element.closest('a[href^="/"]');
    let account = "";
    if (link !== null) {
      account = link.getAttribute("href").split("/")[1]; // "/ming" 用 / 切開，第 2 段是 ming
    }

    const name = context.replace(REPOST_PATTERN, "").trim();
    return [{ name: name || account, handle: account === "" ? "" : `@${account}` }];
  }

  /** 回覆、轉貼、喜歡的數量 */
  function readMetrics(article) {
    const element = findFirst(article, [
      '[id$="-counts"][aria-label]',
      '[role="group"][aria-label]:not([aria-label="影片"])',
    ]);
    if (element === null) return "";
    return element.getAttribute("aria-label");
  }

  // ---------- 讀取整則推文 ----------

  /** 讀取一整則推文，把上面各個 read 函式的結果組成一份資料；廣告會回傳 null */
  function readTweet(article) {
    const url = readTweetUrl(article);
    if (url === "") return null; // 廣告沒有時間連結，略過

    const author = readAuthor(article, url);
    // 第一段文字是推文本身，第二段是被引用的推文
    const textElements = article.querySelectorAll('[id$="-text"], [data-testid="tweetText"]');
    const attachments = article.querySelector('[id$="-attachments"]') || article;

    return {
      url: url,
      name: author.name,
      handle: author.handle,
      avatar: author.avatar,
      time: readTime(article, url),
      text: getTrimmedText(textElements[0]),
      quoteText: getTrimmedText(textElements[1]),
      images: readImages(attachments),
      videos: readVideos(article),
      card: readLinkCard(article, attachments),
      context: readContext(article),
      reposters: readReposters(article),
      metrics: readMetrics(article),
      collectedAt: Date.now(),
      session: session,
      source: source,
    };
  }

  /** 推文是不是真的出現在畫面上。X 會先載入還沒捲到的推文，那些不能算 */
  function isOnScreen(article) {
    const isVisible = article.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
    if (!isVisible) return false;

    const box = article.getBoundingClientRect(); // 推文在畫面上的位置和大小
    if (box.width === 0 || box.height === 0) return false;

    const visibleTop = Math.max(box.top, 0);
    const visibleBottom = Math.min(box.bottom, window.innerHeight);
    const visibleHeight = visibleBottom - visibleTop;
    return visibleHeight >= Math.min(MIN_VISIBLE_PIXELS, box.height);
  }

  // ---------- 合併重複的推文 ----------

  /** 把兩份轉發者名單合在一起，同一個人只留一次 */
  function mergeReposters(oldList, newList) {
    const merged = [...oldList];
    for (const person of newList) {
      const alreadyExists = merged.some((other) => {
        return (other.handle || other.name) === (person.handle || person.name);
      });
      if (!alreadyExists) merged.push(person);
    }
    return merged;
  }

  /** 計算推文有幾個圖片和影片，用來比較哪一份資料比較完整 */
  function countMedia(tweet) {
    return tweet.images.length + tweet.videos.length;
  }

  /** 同一則推文又出現時，把新舊資料合成一份 */
  function mergeTweets(oldTweet, newTweet) {
    let merged = { ...oldTweet };
    // 圖片和影片有時比較晚載入，新的比較完整就用新的
    if (countMedia(newTweet) > countMedia(oldTweet)) {
      merged = { ...newTweet };
      merged.collectedAt = oldTweet.collectedAt;
      merged.context = oldTweet.context || newTweet.context;
    }
    merged.reposters = mergeReposters(oldTweet.reposters || [], newTweet.reposters);
    merged.session = newTweet.session; // 以前蒐集過、這次又看到，就算進這次
    merged.source = newTweet.source;
    return merged;
  }

  /** 讀取目前畫面上的所有推文，回傳新增了幾則 */
  function readTweetsOnScreen() {
    let newCount = 0;
    for (const article of document.querySelectorAll("article")) {
      // article 裡面的 article 是被引用的推文，跟著外層一起讀就好
      const isInsideAnother = article.parentElement.closest("article") !== null;
      if (isInsideAnother || !isOnScreen(article)) continue;

      const tweet = readTweet(article);
      if (tweet === null) continue;

      const oldTweet = collectedTweets.get(tweet.url);
      if (oldTweet === undefined) {
        collectedTweets.set(tweet.url, tweet);
        newCount++;
      } else {
        collectedTweets.set(tweet.url, mergeTweets(oldTweet, tweet));
      }
    }
    return newCount;
  }

  // ---------- 蒐集流程 ----------

  /** 記錄是從哪個頁面、哪個分頁蒐集的 */
  function getSource() {
    const tab = document.querySelector('[role="tab"][aria-selected="true"]');
    const tabName = getTrimmedText(tab);
    if (tabName === "") return location.pathname;
    return `${location.pathname} · ${tabName}`;
  }

  /** 載入以前蒐集的推文，順便去掉過期的 */
  async function loadSavedTweets() {
    const saved = await chrome.storage.local.get(["tweets", "settings"]);
    const settings = saved.settings || {};
    for (const tweet of pruneTweets(saved.tweets || [], settings.keepDays)) {
      collectedTweets.set(tweet.url, tweet);
    }
  }

  /** 存檔。控制面板和摘要頁會讀取這些資料 */
  async function saveProgress(stateName, target, startCount) {
    await chrome.storage.local.set({
      tweets: [...collectedTweets.values()],
      status: {
        state: stateName, // running 蒐集中、done 完成、stopped 手動停止、no-more 沒有新推文
        target: target,
        startCount: startCount,
        count: collectedTweets.size,
        updatedAt: Date.now(),
        page: location.href,
        session: session,
      },
    });
  }

  /** 蒐集推文的主流程：讀取畫面 → 存檔 → 往下捲 → 等一下，重複到數量夠了、被停止，或捲不出新推文 */
  async function collectTweets(options) {
    if (isRunning) return;
    isRunning = true;
    session = Date.now();
    source = getSource();
    collectedTweets = new Map();
    if (options.append) {
      await loadSavedTweets();
    }

    const startCount = collectedTweets.size; // 開始前就有的數量
    const goal = startCount + options.maxTweets;
    let emptyScrolls = 0; // 連續幾次沒有新推文
    await saveProgress("running", options.maxTweets, startCount);

    while (isRunning && collectedTweets.size < goal && emptyScrolls < MAX_EMPTY_SCROLLS) {
      const newCount = readTweetsOnScreen();
      if (newCount === 0) {
        emptyScrolls++;
      } else {
        emptyScrolls = 0;
      }
      await saveProgress("running", options.maxTweets, startCount);

      if (emptyScrolls < MAX_EMPTY_SCROLLS) {
        // 一次捲 85% 的畫面高度，留一點重疊才不會漏掉
        window.scrollBy({ top: window.innerHeight * 0.85, behavior: "smooth" });
        // 每次多等 0～40% 的時間，不要捲得太規律
        const extraWait = Math.random() * options.delay * 0.4;
        await sleep(options.delay + extraWait);
      }
    }

    readTweetsOnScreen(); // 最後再讀一次停下來的畫面

    let result = "done";
    if (!isRunning) {
      result = "stopped";
    } else if (emptyScrolls >= MAX_EMPTY_SCROLLS) {
      result = "no-more"; // 可能到底了，或被 X 暫時限制
    }
    isRunning = false;
    await saveProgress(result, options.maxTweets, startCount);
  }

  // 接收控制面板傳來的訊息
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type === "start") {
      collectTweets(message.options);
    } else if (message.type === "stop") {
      isRunning = false; // collectTweets 裡的 while 迴圈看到就會停下來
    }
    sendResponse({ ok: true });
  });
})();
