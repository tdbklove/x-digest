// X 河道摘要 — 整理顯示頁
const $ = (s) => document.querySelector(s);
const state = { tweets: [], filter: "all", q: "", view: "list", sort: "new", author: "" };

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

function visible() {
  const q = state.q.trim().toLowerCase();
  let list = state.tweets.filter((t) => {
    if (state.author && t.handle !== state.author) return false;
    if (state.filter === "media" && !t.images.length) return false;
    if (state.filter === "video" && !t.videos.length) return false;
    if (state.filter === "text" && (t.images.length || t.videos.length)) return false;
    if (state.filter === "original" && isRetweet(t)) return false;
    if (state.filter === "circle" && circleCount(t) < 2) return false;
    if (q && !`${t.text} ${t.quoteText} ${t.name} ${t.handle}`.toLowerCase().includes(q)) return false;
    return true;
  });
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
        h("a", { class: "time", href: t.url, target: "_blank", rel: "noopener", title: t.time }, "· " + relTime(t.time))
      ),
      t.text ? h("p", { class: "text" }, richText(t.text)) : null,
      t.quoteText ? h("div", { class: "quote" }, richText(t.quoteText)) : null,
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
        h("figcaption", {}, h("a", { href: t.url, target: "_blank", rel: "noopener" }, t.name), " ", caption)))
    );
    t.videos.forEach((v) =>
      figs.push(h("figure", {},
        h("span", { class: "badge" }, "影片"),
        h("img", {
          src: v.poster || "", loading: "lazy", alt: "",
          onclick: () => (v.src ? openLightbox(v.src, true) : window.open(t.url, "_blank")),
        }),
        h("figcaption", {}, h("a", { href: t.url, target: "_blank", rel: "noopener" }, t.name), " ", caption)))
    );
  });
  if (!figs.length) return h("p", { class: "empty" }, "這個篩選條件下沒有圖片或影片。");
  return h("div", { class: "gallery" }, figs);
}

function renderStats() {
  const all = state.tweets;
  const authors = new Set(all.map((t) => t.handle));
  const imgs = all.reduce((n, t) => n + t.images.length, 0);
  const vids = all.reduce((n, t) => n + t.videos.length, 0);
  const times = all.map((t) => new Date(t.time)).filter((d) => !isNaN(d)).sort((a, b) => a - b);
  const span = times.length ? `　時間範圍 ${times[0].toLocaleString("zh-TW")} ～ ${times.at(-1).toLocaleString("zh-TW")}` : "";
  const s = $("#stats");
  s.replaceChildren(
    h("b", {}, all.length), " 則推文 · ", h("b", {}, authors.size), " 位作者 · ",
    h("b", {}, imgs), " 張圖 · ", h("b", {}, vids), " 部影片 · ",
    h("b", {}, all.filter((t) => circleCount(t) >= 2).length), " 則多位朋友轉發", span
  );

  // 發文最多的作者，點了就只看他
  const counts = {};
  all.forEach((t) => (counts[t.handle] = (counts[t.handle] || 0) + 1));
  // 只列出現 2 次以上的作者，大家都只有 1 則時就不顯示
  const top = Object.entries(counts).filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1]).slice(0, 10);
  const nameOf = (handle) => all.find((t) => t.handle === handle)?.name || handle;
  $("#topAuthors").replaceChildren(
    ...(top.length ? [h("span", {}, "最常出現：")] : []),
    ...top.map(([handle, n]) =>
      h("button", {
        class: state.author === handle ? "on" : "",
        onclick: () => { state.author = state.author === handle ? "" : handle; render(); },
      }, `${nameOf(handle)} (${n})`)
    )
  );
}

function render() {
  renderStats();
  const main = $("#main");
  if (!state.tweets.length) {
    main.replaceChildren(h("p", { class: "empty" }, "還沒有資料。到 x.com 打開河道，點擴充功能圖示按「開始蒐集」。"));
    return;
  }
  const list = visible();
  if (!list.length) {
    main.replaceChildren(h("p", { class: "empty" }, "沒有符合條件的推文。"));
    return;
  }
  const view = state.view === "author" ? renderByAuthor(list) : state.view === "gallery" ? renderGallery(list) : renderList(list);
  main.replaceChildren(view);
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
$("#filters").onclick = (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  state.filter = b.dataset.f;
  document.querySelectorAll("#filters button").forEach((x) => x.classList.toggle("on", x === b));
  render();
};
let qTimer;
$("#q").oninput = (e) => { clearTimeout(qTimer); qTimer = setTimeout(() => { state.q = e.target.value; render(); }, 200); };
$("#view").onchange = (e) => { state.view = e.target.value; render(); };
// 記住排序方式，下次打開摘要頁沿用
state.sort = localStorage.getItem("xdigest-sort") || "new";
$("#sort").value = state.sort;
$("#sort").onchange = (e) => {
  state.sort = e.target.value;
  localStorage.setItem("xdigest-sort", state.sort);
  render();
};

// ---------- 載入資料 ----------
async function load() {
  if (globalThis.chrome?.storage?.local) {
    const { tweets = [] } = await chrome.storage.local.get("tweets");
    state.tweets = tweets;
  } else {
    // 直接用瀏覽器打開檔案（不是當擴充功能）時，用示範資料預覽版面
    const now = Date.now();
    state.tweets = [
      { url: "#1", name: "示範帳號", handle: "@demo", avatar: "", time: new Date(now - 6e5).toISOString(), text: "這是一則示範推文 https://example.com #測試 @someone", quoteText: "", images: [], videos: [], card: null, context: "", metrics: "12 則回覆、30 次轉發、200 個喜歡" },
      { url: "#2", name: "另一個帳號", handle: "@other", avatar: "", time: new Date(now - 7.2e6).toISOString(), text: "多行文字\n第二行", quoteText: "被引用的推文內容", images: [], videos: [{ poster: "", src: "" }], card: null, context: "示範帳號 已轉發", metrics: "",
        reposters: [{ name: "示範帳號", handle: "@demo" }, { name: "小明", handle: "@ming" }, { name: "小華", handle: "@hua" }] },
      { url: "#3", name: "舊資料格式", handle: "@legacy", avatar: "", time: new Date(now - 3e5).toISOString(), text: "沒有 reposters 欄位的舊資料", quoteText: "", images: [], videos: [], card: null, context: "阿傑 已轉發", metrics: "" },
    ];
  }
  render();
}
if (globalThis.chrome?.storage?.onChanged) {
  chrome.storage.onChanged.addListener((c, area) => {
    if (area === "local" && c.tweets) { state.tweets = c.tweets.newValue || []; render(); }
  });
}
load();
