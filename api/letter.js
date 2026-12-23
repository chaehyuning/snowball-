const fs = require("fs");
const path = require("path");
const { pipeline, readLetter, isId } = require("./_store.js");

const PLACES_EN = {
  fuji: "Mount Fuji",
  namsan: "N Seoul Tower",
  quebec: "Château Frontenac",
  sydney: "Sydney Opera House",
  rovaniemi: "Santa Claus Village",
  beijing: "Forbidden City",
  giza: "Pyramids of Giza",
  paris: "Eiffel Tower",
  istanbul: "Blue Mosque",
  barcelona: "Sagrada Família",
  uyuni: "Salar de Uyuni",
  ximending: "Ximending",
  hongkong: "Ximending",
};

const PLACES = {
  fuji: "후지산",
  namsan: "N서울타워",
  quebec: "샤토 프롱트낙",
  sydney: "시드니 오페라하우스",
  rovaniemi: "산타클로스 마을",
  beijing: "자금성",
  giza: "기자 피라미드",
  paris: "에펠탑",
  istanbul: "블루 모스크",
  barcelona: "사그라다 파밀리아",
  uyuni: "우유니 소금사막",
  ximending: "시먼딩 거리",
  hongkong: "시먼딩 거리",
};
const SCENE = {
  fuji: "japan", namsan: "korea", quebec: "canada", sydney: "australia", rovaniemi: "finland", beijing: "china",
  giza: "egypt", paris: "france", istanbul: "turkey", barcelona: "spain", uyuni: "bolivia", ximending: "taiwan", hongkong: "taiwan",
};

const PROD = "https://weatherball.vercel.app";
const SECURITY = {
  "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self' https://api.open-meteo.com; media-src 'self' data: blob:; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; upgrade-insecure-requests",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=(), accelerometer=(self), gyroscope=(self)",
  "Strict-Transport-Security": "max-age=63072000; includeSubDomains",
  "Cross-Origin-Opener-Policy": "same-origin",
};

const originOf = (host) => {
  const h = String(host || "").toLowerCase();
  return /^(weatherball|haehyun1)\.vercel\.app$/.test(h) ? `https://${h}` : PROD;
};

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

let page = null;
module.exports = async (req, res) => {
  for (const [k, v] of Object.entries(SECURITY)) res.setHeader(k, v);
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.statusCode = 405;
    res.setHeader("Allow", "GET, HEAD");
    return res.end();
  }
  const origin = originOf(req.headers.host);
  const url = new URL(req.url, origin);
  let q = url.searchParams;
  const short = q.has("l");
  let stored = "";
  if (short) {
    const id = q.get("l");
    try {
      stored = (isId(id) && (await pipeline([["GET", `letter:${id}`]]))[0]) || "missing";
    } catch {
      stored = "down";
    }
    if (stored !== "missing" && stored !== "down") {
      const lang = q.get("lang");
      q = new URLSearchParams(stored);
      if (lang) q.set("lang", lang);
    }
  }
  try {
    page ??= fs.readFileSync(path.join(process.cwd(), "index.html"), "utf8");
  } catch {
    res.statusCode = 302;
    res.setHeader("Location", "/index.html");
    return res.end();
  }
  const code = q.get("letter");
  const slug = (q.get("landmark") || "").toLowerCase();
  const en = q.get("lang") === "en";
  const place = (en ? PLACES_EN : PLACES)[slug];
  const image = SCENE[slug] ? `${origin}/og/${slug === "hongkong" ? "ximending" : slug}.jpg` : `${origin}/og/${slug ? "namsan" : "paris"}.jpg`;
  let html = page;
  if (en)
    html = html
      .replace('<html lang="ko">', '<html lang="en">')
      .replace(/(<meta name="description" content=")[^"]*(")/, (_, a, b) => a + "Shake world landmark snow globes and send them as letters." + b);
  if (code) {
    const letter = readLetter(code) || {};
    const from = letter.from || "";
    const to = letter.to || "";
    const title = en
      ? `${from ? `${from} sent you` : "You got"} ${place && /^([AEIOUÉ]|N )/.test(place) ? "an" : "a"} ${place ? `${place} ` : ""}snowball letter`
      : `${from ? `${from}님이 보낸 ` : ""}${place ? `${place} ` : ""}스노우볼 편지가 도착했어요`;
    const desc = en ? `${to ? `To ${to} · ` : ""}Peel the wax seal to open your letter` : `${to ? `To. ${to} · ` : ""}봉투의 밀랍 도장을 떼고 편지를 열어 보세요`;
    html = html
      .replace(/<title>[^<]*<\/title>/, () => `<title>${esc(title)}</title>`)
      .replace(/(<meta property="og:title" content=")[^"]*(")/, (_, a, b) => a + esc(title) + b)
      .replace(/(<meta property="og:description" content=")[^"]*(")/, (_, a, b) => a + esc(desc) + b);
  } else if (place) {
    const title = en ? `${place} snowball — Snowball` : `${place} 스노우볼 — Snowball`;
    if (en) html = html.replace(/(<meta property="og:description" content=")[^"]*(")/, (_, a, b) => a + "Shake a world landmark snow globe and send it as a letter." + b);
    html = html
      .replace(/<title>[^<]*<\/title>/, () => `<title>${esc(`Snowball · ${place}`)}</title>`)
      .replace(/(<meta property="og:title" content=")[^"]*(")/, (_, a, b) => a + esc(title) + b);
  }
  html = html
    .replace(/(<meta property="og:image" content=")[^"]*(")/, (_, a, b) => a + esc(image) + b)
    .replace(
      "</head>",
      () =>
        `    <meta property="og:url" content="${esc(origin + url.pathname + url.search)}" />\n` +
        `    <meta property="og:image:width" content="1200" />\n    <meta property="og:image:height" content="630" />\n` +
        `    <meta name="twitter:card" content="summary_large_image" />\n  </head>`,
    );
  if (short) html = html.replace("</head>", () => `    <meta name="letter-query" content="${esc(stored)}" />\n  </head>`);
  res.statusCode = 200;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", short ? "private, no-store" : "public, max-age=0, s-maxage=300");
  res.end(html);
};
