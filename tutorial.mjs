import { tr, EN } from "./i18n.mjs";
// 처음 방문할 때만 나오는 단계별 튜토리얼과, ? 버튼으로 여는 도움말 창

const DONE_KEY = "snowball-tutorial-done";

const HELP = EN
  ? [
      ["Tap", "Particles rise and scatter."],
      ["Press and hold", "The longer you hold, the harder they burst."],
      ["Shake your phone", "Shake the phone itself and the particles swirl."],
      ["Letter", "Put a letter in this snowball and send it as a link. The recipient opens the envelope first."],
      ["Postcard", "Engrave the plate and save or share this scene as an image."],
      ["Drag", "3D snowballs turn up, down and around. 2D snowballs wobble."],
      ["Globe", "Tap Choose on the globe, spin it and pick a country."],
      ["Swipe", "On a phone, swipe left or right to change countries."],
      ["Sound · Music", "Turn sound effects and music on or off separately."],
      ["Keyboard", "Space to burst."],
    ]
  : [
      ["누르기", "입자가 솟아올라 흩날려요."],
      ["꾸욱 눌렀다 떼기", "오래 누를수록 세게 튕겨 나가요."],
      ["폰 흔들기", "휴대폰을 직접 흔들면 입자가 소용돌이쳐요."],
      ["편지", "지금 스노우볼에 편지를 담아 링크로 보내요. 받는 사람은 봉투부터 열어요."],
      ["엽서", "명판에 문구를 새겨 지금 장면을 이미지로 저장하거나 공유해요."],
      ["끌기", "3D 스노우볼은 위아래·좌우로 돌아가고, 2D 스노우볼은 흔들려요."],
      ["지구본", "지구본에서 고르기를 눌러 돌려 가며 나라를 골라요."],
      ["밀기", "휴대폰에서는 좌우로 밀면 다른 나라로 넘어가요."],
      ["소리 · 음악", "효과음과 배경음악을 따로 켜고 꺼요."],
      ["키보드", "Space 팡."],
    ];

// 각 단계: 비출 대상, 말풍선 문구, 사용자가 실제로 해 보면 넘어가는 이벤트
const STEPS = [
  {
    target: "#globe",
    title: tr("스노우볼을 눌러 보세요", "Tap the snowball"),
    text: tr("한 번 누르면 입자가 흩날려요.", "One tap sends the particles flying."),
    waitFor: "snowball:pop",
  },
  {
    target: "#globe",
    title: tr("이번엔 꾸욱 눌렀다 떼 보세요", "Now press, hold and let go"),
    text: tr("오래 누를수록 세게 튕겨 나가요.", "The longer you hold, the harder they burst."),
    waitFor: "snowball:pop",
    // 충분히 오래 눌러서 세게 터졌을 때만 다음 단계로
    accept: (e) => (e.detail?.power ?? 0) >= 0.85,
  },
  {
    target: ".scenes",
    title: tr("여기서 나라를 골라요", "Pick a country here"),
    text: matchMedia("(max-width: 640px)").matches
      ? tr("지구본을 누르거나 화면을 좌우로 빠르게 밀면 다른 나라로 가요.", "Tap the globe or flick left or right to travel.")
      : tr("지구본을 누르면 다른 나라로 가요. 스노우볼은 끌어서 이리저리 돌려 보세요.", "Tap the globe to travel. Drag the snowball to turn it around."),
  },
  {
    target: ".tools-more-toggle",
    title: tr("설명은 언제든 여기서", "Help is always here"),
    text: tr("···를 누르면 소리, 엽서, 조작법이 있어요.", "Tap ··· for sound, postcards and controls."),
  },
];

let ui = null;
let index = 0;
let cleanup = null;

export function tutorialDone() {
  try {
    return localStorage.getItem(DONE_KEY) === "1";
  } catch {
    return false;
  }
}

function markDone() {
  try {
    localStorage.setItem(DONE_KEY, "1");
  } catch {}
}

function build() {
  const spot = document.createElement("div");
  spot.className = "tour-spot";
  const bubble = document.createElement("div");
  bubble.className = "tour-bubble";
  bubble.setAttribute("role", "dialog");
  bubble.setAttribute("aria-live", "polite");
  bubble.innerHTML = `
    <p class="tour-step"></p>
    <p class="tour-title"></p>
    <p class="tour-text"></p>
    <div class="tour-actions">
      <button type="button" class="tour-skip">${tr("건너뛰기", "Skip")}</button>
      <button type="button" class="tour-next">${tr("다음", "Next")}</button>
    </div>
  `;
  document.body.append(spot, bubble);
  bubble.querySelector(".tour-skip").addEventListener("click", finish);
  bubble.querySelector(".tour-next").addEventListener("click", next);
  window.addEventListener("resize", place);
  return {
    spot,
    bubble,
    step: bubble.querySelector(".tour-step"),
    title: bubble.querySelector(".tour-title"),
    text: bubble.querySelector(".tour-text"),
    next: bubble.querySelector(".tour-next"),
  };
}

export function startTutorial() {
  if (!ui) ui = build();
  index = 0;
  ui.spot.hidden = false;
  ui.bubble.hidden = false;
  // 안내 중에는 폰 아래 고정 소개 띠를 숨김: 띠가 말풍선 버튼을 덮어 눌리지 않았음
  document.body.classList.add("tour-open");
  show();
}

function show() {
  cleanup?.();
  cleanup = null;
  const s = STEPS[index];
  ui.step.textContent = `${index + 1} / ${STEPS.length}`;
  ui.title.textContent = s.title;
  ui.text.textContent = s.text;
  ui.next.textContent = index === STEPS.length - 1 ? tr("시작하기", "Start") : tr("다음", "Next");
  if (s.waitFor) {
    // 직접 해 보면 잠깐 뒤 다음 단계로
    const handler = (e) => {
      if (s.accept && !s.accept(e)) return;
      window.removeEventListener(s.waitFor, handler);
      setTimeout(next, 700);
    };
    window.addEventListener(s.waitFor, handler);
    cleanup = () => window.removeEventListener(s.waitFor, handler);
  }
  place();
}

function next() {
  if (!ui || ui.bubble.hidden) return;
  if (index >= STEPS.length - 1) finish();
  else {
    index++;
    show();
  }
}

function finish() {
  cleanup?.();
  cleanup = null;
  markDone();
  if (!ui) return;
  ui.spot.hidden = true;
  ui.bubble.hidden = true;
  document.body.classList.remove("tour-open");
}

// 대상 둘레를 밝게 비추고, 말풍선을 대상 옆이나 아래 빈 곳에 둠
function place() {
  if (!ui || ui.bubble.hidden) return;
  const target = document.querySelector(STEPS[index].target);
  if (!target) return;
  const r = target.getBoundingClientRect();
  const pad = 8;
  const s = ui.spot.style;
  s.setProperty("--x", `${r.left + r.width / 2}px`);
  s.setProperty("--y", `${r.top + r.height / 2}px`);
  s.setProperty("--rx", `${r.width / 2 + pad}px`);
  s.setProperty("--ry", `${r.height / 2 + pad}px`);
  s.setProperty("--feather", `${Math.max(6, Math.round(Math.min(r.width, r.height) * 0.18))}px`);
  const b = ui.bubble.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let x;
  let y;
  if (r.left - b.width - 16 > 8) {
    // 대상 왼쪽에 자리가 있으면 왼쪽
    x = r.left - b.width - 16;
    y = r.top + r.height / 2 - b.height / 2;
  } else if (r.bottom + 12 + b.height < vh - 8) {
    // 대상 아래에 자리가 있으면 아래
    x = r.left + r.width / 2 - b.width / 2;
    y = r.bottom + 12;
  } else if (r.top - 12 - b.height > 8) {
    // 아래가 모자라면 대상 위
    x = r.left + r.width / 2 - b.width / 2;
    y = r.top - 12 - b.height;
  } else {
    // 아니면 화면 아래쪽 가운데 (대상 아래쪽을 조금 가림)
    x = (vw - b.width) / 2;
    y = vh - b.height - 16;
  }
  x = Math.max(12, Math.min(vw - b.width - 12, x));
  y = Math.max(12, Math.min(vh - b.height - 12, y));
  ui.bubble.style.left = `${x}px`;
  ui.bubble.style.top = `${y}px`;
}

// ── 도움말 창 ───────────────────────────────────────────────

let help = null;

export function openHelp() {
  if (!help) {
    help = document.createElement("div");
    help.className = "help";
    help.hidden = true;
    help.setAttribute("role", "dialog");
    help.setAttribute("aria-modal", "true");
    help.setAttribute("aria-label", tr("조작법", "How to play"));
    help.innerHTML = `
      <div class="help-card">
        <p class="help-title">${tr("이렇게 즐겨요", "How to play")}</p>
        <dl class="help-list">
          ${HELP.map(([k, d]) => `<dt>${k}</dt><dd>${d}</dd>`).join("")}
        </dl>
        <div class="help-actions">
          <button type="button" class="help-replay">${tr("튜토리얼 다시 보기", "Replay tutorial")}</button>
          <button type="button" class="help-close">${tr("닫기", "Close")}</button>
        </div>
      </div>
    `;
    document.body.append(help);
    const close = () => (help.hidden = true);
    help.querySelector(".help-close").addEventListener("click", close);
    help.querySelector(".help-replay").addEventListener("click", () => {
      close();
      startTutorial();
    });
    help.addEventListener("click", (e) => e.target === help && close());
    help.addEventListener("keydown", (e) => {
      if (e.key === "Escape") close();
      e.stopPropagation();
    });
  }
  help.hidden = false;
  help.querySelector(".help-close").focus();
}
