const CW = 520;
const CH = 760;
const K = 0.82;
const OX = CW / 2 - 200 * K;
const OY = 205;
const DUR = 1200;

const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

export function openExploded({ layers, globe, base, groundAt, particles, particleKind, landmark, particleName, plate }) {
  const el = document.createElement("div");
  el.className = "explode-view";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-modal", "true");
  el.setAttribute("aria-label", `${landmark} 스노우볼 분해도`);
  el.innerHTML = `
    <p class="explode-title"></p>
    <canvas class="explode-canvas"></canvas>
    <div class="explode-actions">
      <button type="button" class="explode-toggle-btn">합치기</button>
      <button type="button" class="explode-close">닫기</button>
    </div>`;
  el.querySelector(".explode-title").textContent = `${landmark} 스노우볼 분해도`;
  document.body.append(el);
  document.body.classList.add("letter-open", "explode-open");

  const canvas = el.querySelector("canvas");
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = CW * dpr;
  canvas.height = CH * dpr;
  const g = canvas.getContext("2d");

  const groundTop = Math.min(...[0, 0.25, 0.5, 0.75, 1].map((f) => groundAt(globe.x - globe.r + 2 * globe.r * f)));
  const cut = (x) => groundAt(x) + 6;
  const bottom = globe.y + globe.r;

  const shell = document.createElement("canvas");
  shell.width = 400 * dpr;
  shell.height = 600 * dpr;
  {
    const s = shell.getContext("2d");
    s.scale(dpr, dpr);
    s.save();
    s.beginPath();
    s.arc(globe.x, globe.y, globe.r - 6, 0, Math.PI * 2);
    s.clip();
    s.globalCompositeOperation = particleKind.blend || "source-over";
    const pick = particles.length ? particles : [];
    const n = Math.min(90, pick.length * 2);
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < n; i++) {
      const p = { ...pick[i % pick.length] };
      const a = rnd() * Math.PI * 2;
      const r = Math.sqrt(rnd()) * (globe.r - 14);
      p.x = globe.x + Math.cos(a) * r;
      p.y = globe.y + Math.sin(a) * r * 0.92;
      try {
        particleKind.draw(s, p, 4000 + i * 97);
      } catch {}
    }
    s.restore();
  }

  const clipCircle = () => {
    g.beginPath();
    g.arc(globe.x, globe.y, globe.r, 0, Math.PI * 2);
    g.clip();
  };
  const clipAbove = () => {
    g.beginPath();
    g.moveTo(0, -200);
    g.lineTo(400, -200);
    for (let x = 400; x >= 0; x -= 5) g.lineTo(x, cut(x));
    g.closePath();
    g.clip();
  };
  const clipBelow = () => {
    g.beginPath();
    g.moveTo(0, 800);
    g.lineTo(400, 800);
    for (let x = 400; x >= 0; x -= 5) g.lineTo(x, cut(x));
    g.closePath();
    g.clip();
  };
  const img = (layer) => g.drawImage(layer, 0, 0, 400, 600);

  const discY = (groundTop + bottom) / 2 + 6;
  const discRx = globe.r * 0.92;
  const discRy = 30;

  const parts = [
    {
      key: "plate",
      dy: 178,
      label: "바닥판",
      side: "right",
      anchor: [base.bottomRx + 4, base.bottom + 6],
      draw() {
        g.fillStyle = "#0b0707";
        g.beginPath();
        g.ellipse(globe.x, base.bottom + 8, base.bottomRx + 6, base.ry + 4, 0, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = "#2a1d19";
        g.beginPath();
        g.ellipse(globe.x, base.bottom + 4, base.bottomRx + 6, base.ry + 4, 0, 0, Math.PI * 2);
        g.fill();
        g.strokeStyle = "rgba(255,255,255,0.12)";
        g.lineWidth = 1;
        g.beginPath();
        g.ellipse(globe.x, base.bottom + 4, base.bottomRx - 18, base.ry - 2, 0, 0, Math.PI * 2);
        g.stroke();
      },
    },
    {
      key: "base",
      dy: 122,
      label: "받침대",
      side: "right",
      anchor: [base.bottomRx - 14, (base.top + base.bottom) / 2 + 14],
      extra: { label: plate ? `명판 · ${plate}` : "명판", side: "left", anchor: [-40, base.top + 50] },
      draw() {
        img(layers.baseBack);
        img(layers.baseFront);
      },
    },
    {
      key: "ring",
      dy: 70,
      label: "고정 링",
      side: "left",
      anchor: [-(base.topRx + 4), base.top - 4],
      draw() {
        const gold = g.createLinearGradient(globe.x - base.topRx, 0, globe.x + base.topRx, 0);
        gold.addColorStop(0, "#7a5a22");
        gold.addColorStop(0.45, "#f1d58e");
        gold.addColorStop(0.6, "#c9a24e");
        gold.addColorStop(1, "#6e5020");
        g.strokeStyle = gold;
        g.lineWidth = 6;
        g.beginPath();
        g.ellipse(globe.x, base.top - 4, base.topRx + 4, base.ry + 2, 0, 0, Math.PI * 2);
        g.stroke();
        g.strokeStyle = "rgba(255,240,200,0.5)";
        g.lineWidth = 1;
        g.beginPath();
        g.ellipse(globe.x, base.top - 6, base.topRx + 2, base.ry, 0, Math.PI, Math.PI * 2);
        g.stroke();
      },
    },
    {
      key: "ground",
      dy: 12,
      label: "지면",
      side: "left",
      anchor: [-discRx + 10, discY],
      draw(p) {
        if (p < 1) {
          g.save();
          g.globalAlpha = 1 - p;
          clipCircle();
          clipBelow();
          img(layers.scene);
          g.restore();
        }
        if (p > 0) {
          g.save();
          g.globalAlpha = p;
          g.fillStyle = "#1a1410";
          g.beginPath();
          g.ellipse(globe.x, discY + 9, discRx, discRy, 0, 0, Math.PI * 2);
          g.fill();
          g.beginPath();
          g.ellipse(globe.x, discY, discRx, discRy, 0, 0, Math.PI * 2);
          g.clip();
          const sy = groundTop - 2;
          const ey = Math.min(bottom - 12, sy + 40);
          const half = Math.sqrt(Math.max(0, globe.r ** 2 - (ey - globe.y) ** 2)) - 4;
          const sc = layers.scene.width / 400;
          g.drawImage(layers.scene, (globe.x - half) * sc, sy * sc, 2 * half * sc, (ey - sy) * sc, globe.x - discRx, discY - discRy, discRx * 2, discRy * 2);
          const rim = g.createLinearGradient(0, discY - discRy, 0, discY + discRy);
          rim.addColorStop(0, "rgba(255,255,255,0.12)");
          rim.addColorStop(0.5, "rgba(255,255,255,0)");
          rim.addColorStop(1, "rgba(0,0,0,0.25)");
          g.fillStyle = rim;
          g.fillRect(globe.x - discRx, discY - discRy, discRx * 2, discRy * 2);
          g.restore();
        }
      },
    },
    {
      key: "sky",
      dy: -70,
      label: `${landmark} · 하늘`,
      side: "right",
      anchor: [globe.r * 0.78, globe.y - 10],
      draw() {
        g.save();
        clipCircle();
        clipAbove();
        img(layers.scene);
        g.restore();
      },
    },
    {
      key: "shell",
      dy: -165,
      label: particleName || "흩날리는 입자",
      side: "left",
      anchor: [-globe.r * 0.7, globe.y - 30],
      draw(p) {
        g.save();
        g.globalAlpha = 0.25 + 0.75 * p;
        g.drawImage(shell, 0, 0, 400, 600);
        g.restore();
        if (p > 0) {
          g.save();
          g.globalAlpha = 0.5 * p;
          g.strokeStyle = "rgba(220,235,255,0.6)";
          g.lineWidth = 1;
          g.setLineDash([3, 4]);
          g.beginPath();
          g.arc(globe.x, globe.y, globe.r - 6, 0, Math.PI * 2);
          g.stroke();
          g.restore();
        }
      },
    },
    {
      key: "glass",
      dy: -265,
      label: "유리 돔",
      side: "right",
      anchor: [globe.r * 0.74, globe.y - globe.r * 0.55],
      draw(p) {
        const dome = () => {
          g.beginPath();
          g.rect(0, -400, 400, globe.y + 400 + 1);
          g.clip();
        };
        g.save();
        if (p < 1) {
          g.save();
          g.globalAlpha = 1 - p;
          img(layers.glass);
          g.restore();
        }
        if (p > 0) {
          g.globalAlpha = p;
          dome();
          const fill = g.createRadialGradient(globe.x - 50, globe.y - 60, 10, globe.x, globe.y, globe.r);
          fill.addColorStop(0, "rgba(255,255,255,0.16)");
          fill.addColorStop(1, "rgba(190,210,240,0.06)");
          g.fillStyle = fill;
          g.beginPath();
          g.arc(globe.x, globe.y, globe.r, Math.PI, 0);
          g.fill();
          g.strokeStyle = "rgba(220,235,255,0.5)";
          g.lineWidth = 1.5;
          g.stroke();
          img(layers.glass);
          g.restore();
          g.save();
          g.globalAlpha = p;
          g.strokeStyle = "rgba(220,235,255,0.55)";
          g.lineWidth = 1.5;
          g.beginPath();
          g.ellipse(globe.x, globe.y, globe.r, globe.r * 0.16, 0, 0, Math.PI * 2);
          g.stroke();
          g.fillStyle = "rgba(200,220,250,0.05)";
          g.fill();
        }
        g.restore();
      },
    },
  ];

  const order = ["plate", "base", "ring", "ground", "sky", "shell", "glass"];
  let p = 1;
  let from = 0;
  let to = 1;
  let t0 = performance.now();
  let raf = 0;

  const offset = (part, q) => {
    const i = order.indexOf(part.key);
    const local = Math.min(1, Math.max(0, (q - i * 0.035) / (1 - 0.035 * (order.length - 1))));
    return ease(local);
  };

  const toCanvas = (x, y, dy) => [OX + x * K, OY + (y + dy) * K];

  const label = (text, side, ax, ay, alpha) => {
    const tx = side === "right" ? CW - 6 : 6;
    const lx = side === "right" ? CW - 92 : 92;
    g.save();
    g.globalAlpha = alpha;
    g.strokeStyle = "rgba(236,235,232,0.55)";
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(ax, ay);
    g.lineTo(lx, ay);
    g.stroke();
    g.fillStyle = "#ecebe8";
    g.beginPath();
    g.arc(ax, ay, 2.5, 0, Math.PI * 2);
    g.fill();
    g.font = "600 15px Pretendard, sans-serif";
    g.textAlign = side === "right" ? "right" : "left";
    const [first, ...rest] = text.split(" · ");
    g.textBaseline = "bottom";
    g.fillText(first, tx, ay - 4, 112);
    if (rest.length) {
      g.textBaseline = "top";
      g.fillStyle = "rgba(236,235,232,0.6)";
      g.font = "500 13px Pretendard, sans-serif";
      g.fillText(rest.join(" · "), tx, ay + 4, 112);
    }
    g.restore();
  };

  const render = (q) => {
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, CW, CH);
    g.save();
    g.strokeStyle = "rgba(236,235,232,0.12)";
    g.setLineDash([4, 6]);
    g.beginPath();
    g.moveTo(CW / 2, 10);
    g.lineTo(CW / 2, CH - 10);
    g.stroke();
    g.restore();
    for (const key of order) {
      const part = parts.find((x) => x.key === key);
      const k = offset(part, q);
      g.save();
      g.translate(OX, OY + part.dy * k * K);
      g.scale(K, K);
      part.draw(k);
      g.restore();
    }
    const labelAlpha = Math.max(0, (q - 0.75) / 0.25);
    if (labelAlpha > 0)
      for (const part of parts) {
        const k = offset(part, q);
        for (const l of [part, part.extra].filter(Boolean)) {
          const [ax, ay] = toCanvas(globe.x + l.anchor[0], l.anchor[1], part.dy * k);
          label(l.label, l.side, ax, ay, labelAlpha);
        }
      }
  };

  const tick = (now) => {
    const f = Math.min(1, (now - t0) / DUR);
    p = from + (to - from) * f;
    render(p);
    if (f < 1) raf = requestAnimationFrame(tick);
  };
  const play = (target) => {
    cancelAnimationFrame(raf);
    from = p;
    to = target;
    t0 = performance.now();
    raf = requestAnimationFrame(tick);
    el.querySelector(".explode-toggle-btn").textContent = target ? "합치기" : "펼치기";
  };

  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  p = 0;
  if (reduce) {
    p = 1;
    render(1);
  } else play(1);

  const close = () => {
    cancelAnimationFrame(raf);
    el.remove();
    document.body.classList.remove("letter-open", "explode-open");
    document.removeEventListener("keydown", onKey);
  };
  const onKey = (e) => e.key === "Escape" && close();
  document.addEventListener("keydown", onKey);
  el.querySelector(".explode-toggle-btn").addEventListener("click", () => play(to ? 0 : 1));
  canvas.addEventListener("click", () => play(to ? 0 : 1));
  el.querySelector(".explode-close").addEventListener("click", close);
  el.querySelector(".explode-close").focus();
}
