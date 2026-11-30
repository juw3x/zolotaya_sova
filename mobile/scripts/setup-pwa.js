const fs = require("fs");
const path = require("path");

const distDir = path.join(__dirname, "..", "dist");
const assetsDir = path.join(__dirname, "..", "assets");
const base = "/zolotaya_sova";

// Копируем иконку, если она есть в assets
const iconCandidates = ["icon.png", "adaptive-icon.png", "favicon.png"];
let hasIcon = false;
for (const file of iconCandidates) {
  const src = path.join(assetsDir, file);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, path.join(distDir, "icon.png"));
    hasIcon = true;
    break;
  }
}

// Создаём Web App Manifest
const manifest = {
  name: "Золотая Сова",
  short_name: "Золотая Сова",
  start_url: `${base}/`,
  scope: `${base}/`,
  display: "standalone",
  orientation: "portrait",
  background_color: "#191816",
  theme_color: "#191816",
  icons: hasIcon
    ? [
        { src: `${base}/icon.png`, sizes: "192x192", type: "image/png" },
        { src: `${base}/icon.png`, sizes: "512x512", type: "image/png" },
      ]
    : [],
};

fs.writeFileSync(
  path.join(distDir, "manifest.json"),
  JSON.stringify(manifest, null, 2)
);

// Вставляем теги для iOS и Android в index.html
const indexPath = path.join(distDir, "index.html");
let html = fs.readFileSync(indexPath, "utf8");

const pwaTags = `
  <link rel="manifest" href="${base}/manifest.json" />
  <meta name="theme-color" content="#191816" />
  <meta name="apple-mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
  <meta name="apple-mobile-web-app-title" content="Золотая Сова" />
  ${hasIcon ? `<link rel="apple-touch-icon" href="${base}/icon.png" />` : ""}
`;

if (!html.includes("manifest.json")) {
  html = html.replace("</head>", `${pwaTags}</head>`);
  fs.writeFileSync(indexPath, html);
}

console.log("PWA manifest и мета-теги добавлены в dist/");
