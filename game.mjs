const calm = matchMedia("(prefers-reduced-motion: reduce)");
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));

export async function dotWipe(between) {
  if (calm.matches) return between();
  const c = document.createElement("canvas");
  c.className = "dot-wipe";
  c.setAttribute("aria-hidden", "true");
  const PX = 4;
  const w = (c.width = Math.ceil(innerWidth / PX));
  const h = (c.height = Math.ceil(innerHeight / PX));
  document.body.append(c);
  const g = c.getContext("2d");
  const gap = 18;
  const paint = (k, flip) => {
    g.globalCompositeOperation = "source-over";
    g.clearRect(0, 0, w, h);
    if (flip) {
      g.fillStyle = "#16397f";
      g.fillRect(0, 0, w, h);
      g.globalCompositeOperation = "destination-out";
    }
    g.fillStyle = "#16397f";
    for (let y = -gap; y < h + gap * 2; y += gap)
      for (let x = -gap; x < w + gap * 2; x += gap) {
        const ox = (y / gap) % 2 ? gap / 2 : 0;
        const late = ((x + ox) / w + y / h) * 0.25;
        const r = Math.min(1, Math.max(0, k * 1.5 - late)) * gap * 0.82;
        if (r < 0.5) continue;
        g.beginPath();
        g.arc(x + ox, y, r, 0, Math.PI * 2);
        g.fill();
      }
  };
  const run = (ms, flip) =>
    new Promise((ok) => {
      let t0 = 0;
      const step = (now) => {
        t0 ||= now;
        const k = Math.min(1, (now - t0) / ms);
        paint(k, flip);
        if (k < 1) requestAnimationFrame(step);
        else ok();
      };
      requestAnimationFrame(step);
    });
  const spare = setTimeout(() => c.remove(), 20000);
  try {
    await run(420, false);
    await between();
    await wait(60);
    await run(460, true);
  } finally {
    clearTimeout(spare);
    c.remove();
  }
}

let typing = 0;
export function typeOut(el) {
  const text = el?.textContent || "";
  if (!text || calm.matches) return;
  const me = ++typing;
  const shown = document.createElement("span");
  const rest = document.createElement("span");
  rest.className = "type-rest";
  rest.textContent = text;
  el.replaceChildren(shown, rest);
  const chars = [...text];
  let n = 0;
  const end = () => {
    removeEventListener("pointerdown", end, true);
    if (el.contains(rest)) el.textContent = text;
    n = Infinity;
  };
  addEventListener("pointerdown", end, true);
  const stride = chars.length > 120 ? 3 : 1;
  const tick = () => {
    if (n === Infinity) return;
    n += stride;
    if (me !== typing || !el.contains(rest) || n >= chars.length) return end();
    shown.textContent = chars.slice(0, n).join("");
    rest.textContent = chars.slice(n).join("");
    setTimeout(tick, 34);
  };
  setTimeout(tick, 160);
}

const SKIES = {
  night: ["#060a1a", "#0b1430", "#121f47", "#1b2d60"],
  dawn: ["#0a0f28", "#191a40", "#2e2350", "#46304f"],
  day: ["#071022", "#0c1c3a", "#132f57", "#1c4272"],
  dusk: ["#0b0b22", "#1c1638", "#35204a", "#4c2a45"],
};
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

export function paintSky(c, w, h) {
  const part = document.documentElement.dataset.daypart || "night";
  c.width = w;
  c.height = h;
  const g = c.getContext("2d");
  const img = g.createImageData(w, h);
  const stops = SKIES[part].map(rgb);
  const steps = 15;
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const puffs = [];
  for (let k = 0; k < Math.max(4, w / 34); k++) {
    const x = rnd() * w;
    const y = h * (0.16 + rnd() * 0.62);
    for (let j = 0; j < 6; j++) puffs.push([x + (rnd() - 0.5) * 36, y + (rnd() - 0.5) * 5, 8 + rnd() * 13, 3 + rnd() * 4]);
  }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const d = BAYER[(y % 4) * 4 + (x % 4)] / 16;
      const q = Math.min(1, Math.floor((y / h) * steps + d) / steps) * (stops.length - 1);
      const s = Math.min(stops.length - 2, Math.floor(q));
      let v = 0;
      for (const [px, py, rx, ry] of puffs) {
        const e = ((x - px) / rx) ** 2 + ((y - py) / ry) ** 2;
        if (e < 1.3) v = Math.max(v, 1.3 - e);
      }
      const m = v > 0.15 + d * 0.4 ? (v > 0.6 + d * 0.3 ? 0.11 : 0.06) : 0;
      const i = (y * w + x) * 4;
      for (let k = 0; k < 3; k++) {
        const base = stops[s][k] + (stops[s + 1][k] - stops[s][k]) * (q - s);
        img.data[i + k] = base + ([150, 190, 255][k] - base) * m;
      }
      img.data[i + 3] = 255;
    }
  g.putImageData(img, 0, 0);
  for (let k = 0; k < w * 0.25; k++) {
    const x = Math.floor(rnd() * w);
    const y = Math.floor(rnd() * h * 0.7);
    g.fillStyle = k % 3 ? "#7f9fd6" : "#e8f5ff";
    g.fillRect(x, y, 1, 1);
    if (k % 9 === 0) {
      g.fillRect(x - 1, y, 3, 1);
      g.fillRect(x, y - 1, 1, 3);
    }
  }
  return SKIES[part][0];
}

export function setupSky() {
  const c = document.querySelector(".sky");
  if (!c) return;
  let drawn = "";
  const paint = () => {
    const w = Math.ceil(innerWidth / 3);
    const h = Math.ceil((c.clientHeight || innerHeight) / 3);
    const key = `${document.documentElement.dataset.daypart}:${w}:${h}`;
    if (key === drawn) return;
    drawn = key;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", paintSky(c, w, h));
  };
  new MutationObserver(paint).observe(document.documentElement, { attributeFilter: ["data-daypart"] });
  addEventListener("resize", paint);
  paint();
}

export function pixelIcon(svg, size = 20) {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  c.className = "pixel-icon";
  c.setAttribute("aria-hidden", "true");
  if (!svg) return c;
  const copy = svg.cloneNode(true);
  copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  copy.setAttribute("width", size);
  copy.setAttribute("height", size);
  const img = new Image();
  img.onload = () => {
    const g = c.getContext("2d");
    g.drawImage(img, 0, 0, size, size);
    const d = g.getImageData(0, 0, size, size);
    for (let i = 3; i < d.data.length; i += 4) d.data[i] = d.data[i] > 105 ? 255 : 0;
    g.putImageData(d, 0, 0);
  };
  img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(copy.outerHTML);
  return c;
}

const FLAKE = ["....#....", "..#.#.#..", ".#.###.#.", "..#.#.#..", "#########", "..#.#.#..", ".#.###.#.", "..#.#.#..", "....#...."];

export function pixelSeal(color) {
  const N = 25;
  const c = document.createElement("canvas");
  c.width = c.height = N;
  c.className = "pixel-icon";
  c.setAttribute("aria-hidden", "true");
  const g = c.getContext("2d");
  const base = /^#[0-9a-f]{6}$/i.test(color) ? rgb(color) : [200, 52, 58];
  const tone = (to, k) => `rgb(${base.map((v) => Math.round(v * 0.95 + (to - v * 0.95) * k)).join(",")})`;
  const dark = tone(0, 0.62);
  const low = tone(0, 0.28);
  const mid = tone(0, 0);
  const high = tone(255, 0.42);
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const dx = x - 12;
      const dy = y - 12;
      const d = Math.hypot(dx, dy);
      const rim = 11.4 + Math.sin(Math.atan2(dy, dx) * 7) * 0.7;
      if (d > rim) continue;
      const lit = dx + dy;
      g.fillStyle = d > rim - 1.1 ? dark : d > 8 && d < 9 ? (lit < 0 ? low : high) : d >= 9 ? (lit < -6 ? high : lit > 8 ? low : mid) : lit > 6 && (x + y) % 2 ? low : mid;
      g.fillRect(x, y, 1, 1);
    }
  g.fillStyle = "#fff6dc";
  FLAKE.forEach((row, y) => [...row].forEach((ch, x) => ch === "#" && g.fillRect(x + 8, y + 8, 1, 1)));
  return c;
}

export function flyPlane() {
  if (calm.matches) return;
  const el = document.createElement("div");
  el.className = "fly-plane";
  el.setAttribute("aria-hidden", "true");
  document.body.append(el);
  const at = (x, y) => `translate(${x * innerWidth}px, ${y * innerHeight}px)`;
  const anim = el.animate([{ transform: at(-0.5, 0.62) }, { transform: at(0.35, 0.44), offset: 0.5 }, { transform: at(1.15, 0.18) }], { duration: 1250, easing: "steps(42)" });
  anim.finished.catch(() => {}).finally(() => el.remove());
}
