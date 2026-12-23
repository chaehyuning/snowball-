const env = process.env;
const url = env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL || "";
const token = env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN || "";

async function pipeline(commands) {
  if (!url || !token) throw new Error("no store");
  const res = await fetch(`${url.replace(/\/$/, "")}/pipeline`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(commands),
    signal: AbortSignal.timeout(3000),
  });
  if (!res.ok) throw new Error(`store ${res.status}`);
  const out = await res.json();
  if (!Array.isArray(out) || out.some((r) => r.error)) throw new Error("store error");
  return out.map((r) => r.result);
}

const MAX_CODE = 4000;
function readLetter(code) {
  if (typeof code !== "string" || code.length > MAX_CODE) return null;
  try {
    const d = JSON.parse(Buffer.from(code.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
    if (!d || typeof d !== "object" || Array.isArray(d)) return null;
    const clip = (v, n) => (typeof v === "string" ? v.slice(0, n) : "");
    return { from: clip(d.f, 20), to: clip(d.t, 20), message: clip(d.m, 200) };
  } catch {
    return null;
  }
}

const isId = (id) => /^[A-Za-z0-9]{10}$/.test(id || "");

module.exports = { pipeline, readLetter, isId, token };
