import { tr, EN } from "./i18n.mjs";
import { sceneInfo } from "./editorial.mjs";
import { PLACES } from "./picker.mjs";
import { sealCrack } from "./sound.mjs";
import { countryOptions, isCountry, playFlight, stopFlight } from "./flight.mjs";

const CITY_KO = {
  japan: "후지요시다",
  korea: "서울",
  canada: "퀘벡",
  australia: "시드니",
  finland: "로바니에미",
  china: "베이징",
  egypt: "기자",
  france: "파리",
  turkey: "이스탄불",
  spain: "바르셀로나",
  bolivia: "우유니",
  taiwan: "타이베이",
};
const cityName = (id) => (!EN && CITY_KO[id]) || sceneInfo(id).city || PLACES[id]?.landmark || "";
const placeName = (id) => (EN ? cityName(id) : PLACES[id]?.landmark || cityName(id));
const stampIcon = (id) => document.querySelector(`[data-scene="${id}"] svg`)?.outerHTML || "";
const postDate = (iso) => {
  const d = iso ? new Date(`${iso}T12:00:00`) : new Date();
  if (!EN) return d.toLocaleDateString("ko-KR", { year: "numeric", month: "long", day: "numeric" });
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
      dest: isCountry(data.r) ? data.r : "",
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

function openWriter(prefill = {}) {
  if (!writer) {
    writer = document.createElement("div");
    writer.className = "help keep-modal letter-modal";
    writer.hidden = true;
    writer.setAttribute("role", "dialog");
    writer.setAttribute("aria-modal", "true");
    writer.setAttribute("aria-label", tr("스노우볼 편지 쓰기", "Write a snowball letter"));
    writer.innerHTML = `
      <div class="help-card postcard-card letter-card" tabindex="-1">
        <p class="airmail-strip" aria-hidden="true"></p>
        <p class="postcard-kicker letter-kicker"></p>
        <p class="help-title letter-title"></p>
        <p class="postcard-sub letter-where"></p>
        <div class="letter-form">
          <label class="postcard-field"><span>${tr("받는 사람", "To")} <em>${tr("(선택)", "(optional)")}</em></span><input name="to" type="text" maxlength="20" placeholder="${tr("이름", "Name")}" /></label>
          <label class="postcard-field"><span>${tr("받는 나라", "Destination")}</span><select name="dest"><option value="">${tr("나라 고르기", "Choose a country")}</option>${countryOptions()
            .map(([code, name]) => `<option value="${code}">${name}</option>`)
            .join("")}</select><small class="letter-need dest-need" hidden>${tr("받는 나라를 골라 주세요.", "Choose where the letter goes.")}</small></label>
          <label class="postcard-field"><span>${tr("편지", "Letter")}</span><textarea name="message" rows="5" maxlength="${MAX_MESSAGE}"></textarea><small class="letter-need text-need" hidden>${tr("편지 내용을 적어 주세요. 이름 칸은 비워도 돼요.", "Write your letter first. The name fields can stay empty.")}</small><small class="letter-count"></small></label>
          <label class="postcard-field"><span>${tr("보내는 사람", "From")} <em>${tr("(선택)", "(optional)")}</em></span><input name="from" type="text" maxlength="20" placeholder="${tr("내 이름", "Your name")}" /></label>
          <label class="postcard-field"><span>${tr("명판", "Plate")} <em>${tr("(선택)", "(optional)")}</em></span><input name="plate" type="text" maxlength="20" placeholder="${tr("받침 명판에 새길 말", "Engraved on the base")}" /></label>
          <figure class="letter-preview" hidden><canvas></canvas><figcaption>${tr("이 스노우볼에 담겨요", "Your letter goes in this snowball")}</figcaption></figure>
        </div>
        <div class="letter-sent" hidden>
          <div class="letter-flight"></div>
          <label class="postcard-field letter-link"><span>${tr("편지 링크", "Letter link")}</span><input name="link" type="text" readonly /></label>
          <p class="letter-done" aria-live="polite"></p>
        </div>
        <div class="help-actions">
          <button type="button" class="help-replay letter-cancel">${tr("닫기", "Close")}</button>
          <button type="button" class="help-close letter-send">${tr("봉하기", "Seal")}</button>
          <button type="button" class="help-close letter-copy" hidden>${tr("링크 복사", "Copy link")}</button>
          <button type="button" class="help-close letter-share" hidden>${tr("링크 공유하기", "Share link")}</button>
        </div>
      </div>`;
    document.body.append(writer);
    const $ = (sel) => writer.querySelector(sel);
    const field = (name) => $(`[name="${name}"]`);
    const count = $(".letter-count");
    const need = $(".text-need");
    const destNeed = $(".dest-need");
    field("dest").addEventListener("change", () => (destNeed.hidden = true));
    const done = $(".letter-done");
    const link = field("link");
    const copyBtn = $(".letter-copy");
    const shareBtn = $(".letter-share");
    const cancelBtn = $(".letter-cancel");
    field("message").addEventListener("input", () => {
      count.textContent = `${field("message").value.length} / ${MAX_MESSAGE}`;
      if (field("message").value.trim()) need.hidden = true;
    });
    let plateTimer = 0;
    field("plate").addEventListener("input", () => {
      clearTimeout(plateTimer);
      plateTimer = setTimeout(() => {
        opts.previewPlate?.(field("plate").value.trim());
        requestAnimationFrame(drawPreview);
      }, 250);
    });
    const close = () => {
      if (writer.classList.contains("sealed") && !writer.dataset.sent && !writer.dataset.warned) {
        writer.dataset.warned = "1";
        done.textContent = tr("아직 링크를 보내지 않았어요. 닫으면 이 편지는 사라져요.", "You haven't sent the link yet. Closing discards this letter.");
        done.className = "letter-done warn";
        cancelBtn.textContent = tr("그래도 닫기", "Close anyway");
        return;
      }
      writer.hidden = true;
      stopFlight();
      opts.previewPlate?.(null);
    };
    cancelBtn.addEventListener("click", close);
    writer.addEventListener("click", (e) => e.target === writer && close());
    writer.addEventListener("keydown", (e) => {
      if (e.key === "Escape") close();
      e.stopPropagation();
    });
    const sent = (msg) => {
      writer.dataset.sent = "1";
      done.textContent = msg;
      done.className = "letter-done";
      cancelBtn.textContent = tr("닫기", "Close");
    };
    const copy = async () => {
      link.select();
      try {
        await navigator.clipboard.writeText(link.value);
      } catch {
        try {
          if (!document.execCommand("copy")) throw new Error();
        } catch {
          done.textContent = tr("주소를 길게 눌러 복사해 주세요.", "Press and hold the address to copy it.");
          done.className = "letter-done";
          return;
        }
      }
      sent(tr("복사했어요. 카톡이나 문자 창에 붙여 넣으면 편지가 가요.", "Copied. Paste it into a chat to send the letter."));
      copyBtn.textContent = tr("복사됨", "Copied");
      setTimeout(() => (copyBtn.textContent = tr("링크 복사", "Copy link")), 1800);
    };
    copyBtn.addEventListener("click", copy);
    link.addEventListener("click", () => link.select());
    link.addEventListener("copy", () => sent(tr("복사했어요. 카톡이나 문자 창에 붙여 넣으면 편지가 가요.", "Copied. Paste it into a chat to send the letter.")));
    shareBtn.addEventListener("click", async () => {
      try {
        await navigator.share({ title: shareBtn.dataset.text, text: shareBtn.dataset.text, url: link.value });
        sent(tr("공유 창으로 보냈어요.", "Sent from the share sheet."));
      } catch (e) {
        if (e.name !== "AbortError") copy();
      }
    });
    $(".letter-send").addEventListener("click", () => {
      const data = {
        t: field("to").value.trim(),
        m: field("message").value.trim(),
        f: field("from").value.trim(),
        p: field("plate").value.trim(),
        d: new Date().toISOString().slice(0, 10),
      };
      const dest = field("dest").value;
      need.hidden = !!data.m;
      destNeed.hidden = !!dest;
      if (!data.m || !dest) {
        field(dest ? "message" : "dest").focus();
        return;
      }
      data.r = dest;
      const id = opts.currentId();
      link.value = `${location.origin}${location.pathname}?landmark=${opts.slugOf(id)}${EN ? "&lang=en" : ""}&letter=${encode(data)}`;
      shareBtn.dataset.text = tr(`${data.f || "친구"}님이 보낸 스노우볼 편지`, `A snowball letter from ${data.f || "a friend"}`);
      writer.classList.add("sealed");
      $(".letter-card").classList.add("sealed");
      $(".letter-kicker").textContent = tr("봉인 완료", "SEALED");
      $(".letter-title").textContent = tr("이제 링크를 보내세요", "Now send the link");
      $(".letter-where").textContent = tr("아직 아무에게도 가지 않았어요. 링크를 보내야 편지가 도착해요.", "It hasn't gone to anyone yet. The letter arrives once you send the link.");
      $(".letter-form").hidden = true;
      $(".letter-sent").hidden = false;
      $(".letter-send").hidden = true;
      shareBtn.hidden = !navigator.share;
      copyBtn.hidden = false;
      copyBtn.className = navigator.share ? "help-replay letter-copy" : "help-close letter-copy";
      done.textContent = "";
      $(".letter-card").scrollTop = 0;
      playFlight($(".letter-flight"), id, dest);
    });
  }
  const $ = (sel) => writer.querySelector(sel);
  const city = placeName(opts.currentId());
  writer.classList.remove("sealed");
  delete writer.dataset.sent;
  delete writer.dataset.warned;
  $(".letter-card").classList.remove("sealed");
  $(".letter-kicker").textContent = tr("항공 우편", "AIR MAIL");
  $(".letter-title").textContent = tr("스노우볼 편지 쓰기", "Write a snowball letter");
  $(".letter-where").textContent = tr(`${city} 스노우볼에 편지를 담아 보내요.`, `Put a letter in the ${city} snowball.`);
  $(".letter-form").hidden = false;
  $(".letter-sent").hidden = true;
  stopFlight();
  $(".letter-flight").innerHTML = "";
  $(".letter-send").hidden = false;
  $(".letter-share").hidden = true;
  $(".letter-copy").hidden = true;
  $(".letter-cancel").textContent = tr("닫기", "Close");
  for (const n of writer.querySelectorAll(".letter-need")) n.hidden = true;
  for (const [name, value] of Object.entries(prefill)) $(`[name="${name}"]`).value = value;
  $(".letter-count").textContent = `${$('[name="message"]').value.length} / ${MAX_MESSAGE}`;
  $('[name="message"]').placeholder = tr(`${city}에서 보낼 말`, `What to send from ${city}`);
  writer.hidden = false;
  fitWriter();
  opts.previewPlate?.($('[name="plate"]').value.trim() || null);
  requestAnimationFrame(drawPreview);
  $(".letter-card").focus({ preventScroll: true });
}

function drawPreview() {
  if (!writer || writer.hidden) return;
  const fig = writer.querySelector(".letter-preview");
  fig.hidden = !opts.drawPreview?.(fig.querySelector("canvas"));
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

function showArrival(letter, id) {
  const el = document.createElement("div");
  el.className = "flight-view";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-modal", "true");
  el.innerHTML = `
    <p class="flight-kicker">${tr("항공 우편", "AIR MAIL")}</p>
    <p class="flight-title" aria-live="polite"></p>
    <div class="letter-flight"></div>
    <button type="button" class="flight-go">${tr("건너뛰기", "Skip")}</button>`;
  const title = el.querySelector(".flight-title");
  const go = el.querySelector(".flight-go");
  title.textContent = letter.from ? tr(`${letter.from}님의 편지가 오고 있어요`, `A letter from ${letter.from} is on its way`) : tr("편지가 오고 있어요", "A letter is on its way");
  el.setAttribute("aria-label", title.textContent);
  const close = () => {
    stopFlight();
    el.remove();
    document.querySelector(".letter-open-btn")?.focus();
  };
  go.addEventListener("click", close);
  el.addEventListener("keydown", (e) => {
    if (e.key === "Escape") close();
    e.stopPropagation();
  });
  document.body.append(el);
  go.focus();
  playFlight(el.querySelector(".letter-flight"), id, letter.dest, {
    stamp: tr("도착", "ARRIVED"),
    onLand: () => {
      title.textContent = tr("편지가 도착했어요", "Your letter has arrived");
      go.textContent = tr("편지 받기", "Get your letter");
      go.classList.add("ready");
      navigator.vibrate?.(25);
    },
  });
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
  el.setAttribute("aria-label", tr("스노우볼 편지", "A snowball letter for you"));
  el.style.setProperty("--seal", color);
  el.innerHTML = `
    <p class="letter-arrive">${tr("편지가 왔어요!", "YOU GOT A MAIL!")}</p>
    <p class="letter-sub"></p>
    <div class="mail-slot" aria-hidden="true"><span></span></div>
    <div class="envelope">
      <span class="envelope-back"></span>
      <span class="letter-paper"></span>
      <span class="envelope-front">
        <span class="envelope-addr"></span>
        <span class="stamp"><span class="stamp-art"></span><span class="stamp-label">${tr("스노우볼 우편", "SNOWBALL POST")}</span></span>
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
      <button type="button" class="wax-seal" aria-label="${tr("밀랍 도장을 떼어 열기", "Peel the wax seal to open")}">${waxSealSVG()}</button>
    </div>
    <button type="button" class="letter-open-btn">${tr("우편함에서 꺼내기", "click here to claim your mail")}</button>
    <p class="letter-hint" hidden>${tr("밀랍 도장을 떼도 열려요", "(or peel the wax seal)")}</p>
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
      <button type="button" class="letter-go">${tr("스노우볼 흔들기", "Shake the snowball")}</button>
      <button type="button" class="letter-reply">${tr("답장 쓰기", "Write back")}</button>
    </div>`;
  const $ = (sel) => el.querySelector(sel);
  $(".letter-sub").textContent = tr(letter.from ? `${letter.from}님이 ${city}에서 보낸 스노우볼` : `${city}에서 온 스노우볼`, `from ${letter.from || "a friend"} · a snowball from ${city}`);
  $(".envelope-addr").textContent = tr(letter.to ? `${letter.to}에게` : "당신에게", `To. ${letter.to || "you"}`);
  $(".stamp-art").innerHTML = stampIcon(id);
  $(".pm-city").textContent = city.toUpperCase().slice(0, 12);
  $(".pm-date").textContent = EN ? date : date.replace(/\D+/g, ".").replace(/\.$/, "");
  $(".sheet-date").textContent = `${date} · ${city}`;
  if (snapshot) {
    try {
      const shot = snapshot();
      shot.setAttribute("role", "img");
      shot.setAttribute("aria-label", tr(`${city} 스노우볼`, `A snowball from ${city}`));
      $(".polaroid-photo").append(shot);
      $(".polaroid-caption").textContent = `${city}, ${new Date(letter.date || Date.now()).getFullYear() || ""}`;
      $(".polaroid").hidden = false;
    } catch {
    }
  }
  $(".paper-to").textContent = tr(letter.to ? `${letter.to}에게` : "당신에게", `Dear ${letter.to || "you"},`);
  $(".paper-message").textContent = letter.message;
  $(".paper-from").textContent = letter.from ? tr(`마음을 담아, ${letter.from}`, `With love, ${letter.from}`) : tr("마음을 담아", "With love");
  document.body.append(el);
  document.body.classList.add("letter-open");
  if (letter.dest) showArrival(letter, id);

  const seal = $(".wax-seal");
  let start = null;
  let peeled = false;
  const peel = () => {
    if (peeled) return;
    peeled = true;
    seal.style.transform = "";
    seal.classList.add("peeled");
    sealCrack();
    navigator.vibrate?.([40, 50, 30]);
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
    navigator.vibrate?.(25);
    btn.textContent = tr("봉투를 눌러 열기", "tap the envelope to open it");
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
  const label = from ? tr(`${from}님에게 답장 쓰기`, `Write back to ${from}`) : tr("답장 쓰기", "Write back");
  btn.querySelector(".tool-label").textContent = tr("답장 쓰기", "Write back");
  btn.setAttribute("aria-label", label);
  btn.title = label;
}
