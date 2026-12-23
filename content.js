// X 河道摘要 — 內容腳本：在 x.com 頁面上自動捲動並擷取推文
(() => {
  if (window.__xDigestLoaded) return;
  window.__xDigestLoaded = true;

  let running = false;
  let collected = new Map(); // key: 推文網址 → 推文資料

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const jitter = (ms) => ms + Math.floor(Math.random() * ms * 0.4);

  // 把圖片網址換成較大尺寸
  function largeImage(src) {
    try {
      const u = new URL(src);
      if (u.hostname.includes("pbs.twimg.com") && u.searchParams.has("name")) {
        u.searchParams.set("name", "large");
      }
      return u.toString();
    } catch {
      return src;
    }
  }

  function textOf(el) {
    if (!el) return "";
    // 保留 emoji（X 用 <img alt="😀"> 呈現）與換行
    let out = "";
    el.childNodes.forEach(function walk(node) {
      if (node.nodeType === Node.TEXT_NODE) out += node.textContent;
      else if (node.nodeName === "IMG") out += node.alt || "";
      else if (node.nodeName === "BR") out += "\n";
      else node.childNodes.forEach(walk);
    });
    return out.trim();
  }

  function parseMetrics(article) {
    const group =
      article.querySelector('[id$="-counts"][aria-label]') ||
      article.querySelector('[role="group"][aria-label]:not([aria-label="影片"])');
    return group ? group.getAttribute("aria-label") : "";
  }

  // 推文 ID（Snowflake）本身就含有發文時間：(id >> 22) + 2010-11-04 的毫秒數
  function timeFromStatusId(url) {
    const m = url.match(/\/status\/(\d+)/);
    if (!m) return "";
    try {
      const ms = Number((BigInt(m[1]) >> 22n) + 1288834974657n);
      return new Date(ms).toISOString();
    } catch {
      return "";
    }
  }

  // X 在 2026 年改版：拿掉了 data-testid 和 <time>，改成 id 結尾為
  // -author / -time / -text / -attachments / -counts / -social 的區塊。
  // 這裡兩種寫法都支援：新版優先，找不到再用舊版選擇器。
  const REPOST_RE = /\s*(已轉發|已轉貼|已轉推|轉發了|轉推了|reposted|retweeted)\s*$/i;

  function mergeReposters(a = [], b = []) {
    const out = [...a];
    b.forEach((r) => {
      const key = r.handle || r.name;
      if (!out.some((x) => (x.handle || x.name) === key)) out.push(r);
    });
    return out;
  }

  const pick = (root, ...selectors) => {
    for (const s of selectors) {
      const el = root.querySelector(s);
      if (el) return el;
    }
    return null;
  };

  function parseTweet(article) {
    const timeEl = article.querySelector("time");
    const link =
      article.querySelector('a[id$="-time"][href*="/status/"]') ||
      timeEl?.closest('a[href*="/status/"]');
    if (!link) return null; // 廣告或特殊卡片沒有時間連結，略過
    const url = new URL(link.getAttribute("href"), location.origin).toString();

    const userBlock = pick(article, '[id$="-author"]', '[data-testid="User-Name"]');
    let name = "";
    let handle = "";
    if (userBlock) {
      const spans = [...userBlock.querySelectorAll("span, div")].map((s) => s.textContent.trim());
      handle = spans.find((s) => /^@\w+$/.test(s)) || "";
      const nameLink = userBlock.querySelector("a");
      name = nameLink ? textOf(nameLink) : spans[0] || "";
    }
    if (!handle) handle = "@" + (url.match(/x\.com\/([^/]+)\/status/)?.[1] || "");
    const avatar =
      pick(article, "[data-post-avatar] img", '[data-testid="Tweet-User-Avatar"] img', 'img[src*="profile_images"]')
        ?.src || "";

    // 主文與引用推文可能各有一段文字，第一段是主文
    const textEls = article.querySelectorAll('[id$="-text"], [data-testid="tweetText"]');
    const text = textOf(textEls[0]);
    const quoteText = textEls.length > 1 ? textOf(textEls[1]) : "";

    const mediaRoot = pick(article, '[id$="-attachments"]') || article;
    const images = [...mediaRoot.querySelectorAll('[data-testid="tweetPhoto"] img, img[src*="pbs.twimg.com/media"]')]
      .map((img) => img.src)
      .filter((s) => s && s.includes("pbs.twimg.com/media"))
      .map(largeImage);

    const videos = [...article.querySelectorAll("video")].map((v) => {
      const src = v.currentSrc || v.src || v.querySelector("source")?.src || "";
      return {
        poster: v.poster || "",
        // blob: 網址離開頁面就失效，只保留可直接播放的 mp4（例如 GIF）
        src: src && !src.startsWith("blob:") ? src : "",
      };
    });

    // 連結預覽卡片：舊版有 card.wrapper；新版就找附件區裡指向外部的連結
    const card = article.querySelector('[data-testid="card.wrapper"]');
    const cardA =
      card?.querySelector("a[href]") ||
      (mediaRoot !== article ? mediaRoot.querySelector('a[href^="http"]:not([href*="x.com"])') : null);
    const cardLink = cardA?.href || "";
    const cardImage = (card || cardA)?.querySelector("img")?.src || "";

    const social = pick(article, '[id$="-social"]', '[data-testid="socialContext"]');
    const context = social ? textOf(social) : "";

    // 轉發者：社群提示列寫著「某某 已轉發」時，記下是誰轉的
    const reposters = [];
    if (social && REPOST_RE.test(context)) {
      const a = social.querySelector('a[href^="/"]') || social.closest('a[href^="/"]');
      const slug = a?.getAttribute("href").split("/")[1] || "";
      const who = context.replace(REPOST_RE, "").trim();
      reposters.push({ name: who || slug, handle: slug ? "@" + slug : "" });
    }

    return {
      url,
      name,
      handle,
      avatar,
      time: timeEl?.getAttribute("datetime") || timeFromStatusId(url),
      text,
      quoteText,
      images: [...new Set(images)],
      videos,
      card: cardLink ? { url: cardLink, image: cardImage } : null,
      context: context === "已釘選" || context === "Pinned" ? "" : context, // 例如「某某 已轉發」
      reposters,
      metrics: parseMetrics(article),
      collectedAt: Date.now(),
    };
  }

  // 這次蒐集的批次編號與來源頁面（例如「/home · 追蹤中」），讓摘要頁能分辨新舊資料
  let session = 0;
  let source = "";
  function currentSource() {
    const tab = document.querySelector('[role="tab"][aria-selected="true"]');
    const label = tab ? textOf(tab).trim() : "";
    return label ? `${location.pathname} · ${label}` : location.pathname;
  }

  // 只收「真的出現在畫面上」的推文：X 會先把畫面上下方還沒捲到的推文放進網頁，
  // 也可能把沒在看的分頁內容藏在網頁裡，這些都不算。
  const MIN_VISIBLE_PX = 60;
  function isOnScreen(article) {
    if (article.checkVisibility && !article.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    const r = article.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return false;
    const visible = Math.min(r.bottom, window.innerHeight) - Math.max(r.top, 0);
    return visible >= Math.min(MIN_VISIBLE_PX, r.height);
  }

  function harvest() {
    let added = 0;
    document.querySelectorAll("article").forEach((article) => {
      if (article.parentElement?.closest("article")) return; // 引用推文內嵌的 article 交給外層處理
      if (!isOnScreen(article)) return;
      const parsed = parseTweet(article);
      if (!parsed) return;
      const t = { ...parsed, session, source };
      const prev = collected.get(t.url);
      if (!prev) {
        collected.set(t.url, t);
        added++;
        return;
      }
      // 同一則貼文又出現：可能是另一位朋友轉發的，把轉發者合併起來
      const reposters = mergeReposters(prev.reposters, t.reposters);
      // 影片海報常常晚一點才載入，遇到資料更完整的版本就覆蓋
      const base =
        t.images.length + t.videos.length > prev.images.length + prev.videos.length
          ? { ...t, collectedAt: prev.collectedAt, context: prev.context || t.context }
          : prev;
      // 以前蒐集過、這次又看到：算進這次的批次
      collected.set(t.url, { ...base, reposters, session, source: prev.session === session ? base.source : source });
    });
    return added;
  }

  async function save(status) {
    await chrome.storage.local.set({
      tweets: [...collected.values()],
      status: { ...status, count: collected.size, updatedAt: Date.now(), page: location.href, session },
    });
  }

  async function run({ maxTweets = 100, delay = 1500, append = true }) {
    if (running) return;
    running = true;
    session = Date.now();
    source = currentSource();
    collected = new Map();
    if (append) {
      const { tweets = [], settings } = await chrome.storage.local.get(["tweets", "settings"]);
      pruneTweets(tweets, settings?.keepDays).forEach((t) => collected.set(t.url, t));
    }
    const startCount = collected.size;
    let stale = 0;
    await save({ state: "running", target: maxTweets, startCount });

    while (running && collected.size - startCount < maxTweets) {
      const added = harvest();
      stale = added === 0 ? stale + 1 : 0;
      await save({ state: "running", target: maxTweets, startCount });
      if (stale >= 8) break; // 連續多次沒有新推文：可能到底或被限流
      window.scrollBy({ top: window.innerHeight * 0.85, behavior: "smooth" });
      await sleep(jitter(delay));
    }
    harvest();
    const reason = !running ? "stopped" : stale >= 8 ? "no-more" : "done";
    running = false;
    await save({ state: reason, target: maxTweets, startCount });
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === "start") {
      run(msg.options || {});
      sendResponse({ ok: true });
    } else if (msg?.type === "stop") {
      running = false;
      sendResponse({ ok: true });
    } else if (msg?.type === "ping") {
      sendResponse({ ok: true, running });
    }
  });
})();
