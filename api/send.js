const crypto = require("crypto");
const { pipeline, readLetter, token } = require("./_store.js");

const PER_HOUR = 60;
const ABC = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const newId = () => Array.from({ length: 10 }, () => ABC[crypto.randomInt(ABC.length)]).join("");

async function readBody(req) {
  if (req.body !== undefined) return typeof req.body === "string" ? JSON.parse(req.body) : req.body;
  let raw = "";
  for await (const part of req) {
    raw += part;
    if (raw.length > 6000) throw new Error("too long");
  }
  return JSON.parse(raw);
}

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  const reply = (status, data) => {
    res.statusCode = status;
    res.end(JSON.stringify(data));
  };
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return reply(405, { error: "method" });
  }
  let from = "";
  try {
    from = new URL(req.headers.origin).host;
  } catch {}
  if (!from || from !== req.headers.host) return reply(403, { error: "origin" });
  if (!/^application\/json/.test(req.headers["content-type"] || "")) return reply(415, { error: "type" });

  let body;
  try {
    body = await readBody(req);
  } catch {
    return reply(400, { error: "body" });
  }
  const { landmark, lang, letter } = body || {};
  if (typeof landmark !== "string" || !/^[a-z]{2,20}$/.test(landmark)) return reply(400, { error: "landmark" });
  if (typeof letter !== "string" || !/^[A-Za-z0-9_-]+$/.test(letter) || !readLetter(letter)?.message.trim()) return reply(400, { error: "letter" });

  const ip = String(req.headers["x-real-ip"] || req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  const who = crypto.createHmac("sha256", token || "-").update(ip).digest("hex").slice(0, 24);
  const slot = `rate:${who}:${Math.floor(Date.now() / 3600000)}`;
  const query = new URLSearchParams({ landmark, ...(lang === "en" ? { lang: "en" } : {}), letter }).toString();
  try {
    const [count] = await pipeline([["INCR", slot], ["EXPIRE", slot, 3600]]);
    if (count > PER_HOUR) return reply(429, { error: "rate" });
    for (let i = 0; i < 3; i++) {
      const id = newId();
      const [ok] = await pipeline([["SET", `letter:${id}`, query, "NX"]]);
      if (ok === "OK") return reply(200, { id });
    }
    return reply(503, { error: "store" });
  } catch {
    return reply(503, { error: "store" });
  }
};
