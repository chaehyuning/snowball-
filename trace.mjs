const KEY = "snowball-trace";

export function trace(step, extra) {
  try {
    const t = JSON.parse(localStorage.getItem(KEY) || "{}");
    if (step === "start") {
      localStorage.setItem(KEY, JSON.stringify({ steps: [], info: extra || "" }));
      return;
    }
    let steps = t.steps || [];
    if (step === "back") steps = steps.filter((s) => s !== "left");
    else if (steps.at(-1) !== step) steps = [...steps, step];
    t.steps = steps.slice(-12);
    if (extra) t.info = extra;
    localStorage.setItem(KEY, JSON.stringify(t));
  } catch {}
}

export function lastCrash() {
  try {
    const t = JSON.parse(localStorage.getItem(KEY) || "null");
    if (!t || !t.steps?.length || ["ok", "left"].includes(t.steps.at(-1))) return null;
    return t;
  } catch {
    return null;
  }
}
