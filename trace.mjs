const KEY = "snowball-trace";

export function trace(step, extra) {
  try {
    const t = JSON.parse(localStorage.getItem(KEY) || "{}");
    if (step === "start") {
      localStorage.setItem(KEY, JSON.stringify({ steps: [], info: extra || "" }));
      return;
    }
    t.steps = [...(t.steps || []), step].slice(-12);
    if (extra) t.info = extra;
    localStorage.setItem(KEY, JSON.stringify(t));
  } catch {}
}

export function lastCrash() {
  try {
    const t = JSON.parse(localStorage.getItem(KEY) || "null");
    if (!t || !t.steps?.length || t.steps.at(-1) === "ok") return null;
    return t;
  } catch {
    return null;
  }
}
