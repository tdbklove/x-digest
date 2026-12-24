// 示範資料：不是從擴充功能打開摘要頁時（例如用 VS Code 的 Live Server），用來預覽版面

/** 建立一則示範推文，沒有提到的欄位都先留空 */
function createDemoTweet(number, name, handle, minutesAgo, text) {
  return {
    url: `#${number}`,
    name: name,
    handle: handle,
    avatar: "",
    time: new Date(Date.now() - minutesAgo * 60 * 1000).toISOString(),
    text: text,
    quoteText: "",
    images: [],
    videos: [],
    card: null,
    context: "",
    metrics: "",
  };
}

/** 取得所有示範推文，包含一般、轉發、舊格式和外文等不同情況 */
export function getDemoTweets() {
  const basic = createDemoTweet(1, "示範帳號", "@demo", 10, "這是一則示範推文 https://example.com #測試 @someone");
  basic.metrics = "12 則回覆、30 次轉發、200 個喜歡";

  const reposted = createDemoTweet(2, "另一個帳號", "@other", 120, "多行文字\n第二行");
  reposted.quoteText = "被引用的推文內容";
  reposted.videos = [{ poster: "", src: "" }];
  reposted.reposters = [
    { name: "示範帳號", handle: "@demo" },
    { name: "小明", handle: "@ming" },
    { name: "小華", handle: "@hua" },
  ];

  const oldFormat = createDemoTweet(3, "舊資料格式", "@legacy", 5, "沒有 reposters 欄位的舊資料");
  oldFormat.context = "阿傑 已轉發";

  const korean = createDemoTweet(4, "한국 계정", "@kr", 15, "오늘 날씨가 정말 좋네요! 산책하러 가야겠어요.");
  const english = createDemoTweet(5, "English", "@en", 20, "Just finished reading a great book about space exploration.");

  return [basic, reposted, oldFormat, korean, english];
}
