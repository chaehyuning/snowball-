import * as THREE from "./vendor/three.module.min.js";
import { EffectComposer, RenderPass, GTAOPass, OutputPass } from "./vendor/three-post.mjs";

const GY = -0.55;
const DISC_R = 0.82;
const TAU = Math.PI * 2;
const V = (x, y, z) => new THREE.Vector3(x, y, z);

let seed = 1;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const pick = (a) => a[Math.floor(rnd() * a.length)];
const lerp = (a, b, t) => a + (b - a) * t;
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

function ctex(w, h, draw, { flip = false, repeat = false } = {}) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  draw(c.getContext("2d"), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  if (repeat || flip) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (flip) t.repeat.x = -1;
  return t;
}

const std = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0, ...o });
const metal = (color, rough = 0.28) => new THREE.MeshStandardMaterial({ color, metalness: 1, roughness: rough });

function shade(o, cast = true) {
  o.traverse((m) => {
    if (m.isMesh) {
      m.castShadow = cast;
      m.receiveShadow = true;
    }
  });
  return o;
}

function mesh(geo, mat, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  return m;
}

function seg(a, b, r, mat) {
  const d = new THREE.Vector3().subVectors(b, a);
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, d.length(), 6), mat);
  m.position.copy(a).addScaledVector(d, 0.5);
  m.quaternion.setFromUnitVectors(V(0, 1, 0), d.normalize());
  return m;
}

function segMatrix(a, b, r, out = new THREE.Matrix4()) {
  const d = new THREE.Vector3().subVectors(b, a);
  const len = d.length();
  const q = new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), d.clone().normalize());
  return out.compose(a.clone().addScaledVector(d, 0.5), q, V(r, len, r));
}

function noise(c, w, h, n, colors, size = 3) {
  for (let i = 0; i < n; i++) {
    c.fillStyle = pick(colors);
    c.fillRect(rnd() * w, rnd() * h, size * (0.5 + rnd()), size * (0.5 + rnd()));
  }
}

function facadeTex({ base, mortar, win, frame, cols = 2, rows = 2, arch = false, lit = 0, band }) {
  return ctex(256, 256, (c, w, h) => {
    c.fillStyle = base;
    c.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 8) {
      for (let x = (y / 8) % 2 ? -10 : 0; x < w; x += 20) {
        c.fillStyle = `rgba(${rnd() < 0.5 ? "0,0,0" : "255,255,255"},${0.04 + rnd() * 0.06})`;
        c.fillRect(x + 1, y + 1, 18, 6);
      }
    }
    c.strokeStyle = mortar;
    c.lineWidth = 0.6;
    for (let y = 0; y < h; y += 8) {
      c.beginPath();
      c.moveTo(0, y);
      c.lineTo(w, y);
      c.stroke();
    }
    if (band) {
      c.fillStyle = band;
      c.fillRect(0, h - 10, w, 6);
    }
    const cw = w / cols;
    const rh = h / rows;
    for (let i = 0; i < cols; i++)
      for (let j = 0; j < rows; j++) {
        const x = i * cw + cw * 0.3;
        const y = j * rh + rh * 0.2;
        const ww = cw * 0.4;
        const hh = rh * 0.58;
        c.fillStyle = frame;
        c.fillRect(x - 3, y - 3, ww + 6, hh + 6);
        if (arch) {
          c.beginPath();
          c.arc(x + ww / 2, y - 3, ww / 2 + 3, Math.PI, 0);
          c.fill();
        }
        const g = c.createLinearGradient(0, y, 0, y + hh);
        const on = rnd() < lit;
        g.addColorStop(0, on ? "#ffe2a0" : win);
        g.addColorStop(1, on ? "#f2b35c" : "#1c2230");
        c.fillStyle = g;
        c.fillRect(x, y, ww, hh);
        c.fillStyle = frame;
        c.fillRect(x + ww / 2 - 1, y, 2, hh);
        c.fillRect(x, y + hh / 2 - 1, ww, 2);
        c.fillStyle = "rgba(255,255,255,0.18)";
        c.fillRect(x + 2, y + 2, ww * 0.35, hh * 0.3);
      }
  }, { repeat: true });
}

function roofTex(base, seam, { tiles = false } = {}) {
  return ctex(256, 256, (c, w, h) => {
    c.fillStyle = base;
    c.fillRect(0, 0, w, h);
    noise(c, w, h, 900, ["rgba(255,255,255,0.08)", "rgba(0,0,0,0.08)"], 4);
    c.strokeStyle = seam;
    c.lineWidth = tiles ? 3 : 1.5;
    for (let x = 0; x < w; x += tiles ? 12 : 16) {
      c.beginPath();
      c.moveTo(x, 0);
      c.lineTo(x, h);
      c.stroke();
    }
    if (tiles)
      for (let y = 0; y < h; y += 14) {
        c.strokeStyle = "rgba(0,0,0,0.18)";
        c.lineWidth = 1;
        c.beginPath();
        c.moveTo(0, y);
        c.lineTo(w, y);
        c.stroke();
      }
  }, { repeat: true });
}

function texFor(tex, rx, ry) {
  const t = tex.clone();
  t.needsUpdate = true;
  t.repeat.set(rx, ry);
  return t;
}

function facadeBox(w, h, d, tex, unit, roofColor = 0x6b5a50) {
  const side = (a) => std(0xffffff, { map: texFor(tex, Math.max(1, Math.round(a / unit)), Math.max(1, Math.round(h / unit))), roughness: 0.85 });
  const top = std(roofColor);
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), [side(d), side(d), top, top, side(w), side(w)]);
  m.position.y = h / 2;
  return m;
}

function geoFrom(tris, uvScale = 5) {
  const pos = [];
  const uv = [];
  for (const [a, b, c] of tris)
    for (const p of [a, b, c]) {
      pos.push(p.x, p.y, p.z);
      uv.push((p.x + p.z) * uvScale, p.y * uvScale * 1.6);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

function hipRoof(w, d, h, over = 0.012) {
  const swap = d > w;
  const W = (swap ? d : w) / 2 + over;
  const D = (swap ? w : d) / 2 + over;
  const r = Math.max(0, W - D);
  const A = V(-W, 0, -D);
  const B = V(W, 0, -D);
  const C = V(W, 0, D);
  const Dd = V(-W, 0, D);
  const R1 = V(-r, h, 0);
  const R2 = V(r, h, 0);
  const g = geoFrom([
    [Dd, C, R2],
    [Dd, R2, R1],
    [B, A, R1],
    [B, R1, R2],
    [C, B, R2],
    [A, Dd, R1],
    [A, B, C],
    [A, C, Dd],
  ]);
  if (swap) g.rotateY(Math.PI / 2);
  return g;
}

function gableRoof(w, d, h, over = 0.008) {
  const W = w / 2 + over;
  const D = d / 2 + over;
  const A = V(-W, 0, -D);
  const B = V(W, 0, -D);
  const C = V(W, 0, D);
  const Dd = V(-W, 0, D);
  const R1 = V(-W, h, 0);
  const R2 = V(W, h, 0);
  return geoFrom([
    [Dd, C, R2],
    [Dd, R2, R1],
    [B, A, R1],
    [B, R1, R2],
    [C, B, R2],
    [A, Dd, R1],
  ]);
}

function curvedRoof(w, d, h, { curl = 0.35, power = 1.55, n = 28 } = {}) {
  const W = w / 2;
  const D = d / 2;
  const m = Math.min(W, D);
  const pos = [];
  const uv = [];
  const idx = [];
  for (let j = 0; j <= n; j++)
    for (let i = 0; i <= n; i++) {
      const u = (i / n) * 2 - 1;
      const v = (j / n) * 2 - 1;
      const x = u * W;
      const z = v * D;
      const t = Math.min(W - Math.abs(x), D - Math.abs(z)) / m;
      const corner = Math.abs(u) ** 6 * Math.abs(v) ** 6;
      const edge = Math.max(Math.abs(u), Math.abs(v)) ** 10;
      const y = h * Math.max(0, t) ** power + h * curl * corner + h * 0.06 * edge;
      pos.push(x, y, z);
      uv.push(u * 4 * (W / m), v * 4 * (D / m));
    }
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const a = j * (n + 1) + i;
      idx.push(a, a + n + 1, a + 1, a + 1, a + n + 1, a + n + 2);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function blobTree({ h, r, colors, trunk = 0x5a3a2a, n = 30, shape = "round", seedTrunk = true }) {
  const g = new THREE.Group();
  const bark = std(trunk, { roughness: 0.95 });
  const top = V((rnd() - 0.5) * 0.02, h * 0.62, (rnd() - 0.5) * 0.02);
  const curve = new THREE.CatmullRomCurve3([V(0, 0, 0), V(0.01, h * 0.25, 0), V(-0.01, h * 0.45, 0.005), top]);
  g.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 12, h * 0.045, 7, false), bark));
  if (seedTrunk)
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * TAU + rnd();
      const s = V(0, h * (0.4 + k * 0.08), 0);
      const e = V(Math.cos(a) * r * 0.55, h * (0.62 + rnd() * 0.12), Math.sin(a) * r * 0.55);
      g.add(seg(s, e, h * 0.018, bark));
    }
  const count = Math.max(12, n * 11);
  const inst = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), std(0xffffff, { roughness: 0.9 }), count);
  const dm = new THREE.Object3D();
  const col = new THREE.Color();
  const clumps = [];
  const nc = Math.max(3, Math.round(n / 8));
  for (let c = 0; c < nc; c++) {
    const a = rnd() * TAU;
    if (shape === "cone") {
      const y = h * (0.38 + (c / nc) * 0.58);
      const rr = r * (1 - (y / h - 0.38) / 0.65) * 0.55;
      clumps.push([V(Math.cos(a) * rr, y, Math.sin(a) * rr), r * (0.55 - (c / nc) * 0.3)]);
    } else {
      const ph = Math.acos(2 * rnd() - 1) * 0.8;
      clumps.push([V(Math.cos(a) * Math.sin(ph) * r * 0.62, h * 0.72 + Math.cos(ph) * r * 0.45, Math.sin(a) * Math.sin(ph) * r * 0.62), r * (0.45 + rnd() * 0.15)]);
    }
  }
  for (let i = 0; i < count; i++) {
    const [cp, cr] = clumps[i % clumps.length];
    const u = rnd() * TAU;
    const v = Math.acos(2 * rnd() - 1);
    const d = cr * Math.cbrt(rnd());
    const p = V(Math.cos(u) * Math.sin(v) * d, Math.cos(v) * d * 0.8, Math.sin(u) * Math.sin(v) * d).add(cp);
    dm.position.copy(p);
    dm.scale.setScalar(r * (0.055 + rnd() * 0.05));
    dm.rotation.set(rnd() * 3, rnd() * 3, 0);
    dm.updateMatrix();
    inst.setMatrixAt(i, dm.matrix);
    const up = (p.y - cp.y) / cr;
    col.set(pick(colors)).multiplyScalar(0.82 + 0.25 * Math.max(-1, Math.min(1, up)) + rnd() * 0.08);
    inst.setColorAt(i, col);
  }
  g.add(inst);
  return shade(g);
}

function litter(n, rMin, rMax, colors, size, yOf = () => 0, filter = () => true) {
  const inst = new THREE.InstancedMesh(new THREE.CircleGeometry(1, 6), std(0xffffff, { roughness: 0.9, side: THREE.DoubleSide }), n);
  const dm = new THREE.Object3D();
  const col = new THREE.Color();
  let k = 0;
  for (let i = 0; i < n * 4 && k < n; i++) {
    const a = rnd() * TAU;
    const r = rMin + (rMax - rMin) * Math.sqrt(rnd());
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    if (!filter(x, z)) continue;
    dm.position.set(x, GY + yOf(x, z) + 0.002 + rnd() * 0.004, z);
    dm.rotation.set(-Math.PI / 2 + (rnd() - 0.5) * 0.4, 0, rnd() * TAU);
    dm.scale.set(size * (0.6 + rnd() * 0.8), size * (0.4 + rnd() * 0.5), 1);
    dm.updateMatrix();
    inst.setMatrixAt(k, dm.matrix);
    inst.setColorAt(k, col.set(pick(colors)));
    k++;
  }
  inst.count = k;
  inst.receiveShadow = true;
  return inst;
}

function envMap(renderer) {
  const env = new THREE.Scene();
  env.add(new THREE.Mesh(new THREE.SphereGeometry(10, 24, 12), new THREE.MeshBasicMaterial({ color: 0xdedcd8, side: THREE.BackSide })));
  const panel = (x, y, z, w, h, c) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: c, side: THREE.DoubleSide, toneMapped: false }));
    m.position.set(x, y, z);
    m.lookAt(0, 0, 0);
    env.add(m);
  };
  const hot = (k) => new THREE.Color(1, 0.98, 0.95).multiplyScalar(k);
  panel(-4, 5, 4, 5, 2.4, hot(6));
  panel(5, 3, 2, 1.6, 5, hot(3));
  panel(-5, 1, -3, 1.4, 4, hot(2));
  panel(2, 6, -3, 3, 1.2, hot(4));
  panel(0, -7, 0, 9, 9, 0x5a5652);
  const pm = new THREE.PMREMGenerator(renderer);
  const tex = pm.fromScene(env, 0.035).texture;
  pm.dispose();
  return tex;
}

function makeGlass() {
  const mat = () =>
    new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      metalness: 0,
      roughness: 0,
      transmission: 1,
      thickness: 0,
      ior: 1.5,
      specularIntensity: 1,
      envMapIntensity: 1.2,
      transparent: true,
      depthWrite: false,
    });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 96, 48, 0, TAU, 0, Math.PI / 2), mat());
  const lip = new THREE.Mesh(new THREE.TorusGeometry(1, 0.012, 10, 128), new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.1, transmission: 0.6, thickness: 0.02, transparent: true, opacity: 0, depthWrite: false }));
  lip.rotation.x = Math.PI / 2;
  const domeGroup = new THREE.Group();
  domeGroup.add(dome, lip);
  dome.userData.noAO = lip.userData.noAO = true;
  const lowMat = mat();
  const low = new THREE.Mesh(new THREE.SphereGeometry(1, 96, 32, 0, TAU, Math.PI / 2, Math.acos(-0.79) - Math.PI / 2), lowMat);
  low.userData.noAO = true;
  return { domeGroup, lip, low, lowMat };
}

function skyPanel(tex, rim) {
  const g = new THREE.Group();
  const theta = Math.acos(GY / 0.92);
  const front = new THREE.Mesh(new THREE.SphereGeometry(0.92, 72, 36, Math.PI, Math.PI, 0, theta), new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide }));
  const back = new THREE.Mesh(new THREE.SphereGeometry(0.935, 72, 36, Math.PI, Math.PI, 0, theta), std(rim, { roughness: 0.6 }));
  const edge = std(rim, { roughness: 0.5 });
  const meridian = (phi) =>
    Array.from({ length: 25 }, (_, i) => {
      const t = (i / 24) * theta;
      return V(-0.928 * Math.cos(phi) * Math.sin(t), 0.928 * Math.cos(t), 0.928 * Math.sin(phi) * Math.sin(t));
    });
  const bottom = Array.from({ length: 49 }, (_, i) => {
    const phi = Math.PI + (i / 48) * Math.PI;
    return V(-0.928 * Math.cos(phi) * Math.sin(theta), 0.928 * Math.cos(theta), 0.928 * Math.sin(phi) * Math.sin(theta));
  });
  for (const p of [meridian(Math.PI), meridian(TAU), bottom]) g.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(p), 48, 0.009, 6, false), edge));
  g.add(front, back);
  g.traverse((o) => (o.userData.noAO = true));
  return g;
}

function terrain(topTex, side, h = 0.1) {
  const g = new THREE.Group();
  const sideTex = ctex(512, 64, (c, w, hh) => {
    const gr = c.createLinearGradient(0, 0, 0, hh);
    gr.addColorStop(0, side[0]);
    gr.addColorStop(1, side[1]);
    c.fillStyle = gr;
    c.fillRect(0, 0, w, hh);
    noise(c, w, hh, 600, ["rgba(0,0,0,0.12)", "rgba(255,255,255,0.08)"], 3);
  }, { repeat: true });
  sideTex.repeat.set(4, 1);
  g.add(mesh(new THREE.CylinderGeometry(DISC_R, DISC_R * 0.985, h, 96, 1, true), std(0xffffff, { map: sideTex, roughness: 0.95 }), 0, GY - h / 2, 0));
  const top = mesh(new THREE.CircleGeometry(DISC_R, 96), std(0xffffff, { map: topTex, roughness: 0.92 }), 0, GY, 0);
  top.rotation.x = -Math.PI / 2;
  const bottom = mesh(new THREE.CircleGeometry(DISC_R * 0.985, 64), std(side[1]), 0, GY - h, 0);
  bottom.rotation.x = Math.PI / 2;
  g.add(top, bottom);
  g.userData.top = top;
  return shade(g);
}

function mountRing(color) {
  const g = new THREE.Group();
  const m = metal(color, 0.3);
  g.add(mesh(new THREE.CylinderGeometry(0.62, 0.62, 0.055, 96, 1, true), new THREE.MeshStandardMaterial({ color, metalness: 1, roughness: 0.3, side: THREE.DoubleSide }), 0, -0.8, 0));
  for (const y of [-0.773, -0.827]) {
    const t = mesh(new THREE.TorusGeometry(0.62, 0.008, 8, 128), m, 0, y, 0);
    t.rotation.x = Math.PI / 2;
    g.add(t);
  }
  return shade(g);
}

function plateTexture(text, style, w, h) {
  const t = ctex(1024, Math.round(1024 * (h / w)), (c, cw, ch) => {
    const gr = c.createLinearGradient(0, 0, cw, ch);
    if (style === "silver") {
      gr.addColorStop(0, "#fafbfc");
      gr.addColorStop(0.45, "#b5bac3");
      gr.addColorStop(0.55, "#d8dce2");
      gr.addColorStop(1, "#9ea4ae");
    } else {
      gr.addColorStop(0, "#fbe7a6");
      gr.addColorStop(0.45, "#c99a43");
      gr.addColorStop(0.55, "#e6c06c");
      gr.addColorStop(1, "#a97a2c");
    }
    c.fillStyle = gr;
    c.fillRect(0, 0, cw, ch);
    for (let y = 0; y < ch; y += 2) {
      c.fillStyle = `rgba(255,255,255,${rnd() * 0.06})`;
      c.fillRect(0, y, cw, 1);
    }
    c.strokeStyle = style === "silver" ? "rgba(70,75,85,0.55)" : "rgba(110,75,20,0.6)";
    c.lineWidth = 6;
    c.strokeRect(14, 14, cw - 28, ch - 28);
    const cjk = /[\u3000-\u9fff\uac00-\ud7a3]/.test(text);
    const size = Math.min(ch * 0.55, (cw * 1.6) / Math.max(4, text.length));
    c.font = cjk ? `700 ${size}px "Noto Serif KR","Noto Serif CJK KR","Noto Serif CJK SC","Songti SC",serif` : `italic 600 ${size}px "Playfair Display",Georgia,serif`;
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillStyle = "rgba(255,255,255,0.55)";
    c.fillText(text, cw / 2 + 2, ch / 2 + 4);
    c.fillStyle = style === "silver" ? "#2c3038" : "#3d2706";
    c.fillText(text, cw / 2, ch / 2 + 2);
  });
  t.repeat.set(1 / w, 1 / h);
  t.offset.set(0.5, 0.5);
  return t;
}

function pedestal(trim, plateText, plateStyle) {
  const g = new THREE.Group();
  const wood = ctex(512, 256, (c, w, h) => {
    const gr = c.createLinearGradient(0, 0, w, 0);
    gr.addColorStop(0, "#2b1a14");
    gr.addColorStop(0.5, "#4a2f24");
    gr.addColorStop(1, "#2b1a14");
    c.fillStyle = gr;
    c.fillRect(0, 0, w, h);
    for (let i = 0; i < 90; i++) {
      c.strokeStyle = `rgba(${rnd() < 0.5 ? "0,0,0" : "120,80,60"},${0.08 + rnd() * 0.12})`;
      c.lineWidth = 0.6 + rnd() * 1.6;
      const x = rnd() * w;
      c.beginPath();
      c.moveTo(x, 0);
      c.bezierCurveTo(x + 10, h * 0.3, x - 10, h * 0.7, x + 6, h);
      c.stroke();
    }
  }, { repeat: true });
  wood.repeat.set(3, 1);
  const prof = [
    [0, -1.465],
    [0.89, -1.465],
    [0.91, -1.45],
    [0.91, -1.42],
    [0.885, -1.4],
    [0.872, -1.385],
    [0.86, -1.36],
    [0.705, -0.905],
    [0.695, -0.885],
    [0.672, -0.865],
    [0.655, -0.845],
    [0.655, -0.81],
    [0.63, -0.797],
    [0.6, -0.81],
    [0, -0.81],
  ].map(([x, y]) => new THREE.Vector2(x, y));
  g.add(new THREE.Mesh(new THREE.LatheGeometry(prof, 128), new THREE.MeshPhysicalMaterial({ color: 0xffffff, map: wood, roughness: 0.35, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.12, envMapIntensity: 0.9 })));
  const gold = metal(trim, 0.25);
  for (const [r, y, t] of [
    [0.874, -1.385, 0.011],
    [0.7, -0.895, 0.008],
    [0.912, -1.435, 0.006],
  ]) {
    const band = mesh(new THREE.TorusGeometry(r, t, 10, 160), gold, 0, y, 0);
    band.rotation.x = Math.PI / 2;
    g.add(band);
  }
  const pw = plateText.length > 8 ? 0.56 : 0.44;
  const ph = 0.115;
  const shape = new THREE.Shape();
  const rr = 0.012;
  shape.moveTo(-pw / 2 + rr, -ph / 2);
  shape.lineTo(pw / 2 - rr, -ph / 2);
  shape.quadraticCurveTo(pw / 2, -ph / 2, pw / 2, -ph / 2 + rr);
  shape.lineTo(pw / 2, ph / 2 - rr);
  shape.quadraticCurveTo(pw / 2, ph / 2, pw / 2 - rr, ph / 2);
  shape.lineTo(-pw / 2 + rr, ph / 2);
  shape.quadraticCurveTo(-pw / 2, ph / 2, -pw / 2, ph / 2 - rr);
  shape.lineTo(-pw / 2, -ph / 2 + rr);
  shape.quadraticCurveTo(-pw / 2, -ph / 2, -pw / 2 + rr, -ph / 2);
  const face = std(0xffffff, { map: plateTexture(plateText, plateStyle, pw, ph), metalness: 0.85, roughness: 0.28, envMapIntensity: 1.5 });
  const plate = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: 0.008, bevelEnabled: true, bevelThickness: 0.003, bevelSize: 0.003, bevelSegments: 2, curveSegments: 6 }), [face, metal(plateStyle === "silver" ? 0x9aa0aa : 0xb08a3e, 0.3)]);
  const y = -1.13;
  const r = lerp(0.705, 0.86, (-0.905 - y) / 0.455) + 0.004;
  const holder = new THREE.Group();
  holder.position.set(0, y, r);
  holder.rotation.x = -Math.atan((0.86 - 0.705) / 0.455);
  holder.add(plate);
  for (const sx of [-1, 1]) {
    const screw = mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.006, 12), metal(0x8a8f96, 0.35), sx * (pw / 2 - 0.018), 0, 0.012);
    screw.rotation.x = Math.PI / 2;
    holder.add(screw);
  }
  g.add(holder);
  g.userData.plateAnchor = V(0, y, r + 0.01);
  return shade(g);
}

function basePlate() {
  const g = new THREE.Group();
  const dark = new THREE.MeshStandardMaterial({ color: 0x2a2a2e, metalness: 0.55, roughness: 0.42 });
  g.add(mesh(new THREE.CylinderGeometry(0.97, 1.0, 0.05, 128), dark, 0, -1.495, 0));
  const groove = mesh(new THREE.TorusGeometry(0.93, 0.006, 6, 128), std(0x111114), 0, -1.469, 0);
  groove.rotation.x = Math.PI / 2;
  g.add(groove);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * TAU + Math.PI / 4;
    g.add(mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.006, 12), metal(0x9a9ea6, 0.35), Math.cos(a) * 0.955, -1.468, Math.sin(a) * 0.955));
  }
  shade(g);
  const floor = mesh(new THREE.PlaneGeometry(8, 8), new THREE.ShadowMaterial({ opacity: 0.2 }), 0, -1.521, 0);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  floor.userData.noAO = true;
  g.add(floor);
  return g;
}

function shapeTex(kind) {
  return ctex(128, 128, (c) => {
    c.fillStyle = "#ffffff";
    c.translate(64, 64);
    c.beginPath();
    if (kind === "petal") {
      c.moveTo(0, -56);
      c.bezierCurveTo(48, -30, 40, 40, 0, 56);
      c.bezierCurveTo(-40, 40, -48, -30, 0, -56);
      c.fill();
    } else if (kind === "maple") {
      const pts = [];
      for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + (i / 10) * TAU;
        const r = i % 2 ? 22 : [58, 50, 34, 34, 50][i / 2];
        pts.push([Math.cos(a) * r, Math.sin(a) * r]);
      }
      pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
      c.closePath();
      c.fill();
      c.fillRect(-3, 20, 6, 40);
      c.strokeStyle = "rgba(0,0,0,0.2)";
      c.lineWidth = 2;
      for (let i = 0; i < 5; i++) {
        const a = -Math.PI / 2 + (i / 5) * TAU;
        c.beginPath();
        c.moveTo(0, 0);
        c.lineTo(Math.cos(a) * 44, Math.sin(a) * 44);
        c.stroke();
      }
    } else {
      c.moveTo(0, 40);
      c.lineTo(-52, -26);
      c.quadraticCurveTo(-30, -58, -4, -46);
      c.lineTo(0, -34);
      c.lineTo(4, -46);
      c.quadraticCurveTo(30, -58, 52, -26);
      c.closePath();
      c.fill();
      c.fillRect(-2, 36, 4, 24);
      c.strokeStyle = "rgba(0,0,0,0.15)";
      c.lineWidth = 1.5;
      for (let i = -4; i <= 4; i++) {
        c.beginPath();
        c.moveTo(0, 38);
        c.lineTo(i * 11, -40);
        c.stroke();
      }
    }
  });
}

function sprite(star) {
  return ctex(64, 64, (c) => {
    const gr = c.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, "rgba(255,255,255,1)");
    gr.addColorStop(0.3, "rgba(255,255,255,0.7)");
    gr.addColorStop(1, "rgba(255,255,255,0)");
    c.fillStyle = gr;
    if (star) {
      c.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * TAU;
        const r = i % 2 ? 6 : 32;
        c.lineTo(32 + Math.cos(a) * r, 32 + Math.sin(a) * r);
      }
      c.fill();
    }
    c.beginPath();
    c.arc(32, 32, star ? 12 : 32, 0, TAU);
    c.fill();
  });
}

function particles(kinds) {
  const g = new THREE.Group();
  const systems = [];
  const dm = new THREE.Object3D();
  const col = new THREE.Color();
  for (const k of kinds) {
    const list = [];
    for (let i = 0; i < k.count; i++) {
      const a = rnd() * TAU;
      const r = Math.sqrt(rnd()) * 0.72;
      list.push({ p: V(Math.cos(a) * r, GY + 0.05 + rnd() * 1.25, Math.sin(a) * r), v: V(), rot: new THREE.Euler(rnd() * 3, rnd() * 3, rnd() * 3), spin: 1 + rnd() * 2, s: k.size * (0.6 + rnd() * 0.8), ph: rnd() * TAU });
    }
    let obj;
    if (k.type === "points") {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(k.count * 3), 3));
      if (k.colors) {
        const cols = new Float32Array(k.count * 3);
        for (let i = 0; i < k.count; i++) col.set(pick(k.colors)).toArray(cols, i * 3);
        geo.setAttribute("color", new THREE.BufferAttribute(cols, 3));
      }
      obj = new THREE.Points(geo, new THREE.PointsMaterial({ map: sprite(k.star), size: k.size, transparent: true, depthWrite: false, vertexColors: Boolean(k.colors), color: 0xffffff, blending: k.additive ? THREE.AdditiveBlending : THREE.NormalBlending }));
    } else if (k.type === "bubble") {
      obj = new THREE.InstancedMesh(
        new THREE.SphereGeometry(1, 20, 14),
        new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0, metalness: 0, transparent: true, opacity: 0.32, iridescence: 1, iridescenceIOR: 1.3, iridescenceThicknessRange: [200, 600], envMapIntensity: 2.5, depthWrite: false }),
        k.count,
      );
    } else {
      obj = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshStandardMaterial({ map: shapeTex(k.shape), transparent: true, alphaTest: 0.35, side: THREE.DoubleSide, roughness: 0.7 }), k.count);
      for (let i = 0; i < k.count; i++) obj.setColorAt(i, col.set(pick(k.colors)));
    }
    obj.frustumCulled = false;
    obj.userData.noAO = true;
    g.add(obj);
    systems.push({ k, list, obj });
  }
  const stir = (power) => {
    for (const s of systems)
      for (const q of s.list) {
        const f = power * (0.6 + rnd() * 0.8);
        const low = Math.max(0, 1 - (q.p.y - GY) / 1.2);
        q.v.x += (rnd() - 0.5) * 1.2 * f - q.p.z * 1.2 * f;
        q.v.z += (rnd() - 0.5) * 1.2 * f + q.p.x * 1.2 * f;
        q.v.y += (s.k.rise ? 0.2 : (0.4 + rnd() * 1.2) * low) * f;
      }
  };
  const step = (dt, t) => {
    for (const { k, list, obj } of systems) {
      for (const q of list) {
        if (k.rise) q.v.y += k.rise * dt;
        else q.v.y -= (k.fall ?? 0.12) * dt;
        const ft = t * 0.6 + q.ph;
        q.v.x += (Math.sin(q.p.y * 4 + ft) * 0.06 - q.p.z * 0.18) * dt;
        q.v.z += (Math.cos(q.p.x * 4 + ft * 1.3) * 0.06 + q.p.x * 0.18) * dt;
        q.v.y += Math.sin(q.p.x * 3 + q.p.z * 3 + ft) * 0.03 * dt;
        q.v.multiplyScalar(1 - 1.1 * dt);
        q.p.addScaledVector(q.v, dt);
        const floor = GY + 0.012 + (k.hover || 0);
        if (q.p.y < floor) {
          q.p.y = floor;
          q.v.y = Math.abs(q.v.y) * 0.1;
          q.v.x *= 0.5;
          q.v.z *= 0.5;
        }
        const d = q.p.length();
        const lim = 0.88 - q.s;
        if (d > lim) {
          if (k.rise && q.p.y > 0) {
            const a = rnd() * TAU;
            const r = Math.sqrt(rnd()) * 0.6;
            q.p.set(Math.cos(a) * r, GY + 0.05, Math.sin(a) * r);
            q.v.set(0, 0, 0);
          } else {
            q.p.multiplyScalar(lim / d);
            const n = q.v.dot(q.p) / (lim * lim);
            if (n > 0) q.v.addScaledVector(q.p, -1.4 * n);
          }
        }
      }
      if (k.type === "points") {
        const pos = obj.geometry.attributes.position.array;
        list.forEach((q, i) => q.p.toArray(pos, i * 3));
        obj.geometry.attributes.position.needsUpdate = true;
        if (k.star) obj.material.size = k.size * (1 + Math.sin(t * 3) * 0.12);
      } else {
        list.forEach((q, i) => {
          if (k.type !== "bubble") {
            q.rot.x += (q.v.length() * q.spin * 4 + 0.4) * dt;
            q.rot.z += q.v.length() * q.spin * 3 * dt;
          }
          dm.position.copy(q.p);
          if (k.type !== "bubble" && q.p.y < GY + 0.02) dm.rotation.set(-Math.PI / 2, 0, q.rot.z);
          else dm.rotation.copy(q.rot);
          dm.scale.setScalar(q.s);
          dm.updateMatrix();
          obj.setMatrixAt(i, dm.matrix);
        });
        obj.instanceMatrix.needsUpdate = true;
      }
    }
  };
  return { group: g, stir, step };
}

const skyTex = (draw) => ctex(2048, 1024, draw, { flip: true });

function clouds(c, w, h, n, color, yMin, yMax, sz = 1) {
  c.save();
  c.filter = "blur(14px)";
  for (let i = 0; i < n; i++) {
    const x = rnd() * w;
    const y = h * (yMin + rnd() * (yMax - yMin));
    c.fillStyle = color;
    for (let k = 0; k < 5; k++) {
      c.beginPath();
      c.ellipse(x + k * 55 * sz, y + Math.sin(k * 1.7) * 14, 90 * sz, 30 * sz, 0, 0, TAU);
      c.fill();
    }
  }
  c.restore();
}

function hillsLine(c, w, h, color, base, amp) {
  c.fillStyle = color;
  c.beginPath();
  c.moveTo(0, h);
  for (let x = 0; x <= w; x += 16) c.lineTo(x, h * base - Math.sin(x * 0.004) * amp - Math.sin(x * 0.013 + 1) * amp * 0.4);
  c.lineTo(w, h);
  c.fill();
}

function pagoda() {
  const g = new THREE.Group();
  const wall = std(0x8a3b2c, { roughness: 0.75 });
  const white = std(0xf1ece2);
  const tile = std(0xffffff, { map: roofTex("#3a3f4a", "rgba(0,0,0,0.35)", { tiles: true }), roughness: 0.55, side: THREE.DoubleSide });
  g.add(mesh(new THREE.BoxGeometry(0.17, 0.025, 0.17), std(0x9b9286), 0, 0.0125, 0));
  let y = 0.025;
  for (let i = 0; i < 5; i++) {
    const s = 0.11 - i * 0.013;
    const hh = 0.05 - i * 0.003;
    g.add(mesh(new THREE.BoxGeometry(s, hh, s), wall, 0, y + hh / 2, 0));
    g.add(mesh(new THREE.BoxGeometry(s * 0.6, hh * 0.55, s + 0.002), white, 0, y + hh / 2, 0));
    g.add(mesh(new THREE.BoxGeometry(s + 0.002, hh * 0.55, s * 0.6), white, 0, y + hh / 2, 0));
    y += hh;
    g.add(mesh(curvedRoof(s * 1.9, s * 1.9, 0.035, { curl: 0.55, power: 1.4, n: 16 }), tile, 0, y - 0.006, 0));
    y += 0.012;
  }
  const gold = metal(0xd0a548, 0.3);
  g.add(mesh(new THREE.CylinderGeometry(0.003, 0.006, 0.12, 8), gold, 0, y + 0.06, 0));
  for (let i = 0; i < 6; i++) {
    const r = mesh(new THREE.TorusGeometry(0.009 - i * 0.0008, 0.002, 6, 16), gold, 0, y + 0.02 + i * 0.013, 0);
    r.rotation.x = Math.PI / 2;
    g.add(r);
  }
  return shade(g);
}

function buildFuji() {
  seed = 21;
  const sky = skyPanel(
    skyTex((c, w, h) => {
      const gr = c.createLinearGradient(0, 0, 0, h);
      gr.addColorStop(0, "#5f8fd6");
      gr.addColorStop(0.45, "#9fbbea");
      gr.addColorStop(0.78, "#eac3d6");
      gr.addColorStop(1, "#f7d9e4");
      c.fillStyle = gr;
      c.fillRect(0, 0, w, h);
      clouds(c, w, h, 10, "rgba(255,255,255,0.8)", 0.18, 0.55);
      hillsLine(c, w, h, "rgba(160,150,200,0.55)", 0.88, 30);
    }),
    0xe3c9d6,
  );
  const prof = [];
  for (let i = 0; i <= 30; i++) {
    const t = i / 30;
    const r = 0.56 * (1 - t) ** 1.55 + 0.055 * (t > 0.96 ? (1 - t) / 0.04 : 1);
    prof.push(new THREE.Vector2(Math.max(0.0001, r), t * 0.62));
  }
  const mgeo = new THREE.LatheGeometry(prof, 160);
  const p = mgeo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const z = p.getZ(i);
    const a = Math.atan2(z, x);
    const k = 1 + 0.035 * Math.sin(a * 17) * Math.min(1, p.getY(i) * 3) + 0.02 * Math.sin(a * 41);
    p.setX(i, x * k);
    p.setZ(i, z * k);
  }
  mgeo.computeVertexNormals();
  const mtex = ctex(2048, 1024, (c, w, h) => {
    const gr = c.createLinearGradient(0, h, 0, 0);
    gr.addColorStop(0, "#4f6aa5");
    gr.addColorStop(0.5, "#3c4f87");
    gr.addColorStop(1, "#2f3c6b");
    c.fillStyle = gr;
    c.fillRect(0, 0, w, h);
    for (let i = 0; i < 260; i++) {
      c.fillStyle = `rgba(${rnd() < 0.5 ? "20,30,70" : "120,140,200"},0.12)`;
      c.fillRect(rnd() * w, rnd() * h, 3, 40 + rnd() * 120);
    }
    c.fillStyle = "#f6f8fc";
    c.beginPath();
    c.moveTo(0, 0);
    for (let x = 0; x <= w; x += 12) c.lineTo(x, h * 0.4 + Math.sin(x * 0.02) * 30 + Math.sin(x * 0.071) * 16 + (rnd() < 0.25 ? 60 + rnd() * 90 : rnd() * 25));
    c.lineTo(w, 0);
    c.fill();
    c.fillStyle = "rgba(170,190,230,0.55)";
    for (let i = 0; i < 160; i++) c.fillRect(rnd() * w, rnd() * h * 0.38, 3, 20 + rnd() * 60);
  });
  const mountain = new THREE.Group();
  const m = mesh(mgeo, std(0xffffff, { map: mtex, roughness: 0.85 }), 0, GY - 0.005, -0.3);
  m.scale.set(1, 1.12, 0.9);
  mountain.add(shade(m));
  const ground = new THREE.Group();
  ground.add(
    terrain(
      ctex(1024, 1024, (c, w, h) => {
        c.fillStyle = "#83b468";
        c.fillRect(0, 0, w, h);
        noise(c, w, h, 3000, ["rgba(60,110,50,0.3)", "rgba(180,220,140,0.3)"], 6);
        c.fillStyle = "#f8dbe5";
        c.beginPath();
        c.ellipse(w * 0.5, h * 0.6, w * 0.4, h * 0.32, 0, 0, TAU);
        c.fill();
        noise(c, w, h * 0.9, 5000, ["#f3a8c1", "#fbe4ec", "#ee90b1", "#ffffff"], 6);
      }),
      ["#7a5c46", "#4b3426"],
    ),
  );
  const pinks = [0xf7b3cb, 0xf9cddb, 0xef9ab7, 0xfbe2eb, 0xf4a6c2];
  for (const [x, z, h, r] of [
    [-0.52, 0.1, 0.5, 0.2],
    [0.54, 0.0, 0.46, 0.18],
    [-0.3, -0.52, 0.34, 0.13],
    [0.05, 0.5, 0.26, 0.11],
  ]) {
    const t = blobTree({ h, r, colors: pinks, n: 46 });
    t.position.set(x, GY, z);
    ground.add(t);
  }
  const pg = pagoda();
  pg.position.set(0.3, GY, 0.2);
  pg.scale.setScalar(1.45);
  ground.add(pg);
  for (let i = 0; i < 10; i++) {
    const b = blobTree({ h: 0.03, r: 0.05, colors: [0x4f8a45, 0x6aa357, 0x3f7a3a], n: 6, seedTrunk: false });
    const a = rnd() * TAU;
    const r = 0.5 + rnd() * 0.25;
    b.position.set(Math.cos(a) * r, GY - 0.02, Math.sin(a) * r);
    ground.add(b);
  }
  ground.add(litter(500, 0, DISC_R - 0.03, ["#f3a8c1", "#fbe4ec", "#ee90b1", "#ffd0de"], 0.012));
  return {
    sky,
    pieces: [
      ["landmark", mountain, "후지산", V(-0.22, -0.1, -0.3)],
      ["ground", ground, "벚나무·5층 목조탑|지면", V(-0.75, GY, 0.1)],
    ],
    labels: { sky: "하늘 배경", particles: "눈·벚꽃잎" },
    particles: [
      { type: "points", count: 160, size: 0.08, fall: 0.13 },
      { type: "leaf", shape: "petal", count: 110, size: 0.055, fall: 0.1, colors: ["#f6a9c2", "#fbd0de", "#f48fb1", "#ffffff"] },
    ],
    off: { dome: 1.45, particles: 0.95, sky: 0.55, landmark: 0.22, ground: 0, ring: -0.42, pedestal: -0.72, plate: -1.02 },
    plate: { text: "富士山", style: "gold", trim: 0xc9a24e, ring: 0xb98a4a },
  };
}

const HILL = { x: 0, z: -0.05, r: 0.44, h: 0.24 };
const hillY = (x, z) => {
  const d = Math.hypot(x - HILL.x, z - HILL.z) / HILL.r;
  return d >= 1 ? 0 : HILL.h * (Math.cos(d * Math.PI) * 0.5 + 0.5) ** 0.9;
};

function buildSeoul() {
  seed = 33;
  const sky = skyPanel(
    skyTex((c, w, h) => {
      const gr = c.createLinearGradient(0, 0, 0, h);
      gr.addColorStop(0, "#0b1030");
      gr.addColorStop(0.55, "#1e1d4a");
      gr.addColorStop(1, "#3d2c60");
      c.fillStyle = gr;
      c.fillRect(0, 0, w, h);
      for (let i = 0; i < 900; i++) {
        c.fillStyle = `rgba(255,255,255,${0.3 + rnd() * 0.7})`;
        const s = rnd() < 0.08 ? 3 : 1.5;
        c.fillRect(rnd() * w, rnd() * h * 0.85, s, s);
      }
      for (let i = 0; i < 18; i++) {
        const x = rnd() * w;
        const y = rnd() * h * 0.65;
        c.strokeStyle = "rgba(255,240,230,0.85)";
        c.lineWidth = 1.5;
        c.beginPath();
        c.moveTo(x - 14, y);
        c.lineTo(x + 14, y);
        c.moveTo(x, y - 14);
        c.lineTo(x, y + 14);
        c.stroke();
      }
      const mx = w * 0.32;
      const my = h * 0.3;
      const gl = c.createRadialGradient(mx, my, 10, mx, my, 140);
      gl.addColorStop(0, "rgba(255,245,210,0.55)");
      gl.addColorStop(1, "rgba(255,245,210,0)");
      c.fillStyle = gl;
      c.fillRect(mx - 150, my - 150, 300, 300);
      c.fillStyle = "#fbf2d4";
      c.beginPath();
      c.arc(mx, my, 38, 0, TAU);
      c.fill();
      let x = 0;
      while (x < w) {
        const bw = 30 + rnd() * 60;
        const bh = 40 + rnd() * 150;
        c.fillStyle = "#241c3e";
        c.fillRect(x, h - bh, bw, bh);
        c.fillStyle = "rgba(255,210,130,0.75)";
        for (let k = 0; k < bh / 14; k++) if (rnd() < 0.4) c.fillRect(x + 6 + rnd() * (bw - 14), h - bh + 8 + k * 14, 5, 4);
        x += bw + 4;
      }
    }),
    0x2c2a52,
  );
  const city = new THREE.Group();
  city.add(
    terrain(
      ctex(1024, 1024, (c, w, h) => {
        c.fillStyle = "#1d2433";
        c.fillRect(0, 0, w, h);
        c.strokeStyle = "rgba(255,200,120,0.35)";
        c.lineWidth = 3;
        for (let i = 0; i < 20; i++) {
          c.beginPath();
          const y = rnd() * h * 0.65;
          c.moveTo(0, y);
          c.lineTo(w, y + (rnd() - 0.5) * 80);
          c.stroke();
        }
        const river = c.createLinearGradient(0, h * 0.68, 0, h);
        river.addColorStop(0, "#2a5c9c");
        river.addColorStop(1, "#173761");
        c.fillStyle = river;
        c.beginPath();
        c.moveTo(0, h * 0.7);
        c.bezierCurveTo(w * 0.3, h * 0.66, w * 0.7, h * 0.76, w, h * 0.7);
        c.lineTo(w, h * 0.93);
        c.bezierCurveTo(w * 0.7, h * 0.97, w * 0.3, h * 0.9, 0, h * 0.94);
        c.fill();
        for (let i = 0; i < 260; i++) {
          c.fillStyle = `rgba(255,${200 + rnd() * 50},${120 + rnd() * 80},${0.25 + rnd() * 0.5})`;
          c.fillRect(rnd() * w, h * (0.72 + rnd() * 0.18), 14 + rnd() * 30, 2);
        }
        c.fillStyle = "#2a3245";
        c.fillRect(0, h * 0.94, w, h * 0.06);
      }),
      ["#3a4256", "#1f2432"],
      0.09,
    ),
  );
  const winTex = ctex(128, 256, (c, w, h) => {
    c.fillStyle = "#222a3c";
    c.fillRect(0, 0, w, h);
    for (let y = 8; y < h; y += 12)
      for (let x = 6; x < w; x += 12)
        if (rnd() < 0.6) {
          c.fillStyle = rnd() < 0.8 ? "#ffd690" : "#bfe2ff";
          c.fillRect(x, y, 6, 6);
        }
  }, { repeat: true });
  const bMat = new THREE.MeshStandardMaterial({ color: 0xffffff, map: winTex, emissiveMap: winTex, emissive: 0xffffff, emissiveIntensity: 0.8, roughness: 0.5, metalness: 0.2 });
  const boxes = [];
  for (let i = 0; i < 220 && boxes.length < 90; i++) {
    const a = rnd() * TAU;
    const r = 0.42 + rnd() * 0.36;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r - 0.05;
    if (z > 0.3 || Math.hypot(x - HILL.x, z - HILL.z) < HILL.r + 0.02 || Math.hypot(x, z) > DISC_R - 0.05) continue;
    boxes.push([x, z, 0.03 + rnd() * 0.04, rnd() < 0.1 ? 0.22 + rnd() * 0.14 : 0.05 + rnd() * 0.14]);
  }
  boxes.push([0.6, -0.32, 0.045, 0.42]);
  const inst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), bMat, boxes.length);
  const dm = new THREE.Object3D();
  boxes.forEach(([x, z, s, hh], i) => {
    dm.position.set(x, GY + hh / 2, z);
    dm.scale.set(s, hh, s * (0.8 + rnd() * 0.5));
    dm.rotation.y = rnd() * 0.6;
    dm.updateMatrix();
    inst.setMatrixAt(i, dm.matrix);
  });
  inst.castShadow = inst.receiveShadow = true;
  city.add(inst);
  const steel = std(0x9aa0aa, { roughness: 0.4, metalness: 0.5 });
  city.add(shade(mesh(new THREE.BoxGeometry(1.3, 0.012, 0.045), steel, 0, GY + 0.035, 0.58)));
  for (let i = -6; i <= 6; i++) city.add(shade(mesh(new THREE.BoxGeometry(0.012, 0.035, 0.03), steel, i * 0.1, GY + 0.017, 0.58)));
  const lights = new THREE.InstancedMesh(new THREE.SphereGeometry(0.006, 6, 4), new THREE.MeshStandardMaterial({ color: 0xffd27a, emissive: 0xffc060, emissiveIntensity: 3 }), 30);
  for (let i = 0; i < 30; i++) {
    dm.position.set(-0.63 + i * 0.044, GY + 0.047, 0.58 + (i % 2 ? 0.02 : -0.02));
    dm.scale.setScalar(1);
    dm.rotation.set(0, 0, 0);
    dm.updateMatrix();
    lights.setMatrixAt(i, dm.matrix);
  }
  city.add(lights);

  const hill = new THREE.Group();
  const hp = [new THREE.Vector2(0.0001, -0.03), new THREE.Vector2(HILL.r, -0.03)];
  for (let i = 0; i <= 24; i++) {
    const r = HILL.r * (1 - i / 24);
    hp.push(new THREE.Vector2(Math.max(0.0001, r), hillY(HILL.x + r, HILL.z)));
  }
  const hillTex = ctex(512, 512, (c, w, h) => {
    c.fillStyle = "#3b5d35";
    c.fillRect(0, 0, w, h);
    noise(c, w, h, 2500, ["rgba(20,45,20,0.4)", "rgba(100,140,70,0.35)"], 5);
  });
  hill.add(shade(mesh(new THREE.LatheGeometry(hp, 72), std(0xffffff, { map: hillTex, roughness: 0.95, side: THREE.DoubleSide }), HILL.x, GY, HILL.z)));
  const pathPts = [];
  for (let i = 0; i <= 90; i++) {
    const t = i / 90;
    const a = -1.2 + t * TAU * 1.15;
    const r = HILL.r * (0.95 - t * 0.75);
    const x = HILL.x + Math.cos(a) * r;
    const z = HILL.z + Math.sin(a) * r;
    pathPts.push(V(x, GY + hillY(x, z) + 0.012, z));
  }
  const curve = new THREE.CatmullRomCurve3(pathPts);
  hill.add(shade(new THREE.Mesh(new THREE.TubeGeometry(curve, 180, 0.009, 6, false), std(0xc9c1ae, { roughness: 0.8 }))));
  const lampInst = new THREE.InstancedMesh(new THREE.SphereGeometry(0.0065, 6, 4), new THREE.MeshStandardMaterial({ color: 0xffdf9a, emissive: 0xffc46b, emissiveIntensity: 3 }), 50);
  for (let i = 0; i < 50; i++) {
    const p = curve.getPoint(i / 49);
    dm.position.set(p.x, p.y + 0.013, p.z);
    dm.scale.setScalar(1);
    dm.updateMatrix();
    lampInst.setMatrixAt(i, dm.matrix);
  }
  hill.add(lampInst);
  for (let i = 0; i < 40; i++) {
    const a = rnd() * TAU;
    const r = HILL.r * (0.2 + rnd() * 0.72);
    const x = HILL.x + Math.cos(a) * r;
    const z = HILL.z + Math.sin(a) * r;
    const t = blobTree({ h: 0.05 + rnd() * 0.03, r: 0.025, colors: [0x2f6a34, 0x3d7c3c, 0x285a2c], n: 5, seedTrunk: false });
    t.position.set(x, GY + hillY(x, z) - 0.006, z);
    hill.add(t);
  }
  const pav = new THREE.Group();
  pav.add(mesh(new THREE.CylinderGeometry(0.06, 0.066, 0.014, 8), std(0xa49a88), 0, 0.007, 0));
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU;
    pav.add(mesh(new THREE.CylinderGeometry(0.0042, 0.0042, 0.05, 8), std(0xa8322b), Math.cos(a) * 0.046, 0.039, Math.sin(a) * 0.046));
  }
  const tealTile = std(0xffffff, { map: roofTex("#2f5254", "rgba(0,0,0,0.3)", { tiles: true }), side: THREE.DoubleSide, roughness: 0.55 });
  const roofA = mesh(curvedRoof(0.17, 0.17, 0.045, { curl: 0.6, n: 16 }), tealTile, 0, 0.062, 0);
  roofA.rotation.y = Math.PI / 8;
  pav.add(roofA, mesh(new THREE.ConeGeometry(0.008, 0.02, 8), metal(0xc9a24e), 0, 0.115, 0));
  const px = HILL.x - 0.24;
  const pz = HILL.z + 0.14;
  pav.position.set(px, GY + hillY(px, pz) - 0.004, pz);
  pav.scale.setScalar(1.35);
  hill.add(shade(pav));

  const tower = new THREE.Group();
  const white = new THREE.MeshPhysicalMaterial({ color: 0xf1efe9, roughness: 0.35, clearcoat: 0.5 });
  const prof = [
    [0.06, 0],
    [0.06, 0.03],
    [0.032, 0.04],
    [0.024, 0.06],
    [0.021, 0.3],
    [0.036, 0.305],
    [0.036, 0.318],
    [0.021, 0.323],
    [0.021, 0.333],
    [0.052, 0.348],
    [0.064, 0.372],
    [0.064, 0.408],
    [0.054, 0.428],
    [0.034, 0.438],
    [0.031, 0.47],
    [0.0001, 0.47],
  ].map(([x, y]) => new THREE.Vector2(x, y));
  tower.add(new THREE.Mesh(new THREE.LatheGeometry(prof, 64), white));
  tower.add(mesh(new THREE.CylinderGeometry(0.0645, 0.0645, 0.024, 64, 1, true), new THREE.MeshStandardMaterial({ color: 0x3a2e1c, emissive: 0xffc46b, emissiveIntensity: 1.8, side: THREE.DoubleSide }), 0, 0.389, 0));
  for (let i = 0; i < 7; i++) tower.add(mesh(new THREE.CylinderGeometry(0.0062, 0.0072, 0.032, 12), i % 2 ? white : std(0xd23b32, { roughness: 0.4 }), 0, 0.47 + 0.016 + i * 0.032, 0));
  tower.add(mesh(new THREE.SphereGeometry(0.008, 12, 8), new THREE.MeshStandardMaterial({ color: 0xff3a3a, emissive: 0xff2020, emissiveIntensity: 2.5 }), 0, 0.7, 0));
  shade(tower);
  tower.position.set(HILL.x, GY + HILL.h - 0.012, HILL.z);
  tower.scale.setScalar(1.25);
  return {
    sky,
    pieces: [
      ["landmark", tower, "N서울타워", V(0.03, GY + 0.66, -0.05)],
      ["hill", hill, "남산·팔각정", V(-0.36, GY + 0.06, 0.05)],
      ["ground", city, "서울 야경|한강 지면", V(0.76, GY - 0.02, 0.3)],
    ],
    labels: { sky: "밤하늘 배경", particles: "눈·별빛" },
    particles: [
      { type: "points", count: 130, size: 0.08, fall: 0.13 },
      { type: "points", count: 90, size: 0.09, star: true, additive: true, colors: ["#ffd98c", "#dfe8ff", "#ffffff"], fall: 0.06, hover: 0.12 },
    ],
    off: { dome: 1.6, particles: 1.1, sky: 0.7, landmark: 0.45, hill: 0.12, ground: -0.2, ring: -0.55, pedestal: -0.85, plate: -1.15 },
    plate: { text: "N서울타워", style: "silver", trim: 0xb8bcc6, ring: 0xc4c8d0 },
  };
}

function turret(r, h, roofH, brick, copper) {
  const g = new THREE.Group();
  g.add(mesh(new THREE.CylinderGeometry(r, r * 1.04, h, 18), std(0xffffff, { map: texFor(brick, 3, Math.max(1, Math.round(h / 0.05))), roughness: 0.85 }), 0, h / 2, 0));
  g.add(mesh(new THREE.ConeGeometry(r * 1.18, roofH, 18), copper, 0, h + roofH / 2, 0));
  g.add(mesh(new THREE.CylinderGeometry(0.0015, 0.003, roofH * 0.4, 6), metal(0x3c4a44, 0.4), 0, h + roofH * 1.18, 0));
  return g;
}

function wing(w, h, d, roofH, brick, copper, dormers = 3) {
  const g = new THREE.Group();
  g.add(facadeBox(w, h, d, brick, 0.05));
  g.add(mesh(hipRoof(w, d, roofH), copper, 0, h, 0));
  const long = w >= d;
  const L = long ? w : d;
  const S = long ? d : w;
  const dormerWall = std(0xffffff, { map: texFor(brick, 1, 1) });
  for (let side = -1; side <= 1; side += 2)
    for (let i = 0; i < dormers; i++) {
      const t = (i + 0.5) / dormers - 0.5;
      const inset = (S / 2 + 0.012) * 0.72 - 0.012;
      const dg = new THREE.Group();
      dg.add(mesh(new THREE.BoxGeometry(0.022, 0.026, 0.02), dormerWall, 0, 0.013, 0));
      const gr = mesh(gableRoof(0.02, 0.022, 0.014), copper, 0, 0.026, 0);
      gr.rotation.y = Math.PI / 2;
      dg.add(gr);
      if (long) {
        dg.position.set(t * (L - S) * 0.9, h + roofH * 0.28, side * inset);
        dg.rotation.y = side > 0 ? 0 : Math.PI;
      } else {
        dg.position.set(side * inset, h + roofH * 0.28, t * (L - S) * 0.9);
        dg.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
      }
      g.add(dg);
    }
  return g;
}

function buildQuebec() {
  seed = 44;
  const sky = skyPanel(
    skyTex((c, w, h) => {
      const gr = c.createLinearGradient(0, 0, 0, h);
      gr.addColorStop(0, "#5b4d86");
      gr.addColorStop(0.35, "#b77c9a");
      gr.addColorStop(0.62, "#f0a669");
      gr.addColorStop(0.82, "#ffd58a");
      gr.addColorStop(1, "#ffe7b0");
      c.fillStyle = gr;
      c.fillRect(0, 0, w, h);
      clouds(c, w, h, 9, "rgba(255,190,170,0.55)", 0.2, 0.55, 1.2);
      const sun = c.createRadialGradient(w * 0.5, h * 0.82, 10, w * 0.5, h * 0.82, 260);
      sun.addColorStop(0, "rgba(255,245,200,0.9)");
      sun.addColorStop(1, "rgba(255,245,200,0)");
      c.fillStyle = sun;
      c.fillRect(0, 0, w, h);
      hillsLine(c, w, h, "rgba(130,90,120,0.6)", 0.86, 24);
      c.fillStyle = "rgba(255,215,160,0.55)";
      c.fillRect(0, h * 0.9, w, h * 0.1);
    }),
    0xd8a38f,
  );
  const brick = facadeTex({ base: "#b25e43", mortar: "rgba(90,40,30,0.35)", win: "#2f3a4a", frame: "#efe3cc", lit: 0.15, band: "#d9c9a8" });
  const copper = std(0xffffff, { map: roofTex("#4f8f7a", "rgba(20,60,50,0.45)"), roughness: 0.55, metalness: 0.25, side: THREE.DoubleSide });
  const ch = new THREE.Group();
  ch.add(mesh(new THREE.BoxGeometry(0.66, 0.03, 0.5), std(0x8f8a80, { roughness: 0.9 }), 0, 0.015, 0));
  const base = new THREE.Group();
  base.position.y = 0.03;
  ch.add(base);
  const tower = wing(0.2, 0.42, 0.17, 0.2, brick, copper, 2);
  tower.position.set(0, 0, -0.06);
  base.add(tower);
  for (const sx of [-0.05, 0.05]) base.add(mesh(new THREE.BoxGeometry(0.018, 0.08, 0.018), std(0x9d5a42), sx, 0.54, -0.06));
  base.add(mesh(new THREE.CylinderGeometry(0.003, 0.005, 0.08, 6), metal(0x3c4a44), 0, 0.66, -0.06));
  for (const [x, z, w, h, d, rh] of [
    [-0.18, 0.1, 0.22, 0.2, 0.11, 0.09],
    [0.19, 0.08, 0.2, 0.22, 0.11, 0.09],
    [0, 0.17, 0.18, 0.16, 0.1, 0.08],
    [-0.21, -0.12, 0.13, 0.18, 0.2, 0.09],
    [0.21, -0.12, 0.13, 0.17, 0.2, 0.09],
  ]) {
    const wg = wing(w, h, d, rh, brick, copper, w > 0.15 ? 3 : 2);
    wg.position.set(x, 0, z);
    base.add(wg);
  }
  for (const [x, z, h] of [
    [-0.29, 0.15, 0.26],
    [0.29, 0.13, 0.28],
    [-0.08, 0.22, 0.2],
    [0.09, 0.22, 0.2],
    [-0.28, -0.19, 0.24],
    [0.28, -0.19, 0.24],
  ]) {
    const t = turret(0.03, h, 0.11, brick, copper);
    t.position.set(x, 0, z);
    base.add(t);
  }
  shade(ch);
  ch.position.set(0.1, GY, -0.12);
  ch.rotation.y = -0.3;
  ch.scale.setScalar(1.4);
  const groundG = new THREE.Group();
  const HQ = { x: -0.5, z: 0.12, r: 0.34, h: 0.14 };
  const hq = (x, z) => {
    const d = Math.hypot(x - HQ.x, z - HQ.z) / HQ.r;
    return d >= 1 ? 0 : HQ.h * (Math.cos(d * Math.PI) * 0.5 + 0.5);
  };
  groundG.add(
    terrain(
      ctex(1024, 1024, (c, w, h) => {
        c.fillStyle = "#7fae57";
        c.fillRect(0, 0, w, h);
        noise(c, w, h, 3000, ["rgba(60,100,40,0.35)", "rgba(170,200,110,0.3)"], 6);
        c.fillStyle = "rgba(200,120,50,0.6)";
        c.beginPath();
        c.ellipse(w * 0.5, h * 0.95, w * 0.6, h * 0.2, 0, 0, TAU);
        c.fill();
        for (let i = 0; i < 5000; i++) {
          c.fillStyle = pick(["#d9531e", "#f08a24", "#f4b63b", "#b83a1d", "#e66a2c"]);
          c.fillRect(rnd() * w, h * (0.75 + rnd() * 0.25), 7, 5);
        }
        c.strokeStyle = "#e6d3b0";
        c.lineWidth = 18;
        c.lineCap = "round";
        c.beginPath();
        c.moveTo(w * 0.32, h * 0.98);
        c.bezierCurveTo(w * 0.38, h * 0.7, w * 0.26, h * 0.55, w * 0.42, h * 0.4);
        c.stroke();
      }),
      ["#6b5a40", "#3e3022"],
    ),
  );
  const hp = [];
  for (let i = 0; i <= 24; i++) {
    const r = HQ.r * (1 - i / 24);
    hp.push(new THREE.Vector2(Math.max(0.0001, r), hq(HQ.x + r, HQ.z)));
  }
  hp.unshift(new THREE.Vector2(0.0001, -0.01), new THREE.Vector2(HQ.r, -0.01));
  const hillMat = std(0xffffff, {
    map: ctex(512, 512, (c, w, h) => {
      c.fillStyle = "#86b45c";
      c.fillRect(0, 0, w, h);
      noise(c, w, h, 2500, ["rgba(60,100,40,0.35)", "rgba(180,210,120,0.3)", "rgba(220,120,40,0.4)"], 5);
    }),
    roughness: 0.95,
    side: THREE.DoubleSide,
  });
  groundG.add(shade(mesh(new THREE.LatheGeometry(hp, 64), hillMat, HQ.x, GY, HQ.z)));
  const path = new THREE.CatmullRomCurve3(
    Array.from({ length: 20 }, (_, i) => {
      const t = i / 19;
      const x = -0.2 + Math.sin(t * 3) * 0.1 - t * 0.2;
      const z = 0.62 - t * 0.55;
      return V(x, GY + hq(x, z) + 0.004, z);
    }),
  );
  groundG.add(shade(new THREE.Mesh(new THREE.TubeGeometry(path, 60, 0.014, 6, false), std(0xe7d4b0, { roughness: 1 })), false));
  const autumn = [
    [0xe0661f, 0xf08a24, 0xd6451c, 0xf4a13b],
    [0xf2c230, 0xf6d55c, 0xe8a91f],
    [0xc8361b, 0xe0531f, 0xa82a17],
  ];
  for (const [x, z, h, r, pal, shape] of [
    [-0.6, 0.05, 0.4, 0.13, 0, "round"],
    [-0.48, -0.25, 0.44, 0.07, 1, "cone"],
    [-0.36, 0.2, 0.3, 0.1, 0, "round"],
    [-0.62, 0.42, 0.26, 0.09, 2, "round"],
    [0.64, 0.32, 0.24, 0.11, 0, "round"],
    [0.52, 0.5, 0.2, 0.09, 2, "round"],
  ]) {
    const t = blobTree({ h, r, colors: autumn[pal], n: shape === "cone" ? 30 : 40, shape, trunk: 0x4a3326 });
    t.position.set(x, GY + hq(x, z) - 0.01, z);
    groundG.add(t);
  }
  const bench = new THREE.Group();
  const wood = std(0x6b4a33);
  bench.add(mesh(new THREE.BoxGeometry(0.08, 0.006, 0.022), wood, 0, 0.022, 0), mesh(new THREE.BoxGeometry(0.08, 0.02, 0.004), wood, 0, 0.035, -0.011));
  for (const sx of [-0.035, 0.035]) bench.add(mesh(new THREE.BoxGeometry(0.004, 0.022, 0.02), metal(0x333333), sx, 0.011, 0));
  bench.position.set(-0.32, GY + hq(-0.32, 0.12), 0.12);
  bench.rotation.y = 0.5;
  groundG.add(shade(bench));
  const pastel = ["#e9d8b8", "#d9c0a0", "#c9d3d9", "#e5c7b2", "#bfc9b5"];
  for (let i = 0; i < 12; i++) {
    const x = 0.25 + rnd() * 0.42;
    const z = 0.2 + rnd() * 0.3;
    if (Math.hypot(x, z) > DISC_R - 0.08) continue;
    const w = 0.06 + rnd() * 0.04;
    const h = 0.05 + rnd() * 0.04;
    const d = 0.05 + rnd() * 0.02;
    const tex = facadeTex({ base: pick(pastel), mortar: "rgba(0,0,0,0.08)", win: "#3a4658", frame: "#ffffff", lit: 0.3 });
    const hs = new THREE.Group();
    hs.add(facadeBox(w, h, d, tex, 0.04));
    hs.add(mesh(gableRoof(w, d, 0.035), std(pick([0x4c5560, 0x5b7f6f, 0x6a4a42]), { roughness: 0.7, side: THREE.DoubleSide }), 0, h, 0));
    hs.position.set(x, GY, z);
    hs.rotation.y = -0.4 + rnd() * 0.3;
    groundG.add(shade(hs));
  }
  groundG.add(litter(700, 0.45, DISC_R - 0.02, ["#d9531e", "#f08a24", "#f4b63b", "#b83a1d", "#e66a2c"], 0.016, hq, (x, z) => z > 0.25 || Math.hypot(x, z) > 0.62));
  return {
    sky,
    pieces: [
      ["landmark", ch, "샤토 프롱트낙", V(-0.15, 0.0, -0.14)],
      ["ground", groundG, "단풍나무·언덕|오솔길·낙엽", V(-0.76, GY, 0.05)],
    ],
    labels: { sky: "노을 하늘 배경", particles: "단풍잎·반짝이" },
    particles: [
      { type: "leaf", shape: "maple", count: 110, size: 0.065, fall: 0.1, colors: ["#d9531e", "#f08a24", "#f4b63b", "#b83a1d", "#e66a2c"] },
      { type: "points", count: 70, size: 0.07, star: true, additive: true, colors: ["#ffe3a0", "#ffffff"], fall: 0.06, hover: 0.15 },
    ],
    off: { dome: 1.6, particles: 1.1, sky: 0.7, landmark: 0.34, ground: 0, ring: -0.42, pedestal: -0.72, plate: -1.02 },
    plate: { text: "Château Frontenac", style: "gold", trim: 0xc9a24e, ring: 0xb98a4a },
  };
}

function balustrade(group, side, depth, y, mat) {
  const W = side / 2;
  const D = depth / 2;
  const posts = [];
  const rails = [
    [-W, D, -0.07, D],
    [0.07, D, W, D],
    [W, D, W, -D],
    [W, -D, -W, -D],
    [-W, -D, -W, D],
  ];
  for (const [ax, az, bx, bz] of rails) {
    const len = Math.hypot(bx - ax, bz - az);
    const n = Math.max(1, Math.round(len / 0.03));
    for (let i = 0; i <= n; i++) posts.push([ax + ((bx - ax) * i) / n, az + ((bz - az) * i) / n]);
    group.add(mesh(new THREE.BoxGeometry(Math.abs(bx - ax) + 0.006, 0.006, Math.abs(bz - az) + 0.006), mat, (ax + bx) / 2, y + 0.026, (az + bz) / 2));
  }
  const inst = new THREE.InstancedMesh(new THREE.BoxGeometry(0.008, 0.028, 0.008), mat, posts.length);
  const dm = new THREE.Object3D();
  posts.forEach(([x, z], i) => {
    dm.position.set(x, y + 0.014, z);
    dm.updateMatrix();
    inst.setMatrixAt(i, dm.matrix);
  });
  group.add(inst);
}

function buildBeijing() {
  seed = 55;
  const sky = skyPanel(
    skyTex((c, w, h) => {
      const gr = c.createLinearGradient(0, 0, 0, h);
      gr.addColorStop(0, "#7e8aa3");
      gr.addColorStop(0.45, "#c9c4b4");
      gr.addColorStop(0.8, "#f1d79c");
      gr.addColorStop(1, "#f6e2b4");
      c.fillStyle = gr;
      c.fillRect(0, 0, w, h);
      clouds(c, w, h, 8, "rgba(255,250,235,0.65)", 0.45, 0.8, 1.2);
      const mx = w * 0.5;
      const my = h * 0.4;
      const gl = c.createRadialGradient(mx, my, 10, mx, my, 150);
      gl.addColorStop(0, "rgba(255,248,220,0.8)");
      gl.addColorStop(1, "rgba(255,248,220,0)");
      c.fillStyle = gl;
      c.fillRect(mx - 160, my - 160, 320, 320);
      c.fillStyle = "#fffbe8";
      c.beginPath();
      c.arc(mx, my, 34, 0, TAU);
      c.fill();
      for (let i = 0; i < 160; i++) {
        c.fillStyle = `rgba(255,230,160,${rnd() * 0.8})`;
        c.fillRect(rnd() * w, rnd() * h * 0.6, 2, 2);
      }
    }),
    0xd9c39a,
  );
  const marble = ctex(512, 512, (c, w, h) => {
    c.fillStyle = "#f2efe8";
    c.fillRect(0, 0, w, h);
    c.strokeStyle = "rgba(150,145,135,0.25)";
    for (let i = 0; i < 30; i++) {
      c.lineWidth = 0.5 + rnd();
      c.beginPath();
      let x = rnd() * w;
      let y = rnd() * h;
      c.moveTo(x, y);
      for (let k = 0; k < 8; k++) c.lineTo((x += (rnd() - 0.5) * 60), (y += rnd() * 40));
      c.stroke();
    }
    c.strokeStyle = "rgba(0,0,0,0.08)";
    for (let x = 0; x < w; x += 64) {
      c.beginPath();
      c.moveTo(x, 0);
      c.lineTo(x, h);
      c.moveTo(0, x);
      c.lineTo(w, x);
      c.stroke();
    }
  }, { repeat: true });
  const mMat = std(0xffffff, { map: marble, roughness: 0.45 });
  const palace = new THREE.Group();
  let y = 0;
  for (const [s, h] of [
    [0.92, 0.055],
    [0.74, 0.05],
    [0.58, 0.045],
  ]) {
    const d = s * 0.78;
    palace.add(mesh(new THREE.BoxGeometry(s, h, d), mMat, 0, y + h / 2, 0));
    palace.add(mesh(new THREE.BoxGeometry(s + 0.01, 0.008, d + 0.01), mMat, 0, y + h - 0.004, 0));
    const ring = new THREE.Group();
    balustrade(ring, s, d, y + h, mMat);
    palace.add(ring);
    for (let k = 0; k < 6; k++) palace.add(mesh(new THREE.BoxGeometry(0.12, h / 6, 0.012), mMat, 0, y + (h / 6) * (k + 0.5), d / 2 + 0.012 * (6 - k)));
    y += h;
  }
  const hall = new THREE.Group();
  hall.position.y = y;
  hall.scale.setScalar(1.22);
  const red = std(0xa82a22, { roughness: 0.6 });
  const lattice = ctex(256, 128, (c, w, h) => {
    c.fillStyle = "#9d2a22";
    c.fillRect(0, 0, w, h);
    c.strokeStyle = "#e7b45a";
    c.lineWidth = 2;
    for (let i = 0; i < 6; i++) {
      const x = 12 + i * 40;
      c.strokeRect(x, 14, 30, 100);
      for (let k = 0; k < 6; k++) {
        c.beginPath();
        c.moveTo(x, 14 + k * 17);
        c.lineTo(x + 30, 14 + k * 17);
        c.stroke();
      }
    }
  });
  hall.add(mesh(new THREE.BoxGeometry(0.4, 0.12, 0.22), [red, red, red, red, std(0xffffff, { map: lattice }), red], 0, 0.06, 0));
  for (const z of [0.135, -0.135]) for (let i = 0; i < 8; i++) hall.add(mesh(new THREE.CylinderGeometry(0.009, 0.01, 0.13, 12), red, -0.21 + i * 0.06, 0.065, z));
  const bracket = ctex(256, 32, (c, w, h) => {
    c.fillStyle = "#2f6f78";
    c.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 16) {
      c.fillStyle = x % 32 ? "#3b8f6a" : "#d9a640";
      c.fillRect(x + 2, 4, 12, h - 8);
    }
  }, { repeat: true });
  bracket.repeat.set(3, 1);
  const bMat = std(0xffffff, { map: bracket });
  hall.add(mesh(new THREE.BoxGeometry(0.47, 0.024, 0.29), bMat, 0, 0.142, 0));
  const goldTile = std(0xffffff, { map: roofTex("#e3a92b", "rgba(120,70,0,0.45)", { tiles: true }), roughness: 0.35, metalness: 0.35, side: THREE.DoubleSide });
  hall.add(mesh(curvedRoof(0.62, 0.42, 0.07, { curl: 0.7, power: 1.3 }), goldTile, 0, 0.152, 0));
  hall.add(mesh(new THREE.BoxGeometry(0.36, 0.05, 0.2), red, 0, 0.19, 0));
  hall.add(mesh(new THREE.BoxGeometry(0.38, 0.014, 0.22), bMat, 0, 0.221, 0));
  hall.add(mesh(curvedRoof(0.56, 0.36, 0.13, { curl: 0.55, power: 1.6 }), goldTile, 0, 0.226, 0));
  hall.add(mesh(new THREE.BoxGeometry(0.22, 0.014, 0.014), goldTile, 0, 0.356, 0));
  for (const sx of [-1, 1]) hall.add(mesh(new THREE.BoxGeometry(0.014, 0.03, 0.02), std(0xc28a26, { metalness: 0.4 }), sx * 0.11, 0.37, 0));
  palace.add(hall);
  const lantMat = new THREE.MeshStandardMaterial({ color: 0xd9261c, emissive: 0xb01a10, emissiveIntensity: 0.6, roughness: 0.45 });
  const goldM = metal(0xd9a640, 0.3);
  const zl = (0.74 * 0.78) / 2 + 0.03;
  const string = new THREE.CatmullRomCurve3(Array.from({ length: 13 }, (_, i) => V(-0.33 + (i / 12) * 0.66, 0.16 - Math.sin((i / 12) * Math.PI) * 0.02, zl)));
  palace.add(new THREE.Mesh(new THREE.TubeGeometry(string, 40, 0.0015, 4, false), std(0x3a2a20)));
  for (let i = 1; i <= 7; i++) {
    const p = string.getPoint(i / 8);
    p.y += 0.01;
    const l = new THREE.Group();
    const body = mesh(new THREE.SphereGeometry(0.018, 16, 12), lantMat, 0, -0.022, 0);
    body.scale.y = 0.85;
    l.add(body, mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.005, 10), goldM, 0, -0.005, 0), mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.005, 10), goldM, 0, -0.038, 0));
    l.add(mesh(new THREE.CylinderGeometry(0.002, 0.004, 0.016, 6), std(0xe8c34a), 0, -0.05, 0));
    l.position.copy(p);
    palace.add(l);
  }
  shade(palace);
  palace.position.set(0, GY, -0.03);
  const ground = new THREE.Group();
  ground.add(
    terrain(
      ctex(1024, 1024, (c, w, h) => {
        c.fillStyle = "#efebe2";
        c.fillRect(0, 0, w, h);
        c.strokeStyle = "rgba(0,0,0,0.06)";
        for (let x = 0; x < w; x += 48) {
          c.beginPath();
          c.moveTo(x, 0);
          c.lineTo(x, h);
          c.moveTo(0, x);
          c.lineTo(w, x);
          c.stroke();
        }
      }),
      ["#d8d2c4", "#a49c8c"],
    ),
  );
  const ginkgo = [0xf2c230, 0xf6d55c, 0xe8a91f, 0xfbe38a];
  for (const [x, z, hh, r] of [
    [-0.68, 0.12, 0.38, 0.12],
    [0.68, 0.12, 0.38, 0.12],
    [-0.5, -0.52, 0.36, 0.12],
    [0.5, -0.52, 0.36, 0.12],
    [0.46, 0.5, 0.26, 0.09],
  ]) {
    const t = blobTree({ h: hh, r, colors: ginkgo, n: 42, trunk: 0x5a4030 });
    t.position.set(x, GY, z);
    ground.add(t);
  }
  ground.add(litter(600, 0, DISC_R - 0.02, ["#f2c230", "#f6d55c", "#e8a91f", "#fbe38a"], 0.013, () => 0, (x, z) => Math.abs(x) > 0.48 || Math.abs(z) > 0.38));
  return {
    sky,
    pieces: [
      ["landmark", palace, "자금성 전각|대리석 기단·홍등", V(-0.36, GY + 0.1, 0.2)],
      ["ground", ground, "은행나무|대리석 지면", V(-0.76, GY, 0.1)],
    ],
    labels: { sky: "하늘 배경", particles: "은행잎·골드 반짝이" },
    particles: [
      { type: "leaf", shape: "ginkgo", count: 110, size: 0.06, fall: 0.1, colors: ["#f2c230", "#f6d55c", "#e8a91f", "#fbe38a"] },
      { type: "points", count: 90, size: 0.07, star: true, additive: true, colors: ["#ffd76a", "#fff1b8"], fall: 0.06, hover: 0.15 },
    ],
    off: { dome: 1.55, particles: 1.05, sky: 0.65, landmark: 0.25, ground: 0, ring: -0.42, pedestal: -0.72, plate: -1.02 },
    plate: { text: "故宫", style: "gold", trim: 0xc9a24e, ring: 0xb98a4a },
  };
}

function operaShell(R, width, tileMat, mouthMat) {
  const g = new THREE.Group();
  g.add(new THREE.Mesh(new THREE.SphereGeometry(R, 20, 16, -width / 2 - Math.PI / 2, width, 0, Math.PI / 2), tileMat));
  const mer = (phi, th) => V(-R * Math.cos(phi) * Math.sin(th) * 0.55, R * Math.cos(th) * 0.92, R * Math.sin(phi) * Math.sin(th) * 0.55);
  const p1 = -width / 2 - Math.PI / 2;
  const p2 = width / 2 - Math.PI / 2;
  const pos = [];
  const n = 16;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * (Math.PI / 2);
    const b = ((i + 1) / n) * (Math.PI / 2);
    pos.push(...mer(p1, a).toArray(), ...mer(p1, b).toArray(), ...mer(p2, a).toArray(), ...mer(p2, a).toArray(), ...mer(p1, b).toArray(), ...mer(p2, b).toArray());
  }
  const mg = new THREE.BufferGeometry();
  mg.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  mg.computeVertexNormals();
  g.add(new THREE.Mesh(mg, mouthMat));
  return g;
}

function buildSydney() {
  seed = 66;
  const sky = skyPanel(
    skyTex((c, w, h) => {
      const gr = c.createLinearGradient(0, 0, 0, h);
      gr.addColorStop(0, "#3f86cf");
      gr.addColorStop(0.6, "#86c0ea");
      gr.addColorStop(1, "#cfe8f6");
      c.fillStyle = gr;
      c.fillRect(0, 0, w, h);
      clouds(c, w, h, 11, "rgba(255,255,255,0.85)", 0.25, 0.7, 1.1);
      c.fillStyle = "rgba(150,170,190,0.6)";
      let x = 0;
      while (x < w) {
        const bw = 20 + rnd() * 50;
        const bh = 20 + rnd() * 80;
        c.fillRect(x, h * 0.93 - bh, bw, bh + h * 0.07);
        x += bw + 6;
      }
    }),
    0x9ec7e6,
  );
  const ground = new THREE.Group();
  const waterTex = ctex(1024, 1024, (c, w, h) => {
    const gr = c.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0, "#1f6fa6");
    gr.addColorStop(0.6, "#2b93c0");
    gr.addColorStop(0.72, "#57bcd2");
    c.fillStyle = gr;
    c.fillRect(0, 0, w, h);
    for (let i = 0; i < 1400; i++) {
      c.strokeStyle = `rgba(255,255,255,${0.08 + rnd() * 0.15})`;
      c.lineWidth = 1.5;
      const x = rnd() * w;
      const y = rnd() * h * 0.74;
      c.beginPath();
      c.moveTo(x, y);
      c.quadraticCurveTo(x + 8, y - 3, x + 16, y);
      c.stroke();
    }
    c.fillStyle = "#e9d4a6";
    c.beginPath();
    c.moveTo(0, h * 0.78);
    for (let x = 0; x <= w; x += 20) c.lineTo(x, h * 0.76 + Math.sin(x * 0.012) * 18);
    c.lineTo(w, h);
    c.lineTo(0, h);
    c.fill();
    c.strokeStyle = "rgba(255,255,255,0.85)";
    c.lineWidth = 6;
    c.beginPath();
    for (let x = 0; x <= w; x += 20) c.lineTo(x, h * 0.76 + Math.sin(x * 0.012) * 18 - 4);
    c.stroke();
  });
  const disc = terrain(waterTex, ["#d9c08e", "#8a7350"]);
  disc.userData.top.material.roughness = 0.22;
  disc.userData.top.material.metalness = 0.1;
  ground.add(disc);
  const boat = (x, z, rot) => {
    const b = new THREE.Group();
    b.add(mesh(new THREE.BoxGeometry(0.05, 0.01, 0.016), std(0xffffff), 0, 0.005, 0));
    const sail = new THREE.Shape();
    sail.moveTo(0, 0);
    sail.lineTo(0.03, 0);
    sail.lineTo(0, 0.06);
    sail.closePath();
    b.add(mesh(new THREE.ShapeGeometry(sail), std(0xffffff, { side: THREE.DoubleSide }), -0.012, 0.012, 0), mesh(new THREE.CylinderGeometry(0.001, 0.001, 0.065, 4), std(0x777777), -0.012, 0.042, 0));
    b.position.set(x, GY, z);
    b.rotation.y = rot;
    return shade(b);
  };
  ground.add(boat(-0.5, 0.2, 0.3), boat(-0.34, 0.42, -0.5));
  const ferry = new THREE.Group();
  ferry.add(mesh(new THREE.BoxGeometry(0.12, 0.016, 0.04), std(0x2f6b3c), 0, 0.008, 0), mesh(new THREE.BoxGeometry(0.1, 0.016, 0.034), std(0xf0e4c0), 0, 0.024, 0), mesh(new THREE.BoxGeometry(0.06, 0.012, 0.028), std(0xe7c25a), 0, 0.038, 0));
  ferry.position.set(0.48, GY, 0.28);
  ferry.rotation.y = -0.4;
  ground.add(shade(ferry));
  const opera = new THREE.Group();
  const sand = ctex(256, 128, (c, w, h) => {
    c.fillStyle = "#d7b98a";
    c.fillRect(0, 0, w, h);
    c.strokeStyle = "rgba(120,90,50,0.3)";
    for (let y = 0; y < h; y += 10) {
      c.beginPath();
      c.moveTo(0, y);
      c.lineTo(w, y);
      c.stroke();
    }
    noise(c, w, h, 600, ["rgba(0,0,0,0.06)", "rgba(255,255,255,0.1)"], 3);
  }, { repeat: true });
  const sMat = std(0xffffff, { map: sand, roughness: 0.8 });
  opera.add(mesh(new THREE.BoxGeometry(0.66, 0.06, 0.38), sMat, 0, 0.03, 0));
  for (let k = 0; k < 4; k++) opera.add(mesh(new THREE.BoxGeometry(0.3, 0.015, 0.03), sMat, -0.12, 0.0075 + k * 0.015, 0.19 + 0.03 * (3 - k) + 0.015));
  const tiles = ctex(256, 256, (c, w, h) => {
    c.fillStyle = "#f4f1ea";
    c.fillRect(0, 0, w, h);
    c.strokeStyle = "rgba(170,160,140,0.35)";
    for (let x = -h; x < w; x += 10) {
      c.beginPath();
      c.moveTo(x, 0);
      c.lineTo(x + h * 0.6, h);
      c.moveTo(x + h * 0.6, 0);
      c.lineTo(x, h);
      c.stroke();
    }
  }, { repeat: true });
  tiles.repeat.set(3, 3);
  const tileMat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, map: tiles, roughness: 0.35, clearcoat: 0.6, side: THREE.DoubleSide });
  const mouthMat = std(0x6e4a30, { roughness: 0.4, metalness: 0.3, side: THREE.DoubleSide });
  for (const hall of [
    { z: -0.07, shells: [0.2, 0.17, 0.14, 0.1] },
    { z: 0.08, shells: [0.16, 0.135, 0.11, 0.08] },
  ]) {
    hall.shells.forEach((R, i) => {
      const s = operaShell(R, 0.95, tileMat, mouthMat);
      s.position.set(-0.2 + i * 0.1, 0.06, hall.z);
      s.rotation.y = Math.PI + 0.15;
      s.scale.set(1, 1.4, 0.85);
      opera.add(s);
    });
    const back = operaShell(hall.shells[0] * 0.55, 0.95, tileMat, mouthMat);
    back.position.set(0.24, 0.06, hall.z);
    back.rotation.y = 0.15;
    back.scale.set(1, 1.25, 0.85);
    opera.add(back);
  }
  shade(opera);
  opera.position.set(-0.08, GY, 0.14);
  opera.rotation.y = -0.35;
  opera.scale.setScalar(1.25);
  const bridge = new THREE.Group();
  const steel = std(0x8b929b, { roughness: 0.45, metalness: 0.6 });
  const stone = std(0xd8c39a, { roughness: 0.85 });
  const span = 0.58;
  const deckY = 0.11;
  const archTop = 0.33;
  const upY = (x) => archTop - (archTop - 0.02) * (x / span) ** 2;
  const lowY = (x) => Math.max(0, archTop - 0.045 - (archTop - 0.045) * (x / (span - 0.02)) ** 2);
  const truss = [];
  for (const z of [-0.035, 0.035]) {
    const U = Array.from({ length: 33 }, (_, i) => {
      const x = -span + (i / 32) * span * 2;
      return V(x, upY(x), z);
    });
    const L = Array.from({ length: 33 }, (_, i) => {
      const x = -(span - 0.02) + (i / 32) * (span - 0.02) * 2;
      return V(x, lowY(x), z);
    });
    bridge.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(U), 64, 0.007, 6, false), steel), new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(L), 64, 0.006, 6, false), steel));
    for (let i = 0; i < 32; i++) {
      truss.push([U[i], L[i]], [L[i], U[i + 1]]);
      const x = L[i].x;
      if (Math.abs(x) < span - 0.1 && lowY(x) > deckY + 0.01) truss.push([V(x, lowY(x), z), V(x, deckY, z)]);
    }
  }
  for (let i = 0; i <= 16; i++) {
    const x = -span + (i / 16) * span * 2;
    truss.push([V(x, upY(x), -0.035), V(x, upY(x), 0.035)]);
  }
  const tInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 5), steel, truss.length);
  const mtx = new THREE.Matrix4();
  truss.forEach(([a, b], i) => tInst.setMatrixAt(i, segMatrix(a, b, 0.0028, mtx)));
  bridge.add(tInst, mesh(new THREE.BoxGeometry(1.42, 0.014, 0.09), steel, 0, deckY, 0));
  for (const sx of [-1, 1]) bridge.add(mesh(new THREE.BoxGeometry(0.06, 0.2, 0.11), stone, sx * (span + 0.04), 0.1, 0), mesh(new THREE.BoxGeometry(0.07, 0.015, 0.12), stone, sx * (span + 0.04), 0.207, 0));
  bridge.add(mesh(new THREE.CylinderGeometry(0.0015, 0.0015, 0.05, 4), std(0x666666), 0, archTop + 0.025, 0), mesh(new THREE.PlaneGeometry(0.025, 0.014), std(0x1d3f8a, { side: THREE.DoubleSide }), 0.0125, archTop + 0.042, 0));
  shade(bridge);
  bridge.position.set(0, GY, -0.42);
  return {
    sky,
    pieces: [
      ["bridge", bridge, "하버 브리지", V(-0.45, GY + 0.2, -0.42)],
      ["landmark", opera, "시드니 오페라하우스", V(0.1, GY + 0.14, 0.12)],
      ["ground", ground, "시드니 하버·페리|모래 해변 지면", V(0.72, GY, 0.25)],
    ],
    labels: { sky: "하늘 배경", particles: "버블·물방울" },
    particles: [{ type: "bubble", count: 80, size: 0.03, rise: 0.05 }],
    off: { dome: 1.7, particles: 1.2, sky: 0.8, bridge: 0.48, landmark: 0.2, ground: 0, ring: -0.42, pedestal: -0.72, plate: -1.02 },
    plate: { text: "Sydney Opera House", style: "silver", trim: 0xb8bcc6, ring: 0xc4c8d0 },
  };
}

const BUILDERS = { japan: buildFuji, korea: buildSeoul, canada: buildQuebec, china: buildBeijing, australia: buildSydney };
export const has3D = (id) => Boolean(BUILDERS[id]);

export function open3D(id, title) {
  const spec = BUILDERS[id]?.();
  if (!spec) return;
  const el = document.createElement("div");
  el.className = "s3d";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-modal", "true");
  el.setAttribute("aria-label", title);
  el.innerHTML = `
    <p class="s3d-title"></p>
    <div class="s3d-stage"><canvas class="s3d-gl"></canvas><canvas class="s3d-labels"></canvas></div>
    <p class="s3d-hint">끌어서 돌리고, 누르면 흔들려요</p>
    <div class="s3d-actions">
      <button type="button" class="s3d-explode">분해해 보기</button>
      <button type="button" class="s3d-close">닫기</button>
    </div>`;
  el.querySelector(".s3d-title").textContent = title;
  document.body.append(el);
  document.body.classList.add("letter-open", "s3d-open");
  const stage = el.querySelector(".s3d-stage");
  const glCanvas = el.querySelector(".s3d-gl");
  const labelCanvas = el.querySelector(".s3d-labels");
  const lg = labelCanvas.getContext("2d");
  const shut = () => {
    el.remove();
    document.body.classList.remove("letter-open", "s3d-open");
  };
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas: glCanvas, antialias: true });
  } catch {
    el.querySelector(".s3d-hint").textContent = "이 기기에서는 3D를 열 수 없어요.";
    el.querySelector(".s3d-close").addEventListener("click", shut);
    return;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.VSMShadowMap;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xeeedea);
  scene.environment = envMap(renderer);
  const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 80);
  scene.add(new THREE.HemisphereLight(0xffffff, 0xb9b2aa, 1.0));
  const key = new THREE.DirectionalLight(0xfff3e4, 2.6);
  key.position.set(-2.4, 4.2, 3.2);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.camera.left = key.shadow.camera.bottom = -3;
  key.shadow.camera.right = key.shadow.camera.top = 3;
  key.shadow.camera.far = 20;
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.01;
  key.shadow.radius = 10;
  key.shadow.blurSamples = 20;
  const fill = new THREE.DirectionalLight(0xdfe8ff, 0.7);
  fill.position.set(3, 2, -2);
  scene.add(key, fill);
  const root = new THREE.Group();
  scene.add(root);
  const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
  const composer = new EffectComposer(renderer, target);
  composer.addPass(new RenderPass(scene, camera));
  const gtao = new GTAOPass(scene, camera, 1, 1);
  gtao.updateGtaoMaterial({ radius: 0.09, distanceExponent: 1.4, thickness: 1, scale: 1.2, samples: 16 });
  gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 16 });
  gtao.blendIntensity = 0.85;
  const baseOverride = gtao.overrideVisibility.bind(gtao);
  gtao.overrideVisibility = () => {
    baseOverride();
    scene.traverse((o) => o.userData.noAO && (o.visible = false));
  };
  composer.addPass(gtao);
  composer.addPass(new OutputPass());
  const glass = makeGlass();
  const pt = particles(spec.particles);
  const ped = pedestal(spec.plate.trim, spec.plate.text, spec.plate.style);
  const groups = {};
  const add = (k, obj) => {
    const wrap = new THREE.Group();
    wrap.add(obj);
    root.add(wrap);
    groups[k] = wrap;
  };
  add("dome", glass.domeGroup);
  add("particles", pt.group);
  add("sky", spec.sky);
  for (const [k, obj] of spec.pieces) add(k, obj);
  add("low", glass.low);
  add("ring", mountRing(spec.plate.ring));
  add("pedestal", ped);
  add("plate", basePlate());
  const OFF = spec.off;
  const ORDER = Object.keys(OFF);
  const LABELS = [
    ["dome", "유리 돔", V(0.6, 0.65, 0.3)],
    ["particles", spec.labels.particles, V(0.72, 0.2, 0.25)],
    ["sky", spec.labels.sky, V(-0.86, 0.2, -0.3)],
    ...spec.pieces.map(([k, , label, anchor]) => [k, label, anchor]),
    ["ring", "고정 링", V(-0.62, -0.8, 0)],
    ["pedestal", "받침대", V(0.8, -1.2, 0.2)],
    ["pedestal", `명판|${spec.plate.text}`, ped.userData.plateAnchor.clone().add(V(-0.12, 0, 0))],
    ["plate", "바닥판", V(0.97, -1.49, 0)],
  ];
  let explode = 0;
  let exFrom = 0;
  let exTo = 0;
  let exStart = 0;
  let yaw = -0.4;
  let pitch = 0.1;
  let vyaw = 0;
  let dragging = false;
  let moved = 0;
  let lastX = 0;
  let lastY = 0;
  let idle = 0;
  let calm = 0;
  let w = 1;
  let h = 1;
  const resize = () => {
    const r = stage.getBoundingClientRect();
    w = Math.max(1, r.width);
    h = Math.max(1, r.height);
    renderer.setSize(w, h, false);
    composer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    composer.setSize(w, h);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    labelCanvas.width = w * dpr;
    labelCanvas.height = h * dpr;
    lg.setTransform(dpr, 0, 0, dpr, 0, 0);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  const ro = new ResizeObserver(resize);
  ro.observe(stage);
  resize();
  const fit = (e) => {
    const top = lerp(1.05, 1.05 + OFF.dome, e);
    const bottom = lerp(-1.52, -1.52 + OFF.plate, e);
    const height = top - bottom + 0.6;
    const width = e > 0.05 ? 2.4 + 1.9 * e : 2.45;
    const t = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    return { d: Math.max(height / (2 * t), width / (2 * t * camera.aspect)), cy: (top + bottom) / 2 };
  };
  glCanvas.addEventListener("pointerdown", (e) => {
    dragging = true;
    moved = 0;
    lastX = e.clientX;
    lastY = e.clientY;
    glCanvas.setPointerCapture(e.pointerId);
  });
  glCanvas.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    moved += Math.abs(dx) + Math.abs(dy);
    vyaw = dx * 0.008;
    yaw += vyaw;
    if (Math.abs(vyaw) > 0.05) {
      pt.stir(Math.min(0.5, Math.abs(vyaw) * 2));
      calm = 0;
    }
    pitch = Math.max(-0.2, Math.min(0.6, pitch + dy * 0.004));
    idle = 0;
  });
  const release = () => {
    if (!dragging) return;
    dragging = false;
    if (moved < 8) {
      pt.stir(1);
      calm = 0;
      navigator.vibrate?.(10);
    }
  };
  glCanvas.addEventListener("pointerup", release);
  glCanvas.addEventListener("pointercancel", release);
  const btn = el.querySelector(".s3d-explode");
  btn.addEventListener("click", () => {
    exFrom = explode;
    exTo = exTo ? 0 : 1;
    exStart = performance.now();
    btn.textContent = exTo ? "다시 합치기" : "분해해 보기";
    if (exTo) pt.stir(0.4);
  });
  const tmp = new THREE.Vector3();
  const drawLabels = (alpha) => {
    lg.clearRect(0, 0, w, h);
    if (alpha <= 0) return;
    lg.save();
    lg.globalAlpha = alpha;
    lg.strokeStyle = "rgba(40,40,45,0.35)";
    lg.setLineDash([5, 5]);
    lg.beginPath();
    lg.moveTo(w / 2, 6);
    lg.lineTo(w / 2, h - 6);
    lg.stroke();
    lg.setLineDash([]);
    lg.textBaseline = "middle";
    const used = { left: [], right: [] };
    const colW = Math.min(150, w * 0.26);
    for (const [k, text, anchor] of LABELS) {
      tmp.copy(anchor);
      groups[k].localToWorld(tmp);
      tmp.project(camera);
      const ax = (tmp.x * 0.5 + 0.5) * w;
      const ay = (-tmp.y * 0.5 + 0.5) * h;
      const side = ax < w / 2 ? "left" : "right";
      let y = ay;
      for (const u of used[side]) if (Math.abs(u - y) < 34) y = u + (y < u ? -34 : 34);
      used[side].push(y);
      const tx = side === "left" ? 8 : w - 8;
      const ex = side === "left" ? colW : w - colW;
      lg.strokeStyle = "rgba(30,30,35,0.7)";
      lg.lineWidth = 1;
      lg.beginPath();
      lg.moveTo(ax, ay);
      lg.lineTo(side === "left" ? Math.min(ax - 10, ex + 18) : Math.max(ax + 10, ex - 18), y);
      lg.lineTo(ex, y);
      lg.stroke();
      lg.fillStyle = "#1e1e22";
      lg.beginPath();
      lg.arc(ax, ay, 3, 0, TAU);
      lg.fill();
      lg.textAlign = side === "left" ? "left" : "right";
      const [a, ...b] = text.split("|");
      lg.font = "700 14px Pretendard, sans-serif";
      lg.fillText(a, tx, y - (b.length ? 9 : 0), colW - 12);
      if (b.length) {
        lg.font = "500 12px Pretendard, sans-serif";
        lg.fillStyle = "rgba(30,30,35,0.7)";
        lg.fillText(b.join(" "), tx, y + 9, colW - 12);
      }
    }
    lg.restore();
  };
  let raf = 0;
  let last = performance.now();
  let frames = 0;
  let cost = 0;
  let alive = true;
  const frame = (now) => {
    if (!alive) return;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (exStart) {
      const f = Math.min(1, (now - exStart) / 1500);
      explode = lerp(exFrom, exTo, f);
      if (f >= 1) exStart = 0;
    }
    ORDER.forEach((k, i) => {
      const e = ease(Math.min(1, Math.max(0, explode * (1 + ORDER.length * 0.035) - i * 0.035)));
      groups[k].position.y = OFF[k] * e;
    });
    glass.low.visible = explode < 0.5;
    glass.lowMat.opacity = 1 - Math.min(1, explode * 2);
    glass.lip.material.opacity = Math.min(1, explode * 2);
    if (!dragging) {
      idle += dt;
      vyaw *= 0.94;
      yaw += vyaw + (idle > 2 ? dt * 0.16 : 0);
    }
    root.rotation.y = yaw;
    groups.sky.rotation.y = -yaw;
    const { d, cy } = fit(ease(explode));
    camera.position.set(0, cy + Math.sin(pitch) * d, Math.cos(pitch) * d);
    camera.lookAt(0, cy, 0);
    calm += dt;
    if (calm > 7) {
      pt.stir(0.45);
      calm = 0;
    }
    pt.step(dt, now / 1000);
    const t0 = performance.now();
    if (gtao.enabled) composer.render();
    else renderer.render(scene, camera);
    if (frames < 40) {
      frames++;
      cost += performance.now() - t0;
      if (frames === 40 && cost / 40 > 22) gtao.enabled = false;
    }
    drawLabels(Math.max(0, (explode - 0.7) / 0.3));
    raf = requestAnimationFrame(frame);
  };
  pt.stir(1.1);
  raf = requestAnimationFrame(frame);
  const close = () => {
    alive = false;
    cancelAnimationFrame(raf);
    ro.disconnect();
    document.removeEventListener("keydown", onKey);
    scene.traverse((o) => {
      o.geometry?.dispose();
      for (const m of Array.isArray(o.material) ? o.material : o.material ? [o.material] : []) {
        m.map?.dispose();
        m.dispose();
      }
    });
    scene.environment?.dispose();
    composer.dispose();
    target.dispose();
    renderer.dispose();
    shut();
  };
  const onKey = (e) => e.key === "Escape" && close();
  document.addEventListener("keydown", onKey);
  el.querySelector(".s3d-close").addEventListener("click", close);
}
