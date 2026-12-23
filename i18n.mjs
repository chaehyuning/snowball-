const KEY = "snowball-lang";
export const pageQuery = () => {
  const own = new URLSearchParams(location.search);
  if (!own.has("l")) return own;
  const q = new URLSearchParams(document.querySelector('meta[name="letter-query"]')?.content || "down");
  if (own.has("lang")) q.set("lang", own.get("lang"));
  return q;
};
const pickLang = () => {
  const q = pageQuery().get("lang");
  if (q === "en" || q === "ko") {
    try {
      localStorage.setItem(KEY, q);
    } catch {}
    return q;
  }
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === "en" || saved === "ko") return saved;
  } catch {}
  const langs = navigator.languages?.length ? navigator.languages : [navigator.language || "ko"];
  if (langs.some((l) => String(l).toLowerCase().startsWith("ko"))) return "ko";
  try {
    if (Intl.DateTimeFormat().resolvedOptions().timeZone === "Asia/Seoul") return "ko";
  } catch {}
  return "en";
};

export const LANG = pickLang();
export const EN = LANG === "en";
export const tr = (ko, en) => (EN ? en : ko);

export const LABEL_EN = {
  japan: "Japan · Mount Fuji",
  korea: "Korea · N Seoul Tower",
  canada: "Canada · Château Frontenac",
  australia: "Australia · Sydney Opera House",
  finland: "Finland · Santa Claus Village",
  china: "China · Forbidden City",
  egypt: "Egypt · Pyramids of Giza",
  france: "France · Eiffel Tower",
  turkey: "Türkiye · Blue Mosque",
  spain: "Spain · Sagrada Família",
  bolivia: "Bolivia · Salar de Uyuni",
  taiwan: "Taiwan · Ximending",
};

export const sceneLabel = (scene) => (EN && LABEL_EN[scene.id]) || scene.label;

export function setLang(lang) {
  try {
    localStorage.setItem(KEY, lang);
  } catch {}
  const u = new URL(location.href);
  if (u.searchParams.has("l")) u.searchParams.set("lang", lang);
  else u.searchParams.delete("lang");
  location.replace(u.toString());
}

export function applyStatic(root = document) {
  document.documentElement.lang = LANG;
  if (!EN) return;
  document.querySelector('meta[name="description"]')?.setAttribute("content", "Shake world landmark snow globes and send them as letters.");
  document.querySelector('link[rel="manifest"]')?.setAttribute("href", "./manifest-en.webmanifest");
  for (const el of root.querySelectorAll("[data-en]")) el.textContent = el.dataset.en;
  for (const el of root.querySelectorAll("[data-en-label]")) {
    el.setAttribute("aria-label", el.dataset.enLabel);
    if (el.hasAttribute("title")) el.title = el.dataset.enTitle || el.dataset.enLabel;
  }
  for (const el of root.querySelectorAll("[data-scene]")) {
    const label = LABEL_EN[el.dataset.scene];
    if (!label) continue;
    el.setAttribute("aria-label", label);
    if (el.hasAttribute("title")) el.title = label;
  }
}
