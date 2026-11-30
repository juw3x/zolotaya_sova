const fs = require("fs");
const path = require("path");

const distDir = path.join(__dirname, "..", "dist");
const assetsDir = path.join(__dirname, "..", "assets");
const base = "/zolotaya_sova";

const candidates = [
  "icon.png",
  "images/icon.png",
  "adaptive-icon.png",
  "images/adaptive-icon.png",
  "favicon.png",
  "images/favicon.png",
];

let iconSrc = null;
for (const rel of candidates) {
  const full = path.join(assetsDir, rel);
  if (fs.existsSync(full)) {
    iconSrc = full;
    break;
  }
}

let sizes = "512x512";
if (iconSrc) {
  const dst = path.join(distDir, "icon.png");
  fs.copyFileSync(iconSrc, dst);
  const buf = fs.readFileSync(dst);
  if (buf.length > 24 && buf.toString("ascii", 1, 4) === "PNG") {
    const w = buf.readUInt32BE(16);
    const h = buf.readUInt32BE(20);
    sizes = `${w}x${h}`;
  }
  console.log(`Иконка найдена: ${iconSrc} (${sizes})`);
} else {
  console.error("ОШИБКА: файл icon.png не найден в mobile/assets/");
  process.exit(1);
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
      src: `${base}/icon.png?v=2`,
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

const indexPath = path.join(distDir, "index.html");
let html = fs.readFileSync(indexPath, "utf8");

const pwaTags = `
  <link rel="manifest" href="${base}/manifest.json?v=2" />
  <meta name="theme-color" content="#191816" />
  <meta name="apple-mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
  <meta name="apple-mobile-web-app-title" content="Золотая Сова" />
  <link rel="apple-touch-icon" sizes="${sizes}" href="${base}/icon.png?v=2" />
`;

if (!html.includes("apple-touch-icon")) {
  html = html.replace("</head>", `${pwaTags}</head>`);
  fs.writeFileSync(indexPath, html);
}

console.log("PWA manifest и иконка успешно записаны в dist/");
