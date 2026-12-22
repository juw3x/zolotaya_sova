const fs = require("fs");
const path = require("path");

const distDir = path.join(__dirname, "..", "dist");
const assetsDir = path.join(__dirname, "..", "assets");
const base = "/zolotaya_sova";

const candidates = [
  "images/icon.png",
  "icon.png",
  "images/adaptive-icon.png",
  "adaptive-icon.png",
];

let iconSrc = null;
for (const rel of candidates) {
  const full = path.join(assetsDir, rel);
  if (fs.existsSync(full)) {
    iconSrc = full;
    break;
  }
}

if (!iconSrc) {
  console.error("ОШИБКА: icon.png не найден");
  process.exit(1);
}

const indexPath = path.join(distDir, "index.html");
if (!fs.existsSync(indexPath)) {
  console.error(`ОШИБКА: ${indexPath} не найден`);
  process.exit(1);
}

// Копируем иконку под обоими именами (для Android/manifest и для iOS Safari)
fs.copyFileSync(iconSrc, path.join(distDir, "icon.png"));
fs.copyFileSync(iconSrc, path.join(distDir, "apple-touch-icon.png"));

const buf = fs.readFileSync(iconSrc);
let sizes = "512x512";
if (buf.length > 24 && buf.toString("ascii", 1, 4) === "PNG") {
  sizes = `${buf.readUInt32BE(16)}x${buf.readUInt32BE(20)}`;
}

const manifest = {
  name: "Золотая Сова",
  short_name: "Золотая Сова",
  start_url: `${base}/`,
  scope: `${base}/`,
  display: "standalone",
  orientation: "portrait",
  background_color: "#191816",
  theme_color: "#191816",
  icons: [
    {
      src: `${base}/icon.png?v=4`,
      sizes,
      type: "image/png",
      purpose: "any maskable",
    },
  ],
};

fs.writeFileSync(
  path.join(distDir, "manifest.json"),
  JSON.stringify(manifest, null, 2)
);

let html = fs.readFileSync(indexPath, "utf8");

// Идемпотентно удаляем ранее вставленные PWA-теги перед повторной записью
const stripPatterns = [
  /<link[^>]*rel=["']manifest["'][^>]*>\s*/gi,
  /<link[^>]*rel=["']apple-touch-icon["'][^>]*>\s*/gi,
  /<meta[^>]*name=["']theme-color["'][^>]*>\s*/gi,
  /<meta[^>]*name=["']apple-mobile-web-app-capable["'][^>]*>\s*/gi,
  /<meta[^>]*name=["']apple-mobile-web-app-status-bar-style["'][^>]*>\s*/gi,
  /<meta[^>]*name=["']apple-mobile-web-app-title["'][^>]*>\s*/gi,
];
for (const pattern of stripPatterns) {
  html = html.replace(pattern, "");
}

const headCloseRe = /<\/head>/i;
if (!headCloseRe.test(html)) {
  console.error("ОШИБКА: тег </head> не найден в dist/index.html");
  process.exit(1);
}

const pwaTags = `
  <link rel="manifest" href="${base}/manifest.json?v=4" />
  <meta name="theme-color" content="#191816" />
  <meta name="apple-mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
  <meta name="apple-mobile-web-app-title" content="Золотая Сова" />
  <link rel="apple-touch-icon" href="${base}/apple-touch-icon.png?v=4" />
`;

html = html.replace(headCloseRe, `${pwaTags}</head>`);
fs.writeFileSync(indexPath, html);
console.log(`PWA готов, иконка: ${iconSrc} (${sizes})`);
