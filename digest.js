// X 河道摘要 — 整理顯示頁
const $ = (s) => document.querySelector(s);
const NO_FILTER = { scope: "all", type: "all", repost: "all", author: "", q: "" };
const state = { tweets: [], ...NO_FILTER, view: "list", sort: "new", latestSession: 0 };

// ---------- 小工具 ----------
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v);
  }
  for (const c of children.flat()) if (c != null && c !== "") el.append(c);
  return el;
}

function relTime(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  const diff = (Date.now() - d) / 1000;
  if (diff < 60) return "剛剛";
  if (diff < 3600) return `${Math.floor(diff / 60)} 分鐘前`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} 小時前`;
  if (diff < 86400 * 7) return `${Math.floor(diff / 86400)} 天前`;
  return d.toLocaleDateString("zh-TW");
}

// 安全地把網址、@帳號、#標籤變成連結（不用 innerHTML）
function richText(text) {
  const frag = document.createDocumentFragment();
  const re = /(https?:\/\/[^\s]+)|(@\w{1,15})|(#[\p{L}\p{N}_]+)/gu;
  let last = 0;
  for (const m of text.matchAll(re)) {
    frag.append(text.slice(last, m.index));
    const [tok] = m;
    let href;
    if (m[1]) href = tok.replace(/…$/, "");
    else if (m[2]) href = `https://x.com/${tok.slice(1)}`;
    else href = `https://x.com/hashtag/${encodeURIComponent(tok.slice(1))}`;
    frag.append(h("a", { href, target: "_blank", rel: "noopener" }, tok));
    last = m.index + tok.length;
  }
  frag.append(text.slice(last));
  return frag;
}

function openLightbox(src, isVideo) {
  const box = $("#lightbox");
  const img = box.querySelector("img");
  const vid = box.querySelector("video");
  img.hidden = isVideo;
  vid.hidden = !isVideo;
  if (isVideo) { vid.src = src; vid.play(); } else { img.src = src; }
  box.hidden = false;
}
$("#lightbox").onclick = () => {
  const box = $("#lightbox");
  box.querySelector("video").pause();
  box.hidden = true;
};
document.addEventListener("keydown", (e) => e.key === "Escape" && $("#lightbox").onclick());

// ---------- 篩選 ----------
const REPOST_RE = /\s*(已轉發|已轉貼|已轉推|轉發了|轉推了|reposted|retweeted)\s*$/i;

// 在河道上轉發這則的朋友（舊資料沒有 reposters 欄位，就從提示文字推回來）
function repostersOf(t) {
  if (t.reposters?.length) return t.reposters;
  if (REPOST_RE.test(t.context || "")) return [{ name: t.context.replace(REPOST_RE, "").trim(), handle: "" }];
  return [];
}
const circleCount = (t) => repostersOf(t).length;
const isRetweet = (t) => circleCount(t) > 0 || /轉發|轉推|reposted|Retweeted/i.test(t.context || "");

function contextLine(t) {
  const names = repostersOf(t).map((r) => r.name || r.handle);
  if (!names.length) return t.context || "";
  if (names.length <= 2) return `${names.join("、")} 已轉發`;
  return `${names.slice(0, 2).join("、")} 等 ${names.length} 人已轉發`;
}

// 三組篩選、作者和搜尋可以同時使用；override 用來試算「換成這個選項會有幾則」
function matches(t, override = {}) {
  const f = { ...state, ...override };
  const q = f.q.trim().toLowerCase();
  if (f.author && t.handle !== f.author) return false;
  if (f.scope === "latest" && (!f.latestSession || t.session !== f.latestSession)) return false;
  if (f.type === "image" && !t.images.length) return false;
  if (f.type === "video" && !t.videos.length) return false;
  if (f.type === "text" && (t.images.length || t.videos.length)) return false;
  if (f.repost === "original" && isRetweet(t)) return false;
  if (f.repost === "circle" && circleCount(t) < 2) return false;
  return !q || `${t.text} ${t.quoteText} ${t.name} ${t.handle}`.toLowerCase().includes(q);
}
const countWith = (override) => state.tweets.filter((t) => matches(t, override)).length;
const isFiltered = () => Object.keys(NO_FILTER).some((k) => state[k] !== NO_FILTER[k]);

function visible() {
  const list = state.tweets.filter((t) => matches(t));
  const byTime = (a, b) => new Date(b.time) - new Date(a.time);
  if (state.sort === "circle") list.sort((a, b) => circleCount(b) - circleCount(a) || byTime(a, b));
  else list.sort((a, b) => (state.sort === "new" ? 1 : -1) * byTime(a, b));
  return list;
}

// ---------- 畫面 ----------
function renderMedia(t) {
  const items = [
    ...t.images.map((src) => h("img", { src, loading: "lazy", alt: "", onclick: () => openLightbox(src) })),
    ...t.videos.map((v) =>
      v.src
        ? h("div", { class: "vid" }, h("video", { src: v.src, poster: v.poster, controls: true, loop: true, muted: true, preload: "none" }))
        : h("div", { class: "vid" },
            v.poster ? h("img", { src: v.poster, loading: "lazy", alt: "" }) : null,
            h("a", { class: "play", href: t.url, target: "_blank", rel: "noopener" }, "到 X 上播放"))
    ),
  ];
  if (!items.length) return null;
  return h("div", { class: `media n${Math.min(items.length, 4)}` }, items.slice(0, 4));
}

// ---------- 翻譯（Chrome 內建 Translator API，在本機翻譯，不經過伺服器） ----------
const tr = {
  supported: "Translator" in self,
  lang: new Map(), // 推文網址 → 偵測到的語言
  cache: new Map(), // 推文網址 → { text, quote }
  shown: new Set(), // 目前顯示譯文的推文
  busy: new Set(),
  translators: new Map(), // 來源語言 → Promise<Translator>
  target: null,
  auto: localStorage.getItem("xdigest-autotr") === "1",
};
const langName = (code) => {
  try { return new Intl.DisplayNames(["zh-Hant"], { type: "language" }).of(code) || code; } catch { return code; }
};
const isChinese = (lang) => /^zh/i.test(lang || "");

function guessLang(text) {
  if (/[\uac00-\ud7af]/.test(text)) return "ko";
  if (/[\u3040-\u30ff]/.test(text)) return "ja";
  if (/[\u4e00-\u9fff]/.test(text)) return "zh";
  if (/[a-z]{3}/i.test(text)) return "en";
  return "und";
}

async function detectLang(text) {
  if (!text.trim()) return "und";
  // 先用肉眼可辨的文字系統判斷：韓文、日文假名不會誤判
  const guess = guessLang(text);
  if (guess === "ko" || guess === "ja") return guess;
  if (globalThis.chrome?.i18n?.detectLanguage) {
    try {
      const r = await chrome.i18n.detectLanguage(text.replace(/https?:\/\/\S+|[@#]\S+/g, ""));
      const top = r?.languages?.[0]?.language;
      if (top && top !== "und") return top.split("-")[0] === "zh" ? "zh" : top.split("-")[0];
    } catch {}
  }
  return guess;
}

async function detectAll(tweets) {
  await Promise.all(
    tweets.filter((t) => !tr.lang.has(t.url)).map(async (t) => {
      tr.lang.set(t.url, await detectLang(`${t.text}\n${t.quoteText}`));
    })
  );
}

const needsTranslate = (t) => {
  const l = tr.lang.get(t.url);
  return tr.supported && l && l !== "und" && !isChinese(l);
};

// availability() 在某些環境會一直不回應，加上逾時保護
const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), ms))]);

async function getTranslator(source) {
  if (!tr.translators.has(source)) {
    const p = (async () => {
      // 優先翻成繁體中文，不支援時退回 zh
      for (const target of tr.target ? [tr.target] : ["zh-Hant", "zh"]) {
        const a = await withTimeout(Translator.availability({ sourceLanguage: source, targetLanguage: target }), 15000);
        if (a === "unavailable") continue;
        if (a !== "available") setTrStatus(`正在下載「${langName(source)}」翻譯模型…第一次需要等一下`);
        const t = await Translator.create({
          sourceLanguage: source,
          targetLanguage: target,
          monitor(m) {
            m.addEventListener("downloadprogress", (e) =>
              setTrStatus(`正在下載「${langName(source)}」翻譯模型 ${Math.round(e.loaded * 100)}%`));
          },
        });
        tr.target = target;
        return t;
      }
      throw new Error(`Chrome 不支援把「${langName(source)}」翻成中文`);
    })();
    p.catch(() => tr.translators.delete(source)); // 失敗了下次可以重試
    tr.translators.set(source, p);
  }
  return tr.translators.get(source);
}

async function translateTweet(t) {
  if (tr.cache.has(t.url) || tr.busy.has(t.url)) return;
  tr.busy.add(t.url);
  try {
    const translator = await getTranslator(tr.lang.get(t.url));
    const text = t.text ? await translator.translate(t.text) : "";
    const quote = t.quoteText ? await translator.translate(t.quoteText) : "";
    tr.cache.set(t.url, { text, quote });
  } finally {
    tr.busy.delete(t.url);
  }
}

function setTrStatus(msg) {
  const el = $("#trStatus");
  el.textContent = msg || "";
  el.hidden = !msg;
}

function translateErrorText(e) {
  return e?.message === "timeout"
    ? "翻譯功能沒有回應：請確認 Chrome 是 138 以上的桌面版"
    : `翻譯失敗：${e?.message || e}`;
}

function translateButton(t) {
  if (!needsTranslate(t)) return null;
  const shown = tr.shown.has(t.url);
  return h("button", {
    class: "tr-btn",
    onclick: async (e) => {
      if (shown) { tr.shown.delete(t.url); render(); return; }
      e.currentTarget.textContent = "翻譯中…";
      try {
        await translateTweet(t);
        tr.shown.add(t.url);
        setTrStatus("");
      } catch (err) {
        setTrStatus(translateErrorText(err));
      }
      render();
    },
  }, shown ? "顯示原文" : "翻譯");
}

function renderTranslation(t) {
  const c = tr.shown.has(t.url) && tr.cache.get(t.url);
  if (!c) return null;
  return h("div", { class: "translation" },
    h("span", { class: "tr-label" }, "譯文"),
    c.text ? h("p", { class: "text" }, c.text) : null,
    c.quote ? h("div", { class: "quote" }, c.quote) : null
  );
}

// 「全部翻成中文」：依目前畫面上的推文順序逐則翻譯，邊翻邊更新
async function translateVisible() {
  if (tr.running || tr.failed) return;
  tr.running = true;
  try {
    // 換篩選、排序或有新資料時，畫面上可能多出還沒翻的推文，翻完一輪再檢查一次
    for (;;) {
      const list = visible().filter((t) => needsTranslate(t) && !tr.shown.has(t.url));
      if (!tr.auto || !list.length) break;
      let done = 0;
      for (const t of list) {
        if (!tr.auto) break;
        await translateTweet(t);
        tr.shown.add(t.url);
        done++;
        setTrStatus(`翻譯中 ${done} / ${list.length}`);
        if (done % 5 === 0) render();
      }
      render();
    }
    setTrStatus("");
  } catch (err) {
    tr.failed = true; // 出錯就先停下，避免一直重試；重新按開關會再試一次
    setTrStatus(translateErrorText(err));
  } finally {
    tr.running = false;
  }
}

function setAutoTranslate(on) {
  tr.auto = on;
  tr.failed = false;
  localStorage.setItem("xdigest-autotr", on ? "1" : "0");
  if (!on) { tr.shown.clear(); setTrStatus(""); }
  render(); // 開啟時 render 會接著開始翻譯
}

// ---------- 下載原尺寸圖片與影片 ----------
// 圖片：把 pbs.twimg.com 的網址換成 name=orig（原檔）。
// 影片：頁面上是 blob: 串流，改向 X 嵌入推文用的公開 API 查最高畫質 MP4。
// 檔案存到「下載資料夾/x-digest/作者帳號/推文ID_序號.副檔名」，下載過的會記住並略過。
const dl = { done: new Set(), running: false, cancel: false };

async function loadDownloaded() {
  if (!globalThis.chrome?.storage?.local) return;
  const { downloaded = [] } = await chrome.storage.local.get("downloaded");
  dl.done = new Set(downloaded);
}
const saveDownloaded = () =>
  globalThis.chrome?.storage?.local && chrome.storage.local.set({ downloaded: [...dl.done] });

const statusIdOf = (url) => url.match(/\/status\/(\d+)/)?.[1] || "";
const hasMedia = (t) => t.images.length + t.videos.length > 0;
const photoKey = (src) => "photo:" + (src.match(/\/media\/([\w-]+)/)?.[1] || src);
const videoKey = (t, i) => `video:${statusIdOf(t.url)}_${i}`;
const keysOf = (t) => [...t.images.map(photoKey), ...t.videos.map((_, i) => videoKey(t, i))];
const isDownloaded = (t) => hasMedia(t) && keysOf(t).every((k) => dl.done.has(k));
const safeName = (s) => (s || "unknown").replace(/[^\w.-]/g, "_");

async function fetchTweetVideos(id) {
  // 嵌入推文 API 的 token 算法（與官方 react-tweet 相同）
  const token = ((Number(id) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, "");
  const res = await fetch(`https://cdn.syndication.twimg.com/tweet-result?id=${id}&token=${token}&lang=en`);
  if (!res.ok) throw new Error(`查詢影片失敗（HTTP ${res.status}）`);
  const data = await res.json();
  if (!data?.id_str) throw new Error("這則推文無法公開查詢（可能是敏感內容、私人帳號或已刪除）");
  const pick = (details = []) =>
    details
      .filter((m) => m.type === "video" || m.type === "animated_gif")
      .map((m) => (m.video_info?.variants || [])
        .filter((v) => v.content_type === "video/mp4")
        .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))[0]?.url)
      .filter(Boolean);
  const own = pick(data.mediaDetails);
  // 影片如果在被引用的推文裡，本則的 mediaDetails 會是空的
  return own.length ? own : pick(data.quoted_tweet?.mediaDetails);
}

async function jobsOf(t) {
  const id = statusIdOf(t.url);
  const folder = `x-digest/${safeName(t.handle.replace(/^@/, ""))}`;
  const jobs = [];
  let error = null;
  let n = 0;
  t.images.forEach((src) => {
    n++;
    const key = photoKey(src);
    if (dl.done.has(key)) return;
    const u = new URL(src);
    const ext = (u.searchParams.get("format") || "jpg").replace("webp", "jpg");
    u.searchParams.set("name", "orig");
    jobs.push({ key, url: u.toString(), filename: `${folder}/${id}_${n}.${ext}` });
  });
  const pending = t.videos.map((v, i) => ({ v, i })).filter(({ i }) => !dl.done.has(videoKey(t, i)));
  if (pending.length) {
    const direct = pending.every(({ v }) => v.src); // GIF 類影片本來就有 mp4 網址
    // 影片查不到時，圖片照樣下載，再回報錯誤
    try {
      const urls = direct ? t.videos.map((v) => v.src) : await fetchTweetVideos(id);
      pending.forEach(({ v, i }) => {
        const url = urls[i] || v.src;
        if (url) jobs.push({ key: videoKey(t, i), url, filename: `${folder}/${id}_${n + i + 1}.mp4` });
        else error = new Error("找不到影片檔案網址");
      });
    } catch (err) {
      error = err;
    }
  }
  return { jobs, error };
}

// 開始下載並等到完成，才能回報失敗原因
async function downloadAndWait(job) {
  const id = await chrome.downloads.download({ url: job.url, filename: job.filename, conflictAction: "uniquify", saveAs: false });
  return new Promise((resolve, reject) => {
    const onChanged = (d) => {
      if (d.id !== id || !d.state) return;
      if (d.state.current === "complete") { chrome.downloads.onChanged.removeListener(onChanged); resolve(); }
      if (d.state.current === "interrupted") {
        chrome.downloads.onChanged.removeListener(onChanged);
        reject(new Error(d.error?.current || "下載中斷"));
      }
    };
    chrome.downloads.onChanged.addListener(onChanged);
  });
}

function setDlStatus(msg) {
  const el = $("#dlStatus");
  el.textContent = msg || "";
  el.hidden = !msg;
}

async function downloadTweets(tweets) {
  if (dl.running) return;
  if (!globalThis.chrome?.downloads) { setDlStatus("要在擴充功能裡開啟摘要頁才能下載"); return; }
  dl.running = true;
  dl.cancel = false;
  renderTools(visible());
  let files = 0;
  let doneTweets = 0;
  const errors = [];
  const queue = [...tweets];
  const worker = async () => {
    while (queue.length && !dl.cancel) {
      const t = queue.shift();
      try {
        const { jobs, error } = await jobsOf(t);
        for (const job of jobs) {
          if (dl.cancel) break;
          await downloadAndWait(job);
          dl.done.add(job.key);
          files++;
        }
        if (error) throw error;
      } catch (err) {
        errors.push(`${t.handle}：${err.message || err}`);
      }
      doneTweets++;
      if (doneTweets % 5 === 0) render(); // 更新每則的「已下載」標示
      setDlStatus(`下載中… ${doneTweets} / ${tweets.length} 則推文，已存 ${files} 個檔案` + (errors.length ? `，失敗 ${errors.length} 則` : ""));
    }
  };
  await Promise.all([worker(), worker(), worker()]); // 同時 3 個，避免太快被擋
  await saveDownloaded();
  dl.running = false;
  const head = dl.cancel ? "已取消" : "下載完成";
  setDlStatus(`${head}：存了 ${files} 個檔案到「下載/x-digest」` +
    (errors.length ? `；${errors.length} 則失敗（再按一次會重試）：${errors.slice(0, 3).join("；")}` : ""));
  render();
}

function downloadButton(t) {
  if (!hasMedia(t)) return null;
  const done = isDownloaded(t);
  return h("button", {
    class: done ? "dl-btn done" : "dl-btn",
    title: done ? "已下載過" : "下載這則的圖片與影片",
    onclick: () => downloadTweets([t]),
  }, done ? "✓ 已下載" : "下載");
}

const pendingMedia = (list) => ({
  imgs: list.reduce((n, t) => n + t.images.filter((s) => !dl.done.has(photoKey(s))).length, 0),
  vids: list.reduce((n, t) => n + t.videos.filter((_, i) => !dl.done.has(videoKey(t, i))).length, 0),
});
const mediaText = ({ imgs, vids }) =>
  [imgs && `${imgs} 張圖片`, vids && `${vids} 部影片`].filter(Boolean).join("、");

$("#dlAll").onclick = () => {
  if (dl.running) { dl.cancel = true; renderTools(visible()); return; }
  const list = visible().filter((t) => hasMedia(t) && !isDownloaded(t));
  if (!list.length) return;
  if (!confirm(`要下載目前篩選出的 ${list.length} 則推文中的 ${mediaText(pendingMedia(list))}嗎？\n\n會存到「下載資料夾/x-digest/作者帳號/」，下載過的會自動略過。\n影片是最高畫質，檔案可能比較大。`)) return;
  downloadTweets(list);
};

// 滑鼠移到時間上：顯示發文時間、何時從哪個頁面蒐集的
function tweetTooltip(t) {
  const lines = [`發文：${new Date(t.time).toLocaleString("zh-TW")}`];
  if (t.collectedAt) lines.push(`蒐集：${new Date(t.collectedAt).toLocaleString("zh-TW")}`);
  if (t.source) lines.push(`來源：${t.source}`);
  return lines.join("\n");
}

// 到 X 上的原貼文，方便按讚、收藏或回覆（轉發的貼文也是連到原文）
const openLink = (t) =>
  h("a", { class: "open-link", href: t.url, target: "_blank", rel: "noopener", title: "開啟原貼文，可以按讚、收藏或回覆" }, "在 X 開啟");

function renderTweet(t, { compact = false } = {}) {
  return h("article", { class: "tweet" },
    contextLine(t)
      ? h("div", {
          class: circleCount(t) >= 2 ? "ctx hot" : "ctx",
          title: repostersOf(t).map((r) => `${r.name} ${r.handle}`.trim()).join("\n"),
        }, "↻ " + contextLine(t))
      : null,
    compact ? h("span") : h("img", { class: "avatar", src: t.avatar || "", alt: "", loading: "lazy" }),
    h("div", {},
      h("div", { class: "meta" },
        compact ? null : h("span", { class: "name" }, t.name),
        compact ? null : h("a", { class: "handle", href: `https://x.com/${t.handle.slice(1)}`, target: "_blank" }, t.handle),
        h("a", { class: "time", href: t.url, target: "_blank", rel: "noopener", title: tweetTooltip(t) }, "· " + relTime(t.time)),
        h("span", { class: "tweet-actions" }, translateButton(t), downloadButton(t), openLink(t))
      ),
      t.text ? h("p", { class: "text" }, richText(t.text)) : null,
      t.quoteText ? h("div", { class: "quote" }, richText(t.quoteText)) : null,
      renderTranslation(t),
      renderMedia(t),
      t.card ? h("a", { class: "card", href: t.card.url, target: "_blank", rel: "noopener" }, "🔗 " + t.card.url) : null,
      t.metrics ? h("div", { class: "metrics" }, t.metrics) : null
    )
  );
}

function renderList(list) {
  return h("div", { class: "list" }, list.map((t) => renderTweet(t)));
}

function renderByAuthor(list) {
  const groups = new Map();
  list.forEach((t) => {
    if (!groups.has(t.handle)) groups.set(t.handle, []);
    groups.get(t.handle).push(t);
  });
  const sorted = [...groups.values()].sort((a, b) => b.length - a.length);
  return h("div", { class: "list" }, sorted.map((g) =>
    h("section", { class: "author-group" },
      h("h2", {}, h("img", { src: g[0].avatar || "", alt: "" }), g[0].name, h("small", {}, `${g[0].handle} · ${g.length} 則`)),
      g.map((t) => renderTweet(t, { compact: true }))
    )
  ));
}

function renderGallery(list) {
  const figs = [];
  list.forEach((t) => {
    const caption = (t.text || "").slice(0, 80);
    t.images.forEach((src) =>
      figs.push(h("figure", {},
        h("img", { src, loading: "lazy", alt: "", onclick: () => openLightbox(src) }),
        h("figcaption", {}, h("a", { href: t.url, target: "_blank", rel: "noopener" }, t.name), " ", caption), openLink(t)))
    );
    t.videos.forEach((v) =>
      figs.push(h("figure", {},
        h("span", { class: "badge" }, "影片"),
        h("img", {
          src: v.poster || "", loading: "lazy", alt: "",
          onclick: () => (v.src ? openLightbox(v.src, true) : window.open(t.url, "_blank")),
        }),
        h("figcaption", {}, h("a", { href: t.url, target: "_blank", rel: "noopener" }, t.name), " ", caption), openLink(t)))
    );
  });
  if (!figs.length) return h("p", { class: "empty" }, "這個篩選條件下沒有圖片或影片。");
  return h("div", { class: "gallery" }, figs);
}

const setText = (el, text) => { if (el.textContent !== text) el.textContent = text; };

// 左欄：統計、篩選選項與各選項的則數
function renderPanel() {
  const all = state.tweets;
  const authors = new Map();
  all.forEach((t) => {
    const a = authors.get(t.handle) || { name: t.name || t.handle, n: 0 };
    a.n++;
    authors.set(t.handle, a);
  });
  if (state.author && !authors.has(state.author)) state.author = "";
  const times = all.map((t) => new Date(t.time)).filter((d) => !isNaN(d)).sort((a, b) => a - b);
  const day = (d) => d.toLocaleDateString("zh-TW");
  setText($("#stats"), all.length
    ? `共 ${all.length} 則，${authors.size} 位作者` + (times.length ? `，發文時間 ${day(times[0])} 到 ${day(times.at(-1))}` : "")
    : "還沒有推文");

  document.querySelectorAll("[data-group]").forEach((b) => {
    const { group, value } = b.dataset;
    b.setAttribute("aria-pressed", String(state[group] === value));
    let n = b.querySelector(".n");
    if (!n) b.append((n = h("span", { class: "n" })));
    setText(n, String(countWith({ [group]: value })));
  });
  $("#clearFilters").hidden = !isFiltered();

  // 名單有變才重建，免得選單打開到一半被關掉
  const sel = $("#author");
  const options = [["", "所有作者"], ...[...authors].sort((a, b) => b[1].n - a[1].n).map(([k, a]) => [k, `${a.name}（${a.n}）`])];
  const signature = JSON.stringify(options);
  if (sel.dataset.signature !== signature) {
    sel.replaceChildren(...options.map(([value, label]) => h("option", { value }, label)));
    sel.dataset.signature = signature;
  }
  sel.value = state.author;
}

// 左欄下半：按鈕直接寫出會處理多少東西，都只針對目前顯示的推文
function renderTools(list) {
  const trBtn = $("#autoTr");
  const foreign = list.filter(needsTranslate).length;
  trBtn.setAttribute("aria-pressed", String(tr.supported && tr.auto));
  trBtn.disabled = !tr.supported || (!tr.auto && !foreign);
  setText(trBtn, tr.auto && tr.supported ? "關閉翻譯，顯示原文" : foreign ? `翻譯 ${foreign} 則外文推文` : "沒有外文推文可翻譯");
  if (!tr.supported) {
    setText(trBtn, "無法翻譯");
    setText($("#trHint"), "需要 Chrome 138 以上的桌面版");
  }

  const dlBtn = $("#dlAll");
  const media = mediaText(pendingMedia(list));
  dlBtn.disabled = dl.running ? dl.cancel : !media;
  setText(dlBtn, dl.running ? (dl.cancel ? "取消中…" : "取消下載")
    : media ? `下載 ${media}` : list.some(hasMedia) ? "圖片與影片都下載過了" : "沒有圖片或影片可下載");

  $("#exportMd").disabled = $("#exportJson").disabled = !list.length;
}

function renderToolbar(list) {
  setText($("#resultCount"), isFiltered() ? `顯示 ${list.length} 則，共 ${state.tweets.length} 則` : `顯示全部 ${list.length} 則`);
  document.querySelectorAll("[data-view]").forEach((b) => b.setAttribute("aria-pressed", String(state.view === b.dataset.view)));
}

function render() {
  renderPanel();
  const list = visible();
  renderTools(list);
  renderToolbar(list);
  const main = $("#main");
  if (!state.tweets.length) {
    main.replaceChildren(h("p", { class: "empty" }, "還沒有推文。到 x.com 打開河道，點擴充功能圖示，再按「開始蒐集」。"));
    return;
  }
  if (!list.length) {
    main.replaceChildren(h("div", { class: "empty" },
      h("p", {}, "沒有符合篩選條件的推文。"),
      h("button", { class: "link", onclick: clearFilters }, "清除篩選")));
    return;
  }
  const view = state.view === "author" ? renderByAuthor(list) : state.view === "gallery" ? renderGallery(list) : renderList(list);
  main.replaceChildren(view);
  if (tr.auto && tr.supported) translateVisible();
}

// ---------- 匯出 ----------
function download(name, content, type) {
  const a = h("a", { href: URL.createObjectURL(new Blob([content], { type })), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");

$("#exportJson").onclick = () => download(`x-digest-${stamp()}.json`, JSON.stringify(visible(), null, 2), "application/json");
$("#exportMd").onclick = () => {
  const md = visible().map((t) => {
    const lines = [`### ${t.name} (${t.handle}) — ${new Date(t.time).toLocaleString("zh-TW")}`];
    if (contextLine(t)) lines.push(`> ↻ ${contextLine(t)}`);
    if (t.text) lines.push("", t.text);
    if (t.quoteText) lines.push("", t.quoteText.split("\n").map((l) => "> " + l).join("\n"));
    t.images.forEach((src) => lines.push("", `![](${src})`));
    t.videos.forEach((v) => lines.push("", `[影片](${v.src || t.url})`));
    lines.push("", `[原文](${t.url})`, "", "---");
    return lines.join("\n");
  }).join("\n\n");
  download(`x-digest-${stamp()}.md`, `# X 河道摘要\n\n${md}\n`, "text/markdown");
};

// ---------- 控制項 ----------
// 換條件後回到最上面，從第一則開始看
function applyAndScrollTop(change) {
  Object.assign(state, change);
  render();
  window.scrollTo(0, 0);
}
let qTimer;
function clearFilters() {
  clearTimeout(qTimer);
  $("#q").value = "";
  applyAndScrollTop(NO_FILTER);
}
document.querySelectorAll("[data-group]").forEach((b) => {
  b.onclick = () => applyAndScrollTop({ [b.dataset.group]: b.dataset.value });
});
document.querySelectorAll("[data-view]").forEach((b) => {
  b.onclick = () => applyAndScrollTop({ view: b.dataset.view });
});
$("#author").onchange = (e) => applyAndScrollTop({ author: e.target.value });
$("#q").oninput = (e) => {
  clearTimeout(qTimer);
  qTimer = setTimeout(() => applyAndScrollTop({ q: e.target.value }), 200);
};
$("#clearFilters").onclick = clearFilters;
$("#autoTr").onclick = () => setAutoTranslate(!tr.auto);

// 視窗較窄時，左欄收起來，用按鈕展開
$("#togglePanel").onclick = () => {
  const open = $("#panel").classList.toggle("open");
  $("#togglePanel").setAttribute("aria-expanded", String(open));
  setText($("#togglePanel"), open ? "收起篩選與工具" : "篩選與工具");
  if (open) window.scrollTo(0, 0);
};
// 「依作者」的作者名稱要貼在工具列下方，工具列高度會隨狀態訊息改變
new ResizeObserver(() =>
  document.documentElement.style.setProperty("--toolbar-h", `${$("#toolbar").offsetHeight}px`)
).observe($("#toolbar"));

// 記住排序方式，下次打開摘要頁沿用
state.sort = localStorage.getItem("xdigest-sort") || "new";
$("#sort").value = state.sort;
$("#sort").onchange = (e) => {
  state.sort = e.target.value;
  localStorage.setItem("xdigest-sort", state.sort);
  render();
  window.scrollTo(0, 0);
};

// ---------- 載入資料 ----------
// 打開摘要頁時清掉過期推文；正在蒐集時先不動，免得和內容腳本互相覆蓋
async function pruneStored({ tweets = [], status, settings }) {
  const collecting = status?.state === "running" && Date.now() - (status.updatedAt || 0) < 30000;
  if (collecting) return tweets;
  const kept = pruneTweets(tweets, settings?.keepDays);
  if (kept.length !== tweets.length) await chrome.storage.local.set({ tweets: kept });
  return kept;
}

async function load() {
  if (globalThis.chrome?.storage?.local) {
    const stored = await chrome.storage.local.get(["tweets", "status", "settings"]);
    state.latestSession = stored.status?.session || 0;
    state.tweets = await pruneStored(stored);
  } else {
    // 直接用瀏覽器打開檔案（不是當擴充功能）時，用示範資料預覽版面
    const now = Date.now();
    state.tweets = [
      { url: "#1", name: "示範帳號", handle: "@demo", avatar: "", time: new Date(now - 6e5).toISOString(), text: "這是一則示範推文 https://example.com #測試 @someone", quoteText: "", images: [], videos: [], card: null, context: "", metrics: "12 則回覆、30 次轉發、200 個喜歡" },
      { url: "#2", name: "另一個帳號", handle: "@other", avatar: "", time: new Date(now - 7.2e6).toISOString(), text: "多行文字\n第二行", quoteText: "被引用的推文內容", images: [], videos: [{ poster: "", src: "" }], card: null, context: "示範帳號 已轉發", metrics: "",
        reposters: [{ name: "示範帳號", handle: "@demo" }, { name: "小明", handle: "@ming" }, { name: "小華", handle: "@hua" }] },
      { url: "#3", name: "舊資料格式", handle: "@legacy", avatar: "", time: new Date(now - 3e5).toISOString(), text: "沒有 reposters 欄位的舊資料", quoteText: "", images: [], videos: [], card: null, context: "阿傑 已轉發", metrics: "" },
      { url: "#4", name: "한국 계정", handle: "@kr", avatar: "", time: new Date(now - 9e5).toISOString(), text: "오늘 날씨가 정말 좋네요! 산책하러 가야겠어요.", quoteText: "", images: [], videos: [], card: null, context: "", metrics: "" },
      { url: "#5", name: "English", handle: "@en", avatar: "", time: new Date(now - 1.2e6).toISOString(), text: "Just finished reading a great book about space exploration.", quoteText: "", images: [], videos: [], card: null, context: "", metrics: "" },
    ];
  }
  await detectAll(state.tweets);
  await loadDownloaded();
  render();
}
if (globalThis.chrome?.storage?.onChanged) {
  chrome.storage.onChanged.addListener((c, area) => {
    if (area === "local" && c.status) state.latestSession = c.status.newValue?.session || 0;
    if (area === "local" && c.tweets) {
      state.tweets = c.tweets.newValue || [];
      detectAll(state.tweets).then(render);
    }
  });
}
load();
