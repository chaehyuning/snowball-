import { tr, EN, pageQuery } from "./i18n.mjs";
import { sceneInfo } from "./editorial.mjs";
import { PLACES } from "./picker.mjs";
import { dotWipe, pixelIcon, pixelSeal, typeOut } from "./game.mjs";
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
  const code = pageQuery().get("letter");
  return code ? decode(code) : null;
}

const shortened = new Map();
async function shorten(landmark, letter) {
  const long = `${location.origin}/?landmark=${landmark}${EN ? "&lang=en" : ""}&letter=${letter}`;
  if (shortened.has(long)) return shortened.get(long);
  try {
    const res = await fetch("/api/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ landmark, lang: EN ? "en" : "ko", letter }),
      signal: AbortSignal.timeout(5000),
    });
    const { id } = await res.json();
    if (!res.ok || !/^[A-Za-z0-9]{10}$/.test(id)) return long;
    shortened.set(long, `${location.origin}/?l=${id}`);
    return shortened.get(long);
  } catch {
    return long;
  }
}

export function showLost() {
  if (!new URLSearchParams(location.search).has("l")) return;
  const missing = pageQuery().has("missing");
  const box = document.createElement("div");
  box.className = "help keep-modal letter-lost";
  box.setAttribute("role", "alertdialog");
  box.setAttribute("aria-modal", "true");
  box.innerHTML = `
    <div class="help-card">
      <p class="help-title">${missing ? tr("편지를 찾을 수 없어요", "Letter not found") : tr("편지를 불러오지 못했어요", "Couldn't load the letter")}</p>
      <p>${missing ? tr("링크가 잘렸을 수 있어요. 보낸 사람에게 다시 받아 주세요.", "The link may be cut off. Ask the sender for it again.") : tr("잠시 뒤에 다시 열어 주세요.", "Please try again in a moment.")}</p>
      <div class="help-actions">
        <button type="button" class="help-replay lost-close">${tr("닫기", "Close")}</button>
        <button type="button" class="help-close lost-retry"${missing ? " hidden" : ""}>${tr("다시 열기", "Try again")}</button>
      </div>
    </div>`;
  box.querySelector(".lost-close").addEventListener("click", () => {
    box.remove();
    if (new URLSearchParams(location.search).has("l")) history.replaceState(null, "", location.pathname);
  });
  box.querySelector(".lost-retry").addEventListener("click", () => location.reload());
  document.body.append(box);
  box.querySelector(missing ? ".lost-close" : ".lost-retry").focus();
}

const UNSENT = "snowball-unsent";
const KEEP_MS = 14 * 86400000;
function unsent() {
  try {
    const list = JSON.parse(localStorage.getItem(UNSENT) || "[]");
    return (Array.isArray(list) ? list : []).filter(
      (v) => v && typeof v.link === "string" && v.link.startsWith(`${location.origin}/`) && PLACES[v.id] && isCountry(v.dest) && Date.now() - v.at < KEEP_MS
    );
  } catch {
    return [];
  }
}

function saveUnsent(list) {
  let ok = true;
  try {
    localStorage.setItem(UNSENT, JSON.stringify(list.slice(-5)));
  } catch {
    ok = false;
  }
  showUnsent();
  return ok;
}
const dropUnsent = (link) => saveUnsent(unsent().filter((v) => v.link !== link));

let unsentBtn = null;
function showUnsent() {
  const list = unsent();
  if (!list.length) {
    unsentBtn?.remove();
    unsentBtn = null;
    return;
  }
  if (!unsentBtn) {
    unsentBtn = document.createElement("button");
    unsentBtn.type = "button";
    unsentBtn.className = "unsent-toggle";
    unsentBtn.addEventListener("click", () => {
      const last = unsent().at(-1);
      if (!last) return showUnsent();
      openWriter();
      sealed(last, true);
    });
    document.body.append(unsentBtn);
  }
  unsentBtn.textContent = tr(`안 보낸 편지 ${list.length}통`, `${list.length} unsent letter${list.length > 1 ? "s" : ""}`);
}

let sealed = null;
let opts = null;
let replyTo = null;
export function setupLetters(options) {
  opts = options;
  document.querySelector(".letter-toggle")?.addEventListener("click", () => openWriter(replyTo === null ? {} : { to: replyTo }));
  showUnsent();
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
          <button type="button" class="letter-drop" hidden>${tr("이 편지 지우기", "Delete this letter")}</button>
        </div>
        <div class="help-actions">
          <button type="button" class="help-replay letter-cancel">${tr("닫기", "Close")}</button>
          <button type="button" class="help-close letter-send">${tr("봉하기", "Seal")}</button>
          <button type="button" class="help-close letter-copy" hidden>${tr("링크 복사", "Copy link")}</button>
          <button type="button" class="help-close letter-share" hidden>${tr("링크 공유하기", "Share link")}</button>
          <button type="button" class="help-close letter-confirm" hidden>${tr("보냈어요", "I sent it")}</button>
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
    const confirmBtn = $(".letter-confirm");
    const dropBtn = $(".letter-drop");
    let item = null;
    let saved = false;
    const close = () => {
      if (writer.classList.contains("sealed") && !saved && !writer.dataset.sent && !writer.dataset.warned) {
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
    const handed = (msg) => {
      writer.dataset.handed = "1";
      $(".letter-title").textContent = tr("한 단계 남았어요", "One step left");
      $(".letter-where").textContent = tr("채팅창에서 전송을 눌러야 편지가 가요.", "Your letter goes once you press send in the chat.");
      done.textContent = msg;
      done.className = "letter-done warn";
      cancelBtn.textContent = tr("나중에", "Later");
      confirmBtn.hidden = false;
      confirmBtn.className = "help-close letter-confirm";
      copyBtn.hidden = !!navigator.share;
      copyBtn.className = "help-replay letter-copy";
      shareBtn.className = "help-replay letter-share";
    };
    const copied = () => handed(tr("링크만 복사됐어요. 카톡이나 DM 창에 붙여 넣고 전송해 주세요.", "Only the link was copied. Paste it into a chat or DM and send it."));
    document.addEventListener("visibilitychange", () => {
      if (document.hidden || writer.hidden || !writer.dataset.handed || writer.dataset.sent) return;
      $(".letter-title").textContent = tr("편지를 보냈나요?", "Did you send it?");
    });
    confirmBtn.addEventListener("click", () => {
      writer.dataset.sent = "1";
      dropUnsent(item.link);
      $(".letter-title").textContent = tr("편지를 보냈어요", "Letter sent");
      $(".letter-where").textContent = tr("받는 사람이 링크를 누르면 편지가 열려요.", "It opens when they tap the link.");
      done.textContent = "";
      field("message").value = "";
      for (const el of [confirmBtn, copyBtn, shareBtn, dropBtn]) el.hidden = true;
      cancelBtn.textContent = tr("닫기", "Close");
      cancelBtn.focus();
    });
    dropBtn.addEventListener("click", () => {
      saved = true;
      dropUnsent(item.link);
      close();
    });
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
      copied();
      copyBtn.textContent = tr("복사됨", "Copied");
      setTimeout(() => (copyBtn.textContent = tr("링크 복사", "Copy link")), 1800);
    };
    copyBtn.addEventListener("click", copy);
    link.addEventListener("click", () => link.select());
    link.addEventListener("copy", copied);
    shareBtn.addEventListener("click", async () => {
      try {
        await navigator.share({ title: shareBtn.dataset.text, text: shareBtn.dataset.text, url: link.value });
        handed(tr("고른 앱에서 전송까지 눌렀다면 '보냈어요'를 눌러 주세요.", "If you pressed send in the app, tap “I sent it”."));
      } catch (e) {
        if (e.name !== "AbortError") copy();
      }
    });
    $(".letter-send").addEventListener("click", async () => {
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
      const sendBtn = $(".letter-send");
      sendBtn.disabled = true;
      sendBtn.textContent = tr("봉하는 중…", "Sealing…");
      const link = await shorten(opts.slugOf(id), encode(data));
      sendBtn.disabled = false;
      sendBtn.textContent = tr("봉하기", "Seal");
      if (writer.hidden) return;
      sealed({
        link,
        text: tr(`${data.f || "친구"}님이 보낸 스노우볼 편지`, `A snowball letter from ${data.f || "a friend"}`),
        id,
        dest,
        at: Date.now(),
      });
    });
    sealed = (next, again = false) => {
      item = next;
      link.value = item.link;
      shareBtn.dataset.text = item.text;
      saved = again || saveUnsent([...unsent().filter((v) => v.link !== item.link), item]);
      writer.classList.add("sealed");
      $(".letter-card").classList.add("sealed");
      $(".letter-kicker").textContent = tr("봉인 완료", "SEALED");
      $(".letter-title").textContent = again ? tr("아직 안 보낸 편지예요", "This letter is unsent") : tr("이제 링크를 보내세요", "Now send the link");
      $(".letter-where").textContent = tr("아직 아무에게도 가지 않았어요. 링크를 보내야 편지가 도착해요.", "It hasn't gone to anyone yet. The letter arrives once you send the link.");
      $(".letter-form").hidden = true;
      $(".letter-sent").hidden = false;
      $(".letter-send").hidden = true;
      shareBtn.hidden = !navigator.share;
      shareBtn.className = "help-close letter-share";
      copyBtn.hidden = false;
      copyBtn.className = navigator.share ? "help-replay letter-copy" : "help-close letter-copy";
      confirmBtn.hidden = true;
      dropBtn.hidden = !again;
      if (again) {
        confirmBtn.hidden = false;
        confirmBtn.className = "help-replay letter-confirm";
        if (navigator.share) copyBtn.hidden = true;
      } else confirmBtn.className = "help-close letter-confirm";
      done.textContent = "";
      $(".letter-card").scrollTop = 0;
      playFlight($(".letter-flight"), item.id, item.dest);
    };
  }
  const $ = (sel) => writer.querySelector(sel);
  const city = placeName(opts.currentId());
  writer.classList.remove("sealed");
  delete writer.dataset.sent;
  delete writer.dataset.handed;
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
  $(".letter-confirm").hidden = true;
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
  let closing = false;
  const close = async () => {
    if (closing) return;
    closing = true;
    await dotWipe(() => {
      stopFlight();
      el.remove();
    });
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
        <span class="stamp"><span class="stamp-art"></span></span>
        <span class="postmark" aria-hidden="true"></span>
      </span>
      <span class="envelope-flap-shadow"></span>
      <span class="envelope-flap"></span>
      <button type="button" class="wax-seal" aria-label="${tr("밀랍 도장을 떼어 열기", "Peel the wax seal to open")}"></button>
    </div>
    <button type="button" class="letter-open-btn">${tr("우편함에서 꺼내기", "click here to claim your mail")}</button>
    <p class="letter-hint" hidden>${tr("밀랍 도장을 떼도 열려요", "(or peel the wax seal)")}</p>
    <div class="letter-sheet" hidden>
      <p class="sheet-date"></p>
      <figure class="polaroid" hidden>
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
  $(".stamp-art").append(pixelIcon(document.querySelector(`.scenes [data-scene="${id}"] svg`), 14));
  $(".wax-seal").append(pixelSeal(color));
  $(".sheet-date").textContent = `${date} · ${city}`;
  if (snapshot) {
    try {
      const shot = snapshot();
      shot.setAttribute("role", "img");
      shot.setAttribute("aria-label", tr(`${city} 스노우볼`, `A snowball from ${city}`));
      const small = document.createElement("canvas");
      small.width = small.height = 60;
      const side = Math.min(shot.width, shot.height);
      small.getContext("2d").drawImage(shot, (shot.width - side) / 2, (shot.height - side) / 2, side, side, 0, 0, 60, 60);
      small.setAttribute("role", "img");
      small.setAttribute("aria-label", shot.getAttribute("aria-label"));
      $(".polaroid-photo").append(small);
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
      typeOut($(".paper-message"));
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
