import { tr, EN } from "./i18n.mjs";
import { sceneInfo } from "./editorial.mjs";
import { PLACES } from "./picker.mjs";
import { sealCrack } from "./sound.mjs";

const cityName = (id) => sceneInfo(id).city || PLACES[id]?.landmark || "";
const stampIcon = (id) => document.querySelector(`[data-scene="${id}"] svg`)?.outerHTML || "";
const postDate = (iso) => {
  const d = iso ? new Date(`${iso}T12:00:00`) : new Date();
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }).toUpperCase();
};

const MAX_MESSAGE = 200;
function encode(data) {
  const bytes = new TextEncoder().encode(JSON.stringify(data));
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function decode(code) {
  if (code.length > 4000) return null;
  try {
    const bin = atob(code.replaceAll("-", "+").replaceAll("_", "/"));
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    const data = JSON.parse(new TextDecoder().decode(bytes));
    if (!data || typeof data !== "object" || Array.isArray(data)) return null;
    const clip = (v, n) => (typeof v === "string" ? v.slice(0, n) : "");
    if (!clip(data.m, MAX_MESSAGE).trim()) return null;
    return {
      to: clip(data.t, 20),
      from: clip(data.f, 20),
      message: clip(data.m, MAX_MESSAGE),
      plate: clip(data.p, 20),
      date: /^\d{4}-\d{2}-\d{2}$/.test(data.d) ? data.d : "",
    };
  } catch {
    return null;
  }
}

export function readLetter() {
  const code = new URLSearchParams(location.search).get("letter");
  return code ? decode(code) : null;
}

let opts = null;
let replyTo = null;
export function setupLetters(options) {
  opts = options;
  document.querySelector(".letter-toggle")?.addEventListener("click", () => openWriter(replyTo === null ? {} : { to: replyTo }));
}

let writer = null;

const TRACK = "M58 106 C 112 30, 222 8, 294 56";
const cloud = (x, y, k) =>
  `<g class="flight-cloud" transform="translate(${x} ${y}) scale(${k})"><circle cx="0" cy="0" r="9" /><circle cx="11" cy="-5" r="11" /><circle cx="24" cy="0" r="9" /><rect x="0" y="0" width="24" height="9" /></g>`;
const PLANE = `<svg class="flight-svg" viewBox="0 0 320 130" aria-hidden="true">
<defs><pattern id="flight-am" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="skewX(-35)"><rect width="8" height="8" fill="#fbf6ec" /><rect width="2.6" height="8" fill="#c8363f" /><rect x="4" width="2.6" height="8" fill="#2f5aa8" /></pattern></defs>
<g class="flight-sky">${cloud(30, 30, 0.9)}${cloud(150, 18, 0.7)}${cloud(250, 98, 1)}${cloud(196, 70, 0.55)}${cloud(330, 34, 0.8)}</g>
<g class="flight-mark" transform="translate(30 104)"><circle r="15" /><circle r="11" /><path d="M14 -6 q8 -4 16 0 t16 0 M14 0 q8 -4 16 0 t16 0 M14 6 q8 -4 16 0 t16 0" /></g>
<g class="flight-goal" transform="translate(300 60)"><circle class="flight-ping" r="6" /><path d="M0 4 C-7 -1,-5 -7,0 -4 C5 -7,7 -1,0 4 Z" /></g>
<path class="flight-track" d="${TRACK}" /><path class="flight-done" d="${TRACK}" />
<g class="flight-puffs"></g>
<g class="flight-plane">
<path class="flight-string" d="M-21 1 Q-28 6 -34 2" />
<g class="flight-env"><rect x="-49" y="-5" width="15" height="10" rx="1" /><path d="M-49 -5 L-41.5 1 L-34 -5" /><circle class="flight-seal" cx="-41.5" cy="1.4" r="1.9" /></g>
<path class="flight-tail" d="M-19 -2 L-25 -12 L-20 -12 L-12 -4 Z" />
<ellipse class="flight-stab" cx="-19" cy="0.5" rx="6" ry="1.6" />
<path class="flight-strut" d="M-5 -9 L-4 -3 M6 -9 L6 -3 M5 4 L6 8" />
<rect class="flight-wing" x="-9" y="-11" width="20" height="2.6" rx="1.3" />
<path class="flight-body" d="M-21 -2 C-12 -6.5, 8 -7, 16 -4.5 C20 -3.4, 22 -1.5, 22 0.8 C22 3, 19 4.2, 14 4.2 L-14 4.2 C-18 4.2, -21.5 2, -21 -2 Z" />
<path class="flight-stripe" d="M-15 1 L15 1 L15 3.4 L-15 3.4 Z" />
<path class="flight-cockpit" d="M-1 -5.6 C0 -9, 5 -9, 6 -5.4 Z" />
<rect class="flight-wing" x="-7" y="-0.6" width="16" height="2.2" rx="1.1" />
<circle class="flight-wheel" cx="6" cy="8.4" r="2.2" />
<path class="flight-nose" d="M19 -3.6 C21.5 -2.6, 22.6 -1, 22.6 0.8 C22.6 2.6, 21.5 3.6, 19.6 4 Z" />
<ellipse class="flight-prop" cx="23.6" cy="0.4" rx="1" ry="8" />
</g>
</svg>`;

function flyAway(box, onDone) {
  box.hidden = false;
  box.innerHTML = PLANE;
  const track = box.querySelector(".flight-track");
  const done = box.querySelector(".flight-done");
  const plane = box.querySelector(".flight-plane");
  const prop = box.querySelector(".flight-prop");
  const env = box.querySelector(".flight-env");
  const sky = box.querySelector(".flight-sky");
  const puffs = box.querySelector(".flight-puffs");
  const len = track.getTotalLength();
  done.style.strokeDasharray = `${len} ${len}`;
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const dur = reduce ? 1 : 2600;
  const t0 = performance.now();
  let lastPuff = 0;
  const step = (now) => {
    if (!box.isConnected) return;
    const f = Math.min(1, (now - t0) / dur);
    const e = f < 0.5 ? 2 * f * f : 1 - (-2 * f + 2) ** 2 / 2;
    const at = e * len;
    const p = track.getPointAtLength(at);
    const q = track.getPointAtLength(Math.min(len, at + 1));
    const angle = (Math.atan2(q.y - p.y, q.x - p.x) * 180) / Math.PI;
    const k = 1.3 - e * 0.4;
    plane.setAttribute("transform", `translate(${p.x} ${p.y}) rotate(${angle}) scale(${k})`);
    plane.style.opacity = String(f > 0.88 ? (1 - f) / 0.12 : 1);
    prop.setAttribute("ry", String(1 + 7 * Math.abs(Math.cos(now * 0.05))));
    env.setAttribute("transform", `rotate(${Math.sin(now * 0.008) * 7} -34 1)`);
    sky.setAttribute("transform", `translate(${-f * 26} 0)`);
    done.style.strokeDashoffset = String(len - at);
    if (!reduce && now - lastPuff > 90 && f > 0.04 && f < 0.9) {
      lastPuff = now;
      const a = (angle * Math.PI) / 180;
      const c = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      c.setAttribute("cx", String(p.x - Math.cos(a) * 21 * k));
      c.setAttribute("cy", String(p.y - Math.sin(a) * 21 * k));
      c.setAttribute("r", String(2 + Math.random() * 1.5));
      c.setAttribute("class", "flight-puff");
      puffs.append(c);
      setTimeout(() => c.remove(), 1000);
    }
    if (f < 1) requestAnimationFrame(step);
    else onDone?.();
  };
  requestAnimationFrame(step);
}

function openWriter(prefill = {}) {
  if (!writer) {
    writer = document.createElement("div");
    writer.className = "help keep-modal letter-modal";
    writer.hidden = true;
    writer.setAttribute("role", "dialog");
    writer.setAttribute("aria-modal", "true");
    writer.setAttribute("aria-label", tr("스노우볼 편지 보내기", "Send a snowball letter"));
    writer.innerHTML = `
      <div class="help-card postcard-card letter-card" tabindex="-1">
        <p class="airmail-strip" aria-hidden="true"></p>
        <p class="postcard-kicker">A LETTER FOR YOU</p>
        <p class="help-title">${tr("스노우볼 편지 보내기", "Send a snowball letter")}</p>
        <p class="postcard-sub letter-where"></p>
        <label class="postcard-field"><span>${tr("받는 사람", "To")}</span><input name="to" type="text" maxlength="20" placeholder="${tr("이름", "Name")}" /></label>
        <label class="postcard-field"><span>${tr("편지", "Letter")}</span><textarea name="message" rows="5" maxlength="${MAX_MESSAGE}" ></textarea><small class="letter-count"></small></label>
        <label class="postcard-field"><span>${tr("보내는 사람", "From")}</span><input name="from" type="text" maxlength="20" placeholder="${tr("내 이름", "Your name")}" /></label>
        <label class="postcard-field"><span>${tr("명판", "Plate")} <em>${tr("(선택)", "(optional)")}</em></span><input name="plate" type="text" maxlength="20" placeholder="${tr("받침 명판에 새길 말", "Engraved on the base")}" /></label>
        <p class="letter-done" hidden></p>
        <div class="letter-flight" hidden></div>
        <div class="help-actions">
          <button type="button" class="help-replay letter-cancel">${tr("닫기", "Close")}</button>
          <button type="button" class="help-close letter-send">${tr("봉하고 보내기", "Seal and send")}</button>
          <button type="button" class="help-close letter-share" hidden>${tr("링크 보내기", "Send link")}</button>
        </div>
      </div>`;
    document.body.append(writer);
    const field = (name) => writer.querySelector(`[name="${name}"]`);
    const count = writer.querySelector(".letter-count");
    const showCount = () => (count.textContent = `${field("message").value.length} / ${MAX_MESSAGE}`);
    field("message").addEventListener("input", showCount);
    const close = () => (writer.hidden = true);
    writer.querySelector(".letter-cancel").addEventListener("click", close);
    writer.addEventListener("click", (e) => e.target === writer && close());
    writer.addEventListener("keydown", (e) => {
      if (e.key === "Escape") close();
      e.stopPropagation();
    });
    writer.querySelector(".letter-send").addEventListener("click", async () => {
      const data = {
        t: field("to").value.trim(),
        m: field("message").value.trim(),
        f: field("from").value.trim(),
        p: field("plate").value.trim(),
        d: new Date().toISOString().slice(0, 10),
      };
      if (!data.m) {
        field("message").focus();
        return;
      }
      const id = opts.currentId();
      const url = `${location.origin}${location.pathname}?landmark=${opts.slugOf(id)}${EN ? "&lang=en" : ""}&letter=${encode(data)}`;
      const text = `A snowball letter from ${data.f || "a friend"}`;
      const done = writer.querySelector(".letter-done");
      const share = async () => {
        if (navigator.share) {
          try {
            await navigator.share({ text, url });
            done.textContent = tr("편지를 보냈어요", "Letter sent");
            done.hidden = false;
            return;
          } catch (e) {
            if (e.name === "AbortError") return;
          }
        }
        try {
          await navigator.clipboard.writeText(`${text}\n${url}`);
          done.textContent = tr("링크를 복사했어요. 카톡이나 DM에 붙여 넣으세요.", "Link copied. Paste it into a chat or DM.");
        } catch {
          done.textContent = url;
        }
        done.hidden = false;
      };
      writer.querySelector(".letter-card").classList.add("sealed");
      writer.querySelector(".letter-where").textContent = tr(`봉했어요. ${cityName(id)}에서 편지가 날아가요.`, `Sealed. Your letter is flying from ${cityName(id)}.`);
      const sendBtn = writer.querySelector(".letter-send");
      const shareBtn = writer.querySelector(".letter-share");
      sendBtn.hidden = true;
      shareBtn.onclick = share;
      flyAway(writer.querySelector(".letter-flight"), () => {
        shareBtn.hidden = false;
        shareBtn.focus({ preventScroll: true });
      });
    });
  }
  const flight = writer.querySelector(".letter-flight");
  flight.hidden = true;
  flight.innerHTML = "";
  writer.querySelector(".letter-card").classList.remove("sealed");
  writer.querySelector(".letter-send").hidden = false;
  writer.querySelector(".letter-share").hidden = true;
  writer.querySelector(".letter-where").textContent = tr(`${cityName(opts.currentId())} 스노우볼에 편지를 담아 보내요.`, `Put a letter in the ${cityName(opts.currentId())} snowball.`);
  for (const [name, value] of Object.entries(prefill)) writer.querySelector(`[name="${name}"]`).value = value;
  writer.querySelector(".letter-count").textContent = `${writer.querySelector('[name="message"]').value.length} / ${MAX_MESSAGE}`;
  writer.querySelector(".letter-done").hidden = true;
  writer.querySelector('[name="message"]').placeholder = tr(`${cityName(opts.currentId())}에서 보낼 말`, `What to send from ${cityName(opts.currentId())}`);
  writer.hidden = false;
  fitWriter();
  if (matchMedia("(pointer: coarse)").matches) writer.querySelector(".letter-card").focus({ preventScroll: true });
  else writer.querySelector(prefill.to ? '[name="message"]' : '[name="to"]').focus();
}

function fitWriter() {
  const v = window.visualViewport;
  if (!v || !writer || writer.hidden) return;
  writer.style.setProperty("--vv-top", `${v.offsetTop}px`);
  writer.style.setProperty("--vv-h", `${v.height}px`);
  writer.classList.toggle("kb", v.height < window.innerHeight - 120);
}
window.visualViewport?.addEventListener("resize", fitWriter);
window.visualViewport?.addEventListener("scroll", fitWriter);

function waxSealSVG() {
  const C = 50;
  const N = 18;
  const pts = [];
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2;
    const wobble = Math.sin(i * 2.7) * 2.4 + Math.sin(i * 5.3 + 1) * 1.6 + (i % 3 === 0 ? 2.2 : 0);
    const r = 43 + wobble;
    pts.push([C + Math.cos(a) * r, C + Math.sin(a) * r]);
  }
  let d = `M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
  for (let i = 0; i < N; i++) {
    const p0 = pts[(i - 1 + N) % N];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % N];
    const p3 = pts[(i + 2) % N];
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += `C${c1[0].toFixed(1)} ${c1[1].toFixed(1)} ${c2[0].toFixed(1)} ${c2[1].toFixed(1)} ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
  }
  let flake = "";
  for (let k = 0; k < 6; k++) {
    const a = (k * Math.PI) / 3 - Math.PI / 2;
    const x = (r) => (C + Math.cos(a) * r).toFixed(1);
    const y = (r) => (C + Math.sin(a) * r).toFixed(1);
    flake += `M${C} ${C}L${x(19)} ${y(19)}`;
    for (const side of [-1, 1]) {
      const b = a + side * 0.75;
      const bx = C + Math.cos(a) * 11;
      const by = C + Math.sin(a) * 11;
      flake += `M${bx.toFixed(1)} ${by.toFixed(1)}L${(bx + Math.cos(b) * 6).toFixed(1)} ${(by + Math.sin(b) * 6).toFixed(1)}`;
    }
  }
  return `
  <svg viewBox="0 0 100 100" aria-hidden="true">
    <defs>
      <radialGradient id="wax-body" cx="42%" cy="38%" r="65%">
        <stop offset="0" stop-color="#e9cf86" />
        <stop offset="0.45" stop-color="#c9a24e" />
        <stop offset="0.85" stop-color="#9c7530" />
        <stop offset="1" stop-color="#6e5020" />
      </radialGradient>
      <radialGradient id="wax-well" cx="50%" cy="50%" r="50%">
        <stop offset="0" stop-color="#c39a48" />
        <stop offset="1" stop-color="#a98235" />
      </radialGradient>
      <linearGradient id="wax-rim" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#fff0c2" stop-opacity="0.9" />
        <stop offset="0.5" stop-color="#d4ae5c" stop-opacity="0.2" />
        <stop offset="1" stop-color="#5e4114" stop-opacity="0.8" />
      </linearGradient>
      <linearGradient id="wax-well-edge" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#5e4114" stop-opacity="0.75" />
        <stop offset="1" stop-color="#fff0c2" stop-opacity="0.8" />
      </linearGradient>
      <radialGradient id="wax-shine" cx="34%" cy="28%" r="30%">
        <stop offset="0" stop-color="#fffbe8" stop-opacity="0.75" />
        <stop offset="1" stop-color="#fffbe8" stop-opacity="0" />
      </radialGradient>
    </defs>
    <path d="${d}" fill="url(#wax-body)" />
    <path d="${d}" fill="none" stroke="#6e5020" stroke-opacity="0.5" stroke-width="1" />
    <circle cx="${C}" cy="${C}" r="31" fill="none" stroke="url(#wax-rim)" stroke-width="5" />
    <circle cx="${C}" cy="${C}" r="27.5" fill="url(#wax-well)" />
    <circle cx="${C}" cy="${C}" r="27.5" fill="none" stroke="url(#wax-well-edge)" stroke-width="1.6" />
    <circle cx="${C}" cy="${C}" r="23.5" fill="none" stroke="#7a5a22" stroke-opacity="0.35" stroke-width="0.8" stroke-dasharray="1.5 2" />
    <g fill="none" stroke-linecap="round" stroke-width="2.6">
      <path d="${flake}" stroke="#5e4114" stroke-opacity="0.55" transform="translate(0.7 0.9)" />
      <path d="${flake}" stroke="#fff3cc" stroke-opacity="0.85" transform="translate(-0.6 -0.7)" />
      <path d="${flake}" stroke="#c9a24e" />
    </g>
    <path d="${d}" fill="url(#wax-shine)" />
  </svg>`;
}

export function showLetter(letter, id, onDone, { snapshot } = {}) {
  const info = sceneInfo(id);
  const color = info.color || "#c8343a";
  const city = cityName(id);
  const date = postDate(letter.date);
  const el = document.createElement("div");
  el.className = "letter-view";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-modal", "true");
  el.setAttribute("aria-label", "A snowball letter for you");
  el.style.setProperty("--seal", color);
  el.innerHTML = `
    <p class="letter-arrive">YOU GOT A MAIL!</p>
    <p class="letter-sub"></p>
    <div class="mail-slot" aria-hidden="true"><span></span></div>
    <div class="envelope">
      <span class="envelope-back"></span>
      <span class="letter-paper"></span>
      <span class="envelope-front">
        <span class="envelope-addr"></span>
        <span class="stamp"><span class="stamp-art"></span><span class="stamp-label">SNOWBALL POST</span></span>
        <svg class="postmark" viewBox="0 0 120 70" aria-hidden="true">
          <circle cx="40" cy="35" r="26" fill="none" stroke="currentColor" stroke-width="2" />
          <circle cx="40" cy="35" r="20" fill="none" stroke="currentColor" stroke-width="1" />
          <text x="40" y="32" text-anchor="middle" class="pm-city"></text>
          <text x="40" y="44" text-anchor="middle" class="pm-date"></text>
          <path d="M70 22q6-4 12 0t12 0t12 0t12 0M70 35q6-4 12 0t12 0t12 0t12 0M70 48q6-4 12 0t12 0t12 0t12 0" fill="none" stroke="currentColor" stroke-width="2" />
        </svg>
      </span>
      <span class="envelope-flap-shadow"></span>
      <span class="envelope-flap"></span>
      <button type="button" class="wax-seal" aria-label="Peel the wax seal to open">${waxSealSVG()}</button>
    </div>
    <button type="button" class="letter-open-btn">click here to claim your mail</button>
    <p class="letter-hint" hidden>(or peel the wax seal)</p>
    <div class="letter-sheet" hidden>
      <p class="sheet-date"></p>
      <figure class="polaroid" hidden>
        <svg class="polaroid-clip" viewBox="0 0 20 52" aria-hidden="true"><path d="M6 46V10a4 4 0 0 1 8 0v30a6 6 0 0 1-12 0V8a8 8 0 0 1 16 0v34" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" /></svg>
        <div class="polaroid-photo"></div>
        <figcaption class="polaroid-caption"></figcaption>
      </figure>
      <p class="paper-to"></p>
      <p class="paper-message"></p>
      <p class="paper-from"></p>
    </div>
    <div class="letter-actions" hidden>
      <button type="button" class="letter-go">Shake the snowball</button>
      <button type="button" class="letter-reply">Write back</button>
    </div>`;
  const $ = (sel) => el.querySelector(sel);
  $(".letter-sub").textContent = `from ${letter.from || "a friend"} · a snowball from ${city}`;
  $(".envelope-addr").textContent = `To. ${letter.to || "you"}`;
  $(".stamp-art").innerHTML = stampIcon(id);
  $(".pm-city").textContent = city.toUpperCase().slice(0, 12);
  $(".pm-date").textContent = date;
  $(".sheet-date").textContent = `${date} · ${city}`;
  if (snapshot) {
    try {
      const shot = snapshot();
      shot.setAttribute("role", "img");
      shot.setAttribute("aria-label", `A snowball from ${city}`);
      $(".polaroid-photo").append(shot);
      $(".polaroid-caption").textContent = `${city}, ${new Date(letter.date || Date.now()).getFullYear() || ""}`;
      $(".polaroid").hidden = false;
    } catch {
    }
  }
  $(".paper-to").textContent = `Dear ${letter.to || "you"},`;
  $(".paper-message").textContent = letter.message;
  $(".paper-from").textContent = letter.from ? `With love, ${letter.from}` : "With love";
  document.body.append(el);
  document.body.classList.add("letter-open");

  const seal = $(".wax-seal");
  let start = null;
  let peeled = false;
  const peel = () => {
    if (peeled) return;
    peeled = true;
    seal.style.transform = "";
    seal.classList.add("peeled");
    sealCrack();
    navigator.vibrate?.([18, 24, 10]);
    setTimeout(open, 180);
  };
  seal.addEventListener("pointerdown", (e) => {
    if (peeled || !delivered) return;
    start = { x: e.clientX, y: e.clientY };
    seal.setPointerCapture(e.pointerId);
    seal.classList.add("lifting");
  });
  seal.addEventListener("pointermove", (e) => {
    if (!start || peeled) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    const d = Math.hypot(dx, dy);
    seal.style.transform = `translate(calc(-50% + ${dx * 0.6}px), calc(-50% + ${dy * 0.6}px)) rotate(${dx * 0.4}deg) scale(${1 + Math.min(d, 60) / 300})`;
    if (d > 70) peel();
  });
  const release = () => {
    if (!start || peeled || !delivered) return;
    start = null;
    peel();
  };
  seal.addEventListener("pointerup", release);
  seal.addEventListener("pointercancel", () => {
    start = null;
    seal.classList.remove("lifting");
    seal.style.transform = "";
  });
  const btn = $(".letter-open-btn");
  let delivered = false;
  const deliver = () => {
    if (delivered) return;
    delivered = true;
    el.classList.add("delivered");
    navigator.vibrate?.(10);
    btn.textContent = "tap the envelope to open it";
    $(".envelope").addEventListener("animationend", () => el.classList.add("landed"), { once: true });
    setTimeout(() => ($(".letter-hint").hidden = false), 2400);
  };
  btn.addEventListener("click", () => (delivered ? peel() : deliver()));
  $(".envelope").addEventListener("click", (e) => delivered && e.target !== seal && !seal.contains(e.target) && peel());

  const open = () => {
    el.classList.add("opened");
    $(".letter-hint").hidden = true;
    $(".letter-open-btn").hidden = true;
    setTimeout(() => {
      $(".letter-sheet").hidden = false;
      $(".letter-actions").hidden = false;
      el.classList.add("unfolded");
    }, 480);
  };
  const finish = () => {
    el.remove();
    document.body.classList.remove("letter-open");
    showReplyFloat(letter.from);
    onDone?.();
  };
  $(".letter-go").addEventListener("click", finish);
  $(".letter-reply").addEventListener("click", () => {
    finish();
    openWriter({ to: letter.from || "" });
  });
}

function showReplyFloat(from) {
  replyTo = from || "";
  const btn = document.querySelector(".letter-toggle");
  if (!btn) return;
  const label = from ? `Write back to ${from}` : "Write back";
  btn.querySelector(".tool-label").textContent = "Write back";
  btn.setAttribute("aria-label", label);
  btn.title = label;
}
