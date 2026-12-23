import { tr, EN } from "./i18n.mjs";

const ORIGINS = {
  japan: ["JP", 35.36, 138.73],
  korea: ["KR", 37.551, 126.988],
  canada: ["CA", 46.812, -71.205],
  australia: ["AU", -33.857, 151.215],
  finland: ["FI", 66.543, 25.847],
  china: ["CN", 39.916, 116.397],
  egypt: ["EG", 29.979, 31.134],
  france: ["FR", 48.858, 2.294],
  turkey: ["TR", 41.005, 28.977],
  spain: ["ES", 41.404, 2.174],
  bolivia: ["BO", -20.46, -66.825],
  taiwan: ["TW", 25.042, 121.508],
};

const COUNTRIES = {
  KR: ["한국", "South Korea", 37.5665, 126.978],
  JP: ["일본", "Japan", 35.6762, 139.6503],
  CN: ["중국", "China", 39.9042, 116.4074],
  TW: ["대만", "Taiwan", 25.033, 121.5654],
  HK: ["홍콩", "Hong Kong", 22.3193, 114.1694],
  SG: ["싱가포르", "Singapore", 1.2903, 103.852],
  TH: ["태국", "Thailand", 13.7563, 100.5018],
  VN: ["베트남", "Vietnam", 21.0285, 105.8542],
  PH: ["필리핀", "Philippines", 14.5995, 120.9842],
  ID: ["인도네시아", "Indonesia", -6.2088, 106.8456],
  MY: ["말레이시아", "Malaysia", 3.139, 101.6869],
  IN: ["인도", "India", 28.6139, 77.209],
  AE: ["아랍에미리트", "United Arab Emirates", 25.2048, 55.2708],
  TR: ["튀르키예", "Türkiye", 41.0082, 28.9784],
  EG: ["이집트", "Egypt", 30.0444, 31.2357],
  ZA: ["남아프리카공화국", "South Africa", -26.2041, 28.0473],
  KE: ["케냐", "Kenya", -1.2921, 36.8219],
  GB: ["영국", "United Kingdom", 51.5074, -0.1278],
  FR: ["프랑스", "France", 48.8566, 2.3522],
  DE: ["독일", "Germany", 52.52, 13.405],
  NL: ["네덜란드", "Netherlands", 52.3676, 4.9041],
  ES: ["스페인", "Spain", 40.4168, -3.7038],
  IT: ["이탈리아", "Italy", 41.9028, 12.4964],
  CH: ["스위스", "Switzerland", 47.3769, 8.5417],
  FI: ["핀란드", "Finland", 60.1699, 24.9384],
  SE: ["스웨덴", "Sweden", 59.3293, 18.0686],
  NO: ["노르웨이", "Norway", 59.9139, 10.7522],
  DK: ["덴마크", "Denmark", 55.6761, 12.5683],
  PL: ["폴란드", "Poland", 52.2297, 21.0122],
  US: ["미국", "United States", 40.7128, -74.006],
  CA: ["캐나다", "Canada", 43.6532, -79.3832],
  MX: ["멕시코", "Mexico", 19.4326, -99.1332],
  BR: ["브라질", "Brazil", -23.5505, -46.6333],
  AR: ["아르헨티나", "Argentina", -34.6037, -58.3816],
  CL: ["칠레", "Chile", -33.4489, -70.6693],
  PE: ["페루", "Peru", -12.0464, -77.0428],
  BO: ["볼리비아", "Bolivia", -16.4897, -68.1193],
  AU: ["호주", "Australia", -33.8688, 151.2093],
  NZ: ["뉴질랜드", "New Zealand", -36.8485, 174.7633],
};

const nameOf = (code) => COUNTRIES[code][EN ? 1 : 0];
export const isCountry = (code) => typeof code === "string" && Object.hasOwn(COUNTRIES, code);
export const countryOptions = () => Object.keys(COUNTRIES).map((code) => [code, nameOf(code)]);

const RAD = Math.PI / 180;

function planFlight(sceneId, dest) {
  const [code, lat, lon] = ORIGINS[sceneId];
  const [, , lat2, lon2] = COUNTRIES[dest];
  const from = { lat, lon, name: nameOf(code) };
  if (code === dest) {
    const pts = Array.from({ length: 61 }, (_, i) => {
      const t = (i / 60) * Math.PI * 2;
      return { lat: lat - 1.9 * (1 - Math.cos(t)), lon: lon + 3.2 * Math.sin(t) };
    });
    return { pts, from, to: from, km: 0 };
  }
  const vec = (la, lo) => [Math.cos(la * RAD) * Math.cos(lo * RAD), Math.cos(la * RAD) * Math.sin(lo * RAD), Math.sin(la * RAD)];
  const a = vec(lat, lon);
  const b = vec(lat2, lon2);
  const om = Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])));
  const pts = [];
  for (let i = 0; i <= 80; i++) {
    const s1 = Math.sin((1 - i / 80) * om) / Math.sin(om);
    const s2 = Math.sin((i / 80) * om) / Math.sin(om);
    const v = a.map((n, k) => n * s1 + b[k] * s2);
    const p = { lat: Math.atan2(v[2], Math.hypot(v[0], v[1])) / RAD, lon: Math.atan2(v[1], v[0]) / RAD };
    if (i) p.lon -= 360 * Math.round((p.lon - pts[i - 1].lon) / 360);
    pts.push(p);
  }
  return { pts, from, to: { ...pts[80], name: nameOf(dest) }, km: Math.round(om * 6371) };
}

let land = null;
async function loadLand() {
  if (land) return land;
  const rings = await (await fetch("./land.json")).json();
  land = rings.map((ring) => {
    const r = ring.slice();
    for (let i = 2; i < r.length; i += 2) r[i] -= 360 * Math.round((r[i] - r[i - 2]) / 360);
    return r;
  });
  return land;
}

const PX = 2.5;

function makeView(canvas, plan, rings) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = canvas.clientWidth || 340;
  const h = canvas.clientHeight || 255;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const lons = plan.pts.map((p) => p.lon);
  const lats = plan.pts.map((p) => p.lat);
  const span = Math.max((Math.max(...lons) - Math.min(...lons)) * 1.4, 24, (Math.max(...lats) - Math.min(...lats)) * 1.6 * (w / h), 18 * (w / h));
  const k = w / span;
  const lon0 = (Math.max(...lons) + Math.min(...lons)) / 2;
  const lat0 = (Math.max(...lats) + Math.min(...lats)) / 2;
  const X = (lon) => w / 2 + (lon - lon0) * k;
  const Y = (lat) => h / 2 - (lat - lat0) * k;
  const base = document.createElement("canvas");
  base.width = Math.round(w / PX);
  base.height = Math.round(h / PX);
  const g = base.getContext("2d");
  g.fillStyle = "#3aa6f0";
  g.fillRect(0, 0, base.width, base.height);
  g.fillStyle = "#4fb4f6";
  for (let y = 0; y < base.height; y += 2) for (let x = (y / 2) % 2 ? 2 : 0; x < base.width; x += 4) g.fillRect(x, y, 1, 1);
  g.scale(1 / PX, 1 / PX);
  const gap = span > 90 ? 30 : 10;
  g.strokeStyle = "rgba(255,255,255,0.22)";
  g.beginPath();
  for (let lon = Math.floor((lon0 - span) / gap) * gap; lon < lon0 + span; lon += gap) g.moveTo(X(lon), 0), g.lineTo(X(lon), h);
  for (let lat = -90; lat <= 90; lat += gap) g.moveTo(0, Y(lat)), g.lineTo(w, Y(lat));
  g.stroke();
  g.fillStyle = "#f6edbd";
  g.strokeStyle = "#2b7fc4";
  g.lineWidth = 2;
  for (const shift of [-360, 0, 360])
    for (const ring of rings) {
      g.beginPath();
      for (let i = 0; i < ring.length; i += 2) g.lineTo(X(ring[i] + shift), Y(ring[i + 1]));
      g.closePath();
      g.fill();
      g.stroke();
    }
  const low = document.createElement("canvas");
  low.width = base.width;
  low.height = base.height;
  return { g: canvas.getContext("2d"), low, base, dpr, w, h, line: plan.pts.map((p) => [X(p.lon), Y(p.lat)]) };
}

const PLANE = new Path2D("M0 -7 L1.4 -2 L7 1.5 L7 3 L1.4 1.2 L1 5 L3 6.5 L3 7.5 L0 6.6 L-3 7.5 L-3 6.5 L-1 5 L-1.4 1.2 L-7 3 L-7 1.5 L-1.4 -2 Z");

function paint(view, plan, t, ping) {
  const { low, base, dpr, w, h, line } = view;
  const g = low.getContext("2d");
  const last = line.length - 1;
  const at = t * last;
  const i = Math.min(last - 1, Math.floor(at));
  const x = line[i][0] + (line[i + 1][0] - line[i][0]) * (at - i);
  const y = line[i][1] + (line[i + 1][1] - line[i][1]) * (at - i);
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.drawImage(base, 0, 0);
  g.setTransform(1 / PX, 0, 0, 1 / PX, 0, 0);
  g.lineCap = "round";
  g.setLineDash([5, 8]);
  g.strokeStyle = "#ffffff";
  g.lineWidth = 3;
  g.beginPath();
  for (const p of line) g.lineTo(p[0], p[1]);
  g.stroke();
  g.setLineDash([]);
  g.strokeStyle = "#e8502a";
  g.lineWidth = 4;
  g.beginPath();
  for (let k = 0; k <= i; k++) g.lineTo(line[k][0], line[k][1]);
  g.lineTo(x, y);
  g.stroke();

  const ends = plan.km ? [[line[0], plan.from.name, true], [line[last], plan.to.name, t >= 1]] : [[line[0], plan.from.name, true]];
  const near = ends.length > 1 && Math.abs(ends[0][0][1] - ends[1][0][1]) < 34 && Math.abs(ends[0][0][0] - ends[1][0][0]) < 90;
  const upper = near && ends[0][0][1] > ends[1][0][1] ? 1 : 0;
  ends.forEach(([p, name, on], k) => {
    g.fillStyle = on ? "#e8502a" : "#ffffff";
    g.beginPath();
    g.arc(p[0], p[1], 5.5, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = "#12407c";
    g.lineWidth = 3;
    g.beginPath();
    g.arc(p[0], p[1], 8, 0, Math.PI * 2);
    g.stroke();
  });
  if (ping > 0 && ping < 1) {
    g.strokeStyle = `rgba(255,255,255,${1 - ping})`;
    g.lineWidth = 4;
    g.beginPath();
    g.arc(line[last][0], line[last][1], 8 + ping * 22, 0, Math.PI * 2);
    g.stroke();
  }
  if (t < 1) {
    g.save();
    g.translate(x, y);
    g.rotate(Math.atan2(line[i + 1][1] - line[i][1], line[i + 1][0] - line[i][0]) + Math.PI / 2);
    g.scale(2.6, 2.6);
    g.strokeStyle = "#12407c";
    g.lineWidth = 2;
    g.stroke(PLANE);
    g.fillStyle = "#fff";
    g.fill(PLANE);
    g.restore();
  }

  const o = view.g;
  o.setTransform(1, 0, 0, 1, 0, 0);
  o.imageSmoothingEnabled = false;
  o.drawImage(low, 0, 0, o.canvas.width, o.canvas.height);
  o.setTransform(dpr, 0, 0, dpr, 0, 0);
  o.font = '700 12px Galmuri11, Pretendard, sans-serif';
  o.textAlign = "center";
  o.lineJoin = "round";
  ends.forEach(([p, name], k) => {
    const half = o.measureText(name).width / 2 + 8;
    const tx = Math.max(half, Math.min(w - half, p[0]));
    const ty = near && k === upper ? p[1] - 16 : p[1] + 26;
    o.strokeStyle = "#ffffff";
    o.lineWidth = 4;
    o.strokeText(name, tx, ty);
    o.fillStyle = "#12407c";
    o.fillText(name, tx, ty);
  });
}

let run = 0;
export function stopFlight() {
  run++;
}

export async function playFlight(box, sceneId, dest, { stamp = tr("봉인", "SEALED"), onLand } = {}) {
  const me = ++run;
  const plan = planFlight(sceneId, dest);
  const km = (n) => `${Math.round(n).toLocaleString("en-US")}km`;
  const path = plan.km ? `${plan.from.name} → ${plan.to.name}` : tr(`${plan.from.name} 안에서`, `Within ${plan.from.name}`);
  box.innerHTML = `
    <div class="flight-map"><canvas role="img"></canvas><span class="flight-stamp" aria-hidden="true">${stamp}</span></div>
    <div class="flight-info"><p><b></b><span></span></p><button type="button" class="flight-replay">${tr("다시 보기", "Replay")}</button></div>`;
  const canvas = box.querySelector("canvas");
  const dist = box.querySelector(".flight-info span");
  canvas.setAttribute("aria-label", path);
  box.querySelector(".flight-info b").textContent = path;
  dist.textContent = plan.km ? km(plan.km) : "";
  box.querySelector(".flight-replay").addEventListener("click", () => playFlight(box, sceneId, dest, { stamp, onLand }));
  const rings = await loadLand().catch(() => []);
  if (me !== run) return;
  const view = makeView(canvas, plan, rings);
  const ends = [view.line[0], view.line.at(-1)];
  const mark = box.querySelector(".flight-stamp");
  const half = mark.offsetWidth / 2;
  const room = (cx, cy) => Math.min(...ends.map(([x, y]) => Math.max(Math.abs(x - cx) - half - 34, Math.abs(y + 16 - cy) - 44)));
  const corners = ["", "left", "top", "top left"].map((k) => [k, room(k.includes("left") ? 16 + half : view.w - 16 - half, k.includes("top") ? 36 : view.h - 36)]);
  const spot = corners.find(([, d]) => d > 0) || corners.sort((p, q) => q[1] - p[1])[0];
  mark.className = `flight-stamp ${spot[0]}`.trim();
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
    paint(view, plan, 1, 0);
    box.classList.add("landed");
    onLand?.();
    return;
  }
  box.classList.remove("landed");
  const dur = 3400;
  let t0 = 0;
  const frame = (now) => {
    if (me !== run) return;
    t0 ||= now;
    const f = Math.min(1, (now - t0) / dur);
    const e = f < 0.5 ? 2 * f * f : 1 - (-2 * f + 2) ** 2 / 2;
    const ping = f < 1 ? 0 : (now - t0 - dur) / 900;
    paint(view, plan, e, ping);
    if (plan.km) dist.textContent = f < 1 ? `${km(plan.km * e)} / ${km(plan.km)}` : km(plan.km);
    if (f === 1 && !box.classList.contains("landed")) {
      box.classList.add("landed");
      onLand?.();
    }
    if (ping < 1) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
