import * as THREE from "./vendor/three.module.min.js";
import { EffectComposer, RenderPass, GTAOPass, OutputPass } from "./vendor/three-post.mjs";
import { trace } from "./trace.mjs";

const LITE = matchMedia("(pointer: coarse)").matches || (navigator.deviceMemory || 8) <= 4;
const isSafe = () => {
  try {
    return localStorage.getItem("snowball-safe3d-2") === "1";
  } catch {
    return false;
  }
};

const GY = -0.55;
const DISC_R = 0.82;
const SEAT_Y = -0.795;
const TAU = Math.PI * 2;
const V = (x, y, z) => new THREE.Vector3(x, y, z);

let seed = 1;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const pick = (a) => a[Math.floor(rnd() * a.length)];
const lerp = (a, b, t) => a + (b - a) * t;

const SOFT = LITE ? { willReadFrequently: true } : undefined;

function blurred(c, px, paint) {
  const layer = document.createElement("canvas");
  layer.width = c.canvas.width;
  layer.height = c.canvas.height;
  paint(layer.getContext("2d", SOFT));
  c.save();
  c.filter = `blur(${px}px)`;
  c.drawImage(layer, 0, 0);
  c.restore();
  layer.width = layer.height = 0;
}

function ctex(w, h, draw, { flip = false, repeat = false } = {}) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  draw(c.getContext("2d", SOFT), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = LITE ? 4 : 8;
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

function fbm(cell = 32) {
  const N = 64;
  const g = new Float32Array(N * N).map(() => rnd());
  const at = (x, y) => g[(((y % N) + N) % N) * N + (((x % N) + N) % N)];
  const smooth = (t) => t * t * (3 - 2 * t);
  const one = (x, y) => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const u = smooth(x - xi);
    const v = smooth(y - yi);
    return lerp(lerp(at(xi, yi), at(xi + 1, yi), u), lerp(at(xi, yi + 1), at(xi + 1, yi + 1), u), v);
  };
  return (x, y, oct = 4) => {
    let a = 0.5;
    let f = 1 / cell;
    let sum = 0;
    let norm = 0;
    for (let o = 0; o < oct; o++) {
      sum += one(x * f, y * f) * a;
      norm += a;
      a *= 0.5;
      f *= 2;
    }
    return sum / norm;
  };
}

function pixelTex(w, h, fn, { linear = false, repeat = false } = {}) {
  const t = ctex(w, h, (c) => {
    const img = c.createImageData(w, h);
    const d = img.data;
    const out = [0, 0, 0];
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        fn(x, y, out);
        const i = (y * w + x) * 4;
        d[i] = out[0];
        d[i + 1] = out[1];
        d[i + 2] = out[2];
        d[i + 3] = 255;
      }
    c.putImageData(img, 0, 0);
  }, { repeat });
  if (linear) t.colorSpace = THREE.NoColorSpace;
  return t;
}

function grainTex(size = 256, cell = 18, lo = 90, hi = 255) {
  const n = fbm(cell);
  return pixelTex(size, size, (x, y, o) => {
    const v = lo + (hi - lo) * n(x, y, 4);
    o[0] = o[1] = o[2] = v;
  }, { linear: true, repeat: true });
}

function stoneMat(color, { rough = 0.85, bump = 1.2, cell = 14, rep = 3, ...o } = {}) {
  const g = grainTex(256, cell);
  g.repeat.set(rep, rep);
  return std(color, { roughness: rough, bumpMap: g, bumpScale: bump, roughnessMap: g, ...o });
}

function taperTube(points, r0, r1, mat, seg = 14, radial = 7) {
  const curve = new THREE.CatmullRomCurve3(points);
  const geo = new THREE.TubeGeometry(curve, seg, 1, radial, false);
  const pos = geo.attributes.position;
  const c = new THREE.Vector3();
  const q = new THREE.Vector3();
  for (let i = 0; i <= seg; i++) {
    curve.getPointAt(i / seg, c);
    const r = lerp(r0, r1, Math.pow(i / seg, 0.8));
    for (let j = 0; j <= radial; j++) {
      const k = i * (radial + 1) + j;
      q.fromBufferAttribute(pos, k).sub(c).multiplyScalar(r).add(c);
      pos.setXYZ(k, q.x, q.y, q.z);
    }
  }
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, mat);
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

function bentTree({ h, r, tones, trunk = 0x3a2820, n = 30, branches = 4, lean = 0 }) {
  const g = new THREE.Group();
  const bark = stoneMat(trunk, { rough: 0.95, bump: 0.8, cell: 6, rep: 2 });
  const la = rnd() * TAU;
  const lx = Math.cos(la) * (0.04 + lean) * h;
  const lz = Math.sin(la) * (0.04 + lean) * h;
  const fork = V(lx * 0.6, h * 0.5, lz * 0.6);
  g.add(taperTube([V(0, -0.004, 0), V(lx * 0.15, h * 0.18, lz * 0.15), V(-lx * 0.1, h * 0.34, -lz * 0.1), fork], h * 0.05, h * 0.03, bark));
  const tips = [];
  for (let k = 0; k < branches; k++) {
    const a = (k / branches) * TAU + rnd() * 0.8;
    const out = r * (0.45 + rnd() * 0.25);
    const tip = V(fork.x + Math.cos(a) * out, h * (0.64 + rnd() * 0.16) + r * 0.12, fork.z + Math.sin(a) * out);
    const mid = V(fork.x + Math.cos(a + 0.4) * out * 0.45, h * (0.58 + rnd() * 0.06), fork.z + Math.sin(a + 0.4) * out * 0.45);
    g.add(taperTube([fork, mid, tip], h * 0.026, h * 0.007, bark, 10, 6));
    tips.push(tip);
  }
  const count = Math.max(12, n * 11);
  const inst = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), std(0xffffff, { roughness: 0.9 }), count);
  const dm = new THREE.Object3D();
  const col = new THREE.Color();
  const clumps = tips.map((t) => [t.clone().add(V(0, r * 0.1, 0)), r * (0.46 + rnd() * 0.16)]);
  clumps.push([V(fork.x, h * 0.78 + r * 0.28, fork.z), r * 0.52]);
  for (let i = 0; i < count; i++) {
    const [cp, cr] = clumps[i % clumps.length];
    const u = rnd() * TAU;
    const v = Math.acos(2 * rnd() - 1);
    const d = cr * Math.cbrt(rnd());
    const p = V(Math.cos(u) * Math.sin(v) * d, Math.cos(v) * d * 0.86, Math.sin(u) * Math.sin(v) * d).add(cp);
    dm.position.copy(p);
    dm.scale.setScalar(r * (0.055 + rnd() * 0.055));
    dm.rotation.set(rnd() * 3, rnd() * 3, 0);
    dm.updateMatrix();
    inst.setMatrixAt(i, dm.matrix);
    const up = (p.y - cp.y) / cr + (rnd() - 0.5) * 0.3;
    const tone = up > 0.3 ? tones[0] : up > -0.25 ? tones[1] : tones[2];
    col.set(pick(tone)).multiplyScalar(0.94 + rnd() * 0.1);
    inst.setColorAt(i, col);
  }
  g.add(inst);
  g.userData.trunkR = h * 0.05;
  return shade(g);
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
  const sg = new THREE.SphereGeometry(10, 32, 16);
  const sp = sg.attributes.position;
  const cols = [];
  const top = new THREE.Color(0xd6d3ce);
  const mid = new THREE.Color(0x8c8884);
  const low = new THREE.Color(0x2e2b29);
  const cc = new THREE.Color();
  for (let i = 0; i < sp.count; i++) {
    const y = sp.getY(i) / 10;
    if (y >= 0) cc.copy(mid).lerp(top, Math.pow(y, 0.7));
    else cc.copy(mid).lerp(low, Math.min(1, -y * 2.2));
    cols.push(cc.r, cc.g, cc.b);
  }
  sg.setAttribute("color", new THREE.Float32BufferAttribute(cols, 3));
  env.add(new THREE.Mesh(sg, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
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

let glassEnv = null;

function softStripTex() {
  return ctex(64, 256, (c, w, h) => {
    const gx = c.createLinearGradient(0, 0, w, 0);
    gx.addColorStop(0, "rgba(255,255,255,0)");
    gx.addColorStop(0.5, "rgba(255,255,255,1)");
    gx.addColorStop(1, "rgba(255,255,255,0)");
    c.fillStyle = gx;
    c.fillRect(0, 0, w, h);
    c.globalCompositeOperation = "destination-in";
    const gy = c.createLinearGradient(0, 0, 0, h);
    gy.addColorStop(0, "rgba(0,0,0,0)");
    gy.addColorStop(0.3, "rgba(0,0,0,1)");
    gy.addColorStop(0.7, "rgba(0,0,0,1)");
    gy.addColorStop(1, "rgba(0,0,0,0)");
    c.fillStyle = gy;
    c.fillRect(0, 0, w, h);
  });
}

function glassEnvMap(renderer) {
  if (glassEnv) return glassEnv;
  const env = new THREE.Scene();
  env.add(new THREE.Mesh(new THREE.SphereGeometry(10, 24, 12), new THREE.MeshBasicMaterial({ color: 0x07080b, side: THREE.BackSide })));
  const strip = softStripTex();
  const panel = (x, y, z, w, h, k, tint = [1, 0.97, 0.92]) => {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ map: strip, color: new THREE.Color(...tint).multiplyScalar(k), transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }),
    );
    m.position.set(x, y, z);
    m.lookAt(0, y * 0.4, 0);
    env.add(m);
  };
  panel(-5.2, 1.6, -4.6, 1.6, 8, 3.2);
  panel(5.4, 0.6, -4.2, 1.2, 7, 1.6, [0.82, 0.9, 1]);
  panel(-6.4, -0.4, -1.6, 0.8, 5, 1.2);
  panel(6.2, 2.4, -2.2, 0.7, 4, 0.9, [0.82, 0.9, 1]);
  const pm = new THREE.PMREMGenerator(renderer);
  glassEnv = pm.fromScene(env, 0.02).texture;
  pm.dispose();
  strip.dispose();
  return glassEnv;
}

function makeGlass(renderer) {
  const mat = () => {
    const m = new THREE.MeshPhysicalMaterial({
      color: 0x000000,
      metalness: 0,
      roughness: 0.02,
      ior: 1.5,
      specularIntensity: 1,
      envMap: glassEnvMap(renderer),
      envMapIntensity: 1.4,
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });
    m.onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace(
        "#include <opaque_fragment>",
        `float fr = pow(1.0 - clamp(abs(dot(normal, normalize(vViewPosition))), 0.0, 1.0), 3.0);
        vec3 rimC = vec3(0.78, 0.88, 1.0) * fr * 0.3;
        vec3 outC = outgoingLight * smoothstep(0.05, 0.45, fr + 0.02) + rimC;
        float lum = max(outC.r, max(outC.g, outC.b));
        gl_FragColor = vec4(outC, clamp(fr * 0.16 + lum * 0.3, 0.0, 0.85));`
      );
    };
    return m;
  };
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 96, 48, 0, TAU, 0, Math.PI / 2), mat());
  const lip = new THREE.Mesh(new THREE.TorusGeometry(1, 0.012, 10, 128), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }));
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

function strata(layers, { veins = 0, vein = "rgba(255,255,255,0.25)", line = "rgba(0,0,0,0.12)" } = {}) {
  return (c, w, hh) => {
    const gr = c.createLinearGradient(0, 0, 0, hh);
    layers.forEach((col, i) => gr.addColorStop(i / (layers.length - 1), col));
    c.fillStyle = gr;
    c.fillRect(0, 0, w, hh);
    c.strokeStyle = line;
    c.lineWidth = 1;
    for (let k = 1; k < layers.length; k++) {
      const y0 = (k / layers.length) * hh;
      c.beginPath();
      for (let x = 0; x <= w; x += 8) c.lineTo(x, y0 + Math.sin(x * 0.03 + k * 2) * 1.5 + Math.sin(x * 0.011 + k) * 2);
      c.stroke();
    }
    c.strokeStyle = vein;
    for (let i = 0; i < veins; i++) {
      c.lineWidth = 0.6 + rnd() * 0.8;
      c.beginPath();
      let x = rnd() * w;
      let y = rnd() * hh;
      c.moveTo(x, y);
      for (let k = 0; k < 6; k++) c.lineTo((x += 10 + rnd() * 30), (y += (rnd() - 0.5) * 10));
      c.stroke();
    }
  };
}

function terrain(topTex, side, h = 0.1, lift = null, { sideDraw = null } = {}) {
  const g = new THREE.Group();
  const sideTex = ctex(512, 64, sideDraw || ((c, w, hh) => {
    const gr = c.createLinearGradient(0, 0, 0, hh);
    gr.addColorStop(0, side[0]);
    gr.addColorStop(1, side[1]);
    c.fillStyle = gr;
    c.fillRect(0, 0, w, hh);
    noise(c, w, hh, 600, ["rgba(0,0,0,0.12)", "rgba(255,255,255,0.08)"], 3);
  }), { repeat: true });
  sideTex.repeat.set(4, 1);
  const seat = Array.from({ length: 12 }, (_, i) => {
    const y = lerp(SEAT_Y, GY, i / 11);
    return new THREE.Vector2(i === 11 ? DISC_R : Math.sqrt(1 - y * y) - 0.012, i === 11 && lift ? y + lift(DISC_R, 0) : y);
  });
  g.add(mesh(new THREE.LatheGeometry(seat, 96), std(0xffffff, { map: sideTex, roughness: 0.95, side: THREE.DoubleSide })));
  const topGeo = lift ? new THREE.RingGeometry(0.0005, DISC_R, 96, 28) : new THREE.CircleGeometry(DISC_R, 96);
  if (lift) {
    const tp = topGeo.attributes.position;
    for (let i = 0; i < tp.count; i++) tp.setZ(i, lift(tp.getX(i), -tp.getY(i)));
    topGeo.computeVertexNormals();
  }
  const top = mesh(topGeo, std(0xffffff, { map: topTex, roughness: 0.92 }), 0, GY, 0);
  top.rotation.x = -Math.PI / 2;
  const bottom = mesh(new THREE.CircleGeometry(DISC_R * 0.97, 64), std(side[1]), 0, GY - h, 0);
  bottom.rotation.x = Math.PI / 2;
  g.add(top, bottom);
  g.userData.top = top;
  g.userData.isTerrain = true;
  return shade(g);
}

function mountRing(color) {
  const g = new THREE.Group();
  const m = new THREE.MeshStandardMaterial({ color, metalness: 0.85, roughness: 0.35 });
  g.add(mesh(new THREE.CylinderGeometry(0.62, 0.62, 0.055, 96, 1, true), new THREE.MeshStandardMaterial({ color, metalness: 0.85, roughness: 0.35, side: THREE.DoubleSide }), 0, -0.8, 0));
  for (const y of [-0.773, -0.827]) {
    const t = mesh(new THREE.TorusGeometry(0.62, 0.008, 8, 128), m, 0, y, 0);
    t.rotation.x = Math.PI / 2;
    g.add(t);
  }
  return shade(g);
}

const PLATES = {
  gold: { stops: ["#fbe7a6", "#c99a43", "#e6c06c", "#a97a2c"], line: "rgba(110,75,20,0.6)", ink: "#3d2706", glow: "rgba(255,255,255,0.55)", edge: 0xb08a3e, font: "serif" },
  silver: { stops: ["#fafbfc", "#b5bac3", "#d8dce2", "#9ea4ae"], line: "rgba(70,75,85,0.55)", ink: "#2c3038", glow: "rgba(255,255,255,0.55)", edge: 0x9aa0aa, font: "serif" },
  red: { stops: ["#d8434a", "#b3262e", "#b3262e", "#8a1a22"], line: "rgba(255,225,220,0.6)", ink: "#fff6f2", glow: "rgba(60,0,0,0.45)", edge: 0x8a1a22, font: "sans" },
  teal: { stops: ["#a8e6e2", "#4fb3b0", "#72cbc6", "#2e8a88"], line: "rgba(10,60,60,0.5)", ink: "#0d3533", glow: "rgba(255,255,255,0.45)", edge: 0x3a9a96, font: "sans" },
  copper: { stops: ["#f6cdbb", "#c98a72", "#e6ae96", "#a3624c"], line: "rgba(90,40,20,0.5)", ink: "#4a1e10", glow: "rgba(255,255,255,0.5)", edge: 0xb87358, font: "serif" },
  rose: { stops: ["#fbe0e0", "#d9a3a8", "#efc4c6", "#b98088"], line: "rgba(90,40,50,0.5)", ink: "#4a1e26", glow: "rgba(255,255,255,0.5)", edge: 0xc08890, font: "serif" },
  purple: { stops: ["#e0d2ff", "#8f6ad8", "#b49cf0", "#6a4ab8"], line: "rgba(30,10,70,0.5)", ink: "#1e0f44", glow: "rgba(255,255,255,0.45)", edge: 0x7a5ac8, font: "sans" },
  green: { stops: ["#c4e4cd", "#5f9e78", "#8cc39d", "#3f7a58"], line: "rgba(20,60,35,0.5)", ink: "#0f3520", glow: "rgba(255,255,255,0.45)", edge: 0x4f8a64, font: "serif" },
};

function plateTexture(text, style, w, h) {
  const P = PLATES[style] || PLATES.gold;
  const t = ctex(1024, Math.round(1024 * (h / w)), (c, cw, ch) => {
    const gr = c.createLinearGradient(0, 0, cw, ch);
    P.stops.forEach((col, i) => gr.addColorStop([0, 0.45, 0.55, 1][i], col));
    c.fillStyle = gr;
    c.fillRect(0, 0, cw, ch);
    for (let y = 0; y < ch; y += 2) {
      c.fillStyle = `rgba(255,255,255,${rnd() * 0.06})`;
      c.fillRect(0, y, cw, 1);
    }
    c.strokeStyle = P.line;
    c.lineWidth = 6;
    c.strokeRect(14, 14, cw - 28, ch - 28);
    const cjk = /[\u3000-\u9fff\uac00-\ud7a3]/.test(text);
    const arabic = /[\u0600-\u06ff]/.test(text);
    const size = Math.min(ch * 0.55, (cw * 1.6) / Math.max(4, text.length));
    c.font = cjk
      ? `700 ${size}px "Noto Serif KR","Noto Serif CJK KR","Noto Serif CJK SC","Songti SC",serif`
      : arabic
        ? `700 ${size * 1.1}px "Noto Naskh Arabic","Geeza Pro",Tahoma,serif`
        : P.font === "sans"
          ? `700 ${size * 0.9}px Pretendard,"Helvetica Neue",Arial,sans-serif`
          : `italic 600 ${size}px "Playfair Display",Georgia,serif`;
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillStyle = P.glow;
    c.fillText(text, cw / 2 + 2, ch / 2 + 4);
    c.fillStyle = P.ink;
    c.fillText(text, cw / 2, ch / 2 + 2);
  });
  t.repeat.set(1 / w, 1 / h);
  t.offset.set(0.5, 0.5);
  return t;
}

function pedestal(trim, plateText, plateStyle) {
  const g = new THREE.Group();
  const wood = ctex(512, 256, (c, w, h) => {
    c.fillStyle = "#22160f";
    c.fillRect(0, 0, w, h);
    for (let i = 0; i < 70; i++) {
      c.strokeStyle = `rgba(${rnd() < 0.6 ? "0,0,0" : "92,64,44"},${0.025 + rnd() * 0.035})`;
      c.lineWidth = 0.6 + rnd() * 1.4;
      const x = rnd() * w;
      c.beginPath();
      c.moveTo(x, 0);
      c.bezierCurveTo(x + 8, h * 0.3, x - 8, h * 0.7, x + 4, h);
      c.stroke();
    }
  }, { repeat: true });
  wood.repeat.set(3, 1);
  const body0 = V(0.842, -1.35, 0);
  const body1 = V(0.735, -1.2, 0);
  const body2 = V(0.712, -0.95, 0);
  const waist = Array.from({ length: 13 }, (_, i) => {
    const t = i / 12;
    const u = 1 - t;
    return [u * u * body0.x + 2 * u * t * body1.x + t * t * body2.x, u * u * body0.y + 2 * u * t * body1.y + t * t * body2.y];
  });
  const pts = [
    [0, -1.465],
    [0.895, -1.465],
    [0.912, -1.459],
    [0.918, -1.446],
    [0.918, -1.432],
    [0.906, -1.425],
    [0.894, -1.418],
    [0.89, -1.404],
    [0.882, -1.391],
    [0.868, -1.382],
    [0.858, -1.374],
    [0.853, -1.362],
    ...waist,
    [0.72, -0.937],
    [0.728, -0.926],
    [0.731, -0.913],
    [0.725, -0.901],
    [0.71, -0.894],
    [0.692, -0.889],
    [0.69, -0.873],
    [0.677, -0.863],
    [0.664, -0.851],
    [0.66, -0.832],
    [0.66, -0.818],
    [0.642, -0.806],
    [0.61, -0.81],
    [0, -0.81],
  ];
  const prof = pts.map(([x, y]) => new THREE.Vector2(x, y));
  const bodyMat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, map: wood, roughness: 0.6, metalness: 0, clearcoat: 0.1, clearcoatRoughness: 0.6, envMapIntensity: 0.4 });
  g.add(new THREE.Mesh(new THREE.LatheGeometry(prof, 128), bodyMat));
  const gold = new THREE.MeshStandardMaterial({ color: trim, metalness: 0.85, roughness: 0.35 });
  for (const [r, y, t] of [
    [0.908, -1.428, 0.006],
    [0.857, -1.366, 0.009],
    [0.73, -0.913, 0.008],
  ]) {
    const band = mesh(new THREE.TorusGeometry(r, t, 10, 160), gold, 0, y, 0);
    band.rotation.x = Math.PI / 2;
    g.add(band);
  }
  const radiusAt = (y) => {
    for (let i = 1; i < waist.length; i++) {
      const [x0, y0] = waist[i - 1];
      const [x1, y1] = waist[i];
      if (y >= y0 && y <= y1) return { r: lerp(x0, x1, (y - y0) / (y1 - y0)), slope: (x0 - x1) / (y1 - y0) };
    }
    return { r: body2.x, slope: 0 };
  };
  const y = -1.13;
  const at = radiusAt(y);
  const r = at.r + 0.004;
  const makePlate = (text) => {
    const pw = text.length > 8 ? 0.56 : 0.44;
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
    const face = std(0xffffff, { map: plateTexture(text, plateStyle, pw, ph), metalness: 0.85, roughness: 0.28, envMapIntensity: 1.5 });
    const plate = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: 0.008, bevelEnabled: true, bevelThickness: 0.003, bevelSize: 0.003, bevelSegments: 2, curveSegments: 6 }), [face, metal((PLATES[plateStyle] || PLATES.gold).edge, 0.3)]);
    const holder = new THREE.Group();
    holder.position.set(0, y, r);
    holder.rotation.x = -Math.atan(at.slope);
    holder.add(plate);
    const rivetMat = new THREE.MeshStandardMaterial({ color: (PLATES[plateStyle] || PLATES.gold).edge, metalness: 0.85, roughness: 0.35 });
    for (const sx of [-1, 1]) {
      const rivet = mesh(new THREE.SphereGeometry(0.0065, 14, 8, 0, TAU, 0, Math.PI / 2), rivetMat, sx * (pw / 2 - 0.02), 0, 0.011);
      rivet.rotation.x = Math.PI / 2;
      holder.add(rivet);
    }
    return holder;
  };
  let holder = makePlate(plateText);
  g.add(holder);
  g.userData.setPlate = (text) => {
    g.remove(holder);
    disposeTree(holder);
    holder = shade(makePlate(text));
    g.add(holder);
  };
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
    c.filter = "blur(1.2px)";
    c.translate(64, 64);
    c.beginPath();
    if (kind === "petal") {
      c.moveTo(0, -56);
      c.bezierCurveTo(48, -30, 40, 40, 0, 56);
      c.bezierCurveTo(-40, 40, -48, -30, 0, -56);
      c.fill();
    } else if (kind === "shard" || kind === "glint") {
      c.moveTo(0, -58);
      c.lineTo(34, -6);
      c.lineTo(8, 56);
      c.lineTo(-30, 10);
      c.closePath();
      if (kind === "glint") {
        const gg = c.createRadialGradient(0, 0, 0, 0, 0, 60);
        gg.addColorStop(0, "rgba(255,255,255,1)");
        gg.addColorStop(0.6, "rgba(255,255,255,0.55)");
        gg.addColorStop(1, "rgba(255,255,255,0.2)");
        c.fillStyle = gg;
      }
      c.fill();
    }
  });
}

function ginkgoTex() {
  return ctex(256, 256, (c) => {
    const ox = 128;
    const oy = 178;
    const edge = (u) => {
      const a = -Math.PI / 2 + u * 1.2;
      const notch = 46 * Math.exp(-((u / 0.075) ** 2));
      const side = 12 * Math.exp(-(((Math.abs(u) - 0.52) / 0.05) ** 2));
      const rad = 158 - 26 * u * u - notch - side + 3.5 * Math.sin(u * 27) + 2 * Math.sin(u * 61);
      return [ox + Math.cos(a) * rad, oy + Math.sin(a) * rad];
    };
    const path = () => {
      c.beginPath();
      c.moveTo(ox - 3, oy + 4);
      c.quadraticCurveTo(ox - 40, oy - 34, ...edge(-1));
      for (let n = -59; n <= 60; n++) c.lineTo(...edge(n / 60));
      c.quadraticCurveTo(ox + 40, oy - 34, ox + 3, oy + 4);
      c.closePath();
    };
    c.lineCap = "round";
    c.strokeStyle = "#c9c08a";
    c.lineWidth = 7;
    c.beginPath();
    c.moveTo(ox, oy - 4);
    c.quadraticCurveTo(ox + 2, oy + 40, ox + 20, oy + 70);
    c.stroke();
    const gr = c.createRadialGradient(ox, oy, 6, ox, oy, 164);
    gr.addColorStop(0, "#b9c07a");
    gr.addColorStop(0.3, "#d8d2a4");
    gr.addColorStop(0.72, "#f4f0e2");
    gr.addColorStop(0.93, "#ffffff");
    gr.addColorStop(1, "#d8b89a");
    path();
    c.fillStyle = gr;
    c.fill();
    c.save();
    c.clip();
    for (let n = -13; n <= 13; n++) {
      const u = n / 13;
      const [x, y] = edge(u);
      const mx = ox + (x - ox) * 0.42;
      const my = oy + (y - oy) * 0.5;
      c.strokeStyle = n % 2 ? "rgba(120,72,0,0.3)" : "rgba(120,72,0,0.44)";
      c.lineWidth = 2.6;
      c.beginPath();
      c.moveTo(ox, oy);
      c.quadraticCurveTo(mx, my, x, y);
      c.stroke();
      c.strokeStyle = "rgba(255,255,255,0.4)";
      c.lineWidth = 1.6;
      c.beginPath();
      c.moveTo(ox + 2.5, oy);
      c.quadraticCurveTo(mx + 2.5, my, x + 3.5, y);
      c.stroke();
    }
    const half = c.createLinearGradient(20, 0, 236, 0);
    half.addColorStop(0, "rgba(120,70,0,0.14)");
    half.addColorStop(0.46, "rgba(120,70,0,0)");
    half.addColorStop(0.5, "rgba(120,70,0,0.26)");
    half.addColorStop(0.62, "rgba(120,70,0,0.04)");
    half.addColorStop(1, "rgba(120,70,0,0.16)");
    c.fillStyle = half;
    c.fillRect(0, 0, 256, 256);
    path();
    c.strokeStyle = "rgba(140,84,10,0.5)";
    c.lineWidth = 6;
    c.stroke();
    c.restore();
  });
}

function ginkgoGeo() {
  const geo = new THREE.PlaneGeometry(1, 1, 10, 4);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i) * 2;
    const y = p.getY(i) * 2;
    const up = Math.max(0, y + 0.4);
    p.setZ(i, 0.16 * Math.abs(x) * up + 0.05 * Math.sin(x * 7) * up - 0.1 * up * up);
  }
  return geo;
}

function flakeTex(v) {
  return ctex(256, 256, (c) => {
    c.translate(128, 128);
    c.lineCap = c.lineJoin = "round";
    const hex = (rad, turn = 0) => {
      c.beginPath();
      for (let i = 0; i < 6; i++) c.lineTo(Math.sin((i / 6 + turn) * TAU) * rad, -Math.cos((i / 6 + turn) * TAU) * rad);
      c.closePath();
    };
    const arms = (paint) => {
      for (let i = 0; i < 6; i++) {
        c.save();
        c.rotate((i / 6) * TAU);
        paint();
        c.restore();
      }
    };
    const twig = (y, len, w) => {
      c.lineWidth = w;
      c.beginPath();
      for (const sx of [-1, 1]) {
        c.moveTo(0, -y);
        c.lineTo(sx * len * 0.866, -y - len * 0.5);
      }
      c.stroke();
    };
    const gem = (y, a, b) => {
      c.beginPath();
      c.moveTo(0, -y - b);
      c.lineTo(a, -y);
      c.lineTo(0, -y + b);
      c.lineTo(-a, -y);
      c.closePath();
      c.fill();
    };
    const draw = () => {
      const stem = (len, w) => {
        c.lineWidth = w;
        c.beginPath();
        c.moveTo(0, 0);
        c.lineTo(0, -len);
        c.stroke();
      };
      if (v === 0) {
        arms(() => {
          stem(114, 8);
          for (const [y, l] of [[40, 24], [58, 34], [76, 28], [93, 17]]) twig(y, l, 6);
        });
        hex(24);
        c.lineWidth = 5;
        c.stroke();
      } else if (v === 1) {
        arms(() => {
          stem(96, 9);
          gem(100, 13, 20);
          twig(56, 30, 7);
          twig(74, 16, 6);
        });
        hex(44, 1 / 12);
        c.lineWidth = 6;
        c.stroke();
        hex(24);
        c.lineWidth = 5;
        c.stroke();
      } else {
        arms(() => {
          stem(110, 7);
          gem(62, 15, 34);
          twig(94, 18, 6);
          c.beginPath();
          c.arc(0, -112, 7, 0, TAU);
          c.fill();
        });
        hex(20);
        c.fill();
      }
    };
    const ice = c.createRadialGradient(0, 0, 0, 0, 0, 70);
    ice.addColorStop(0, "rgba(255,255,255,0.75)");
    ice.addColorStop(1, "rgba(190,220,255,0.12)");
    c.fillStyle = ice;
    hex([40, 58, 44][v], v === 1 ? 1 / 12 : 0);
    c.fill();
    c.save();
    c.translate(2.5, 3.5);
    c.strokeStyle = c.fillStyle = "rgba(74,120,190,0.6)";
    draw();
    c.restore();
    c.strokeStyle = c.fillStyle = "#ffffff";
    draw();
    c.strokeStyle = "rgba(120,170,230,0.55)";
    c.lineWidth = 1.8;
    arms(() => {
      c.beginPath();
      c.moveTo(0, -10);
      c.lineTo(0, -98);
      c.stroke();
    });
  });
}

const MAPLE = [
  [0.03, 0.42], [0.3, 0.52], [0.27, 0.42], [0.62, 0.3], [0.54, 0.2], [0.94, -0.1], [0.8, -0.16], [0.86, -0.38], [0.6, -0.3],
  [0.5, -0.2], [0.34, -0.12], [0.42, -0.5], [0.3, -0.46], [0.2, -0.66], [0.13, -0.64], [0, -1],
];

function mapleTex() {
  return ctex(256, 256, (c) => {
    c.translate(128, 138);
    const S = 122;
    const pts = [...MAPLE, ...MAPLE.slice(0, -1).reverse().map(([x, y]) => [-x, y])].map(([x, y]) => [x * S, y * S]);
    const path = () => {
      c.beginPath();
      pts.forEach(([x, y], n) => {
        if (!n) return c.moveTo(x, y);
        const [px, py] = pts[n - 1];
        const mx = (px + x) / 2;
        const my = (py + y) / 2;
        const pull = Math.hypot(x - px, y - py) > 16 ? 0.93 : 1;
        c.quadraticCurveTo(mx * pull, my * pull, x, y);
      });
      c.closePath();
    };
    c.lineCap = c.lineJoin = "round";
    c.strokeStyle = "#c89a7a";
    c.lineWidth = 6;
    c.beginPath();
    c.moveTo(0, 0.36 * S);
    c.quadraticCurveTo(3, 0.7 * S, 14, 0.94 * S);
    c.stroke();
    const gr = c.createRadialGradient(0, 0.3 * S, 4, 0, 0, 1.05 * S);
    gr.addColorStop(0, "#fff0b8");
    gr.addColorStop(0.3, "#ffdcae");
    gr.addColorStop(0.65, "#ffffff");
    gr.addColorStop(1, "#c89a90");
    path();
    c.fillStyle = gr;
    c.fill();
    c.save();
    c.clip();
    const half = c.createLinearGradient(-S, 0, S, 0);
    half.addColorStop(0, "rgba(60,0,0,0.05)");
    half.addColorStop(0.495, "rgba(60,0,0,0)");
    half.addColorStop(0.505, "rgba(60,0,0,0.2)");
    half.addColorStop(1, "rgba(60,0,0,0.1)");
    c.fillStyle = half;
    c.fillRect(-128, -138, 256, 256);
    const base = 0.38 * S;
    for (const [x, y, w] of [[0, -0.98, 5], [0.86, -0.12, 4.4], [-0.86, -0.12, 4.4], [0.6, 0.3, 3.4], [-0.6, 0.3, 3.4]]) {
      const tx = x * S;
      const ty = y * S;
      const line = (x0, y0, x1, y1, lw) => {
        for (const [col, o, k] of [["rgba(90,14,0,0.45)", 1.4, 1], ["rgba(255,236,190,0.85)", 0, 0.62]]) {
          c.strokeStyle = col;
          c.lineWidth = lw * k;
          c.beginPath();
          c.moveTo(x0 + o, y0 + o);
          c.lineTo(x1 + o, y1 + o);
          c.stroke();
        }
      };
      line(0, base, tx, ty, w);
      const a = Math.atan2(ty - base, tx);
      const len = Math.hypot(tx, ty - base);
      for (const t of [0.36, 0.54, 0.71, 0.85])
        for (const sx of [-1, 1]) {
          const px = Math.cos(a) * len * t;
          const py = base + Math.sin(a) * len * t;
          const q = len * 0.34 * (1.1 - t);
          line(px, py, px + Math.cos(a + sx * 0.72) * q, py + Math.sin(a + sx * 0.72) * q, 2.2);
        }
    }
    path();
    c.strokeStyle = "rgba(70,8,0,0.45)";
    c.lineWidth = 5;
    c.stroke();
    c.restore();
  });
}

function mapleGeo() {
  const geo = new THREE.PlaneGeometry(1, 1, 8, 8);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i) * 2;
    const y = p.getY(i) * 2;
    const d = x * x + y * y;
    p.setZ(i, 0.13 * Math.abs(x) - 0.12 * d + 0.05 * Math.sin(x * 6) * Math.sin(y * 5 + 1));
  }
  return geo;
}

function glitterTex() {
  return ctex(128, 128, (c) => {
    c.translate(64, 64);
    const halo = c.createRadialGradient(0, 0, 0, 0, 0, 40);
    halo.addColorStop(0, "rgba(255,255,255,0.6)");
    halo.addColorStop(0.35, "rgba(255,255,255,0.18)");
    halo.addColorStop(1, "rgba(255,255,255,0)");
    c.fillStyle = halo;
    c.fillRect(-64, -64, 128, 128);
    const ray = (a, len, w, o) => {
      c.save();
      c.rotate(a);
      const g = c.createLinearGradient(-len, 0, len, 0);
      g.addColorStop(0, "rgba(255,255,255,0)");
      g.addColorStop(0.5, `rgba(255,255,255,${o})`);
      g.addColorStop(1, "rgba(255,255,255,0)");
      c.fillStyle = g;
      c.beginPath();
      c.moveTo(-len, 0);
      c.quadraticCurveTo(-w, -w * 0.4, 0, -w);
      c.quadraticCurveTo(w, -w * 0.4, len, 0);
      c.quadraticCurveTo(w, w * 0.4, 0, w);
      c.quadraticCurveTo(-w, w * 0.4, -len, 0);
      c.fill();
      c.restore();
    };
    ray(0, 62, 6, 1);
    ray(Math.PI / 2, 62, 6, 1);
    ray(Math.PI / 4, 30, 4, 0.8);
    ray(-Math.PI / 4, 30, 4, 0.8);
    c.fillStyle = "#ffffff";
    c.beginPath();
    c.arc(0, 0, 6.5, 0, TAU);
    c.fill();
  });
}

function twinkle(obj, n) {
  const ph = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    ph[i * 2] = rnd() * TAU;
    ph[i * 2 + 1] = rnd() ** 2;
  }
  obj.geometry.setAttribute("aGlint", new THREE.BufferAttribute(ph, 2));
  const time = (obj.userData.time = { value: 0 });
  obj.material.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = time;
    sh.vertexShader = `attribute vec2 aGlint;\nuniform float uTime;\nvarying vec2 vGlint;\n${sh.vertexShader}`.replace(
      "#include <logdepthbuf_vertex>",
      `float beat = pow(0.5 + 0.5 * sin(uTime * (1.6 + 2.2 * fract(aGlint.x * 3.7)) + aGlint.x), 3.0);
      gl_PointSize *= (0.45 + 0.95 * aGlint.y) * (0.62 + 0.6 * beat);
      vGlint = vec2(0.5 + 0.5 * beat, aGlint.x + uTime * 0.15);
      #include <logdepthbuf_vertex>`,
    );
    sh.fragmentShader = `varying vec2 vGlint;\n${sh.fragmentShader}`
      .replace(
        "#include <map_particle_fragment>",
        `float gs = sin(vGlint.y);
        float gc = cos(vGlint.y);
        vec2 guv = mat2(gc, gs, -gs, gc) * (gl_PointCoord - 0.5);
        if (max(abs(guv.x), abs(guv.y)) > 0.5) discard;
        vec4 glint = texture2D(map, guv + 0.5);
        diffuseColor.a *= glint.a;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0), smoothstep(0.8, 1.0, glint.a) * 0.7);`,
      )
      .replace("#include <opaque_fragment>", "diffuseColor.a *= vGlint.x;\n#include <opaque_fragment>");
  };
}

const LEAF_TEX = { rose: roseTex, maple: mapleTex, ginkgo: ginkgoTex, flake0: () => flakeTex(0), flake1: () => flakeTex(1), flake2: () => flakeTex(2) };
const LEAF_GEO = { rose: roseGeo, maple: mapleGeo, ginkgo: ginkgoGeo };

function roseTex() {
  return ctex(128, 128, (c) => {
    const path = () => {
      c.beginPath();
      c.moveTo(64, 122);
      c.bezierCurveTo(44, 116, 6, 84, 7, 48);
      c.bezierCurveTo(8, 18, 34, 4, 54, 9);
      c.quadraticCurveTo(60, 11, 65, 15);
      c.quadraticCurveTo(71, 9, 80, 8);
      c.bezierCurveTo(104, 7, 122, 24, 121, 50);
      c.bezierCurveTo(120, 86, 84, 116, 64, 122);
      c.closePath();
    };
    const gr = c.createRadialGradient(64, 118, 4, 64, 70, 78);
    gr.addColorStop(0, "#fff0d8");
    gr.addColorStop(0.16, "#b08a8a");
    gr.addColorStop(0.45, "#b4b4b4");
    gr.addColorStop(0.8, "#dedede");
    gr.addColorStop(1, "#ffffff");
    path();
    c.fillStyle = gr;
    c.fill();
    c.save();
    c.clip();
    const fold = c.createLinearGradient(20, 0, 108, 0);
    fold.addColorStop(0, "rgba(255,255,255,0.3)");
    fold.addColorStop(0.4, "rgba(255,255,255,0)");
    fold.addColorStop(0.62, "rgba(0,0,0,0.2)");
    fold.addColorStop(1, "rgba(255,255,255,0.12)");
    c.fillStyle = fold;
    c.fillRect(0, 0, 128, 128);
    c.strokeStyle = "rgba(60,0,20,0.16)";
    c.lineWidth = 1.4;
    for (let i = -4; i <= 4; i++) {
      c.beginPath();
      c.moveTo(64 + i * 1.5, 118);
      c.quadraticCurveTo(64 + i * 13, 76, 64 + i * 13.5, 20 + Math.abs(i) * 5);
      c.stroke();
    }
    c.restore();
    path();
    c.strokeStyle = "rgba(255,255,255,0.75)";
    c.lineWidth = 2.5;
    c.stroke();
  });
}

function roseGeo() {
  const geo = new THREE.PlaneGeometry(1, 1, 6, 6);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i) * 2;
    const y = p.getY(i) * 2;
    const lip = Math.max(0, y - 0.35);
    p.setZ(i, 0.2 * x * x + 0.13 * y * y - 0.42 * lip * lip + 0.05 * Math.sin(x * 4 + 1) * lip);
  }
  return geo;
}

function wingTex() {
  return ctex(128, 176, (c) => {
    const U = 90;
    c.translate(3, 92);
    const fore = () => {
      c.beginPath();
      c.moveTo(0, 0);
      c.bezierCurveTo(0.12 * U, -0.5 * U, 0.72 * U, -1.02 * U, 1.22 * U, -0.94 * U);
      c.bezierCurveTo(1.38 * U, -0.86 * U, 1.18 * U, -0.5 * U, 1.12 * U, -0.3 * U);
      c.bezierCurveTo(1.02 * U, -0.04 * U, 0.6 * U, 0.12 * U, 0, 0.06 * U);
      c.closePath();
    };
    const hind = () => {
      c.beginPath();
      c.moveTo(0, 0);
      c.bezierCurveTo(0.45 * U, -0.06 * U, 0.98 * U, 0.08 * U, 0.96 * U, 0.4 * U);
      c.bezierCurveTo(0.94 * U, 0.6 * U, 0.76 * U, 0.68 * U, 0.66 * U, 0.7 * U);
      c.bezierCurveTo(0.62 * U, 0.86 * U, 0.5 * U, 0.94 * U, 0.44 * U, 0.88 * U);
      c.bezierCurveTo(0.42 * U, 0.76 * U, 0.12 * U, 0.7 * U, 0, 0.16 * U);
      c.closePath();
    };
    for (const [path, a0, da, cy] of [[hind, 0.02, 0.24, 0.3], [fore, -1.02, 0.18, -0.34]]) {
      const gr = c.createRadialGradient(0.1 * U, cy * 0.3 * U, 2, 0.35 * U, cy * U, 0.95 * U);
      gr.addColorStop(0, "#f2fffb");
      gr.addColorStop(0.35, "#7df0e6");
      gr.addColorStop(0.72, "#2cc3d6");
      gr.addColorStop(1, "#1479a8");
      path();
      c.fillStyle = gr;
      c.fill();
      c.save();
      c.clip();
      c.strokeStyle = "rgba(9,58,92,0.55)";
      c.lineWidth = 2;
      for (let k = 0; k < 6; k++) {
        const a = a0 + k * da;
        c.beginPath();
        c.moveTo(0, 0.02 * U);
        c.quadraticCurveTo(0.6 * U * Math.cos(a), 0.6 * U * Math.sin(a) - 0.05 * U, 1.5 * U * Math.cos(a), 1.5 * U * Math.sin(a));
        c.stroke();
      }
      path();
      c.strokeStyle = "#0c3f66";
      c.lineWidth = 17;
      c.stroke();
      c.restore();
    }
    c.fillStyle = "#f4fffd";
    for (const [x, y, q] of [[1.19, -0.84, 3.4], [1.13, -0.62, 3], [1.08, -0.42, 2.8], [1, -0.24, 2.4], [0.89, 0.32, 2.8], [0.84, 0.5, 2.8], [0.68, 0.61, 2.6]]) {
      c.beginPath();
      c.arc(x * U, y * U, q, 0, TAU);
      c.fill();
    }
  });
}

function wingGeo() {
  const geo = new THREE.PlaneGeometry(0.72, 0.99, 4, 1);
  geo.translate(0.345, 0.025, 0);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) p.setZ(i, 0.12 * Math.sin((Math.max(0, p.getX(i)) / 0.7) * Math.PI));
  return geo;
}

function flutterBody() {
  const body = new THREE.CapsuleGeometry(0.03, 0.4, 2, 6);
  body.translate(0, -0.02, 0.01);
  const parts = [body];
  for (const sx of [-1, 1]) {
    const feeler = new THREE.CylinderGeometry(0.012, 0.007, 0.28, 3);
    feeler.translate(0, 0.14, 0);
    feeler.rotateZ(-sx * 0.42);
    feeler.translate(sx * 0.012, 0.2, 0.01);
    parts.push(feeler);
  }
  const pos = [];
  for (const q of parts) {
    const flat = q.toNonIndexed();
    pos.push(...flat.attributes.position.array);
    q.dispose();
    flat.dispose();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  return geo;
}

function dropMat(alpha) {
  const matcap = ctex(256, 256, (c) => {
    c.translate(128, 128);
    const ball = c.createRadialGradient(0, 0, 0, 0, 0, 128);
    ball.addColorStop(0, "rgba(255,255,255,0.05)");
    ball.addColorStop(0.6, "rgba(255,255,255,0.1)");
    ball.addColorStop(0.78, "rgba(120,160,190,0.3)");
    ball.addColorStop(0.87, "rgba(88,130,166,0.5)");
    ball.addColorStop(0.92, "rgba(255,255,255,0.92)");
    ball.addColorStop(1, "rgba(255,255,255,0.96)");
    c.fillStyle = ball;
    c.fillRect(-128, -128, 256, 256);
    const top = c.createLinearGradient(0, -112, 0, 10);
    top.addColorStop(0, "rgba(70,116,156,0.38)");
    top.addColorStop(1, "rgba(70,116,156,0)");
    c.fillStyle = top;
    c.beginPath();
    c.arc(0, 0, 112, 0, TAU);
    c.fill();
    const glow = c.createRadialGradient(30, 58, 0, 30, 58, 66);
    glow.addColorStop(0, "rgba(255,255,255,0.95)");
    glow.addColorStop(0.45, "rgba(255,255,255,0.5)");
    glow.addColorStop(1, "rgba(255,255,255,0)");
    c.fillStyle = glow;
    c.beginPath();
    c.arc(0, 0, 112, 0, TAU);
    c.fill();
    c.fillStyle = "#ffffff";
    c.beginPath();
    c.ellipse(-44, -52, 27, 16, -0.72, 0, TAU);
    c.fill();
    c.beginPath();
    c.arc(-70, -16, 7, 0, TAU);
    c.fill();
  });
  const m = new THREE.MeshMatcapMaterial({ matcap, transparent: true, opacity: alpha, depthWrite: false, toneMapped: false });
  m.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace("#include <opaque_fragment>", "diffuseColor.a *= matcapColor.a;\n#include <opaque_fragment>");
  };
  return m;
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

const PARTICLE = {
  size: 1.7,
  count: 1.8,
  bubbleSize: 1.4,
  bubbleCount: 1.3,
  minScale: 0.6,
  scaleRange: 0.8,
  opacity: 0.82,
  spin: 0.5,
  drift: 0.35,
};

let aoTex = null;
function contactAO(x, z, r, { opacity = 0.5, sx = 1, sz = 1, y = GY + 0.003, fit = null } = {}) {
  const tex = (aoTex ||= ctex(64, 64, (c, w, h) => {
    const gr = c.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    gr.addColorStop(0, "#ffffff");
    gr.addColorStop(0.35, "#b0b0b0");
    gr.addColorStop(0.7, "#383838");
    gr.addColorStop(1, "#000000");
    c.fillStyle = gr;
    c.fillRect(0, 0, w, h);
  }));
  tex.colorSpace = THREE.NoColorSpace;
  const geo = new THREE.PlaneGeometry(r * 2 * sx, r * 2 * sz, fit ? 16 : 1, fit ? 16 : 1);
  if (fit) {
    const gp = geo.attributes.position;
    for (let i = 0; i < gp.count; i++) gp.setZ(i, fit(x + gp.getX(i), z - gp.getY(i)) - y + 0.003);
  }
  const m = mesh(
    geo,
    new THREE.MeshBasicMaterial({ color: 0x000000, alphaMap: tex, transparent: true, opacity, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, toneMapped: false }),
    x,
    y,
    z,
  );
  m.rotation.x = -Math.PI / 2;
  m.renderOrder = 1;
  m.userData.noAO = true;
  m.userData.contact = true;
  return m;
}

function spawnXZ(rMax, clear) {
  for (let i = 0; i < 12; i++) {
    const a = rnd() * TAU;
    const r = Math.sqrt(rnd()) * rMax;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    if (!clear || z < 0 || Math.abs(x) > clear) return [x, z];
  }
  return [Math.sign(rnd() - 0.5) * (clear + 0.05), 0];
}

function particles(kinds) {
  const g = new THREE.Group();
  const systems = [];
  const dm = new THREE.Object3D();
  const col = new THREE.Color();
  const expanded = [];
  for (const k0 of kinds) {
    const bubble = k0.type === "bubble";
    const total = Math.round(k0.count * (bubble ? PARTICLE.bubbleCount : PARTICLE.count));
    if (!k0.fade) {
      expanded.push({ ...k0, total });
      continue;
    }
    const [share, alpha] = k0.fade;
    const dim = Math.round(total * share);
    expanded.push({ ...k0, total: total - dim }, { ...k0, total: dim, alpha, colors: k0.dimColors || k0.colors });
  }
  for (const k0 of expanded) {
    const bubble = k0.type === "bubble";
    const k = { ...k0, size: k0.size * (bubble ? PARTICLE.bubbleSize : PARTICLE.size), count: k0.total, alpha: k0.alpha ?? 1 };
    const list = [];
    for (let i = 0; i < k.count; i++) {
      const [x, z] = spawnXZ(0.72, k.clear);
      list.push({ p: V(x, GY + 0.05 + rnd() * 1.25, z), v: V(), rot: new THREE.Euler(rnd() * 3, rnd() * 3, rnd() * 3), spin: 1 + rnd() * 2, s: k.size * (PARTICLE.minScale + rnd() * PARTICLE.scaleRange), ph: rnd() * TAU });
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
      obj = new THREE.Points(geo, new THREE.PointsMaterial({ toneMapped: !k.glitter, map: k.glitter ? glitterTex() : sprite(k.star), size: k.size, opacity: k.alpha, transparent: true, depthWrite: false, vertexColors: Boolean(k.colors), color: 0xffffff, blending: k.additive ? THREE.AdditiveBlending : THREE.NormalBlending }));
      if (k.glitter) twinkle(obj, k.count);
    } else if (k.type === "bubble") {
      obj = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 26, 18), dropMat(k.alpha), k.count);
      for (const q of list) q.s = k.size * (0.38 + 1.05 * rnd() ** 1.8);
    } else if (k.shape === "butterfly") {
      obj = new THREE.InstancedMesh(wingGeo(), new THREE.MeshBasicMaterial({ map: wingTex(), alphaTest: 0.4, side: THREE.DoubleSide }), k.count * 2);
      const body = new THREE.InstancedMesh(flutterBody(), new THREE.MeshBasicMaterial({ color: 0x12324a }), k.count);
      body.frustumCulled = false;
      body.userData.noAO = true;
      g.add(body);
      obj.userData.body = body;
      list.forEach((q, i) => {
        q.yaw = rnd() * TAU;
        q.tilt = 0.75 + rnd() * 0.5;
        q.beat = rnd() * TAU;
        col.set(pick(k.colors));
        obj.setColorAt(i * 2, col);
        obj.setColorAt(i * 2 + 1, col);
      });
    } else {
      obj = new THREE.InstancedMesh(LEAF_GEO[k.shape]?.() || new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: LEAF_TEX[k.shape]?.() || shapeTex(k.shape), transparent: true, opacity: PARTICLE.opacity * k.alpha, alphaTest: 0.04, toneMapped: !k.crystal, depthWrite: false, side: THREE.DoubleSide, blending: k.additive ? THREE.AdditiveBlending : THREE.NormalBlending }), k.count);
      for (let i = 0; i < k.count; i++) obj.setColorAt(i, col.set(pick(k.colors)));
    }
    obj.frustumCulled = false;
    obj.userData.noAO = true;
    g.add(obj);
    systems.push({ k, list, obj });
  }
  const wing = new THREE.Matrix4();
  const hinge = new THREE.Matrix4();
  const fly = (q, i, obj, dt, t) => {
    const low = q.p.y < GY + 0.02;
    const speed = Math.hypot(q.v.x, q.v.z);
    if (!low) {
      const turn = speed > 0.03 ? wrap(Math.atan2(-q.v.x, -q.v.z) - q.yaw) * Math.min(1, dt * 2.5) : 0;
      q.yaw += turn + Math.sin(t * 0.7 + q.ph) * 0.5 * dt;
    }
    q.beat += (low ? 1.6 : 8 + Math.min(9, q.v.length() * 14)) * dt;
    const lift = (low ? 0.75 : 0.45) + (low ? 0.4 : 0.8) * Math.sin(q.beat);
    dm.position.copy(q.p);
    if (low) dm.position.y += q.s * 0.05;
    dm.rotation.set(-Math.PI / 2 + (low ? 0.15 : q.tilt), q.yaw, low ? 0 : Math.sin(t * 1.3 + q.ph) * 0.3, "YXZ");
    dm.scale.setScalar(q.s);
    dm.updateMatrix();
    obj.userData.body.setMatrixAt(i, dm.matrix);
    for (let e = 0; e < 2; e++) {
      hinge.makeRotationY(-lift);
      if (e) hinge.premultiply(wing.makeScale(-1, 1, 1));
      obj.setMatrixAt(i * 2 + e, wing.multiplyMatrices(dm.matrix, hinge));
    }
  };
  const stir = (power) => {
    for (const s of systems)
      for (const q of s.list) {
        const f = power * (0.6 + rnd() * 0.8);
        const low = Math.max(0.3, 1 - (q.p.y - GY) / 1.2);
        q.v.x += (rnd() - 0.5) * 2.4 * f;
        q.v.z += (rnd() - 0.5) * 2.4 * f;
        q.v.y += (s.k.rise ? 0.25 : (0.45 + rnd() * 1.6) * low) * f;
        q.spin = 1 + rnd() * 3;
      }
  };
  const step = (dt, t, yaw = 0) => {
    for (const { k, list, obj } of systems) {
      for (const q of list) {
        if (k.rise) q.v.y += k.rise * dt;
        else q.v.y -= (k.fall ?? 0.12) * dt;
        const ft = t * 0.6 + q.ph;
        const air = q.p.y > GY + 0.03 ? 1 : 0;
        const gust = 0.2 + Math.min(1, q.v.lengthSq() * 4) * 0.25;
        q.v.x += (Math.sin(ft * 2.2) * 0.6 + Math.sin(q.p.y * 6 + t * 1.3 + q.ph) * 0.4) * gust * air * dt;
        q.v.z += (Math.cos(ft * 1.7 + q.ph) * 0.6 + Math.cos(q.p.x * 6 - t * 1.1) * 0.4) * gust * air * dt;
        q.v.y += Math.sin(t * 1.9 + q.ph * 3) * 0.05 * air * dt;
        if (k.clear && q.p.z > 0 && Math.abs(q.p.x) < k.clear) q.v.x += Math.sign(q.p.x || rnd() - 0.5) * 0.35 * dt;
        if (k.edge) {
          const hr = Math.hypot(q.p.x, q.p.z) || 1;
          if (hr < 0.62) {
            q.v.x += (q.p.x / hr) * k.edge * dt;
            q.v.z += (q.p.z / hr) * k.edge * dt;
          }
        }
        q.v.multiplyScalar(1 - 0.62 * dt);
        q.p.addScaledVector(q.v, dt);
        const floor = GY + 0.012 + (k.hover || 0);
        if (q.p.y < floor) {
          q.p.y = floor;
          q.v.y = Math.abs(q.v.y) * 0.25;
          q.v.x *= 0.6;
          q.v.z *= 0.6;
        }
        const d = q.p.length();
        const lim = 0.88 - q.s;
        if (d > lim) {
          if (k.rise && q.p.y > 0) {
            const [x, z] = spawnXZ(0.6, k.clear);
            q.p.set(x, GY + 0.05, z);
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
        if (k.glitter) obj.userData.time.value = t;
        else if (k.star) obj.material.size = k.size * (1 + Math.sin(t * 3) * 0.12);
      } else if (k.shape === "butterfly") {
        list.forEach((q, i) => fly(q, i, obj, dt, t));
        obj.instanceMatrix.needsUpdate = true;
        obj.userData.body.instanceMatrix.needsUpdate = true;
      } else {
        dm.rotation.order = "XYZ";
        list.forEach((q, i) => {
          if (k.type !== "bubble") {
            const sp = q.v.length() * q.spin * PARTICLE.spin;
            q.rot.x += (sp * 3 + PARTICLE.drift) * dt;
            q.rot.y += sp * dt;
            q.rot.z += (sp * 2 + PARTICLE.drift * 0.5) * dt;
          }
          dm.position.copy(q.p);
          if (k.type !== "bubble" && q.p.y < GY + 0.02) dm.rotation.set(-Math.PI / 2, 0, q.rot.z);
          else dm.rotation.copy(q.rot);
          if (k.crystal && q.p.y >= GY + 0.02) dm.rotation.set(Math.sin(t * 0.8 + q.ph) * 0.6, Math.sin(t * 0.6 + q.ph * 2) * 0.7 - yaw, q.rot.z * 0.6, "YXZ");
          else dm.rotation.order = "XYZ";
          dm.scale.setScalar(q.s);
          if (k.type === "bubble") {
            const w = Math.sin(t * 3.4 + q.ph * 5) * 0.05 + Math.min(0.22, Math.abs(q.v.y) * 0.3);
            dm.rotation.set(0, 0, 0);
            dm.scale.set(q.s * (1 - w * 0.5), q.s * (1 + w), q.s * (1 - w * 0.5));
          }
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
  c.fillStyle = color;
  c.beginPath();
  for (let i = 0; i < n; i++) {
    const x = rnd() * w;
    const y = h * (yMin + rnd() * (yMax - yMin));
    for (let k = 0; k < 5; k++) {
      const cx = x + k * 55 * sz;
      const cy = y + Math.sin(k * 1.7) * 14;
      c.moveTo(cx + 90 * sz, cy);
      c.ellipse(cx, cy, 90 * sz, 30 * sz, 0, 0, TAU);
    }
  }
  c.fill("nonzero");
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
  const wall = stoneMat(0xb04a32, { rough: 0.72, bump: 0.5, cell: 10, rep: 2 });
  const white = std(0x7c2c20, { roughness: 0.75 });
  const eave = std(0x1e1512, { roughness: 1 });
  const tile = std(0xffffff, { map: roofTex("#3a3f4a", "rgba(0,0,0,0.35)", { tiles: true }), roughness: 0.55, side: THREE.DoubleSide });
  g.add(mesh(new THREE.BoxGeometry(0.17, 0.025, 0.17), std(0x9b9286), 0, 0.0125, 0));
  let y = 0.025;
  for (let i = 0; i < 5; i++) {
    const s = 0.11 - i * 0.013;
    const hh = 0.05 - i * 0.003;
    g.add(mesh(new THREE.BoxGeometry(s, hh, s), wall, 0, y + hh / 2, 0));
    g.add(mesh(new THREE.BoxGeometry(s * 0.6, hh * 0.55, s + 0.002), white, 0, y + hh / 2, 0));
    g.add(mesh(new THREE.BoxGeometry(s + 0.002, hh * 0.55, s * 0.6), white, 0, y + hh / 2, 0));
    g.add(mesh(new THREE.BoxGeometry(s + 0.006, 0.007, s + 0.006), eave, 0, y + hh - 0.0035, 0));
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

const fujiLift = (x, z) => {
  const t = Math.min(1, Math.max(0, (Math.hypot(x, z) - 0.52) / 0.3));
  return 0.028 * t * t * (3 - 2 * t);
};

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
  const nz = fbm(40);
  const rock = [[0x3a, 0x3d, 0x5e], [0x4e, 0x50, 0x72], [0x2c, 0x2e, 0x48]];
  const haze = [0xb8, 0xb0, 0xc8];
  const snow = [0xee, 0xf0, 0xf6];
  const field = (x, y) => {
    const u = x / 1024;
    const v = 1 - y / 512;
    const ridge = Math.cos(17 * TAU * u);
    const n = nz(x, y, 5);
    const line = 0.6 + 0.07 * ridge + (n - 0.5) * 0.22 + 0.04 * Math.sin(u * TAU * 3);
    const streak = Math.max(0, -ridge) * Math.pow(Math.max(0, nz(x * 3, y * 0.5, 3) - 0.35), 1.5) * 0.9;
    const cover = Math.min(1, Math.max(0, (v - line) / 0.05 + 0.5) + streak * Math.max(0, v - 0.35) * 2.2);
    return { cover, n, ridge, v };
  };
  const mtex = pixelTex(1024, 512, (x, y, o) => {
    const { cover, n, ridge, v } = field(x, y);
    const shadeK = 0.82 + 0.3 * n + 0.08 * ridge;
    const base = v < 0.5 ? rock[1].map((c, i) => lerp(c, rock[0][i], v / 0.5)) : rock[0].map((c, i) => lerp(c, rock[2][i], (v - 0.5) / 0.5));
    const fog = Math.max(0, 1 - v / 0.3) * 0.45;
    for (let i = 0; i < 3; i++) {
      const r = base[i] * shadeK;
      const sn = snow[i] * (0.9 + 0.1 * n) - (1 - cover) * 0;
      const mix = lerp(r, sn, Math.min(1, cover));
      o[i] = Math.min(255, lerp(mix, haze[i], fog));
    }
  });
  const mbump = pixelTex(512, 256, (x, y, o) => {
    const { cover, n } = field(x * 2, y * 2);
    const g = 255 * (0.25 + 0.75 * nz(x * 6, y * 6, 4)) * (1 - cover * 0.7) + cover * 140 + n * 30;
    o[0] = o[1] = o[2] = Math.min(255, g);
  }, { linear: true });
  const mrough = pixelTex(256, 128, (x, y, o) => {
    const { cover } = field(x * 4, y * 4);
    o[0] = o[1] = o[2] = 255 * lerp(0.92, 0.62, cover);
  }, { linear: true });
  const mountain = new THREE.Group();
  const m = mesh(mgeo, std(0xffffff, { map: mtex, roughness: 1, roughnessMap: mrough, bumpMap: mbump, bumpScale: 2.2 }), 0, GY - 0.005, -0.3);
  m.scale.set(1.2, 1.5, 0.92);
  mountain.add(shade(m));
  const mist = new THREE.Mesh(
    new THREE.CylinderGeometry(0.7, 0.74, 0.12, 64, 1, true),
    new THREE.MeshBasicMaterial({
      alphaMap: pixelTex(8, 64, (x, y, o) => {
        o[0] = o[1] = o[2] = 255 * Math.pow(y / 63, 1.6) * 0.75;
      }, { linear: true }),
      color: 0xd6cfe0,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  mist.position.set(0, GY + 0.055, -0.3);
  mist.scale.set(1.2, 1, 0.92);
  mist.userData.noAO = true;
  mountain.add(mist);
  mountain.add(contactAO(0, -0.3, 0.6, { opacity: 0.5, sx: 1.25, sz: 1 }));
  const ground = new THREE.Group();
  ground.add(
    terrain(
      ctex(1024, 1024, (c, w, h) => {
        c.fillStyle = "#62744c";
        c.fillRect(0, 0, w, h);
        noise(c, w, h, 4000, ["rgba(40,58,32,0.35)", "rgba(132,150,98,0.3)", "rgba(88,104,64,0.4)"], 6);
        const rim = c.createRadialGradient(w / 2, h / 2, w * 0.36, w / 2, h / 2, w * 0.5);
        rim.addColorStop(0, "rgba(246,214,224,0)");
        rim.addColorStop(0.55, "rgba(246,214,224,0.55)");
        rim.addColorStop(1, "rgba(250,226,234,0.95)");
        c.fillStyle = rim;
        c.fillRect(0, 0, w, h);
        c.fillStyle = "rgba(236,206,214,0.55)";
        c.beginPath();
        c.ellipse(w * 0.62, h * 0.7, w * 0.16, h * 0.1, 0, 0, TAU);
        c.fill();
        noise(c, w, h, 3200, ["rgba(243,168,193,0.7)", "rgba(251,228,236,0.7)", "rgba(214,120,156,0.5)"], 5);
      }),
      ["#6a5444", "#3e3026"],
      0.1,
      fujiLift,
    ),
  );
  const sakura = [
    [0xfbe3ea, 0xfdf1f4, 0xf7cbd9],
    [0xf2a7c0, 0xf5b8cb, 0xec98b4],
    [0xc85a86, 0xb44a77, 0xd06b92],
  ];
  for (const [x, z, h, r] of [
    [-0.52, 0.1, 0.5, 0.2],
    [0.54, 0.0, 0.46, 0.18],
    [-0.3, -0.52, 0.34, 0.13],
  ]) {
    const t = bentTree({ h, r, tones: sakura, n: 46, lean: 0.05 });
    t.position.set(x, GY, z);
    ground.add(t, contactAO(x, z, r * 0.55, { opacity: 0.55 }));
  }
  const pg = pagoda();
  pg.position.set(0.3, GY, 0.2);
  pg.scale.setScalar(1.45);
  ground.add(pg, contactAO(0.3, 0.2, 0.2, { opacity: 0.6, sx: 1.05, sz: 1.05 }));
  const granite = stoneMat(0x8f8a82, { rough: 0.9, bump: 1.5, cell: 8, rep: 1 });
  for (let i = 0; i < 3; i++) ground.add(mesh(new THREE.BoxGeometry(0.11 - i * 0.012, 0.009, 0.026), granite, 0.3, GY + 0.0045 + i * 0.009, 0.36 - i * 0.022));
  ground.add(contactAO(0.3, 0.34, 0.08, { opacity: 0.45, sx: 1.3, sz: 0.7 }));
  const lantern = new THREE.Group();
  lantern.add(mesh(new THREE.CylinderGeometry(0.022, 0.026, 0.012, 6), granite, 0, 0.006, 0));
  lantern.add(mesh(new THREE.CylinderGeometry(0.008, 0.01, 0.05, 8), granite, 0, 0.037, 0));
  lantern.add(mesh(new THREE.BoxGeometry(0.03, 0.008, 0.03), granite, 0, 0.066, 0));
  lantern.add(mesh(new THREE.BoxGeometry(0.022, 0.022, 0.022), std(0xffd9a0, { emissive: 0xffb860, emissiveIntensity: 0.5, roughness: 0.8 }), 0, 0.081, 0));
  lantern.add(mesh(new THREE.ConeGeometry(0.03, 0.022, 4), granite, 0, 0.103, 0));
  lantern.children.at(-1).rotation.y = Math.PI / 4;
  lantern.add(mesh(new THREE.SphereGeometry(0.006, 8, 6), granite, 0, 0.118, 0));
  lantern.position.set(0.08, GY, 0.42);
  ground.add(shade(lantern), contactAO(0.08, 0.42, 0.045, { opacity: 0.6 }));
  const moss = [0x4a5e3a, 0x5a6e44, 0x3c4e30];
  for (const [x, z, s0] of [
    [-0.06, 0.5, 0.06],
    [-0.15, 0.44, 0.045],
    [0.15, 0.48, 0.04],
    [-0.62, 0.3, 0.05],
    [0.62, 0.28, 0.05],
  ]) {
    const b = blobTree({ h: s0 * 0.9, r: s0, colors: moss, n: 8, seedTrunk: false });
    b.position.set(x, GY - s0 * 0.35 + fujiLift(x, z), z);
    ground.add(b, contactAO(x, z, s0 * 0.9, { opacity: 0.5, y: GY + fujiLift(x, z) + 0.003 }));
  }
  ground.add(litter(300, 0, 0.6, ["#f3a8c1", "#fbe4ec", "#ee90b1", "#ffd0de"], 0.012));
  ground.add(litter(700, 0.58, DISC_R - 0.02, ["#f6b8cc", "#fbe4ec", "#f2a2bd", "#fff1f5", "#e98aac"], 0.014, fujiLift));
  return {
    sky,
    pieces: [
      ["landmark", mountain, "후지산", V(-0.22, -0.1, -0.3)],
      ["ground", ground, "벚나무·5층 목조탑|지면", V(-0.75, GY, 0.1)],
    ],
    particles: [
      { type: "points", count: 160, size: 0.08, fall: 0.13 },
      { type: "leaf", shape: "petal", count: 110, size: 0.055, fall: 0.1, colors: ["#f6a9c2", "#fbd0de", "#f48fb1", "#ffffff"] },
    ],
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
      const row = (base, hMin, hMax, body, litP, alpha, blur) =>
        blurred(c, blur, (c) => {
          let x = -10;
          while (x < w) {
            const bw = 26 + rnd() * 56;
            const bh = hMin + rnd() * (hMax - hMin);
            c.fillStyle = body;
            c.fillRect(x, base - bh, bw, bh);
            for (let k = 0; k < bh / 13; k++)
              for (let q = 0; q < (bw - 10) / 10; q++) {
                if (rnd() > litP) continue;
                c.fillStyle = rnd() < 0.82 ? `rgba(255,${196 + rnd() * 30},${120 + rnd() * 40},${alpha * (0.4 + rnd() * 0.6)})` : `rgba(190,220,255,${alpha * 0.7})`;
                c.fillRect(x + 5 + q * 10, base - bh + 7 + k * 13, 4, 4);
              }
            x += bw + 3;
          }
        });
      row(h * 0.97, 80, 210, "rgba(64,52,104,0.8)", 0.12, 0.6, 2);
      const haze = c.createLinearGradient(0, h * 0.7, 0, h);
      haze.addColorStop(0, "rgba(120,80,160,0)");
      haze.addColorStop(1, "rgba(120,80,160,0.45)");
      c.fillStyle = haze;
      c.fillRect(0, h * 0.7, w, h * 0.3);
      row(h, 40, 150, "#211a3a", 0.2, 0.9, 0.5);
      const haze2 = c.createLinearGradient(0, h * 0.86, 0, h);
      haze2.addColorStop(0, "rgba(140,90,170,0)");
      haze2.addColorStop(1, "rgba(140,90,170,0.4)");
      c.fillStyle = haze2;
      c.fillRect(0, h * 0.86, w, h * 0.14);
    }),
    0x2c2a52,
  );
  const city = new THREE.Group();
  city.add(
    terrain(
      ctex(1024, 1024, (c, w, h) => {
        c.fillStyle = "#1a1f2c";
        c.fillRect(0, 0, w, h);
        c.strokeStyle = "rgba(255,200,120,0.3)";
        c.lineWidth = 3;
        for (let i = 0; i < 20; i++) {
          c.beginPath();
          const y = rnd() * h * 0.65;
          c.moveTo(0, y);
          c.lineTo(w, y + (rnd() - 0.5) * 80);
          c.stroke();
        }
        const river = c.createLinearGradient(0, h * 0.68, 0, h);
        river.addColorStop(0, "#1a2848");
        river.addColorStop(1, "#0d1630");
        c.fillStyle = river;
        c.beginPath();
        c.moveTo(0, h * 0.7);
        c.bezierCurveTo(w * 0.3, h * 0.66, w * 0.7, h * 0.76, w, h * 0.7);
        c.lineTo(w, h * 0.93);
        c.bezierCurveTo(w * 0.7, h * 0.97, w * 0.3, h * 0.9, 0, h * 0.94);
        c.fill();
        for (let i = 0; i < 220; i++) {
          c.fillStyle = `rgba(255,${180 + rnd() * 50},${90 + rnd() * 60},${0.12 + rnd() * 0.3})`;
          c.fillRect(rnd() * w, h * (0.72 + rnd() * 0.18), 10 + rnd() * 26, 1.5);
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
    c.fillStyle = "#2c3a28";
    c.fillRect(0, 0, w, h);
    noise(c, w, h, 3000, ["rgba(16,26,16,0.45)", "rgba(70,86,52,0.35)", "rgba(48,60,36,0.4)"], 5);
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
    const t = blobTree({ h: 0.05 + rnd() * 0.03, r: 0.025, colors: [0x24402a, 0x2e4c30, 0x1e3624], n: 5, seedTrunk: false });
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
  const octG = new THREE.LatheGeometry(Array.from({ length: 13 }, (_, i) => {
    const t = i / 12;
    return new THREE.Vector2(0.088 * (1 - t) + 0.004, 0.05 * t ** 0.75 + (t < 0.08 ? (0.08 - t) * 0.06 : 0));
  }), 8);
  const op = octG.attributes.position;
  for (let i = 0; i < op.count; i++) {
    const r = Math.hypot(op.getX(i), op.getZ(i));
    if (r > 0.08) op.setY(i, op.getY(i) + (r - 0.08) * 1.4);
  }
  octG.computeVertexNormals();
  const roofA = mesh(octG, tealTile, 0, 0.062, 0);
  pav.add(roofA, mesh(new THREE.ConeGeometry(0.008, 0.02, 8), metal(0xc9a24e), 0, 0.118, 0));
  const ridgeM = std(0x26403f, { roughness: 0.5 });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU;
    pav.add(seg(V(Math.sin(a) * 0.092, 0.0655, Math.cos(a) * 0.092), V(Math.sin(a) * 0.006, 0.11, Math.cos(a) * 0.006), 0.0022, ridgeM));
  }
  pav.add(mesh(new THREE.CylinderGeometry(0.062, 0.062, 0.008, 8), std(0x3a7a5a, { roughness: 0.6 }), 0, 0.06, 0));
  const px = HILL.x - 0.24;
  const pz = HILL.z + 0.14;
  pav.position.set(px, GY + hillY(px, pz) - 0.004, pz);
  pav.scale.setScalar(1.35);
  hill.add(shade(pav), contactAO(px, pz, 0.12, { opacity: 0.6, fit: (x, z) => GY + hillY(x, z) }));
  const wallPts = [];
  for (let i = 0; i <= 80; i++) {
    const a = 0.1 + (i / 80) * 2.9;
    const r = HILL.r * (0.66 + 0.16 * Math.sin(a * 3.2));
    const x = HILL.x + Math.cos(a) * r;
    const z = HILL.z + Math.sin(a) * r;
    wallPts.push(V(x, GY + hillY(x, z), z));
  }
  const fort = std(0xc4b79c, { roughness: 0.85 });
  const wSeg = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), fort, 80);
  const merl = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), fort, 80);
  const wLit = new THREE.InstancedMesh(new THREE.SphereGeometry(0.0055, 6, 4), new THREE.MeshStandardMaterial({ color: 0xffe0a0, emissive: 0xffb860, emissiveIntensity: 3 }), 40);
  const qd = new THREE.Quaternion();
  for (let i = 0; i < 80; i++) {
    const a = wallPts[i];
    const b = wallPts[i + 1];
    const d = b.clone().sub(a);
    const len = d.length();
    qd.setFromUnitVectors(V(1, 0, 0), d.normalize());
    dm.quaternion.copy(qd);
    dm.position.copy(a).add(b).multiplyScalar(0.5);
    dm.position.y += 0.008;
    dm.scale.set(len + 0.002, 0.03, 0.013);
    dm.updateMatrix();
    wSeg.setMatrixAt(i, dm.matrix);
    dm.position.y += 0.019;
    dm.scale.set(len * 0.5, 0.012, 0.014);
    dm.updateMatrix();
    merl.setMatrixAt(i, dm.matrix);
    if (i % 2 === 0) {
      const n = V(-d.z, 0, d.x).normalize().multiplyScalar(0.014);
      dm.quaternion.identity();
      dm.position.copy(a).add(b).multiplyScalar(0.5).add(n);
      dm.position.y += 0.006;
      dm.scale.setScalar(1);
      dm.updateMatrix();
      wLit.setMatrixAt(i / 2, dm.matrix);
    }
  }
  dm.quaternion.identity();
  wSeg.castShadow = wSeg.receiveShadow = merl.castShadow = true;
  hill.add(wSeg, merl, wLit);
  for (let i = 0; i < 80; i += 4) hill.add(contactAO(wallPts[i].x, wallPts[i].z, 0.035, { opacity: 0.4, fit: (x, z) => GY + hillY(x, z) }));
  const ca = 1.05;
  const st0 = V(HILL.x + Math.cos(ca) * 0.5, GY, HILL.z + Math.sin(ca) * 0.5);
  const st1 = V(HILL.x + Math.cos(ca) * 0.15, 0, HILL.z + Math.sin(ca) * 0.15);
  st1.y = GY + hillY(st1.x, st1.z);
  const cab = std(0xdedad2, { roughness: 0.6 });
  for (const st of [st0, st1]) {
    const b = mesh(new THREE.BoxGeometry(0.05, 0.04, 0.04), cab, st.x, st.y + 0.02, st.z);
    b.rotation.y = -ca;
    hill.add(shade(b));
  }
  const top0 = st0.clone().setY(st0.y + 0.036);
  const top1 = st1.clone().setY(st1.y + 0.036);
  const wire = std(0x2a2a2e);
  const side = V(-Math.sin(ca), 0, Math.cos(ca)).multiplyScalar(0.012);
  for (const sg of [1, -1]) hill.add(seg(top0.clone().addScaledVector(side, sg), top1.clone().addScaledVector(side, sg), 0.0011, wire));
  [0.35, 0.7].forEach((t, i) => {
    const p = top0.clone().lerp(top1, t).addScaledVector(side, i ? -1 : 1);
    const gd = new THREE.Group();
    gd.add(mesh(new THREE.BoxGeometry(0.03, 0.022, 0.02), std(i ? 0xf2c94c : 0xd8382e, { roughness: 0.5 }), 0, -0.022, 0));
    gd.add(mesh(new THREE.BoxGeometry(0.031, 0.008, 0.021), new THREE.MeshStandardMaterial({ color: 0xffe6b0, emissive: 0xffcf80, emissiveIntensity: 1.2 }), 0, -0.02, 0));
    gd.add(mesh(new THREE.CylinderGeometry(0.0008, 0.0008, 0.012, 4), wire, 0, -0.006, 0));
    gd.position.copy(p);
    gd.rotation.y = -ca;
    hill.add(shade(gd));
  });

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
  const shaftTex = ctex(16, 256, (c, w, h) => {
    const g = c.createLinearGradient(0, h, 0, 0);
    g.addColorStop(0, "#5a6074");
    g.addColorStop(0.35, "#8c93a6");
    g.addColorStop(0.65, "#bcc2cf");
    g.addColorStop(1, "#d8dbe2");
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
  });
  tower.add(new THREE.Mesh(new THREE.LatheGeometry(prof, 64), new THREE.MeshPhysicalMaterial({ color: 0xffffff, map: shaftTex, metalness: 0.45, roughness: 0.38, clearcoat: 0.4, roughnessMap: grainTex(64, 6, 170, 255) })));
  const deckTex = ctex(512, 64, (c, w, h) => {
    c.fillStyle = "#1c1812";
    c.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 16) {
      const lit = rnd() < 0.85;
      const g = c.createLinearGradient(0, 6, 0, h - 6);
      g.addColorStop(0, lit ? "#ffe2a4" : "#6a5a40");
      g.addColorStop(1, lit ? "#ffb85a" : "#4a3c28");
      c.fillStyle = g;
      c.fillRect(x + 2, 6, 12, h - 12);
      if (lit && rnd() < 0.35) {
        c.fillStyle = "rgba(40,30,20,0.8)";
        c.fillRect(x + 5, h - 26, 5, 18);
      }
    }
  });
  deckTex.wrapS = THREE.RepeatWrapping;
  deckTex.repeat.x = 2;
  const deckMat = new THREE.MeshStandardMaterial({ map: deckTex, emissiveMap: deckTex, emissive: 0xffffff, emissiveIntensity: 1.3, roughness: 0.3, side: THREE.DoubleSide });
  tower.add(mesh(new THREE.CylinderGeometry(0.0645, 0.0645, 0.024, 64, 1, true), deckMat, 0, 0.389, 0));
  tower.add(mesh(new THREE.CylinderGeometry(0.0545, 0.0645, 0.016, 64, 1, true), deckMat, 0, 0.36, 0));
  for (const y of [0.377, 0.401]) tower.add(mesh(new THREE.TorusGeometry(0.0648, 0.0016, 6, 64), white, 0, y, 0).rotateX(Math.PI / 2));
  tower.add(mesh(new THREE.CylinderGeometry(0.0368, 0.0368, 0.006, 48, 1, true), new THREE.MeshStandardMaterial({ color: 0x8fd0ff, emissive: 0x5aa8ff, emissiveIntensity: 2.2, side: THREE.DoubleSide }), 0, 0.3115, 0));
  const shaftLed = new THREE.MeshStandardMaterial({ color: 0xcfe4ff, emissive: 0x6fb0ff, emissiveIntensity: 1.8 });
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * TAU + Math.PI / 4;
    tower.add(mesh(new THREE.BoxGeometry(0.0025, 0.19, 0.0025), shaftLed, Math.cos(a) * 0.0228, 0.195, Math.sin(a) * 0.0228));
  }
  for (const y of [0.534, 0.598, 0.662]) tower.add(mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.003, 16), std(0xb8bcc4, { metalness: 0.6, roughness: 0.35 }), 0, y, 0));
  const blink = new THREE.MeshStandardMaterial({ color: 0xff4a3a, emissive: 0xff2010, emissiveIntensity: 2.6 });
  for (const y of [0.535, 0.6]) for (let k = 0; k < 3; k++) tower.add(mesh(new THREE.SphereGeometry(0.0028, 8, 6), blink, Math.cos((k / 3) * TAU) * 0.0135, y + 0.003, Math.sin((k / 3) * TAU) * 0.0135));
  const plazaTex = ctex(512, 64, (c, w, h) => {
    c.fillStyle = "#e9e6df";
    c.fillRect(0, 0, w, h);
    c.fillStyle = "#2a2f3a";
    c.fillRect(0, h * 0.55, w, h * 0.3);
    for (let x = 0; x < w; x += 12) {
      c.fillStyle = rnd() < 0.8 ? "#ffd690" : "#9fc4e8";
      c.fillRect(x + 2, h * 0.58, 8, h * 0.24);
    }
    c.fillStyle = "#cfcac0";
    c.fillRect(0, 0, w, 6);
  });
  plazaTex.wrapS = THREE.RepeatWrapping;
  plazaTex.repeat.x = 5;
  const plazaMat = new THREE.MeshStandardMaterial({ color: 0xb9b4aa, map: plazaTex, emissiveMap: plazaTex, emissive: 0xffffff, emissiveIntensity: 0.3, roughness: 0.6 });
  tower.add(mesh(new THREE.CylinderGeometry(0.125, 0.132, 0.085, 64), plazaMat, 0, -0.035, 0));
  tower.add(mesh(new THREE.CylinderGeometry(0.128, 0.128, 0.006, 64), std(0x8a8f98, { metalness: 0.4, roughness: 0.4 }), 0, 0.0075, 0));
  tower.add(mesh(new THREE.CylinderGeometry(0.07, 0.078, 0.05, 48), plazaMat, 0, 0.0355, 0));
  tower.add(mesh(new THREE.CylinderGeometry(0.081, 0.081, 0.005, 48), std(0x8a8f98, { metalness: 0.4, roughness: 0.4 }), 0, 0.061, 0));
  const lockCols = [0xe8463a, 0xf2c94c, 0x3a8ee8, 0xf28ab8, 0x56c07a, 0xff8a3a, 0xb07ae8];
  const locks = new THREE.InstancedMesh(new THREE.BoxGeometry(0.004, 0.005, 0.002), std(0xffffff, { metalness: 0.4, roughness: 0.4 }), 200);
  const lm = new THREE.Object3D();
  const lc = new THREE.Color();
  for (let i = 0; i < 200; i++) {
    const a = (i / 200) * TAU + rnd() * 0.02;
    lm.position.set(Math.cos(a) * 0.122, 0.016 + rnd() * 0.01, Math.sin(a) * 0.122);
    lm.rotation.set(0, -a + Math.PI / 2, (rnd() - 0.5) * 0.6);
    lm.updateMatrix();
    locks.setMatrixAt(i, lm.matrix);
    locks.setColorAt(i, lc.set(pick(lockCols)));
  }
  tower.add(locks);
  const fence = std(0x8a8f98, { metalness: 0.6, roughness: 0.35 });
  for (const y of [0.014, 0.029]) tower.add(mesh(new THREE.TorusGeometry(0.1215, 0.0011, 4, 128), fence, 0, y, 0).rotateX(Math.PI / 2));
  for (let i = 0; i < 7; i++) tower.add(mesh(new THREE.CylinderGeometry(0.0062, 0.0072, 0.032, 12), i % 2 ? white : std(0xd23b32, { roughness: 0.4 }), 0, 0.47 + 0.016 + i * 0.032, 0));
  tower.add(mesh(new THREE.SphereGeometry(0.008, 12, 8), new THREE.MeshStandardMaterial({ color: 0xff3a3a, emissive: 0xff2020, emissiveIntensity: 2.5 }), 0, 0.7, 0));
  shade(tower);
  hill.add(contactAO(HILL.x, HILL.z, 0.26, { opacity: 0.65, fit: (x, z) => GY + hillY(x, z) }));
  tower.position.set(HILL.x, GY + HILL.h - 0.012, HILL.z);
  tower.scale.setScalar(1.25);
  return {
    sky,
    pieces: [
      ["landmark", tower, "N서울타워", V(0.03, GY + 0.66, -0.05)],
      ["hill", hill, "남산·팔각정", V(-0.36, GY + 0.06, 0.05)],
      ["ground", city, "서울 야경|한강 지면", V(0.76, GY - 0.02, 0.3)],
    ],
    particles: [
      { type: "points", count: 80, size: 0.05, fall: 0.13, colors: ["#fff6e0", "#ffe2ac", "#ffffff"], fade: [0.5, 0.6] },
      { type: "points", count: 120, size: 0.17, star: true, glitter: true, additive: true, colors: ["#ffc04a", "#ffd888", "#ffb040", "#9cc4ff", "#ff9fc0", "#fff0cc"], fall: 0.06, hover: 0.12 },
    ],
    plate: { text: "N서울타워", style: "silver", trim: 0xb8bcc6, ring: 0xc4c8d0 },
  };
}

function turret(r, h, roofH, brick, copper) {
  const g = new THREE.Group();
  g.add(mesh(new THREE.CylinderGeometry(r, r * 1.04, h, 18), std(0xffffff, { map: texFor(brick, 3, Math.max(1, Math.round(h / 0.05))), roughness: 0.85 }), 0, h / 2, 0));
  g.add(mesh(new THREE.ConeGeometry(r * 1.18, roofH, 18), copper, 0, h + roofH / 2, 0));
  g.add(mesh(new THREE.CylinderGeometry(r * 1.012, r * 1.012, 0.012, 18, 1, true), std(0x1a120e, { roughness: 1 }), 0, h - 0.006, 0));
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
      hillsLine(c, w, h, "rgba(130,90,120,0.6)", 0.84, 24);
      const mist = c.createLinearGradient(0, h * 0.72, 0, h * 0.87);
      mist.addColorStop(0, "rgba(240,180,150,0)");
      mist.addColorStop(1, "rgba(236,176,150,0.55)");
      c.fillStyle = mist;
      c.fillRect(0, h * 0.72, w, h * 0.15);
      const rv = c.createLinearGradient(0, h * 0.86, 0, h);
      rv.addColorStop(0, "#c98a8e");
      rv.addColorStop(0.4, "#9a7aa0");
      rv.addColorStop(1, "#6f6596");
      c.fillStyle = rv;
      c.fillRect(0, h * 0.86, w, h * 0.14);
      for (let i = 0; i < 260; i++) {
        const y = h * (0.87 + rnd() * 0.12);
        const x = w * 0.5 + (rnd() - 0.5) * w * (0.15 + (y / h - 0.86) * 2.5);
        c.fillStyle = `rgba(255,${210 + rnd() * 40},160,${0.25 + rnd() * 0.45})`;
        c.fillRect(x, y, 10 + rnd() * 26, 2);
      }
      c.fillStyle = "rgba(255,240,210,0.6)";
      c.fillRect(0, h * 0.86, w, 3);
    }),
    0xd8a38f,
  );
  const brick = facadeTex({ base: "#9a5640", mortar: "rgba(70,34,24,0.45)", win: "#232a36", frame: "#e6dac4", lit: 0.32, band: "#cfc0a2" });
  const patina = roofTex("#5f8a7e", "rgba(24,52,46,0.55)");
  const patinaR = grainTex(128, 8, 110, 240);
  const copper = std(0xffffff, { map: patina, bumpMap: patina, bumpScale: 2, roughnessMap: patinaR, roughness: 0.75, metalness: 0.2, side: THREE.DoubleSide });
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
  const archShape = (w, h) => {
    const sh = new THREE.Shape();
    sh.moveTo(-w / 2, 0);
    sh.lineTo(-w / 2, h - w / 2);
    sh.absarc(0, h - w / 2, w / 2, Math.PI, 0, true);
    sh.lineTo(w / 2, 0);
    sh.closePath();
    return new THREE.ShapeGeometry(sh, 16);
  };
  base.add(mesh(archShape(0.064, 0.09), std(0xdccdb0, { roughness: 0.7 }), 0, 0, 0.2212));
  base.add(mesh(archShape(0.046, 0.074), std(0x2b211c, { roughness: 0.9 }), 0, 0, 0.2222));
  base.add(mesh(new THREE.BoxGeometry(0.004, 0.06, 0.002), std(0x5a3a26), 0, 0.03, 0.2228));
  for (const sx of [-0.042, 0.042]) base.add(mesh(new THREE.BoxGeometry(0.008, 0.012, 0.008), new THREE.MeshStandardMaterial({ color: 0xffe2a0, emissive: 0xffc060, emissiveIntensity: 1.8 }), sx, 0.07, 0.226));
  ch.traverse((o) => {
    const ms = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of ms)
      if (m.map && m.map.image === brick.image && !m.bumpMap) {
        m.bumpMap = m.map;
        m.bumpScale = 1.6;
      }
  });
  shade(ch);
  ch.add(contactAO(0, 0, 0.4, { opacity: 0.55, sx: 1, sz: 0.78, y: 0.002 }));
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
        c.fillStyle = "#6e7a4c";
        c.fillRect(0, 0, w, h);
        noise(c, w, h, 3500, ["rgba(48,58,32,0.35)", "rgba(140,148,98,0.3)", "rgba(96,104,62,0.35)"], 6);
        c.fillStyle = "rgba(160,90,44,0.55)";
        c.beginPath();
        c.ellipse(w * 0.5, h * 0.95, w * 0.6, h * 0.2, 0, 0, TAU);
        c.fill();
        for (let i = 0; i < 5000; i++) {
          c.fillStyle = pick(["#a8462a", "#c06a34", "#c89a48", "#7e2a22", "#b85a2c"]);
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
      c.fillStyle = "#72804e";
      c.fillRect(0, 0, w, h);
      noise(c, w, h, 2500, ["rgba(48,58,32,0.35)", "rgba(140,150,100,0.3)", "rgba(170,90,40,0.4)"], 5);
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
  groundG.add(shade(new THREE.Mesh(new THREE.TubeGeometry(path, 60, 0.014, 6, false), std(0xd8c6a4, { roughness: 1 })), false));
  for (let i = 0; i <= 10; i++) {
    const p = path.getPoint(i / 10);
    groundG.add(contactAO(p.x, p.z, 0.03, { opacity: 0.28, y: p.y - 0.001 }));
  }
  for (const t of [0.18, 0.5, 0.82]) {
    const p = path.getPoint(t);
    const lp = lampPost(p.x + 0.035, p.z, 0.1);
    lp.position.y = p.y - 0.004;
    groundG.add(lp);
  }
  const autumn = [
    [0xd8742e, 0xe08a3a, 0xc85a26, 0xe2a04a],
    [0xd8b040, 0xe2c05a, 0xc89a30],
    [0xb03a22, 0xc24e28, 0x8e2a1a],
  ];
  const mapleTones = [
    [[0xe6a24a, 0xeab45a], [0xc85a26, 0xd0702e], [0x8a2c1c, 0x7a2418]],
    [[0xe2c05a, 0xe8cc70], [0xc89a30, 0xd0a83a], [0x8e6a24, 0x7e5c20]],
    [[0xd0602c, 0xd87034], [0xa83420, 0xb04026], [0x6e2016, 0x5e1a12]],
  ];
  for (const [x, z, h, r, pal, shape] of [
    [-0.6, 0.05, 0.4, 0.13, 0, "round"],
    [-0.48, -0.25, 0.44, 0.07, 1, "cone"],
    [-0.36, 0.2, 0.3, 0.1, 0, "round"],
    [-0.62, 0.42, 0.26, 0.09, 2, "round"],
    [0.64, 0.32, 0.24, 0.11, 0, "round"],
    [0.52, 0.5, 0.2, 0.09, 2, "round"],
  ]) {
    const t = shape === "cone" ? blobTree({ h, r, colors: autumn[pal], n: 30, shape, trunk: 0x3e2a20 }) : bentTree({ h, r, tones: mapleTones[pal], n: 40, trunk: 0x34241c, branches: 4, lean: 0.05 });
    t.position.set(x, GY + hq(x, z) - 0.01, z);
    groundG.add(t, contactAO(x, z, r * 0.7, { opacity: 0.55, y: GY + hq(x, z) + 0.004 }));
  }
  const bench = new THREE.Group();
  const wood = std(0x6b4a33);
  bench.add(mesh(new THREE.BoxGeometry(0.08, 0.006, 0.022), wood, 0, 0.022, 0), mesh(new THREE.BoxGeometry(0.08, 0.02, 0.004), wood, 0, 0.035, -0.011));
  for (const sx of [-0.035, 0.035]) bench.add(mesh(new THREE.BoxGeometry(0.004, 0.022, 0.02), metal(0x333333), sx, 0.011, 0));
  bench.position.set(-0.32, GY + hq(-0.32, 0.12), 0.12);
  bench.rotation.y = 0.5;
  groundG.add(shade(bench), contactAO(-0.32, 0.12, 0.045, { opacity: 0.5, sx: 1.2, sz: 0.6, y: GY + hq(-0.32, 0.12) + 0.004 }));
  const pastel = ["#e9d8b8", "#d9c0a0", "#c9d3d9", "#e5c7b2", "#bfc9b5"];
  for (let i = 0; i < 12; i++) {
    const x = 0.4 + rnd() * 0.3;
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
    groundG.add(shade(hs), contactAO(x, z, Math.max(w, d) * 0.7, { opacity: 0.5 }));
  }
  const ta = V(-0.16, 0, 0.36);
  const tb = V(0.36, 0, 0.22);
  const tLen = ta.distanceTo(tb);
  const tRot = -Math.atan2(tb.z - ta.z, tb.x - ta.x);
  const terrace = new THREE.Group();
  const plank = ctex(256, 64, (c, w, h) => {
    c.fillStyle = "#8a6446";
    c.fillRect(0, 0, w, h);
    c.strokeStyle = "rgba(40,24,14,0.5)";
    for (let x = 0; x < w; x += 8) {
      c.beginPath();
      c.moveTo(x, 0);
      c.lineTo(x, h);
      c.stroke();
    }
  }, { repeat: true });
  plank.repeat.set(4, 1);
  terrace.add(mesh(new THREE.BoxGeometry(tLen, 0.014, 0.08), std(0xffffff, { map: plank, roughness: 0.85 }), 0, 0.007, 0));
  const ironM = std(0x2a2c30, { metalness: 0.5, roughness: 0.4 });
  terrace.add(mesh(new THREE.BoxGeometry(tLen, 0.003, 0.003), ironM, 0, 0.034, 0.039));
  for (let i = 0; i <= 24; i++) terrace.add(mesh(new THREE.BoxGeometry(0.002, 0.02, 0.002), ironM, -tLen / 2 + (i / 24) * tLen, 0.024, 0.039));
  const kWhite = std(0xf4f1ea, { roughness: 0.6 });
  const kRoof = std(0x4f8f7a, { roughness: 0.5, metalness: 0.25 });
  const bell = new THREE.LatheGeometry(Array.from({ length: 10 }, (_, i) => {
    const t = i / 9;
    return new THREE.Vector2(0.002 + 0.03 * Math.sin((1 - t) * Math.PI * 0.5) ** 1.5, t * 0.03);
  }), 16);
  for (const t of [-0.32, 0, 0.32]) {
    const k = new THREE.Group();
    for (let j = 0; j < 6; j++) {
      const a = (j / 6) * TAU;
      k.add(mesh(new THREE.CylinderGeometry(0.0018, 0.0018, 0.042, 6), kWhite, Math.sin(a) * 0.022, 0.035, Math.cos(a) * 0.022));
    }
    k.add(mesh(new THREE.CylinderGeometry(0.027, 0.027, 0.005, 16), kWhite, 0, 0.058, 0));
    k.add(mesh(bell, kRoof, 0, 0.06, 0));
    k.add(mesh(new THREE.SphereGeometry(0.004, 8, 6), metal(0xc9a24e), 0, 0.093, 0));
    k.position.set(t * tLen, 0, -0.005);
    terrace.add(k);
  }
  terrace.position.set((ta.x + tb.x) / 2, GY, (ta.z + tb.z) / 2);
  terrace.rotation.y = tRot;
  groundG.add(shade(terrace));
  terrace.add(contactAO(0, 0, tLen * 0.52, { opacity: 0.4, sx: 1, sz: 0.18, y: 0.002 }));
  const champ = new THREE.Group();
  const bronze = std(0x3f5a4c, { metalness: 0.5, roughness: 0.45 });
  champ.add(mesh(new THREE.BoxGeometry(0.05, 0.012, 0.05), std(0xb8b0a0), 0, 0.006, 0));
  champ.add(mesh(new THREE.BoxGeometry(0.034, 0.07, 0.034), std(0xd8d0c0, { roughness: 0.7 }), 0, 0.047, 0));
  champ.add(mesh(new THREE.CapsuleGeometry(0.008, 0.024, 4, 8), bronze, 0, 0.1, 0));
  champ.add(mesh(new THREE.SphereGeometry(0.0065, 10, 8), bronze, 0, 0.125, 0));
  champ.add(mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.003, 12), bronze, 0, 0.131, 0));
  champ.add(seg(V(0.006, 0.108, 0), V(0.02, 0.122, 0.004), 0.0025, bronze));
  champ.position.set(-0.2, GY, 0.27);
  groundG.add(shade(champ), contactAO(-0.2, 0.27, 0.04, { opacity: 0.55 }));
  groundG.add(litter(700, 0.45, DISC_R - 0.02, ["#a8462a", "#c06a34", "#c89a48", "#7e2a22", "#b85a2c"], 0.016, hq, (x, z) => z > 0.25 || Math.hypot(x, z) > 0.62));
  return {
    sky,
    pieces: [
      ["landmark", ch, "샤토 프롱트낙", V(-0.15, 0.0, -0.14)],
      ["ground", groundG, "뒤프랭 테라스·샹플랭 동상|단풍나무·언덕", V(-0.76, GY, 0.05)],
    ],
    particles: [
      { type: "leaf", shape: "maple", count: 110, size: 0.065, fall: 0.1, colors: ["#c8281c", "#e0461e", "#ee7a24", "#f2a834", "#a81e1a"], fade: [0.3, 0.8] },
      { type: "points", count: 70, size: 0.07, star: true, additive: true, colors: ["#ffe3a0", "#ffffff"], fall: 0.06, hover: 0.15 },
    ],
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
      gr.addColorStop(0, "#3f86d6");
      gr.addColorStop(0.45, "#72b4ec");
      gr.addColorStop(0.8, "#b9e0f8");
      gr.addColorStop(1, "#e2f3fc");
      c.fillStyle = gr;
      c.fillRect(0, 0, w, h);
      clouds(c, w, h, 9, "rgba(255,255,255,0.85)", 0.35, 0.8, 1.2);
    }),
    0x6fa8d8,
  );
  const marble = ctex(512, 512, (c, w, h) => {
    c.fillStyle = "#e6dccb";
    c.fillRect(0, 0, w, h);
    noise(c, w, h, 2500, ["rgba(120,100,70,0.08)", "rgba(255,250,240,0.1)"], 4);
    c.strokeStyle = "rgba(140,120,95,0.25)";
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
  const mGrain = grainTex(256, 10, 120, 255);
  mGrain.repeat.set(3, 3);
  const mMat = std(0xffffff, { map: marble, roughness: 0.62, bumpMap: mGrain, bumpScale: 1.2, roughnessMap: mGrain });
  const gap = std(0x2e2924, { roughness: 1 });
  const palace = new THREE.Group();
  let y = 0;
  const mSide = std(0xffffff, { map: marble, roughness: 0.7, color: 0xd6ccbb, bumpMap: mGrain, bumpScale: 1.2 });
  const spout = std(0xeeeae2, { roughness: 0.5 });
  for (const [s, h] of [
    [0.98, 0.065],
    [0.76, 0.06],
    [0.56, 0.055],
  ]) {
    const d = s * 0.78;
    palace.add(mesh(new THREE.BoxGeometry(s, h, d), [mSide, mSide, mMat, mMat, mSide, mSide], 0, y + h / 2, 0));
    palace.add(mesh(new THREE.BoxGeometry(s + 0.014, 0.01, d + 0.014), mMat, 0, y + h - 0.005, 0));
    palace.add(mesh(new THREE.BoxGeometry(s + 0.006, 0.005, d + 0.006), gap, 0, y + h - 0.0125, 0));
    palace.add(mesh(new THREE.BoxGeometry(s + 0.003, 0.006, d + 0.003), gap, 0, y + 0.003, 0));
    for (let k = 0; k <= 14; k++) {
      const x = -s / 2 + (k / 14) * s;
      for (const sz of [-1, 1]) palace.add(mesh(new THREE.BoxGeometry(0.008, 0.006, 0.016), spout, x, y + h - 0.006, sz * (d / 2 + 0.012)));
    }
    const ring = new THREE.Group();
    balustrade(ring, s, d, y + h, mMat);
    palace.add(ring);
    for (let k = 0; k < 6; k++) {
      palace.add(mesh(new THREE.BoxGeometry(0.12, (h / 6) * (k + 1), 0.012), mMat, 0, y + (h / 12) * (k + 1), d / 2 + 0.012 * (6 - k)));
      palace.add(mesh(new THREE.BoxGeometry(0.121, 0.002, 0.003), gap, 0, y + (h / 6) * (k + 1) - 0.006, d / 2 + 0.012 * (6 - k) + 0.0045));
    }
    for (const sx of [-1, 1]) palace.add(mesh(new THREE.BoxGeometry(0.008, h + 0.01, 0.075), mMat, sx * 0.064, y + h / 2, d / 2 + 0.038));
    palace.add(contactAO(0, d / 2 + 0.045, 0.09, { opacity: 0.55, sx: 1, sz: 0.5, y: y + 0.002 }));
    y += h;
  }
  const hall = new THREE.Group();
  hall.position.y = y;
  hall.scale.setScalar(1.22);
  const red = std(0x8c2e25, { roughness: 0.72 });
  const lattice = ctex(256, 128, (c, w, h) => {
    c.fillStyle = "#80302a";
    c.fillRect(0, 0, w, h);
    c.strokeStyle = "#c39a55";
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
  const tileTex = roofTex("#d9a33a", "rgba(110,64,0,0.55)", { tiles: true });
  const goldTile = std(0xffffff, { map: tileTex, bumpMap: tileTex, bumpScale: 2, roughness: 0.48, metalness: 0.2, side: THREE.DoubleSide });
  const eave = std(0x1c1511, { roughness: 1 });
  hall.add(mesh(new THREE.BoxGeometry(0.5, 0.01, 0.31), eave, 0, 0.149, 0));
  hall.add(mesh(new THREE.BoxGeometry(0.4, 0.008, 0.235), eave, 0, 0.223, 0));
  hall.add(mesh(curvedRoof(0.62, 0.42, 0.07, { curl: 0.7, power: 1.3 }), goldTile, 0, 0.152, 0));
  hall.add(mesh(new THREE.BoxGeometry(0.36, 0.05, 0.2), red, 0, 0.19, 0));
  hall.add(mesh(new THREE.BoxGeometry(0.38, 0.014, 0.22), bMat, 0, 0.221, 0));
  hall.add(mesh(curvedRoof(0.56, 0.36, 0.13, { curl: 0.55, power: 1.6 }), goldTile, 0, 0.226, 0));
  hall.add(mesh(new THREE.BoxGeometry(0.22, 0.014, 0.014), goldTile, 0, 0.356, 0));
  for (const sx of [-1, 1]) hall.add(mesh(new THREE.BoxGeometry(0.014, 0.03, 0.02), std(0xc28a26, { metalness: 0.4 }), sx * 0.11, 0.37, 0));
  const beastM = std(0x7a5a24, { roughness: 0.5, metalness: 0.2 });
  const roofY = (w, d, h, curl, power, x, z) => {
    const W = w / 2, D = d / 2, m = Math.min(W, D), u = x / W, v = z / D;
    const t = Math.min(W - Math.abs(x), D - Math.abs(z)) / m;
    return h * Math.max(0, t) ** power + h * curl * Math.abs(u) ** 6 * Math.abs(v) ** 6 + h * 0.06 * Math.max(Math.abs(u), Math.abs(v)) ** 10;
  };
  for (const [w, d, h, curl, power, y0, n, s1] of [
    [0.56, 0.36, 0.13, 0.55, 1.6, 0.226, 10, 0.36],
    [0.62, 0.42, 0.07, 0.7, 1.3, 0.152, 6, 0.2],
  ])
    for (const sx of [-1, 1])
      for (const sz of [-1, 1])
        for (let i = 0; i < n; i++) {
          const t = 0.05 + (i / (n - 1)) * (s1 - 0.05);
          const m = Math.min(w, d) / 2;
          const x = sx * (w / 2 - t * m), z = sz * (d / 2 - t * m);
          const b = new THREE.Group();
          b.add(mesh(new THREE.BoxGeometry(0.006, 0.008, 0.006), beastM, 0, 0.004, 0), mesh(new THREE.SphereGeometry(0.0038, 8, 6), beastM, 0, 0.0095, 0));
          if (i === 0) b.scale.setScalar(1.3);
          b.position.set(x, y0 + roofY(w, d, h, curl, power, x, z) + 0.002, z);
          hall.add(b);
        }
  palace.add(hall);
  shade(palace);
  palace.add(contactAO(0, 0, 0.6, { opacity: 0.6, sx: 1, sz: 0.8, y: 0.002 }));
  palace.position.set(0, GY, -0.05);
  palace.scale.setScalar(1.2);
  const ground = new THREE.Group();
  ground.add(
    terrain(
      ctex(1024, 1024, (c, w, h) => {
        c.fillStyle = "#b4ada2";
        c.fillRect(0, 0, w, h);
        noise(c, w, h, 3000, ["rgba(0,0,0,0.06)", "rgba(255,255,255,0.08)"], 4);
        c.strokeStyle = "rgba(0,0,0,0.12)";
        for (let x = 0; x < w; x += 24) {
          c.beginPath();
          c.moveTo(x, 0);
          c.lineTo(x, h);
          c.moveTo(0, x);
          c.lineTo(w, x);
          c.stroke();
        }
      }),
      ["#a69f93", "#6e675d"],
    ),
  );
  const ginkgo = [
    [0xf6d659, 0xfae38a, 0xf2cb45],
    [0xe2b030, 0xd8a42a, 0xe8bc3e],
    [0xb08530, 0x9c7428, 0xa87c2c],
  ];
  for (const [x, z, hh, r] of [
    [-0.7, 0.14, 0.36, 0.1],
    [0.7, 0.14, 0.36, 0.1],
    [-0.66, -0.26, 0.34, 0.1],
    [0.66, -0.26, 0.34, 0.1],
    [-0.42, -0.6, 0.34, 0.11],
    [0.42, -0.6, 0.34, 0.11],
  ]) {
    const t = bentTree({ h: hh, r, tones: ginkgo, n: 42, trunk: 0x3e2e22, branches: 3, lean: 0.03 });
    t.position.set(x, GY, z);
    ground.add(t, contactAO(x, z, r * 0.7, { opacity: 0.6 }));
  }
  ground.add(litter(600, 0, DISC_R - 0.02, ["#f2c230", "#f6d55c", "#e8a91f", "#fbe38a"], 0.013, () => 0, (x, z) => Math.abs(x) > 0.62 || z < -0.5));
  return {
    sky,
    pieces: [
      ["landmark", palace, "태화전|3단 대리석 기단", V(-0.36, GY + 0.1, 0.2)],
      ["ground", ground, "은행나무|전돌 마당", V(-0.76, GY, 0.1)],
    ],
    particles: [
      { type: "leaf", shape: "ginkgo", count: 110, size: 0.058, fall: 0.1, colors: ["#f2bd1c", "#f8cf3c", "#e8a818", "#f6d868"], fade: [0.3, 0.8], dimColors: ["#d89a1c", "#c98c1a", "#e6b83c"] },
      { type: "points", count: 90, size: 0.07, star: true, additive: true, colors: ["#ffd76a", "#fff1b8"], fall: 0.06, hover: 0.15 },
    ],
    plate: { text: "故宫", style: "gold", trim: 0xc9a24e, ring: 0xb98a4a },
  };
}

function operaShell(R, width, tileMat, mouthMat, ribMat) {
  const g = new THREE.Group();
  g.add(new THREE.Mesh(new THREE.SphereGeometry(R, 28, 20, -width / 2 - Math.PI / 2, width, 0, Math.PI / 2), tileMat));
  const mer = (phi, th) => V(-R * Math.cos(phi) * Math.sin(th) * 0.55, R * Math.cos(th) * 0.92, R * Math.sin(phi) * Math.sin(th) * 0.55);
  const p1 = -width / 2 - Math.PI / 2;
  const p2 = width / 2 - Math.PI / 2;
  const pos = [];
  const uv = [];
  const n = 16;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * (Math.PI / 2);
    const b = ((i + 1) / n) * (Math.PI / 2);
    const va = 1 - i / n;
    const vb = 1 - (i + 1) / n;
    pos.push(...mer(p1, a).toArray(), ...mer(p1, b).toArray(), ...mer(p2, a).toArray(), ...mer(p2, a).toArray(), ...mer(p1, b).toArray(), ...mer(p2, b).toArray());
    uv.push(0, va, 0, vb, 1, va, 1, va, 0, vb, 1, vb);
  }
  const mg = new THREE.BufferGeometry();
  mg.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  mg.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  mg.computeVertexNormals();
  g.add(new THREE.Mesh(mg, mouthMat));
  if (ribMat) {
    const edge = (phi, k = 1) => new THREE.CatmullRomCurve3(Array.from({ length: 17 }, (_, i) => {
      const t = (i / 16) * (Math.PI / 2);
      return V(-R * k * Math.cos(phi) * Math.sin(t), R * k * Math.cos(t), R * k * Math.sin(phi) * Math.sin(t));
    }));
    for (const ph of [p1, p2]) g.add(new THREE.Mesh(new THREE.TubeGeometry(edge(ph), 32, R * 0.035, 6, false), ribMat));
    g.add(new THREE.Mesh(new THREE.TubeGeometry(edge(-Math.PI / 2, 1.004), 32, R * 0.018, 5, false), ribMat));
  }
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
    const edge = h * 0.8;
    c.fillStyle = "#c2b6a2";
    c.fillRect(0, edge, w, h - edge);
    c.strokeStyle = "rgba(90,80,64,0.35)";
    c.lineWidth = 2;
    for (let y = edge; y < h; y += 22) {
      c.beginPath();
      c.moveTo(0, y);
      c.lineTo(w, y);
      c.stroke();
      for (let x = ((y - edge) / 22) % 2 ? 0 : 22; x < w; x += 44) {
        c.beginPath();
        c.moveTo(x, y);
        c.lineTo(x, y + 22);
        c.stroke();
      }
    }
    noise(c, w, h - edge, 900, ["rgba(0,0,0,0.05)", "rgba(255,255,255,0.12)"], 3);
    c.fillStyle = "#8f8270";
    c.fillRect(0, edge - 10, w, 12);
    c.strokeStyle = "rgba(255,255,255,0.75)";
    c.lineWidth = 5;
    c.beginPath();
    c.moveTo(0, edge - 13);
    for (let x = 0; x <= w; x += 16) c.lineTo(x, edge - 13 + Math.sin(x * 0.05) * 2);
    c.stroke();
  });
  const disc = terrain(waterTex, ["#a99d8a", "#5f574b"]);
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
  const sails = [0xffffff, 0xe8463a, 0xffffff, 0x2f6fd0, 0xf2c94c];
  [
    [-0.5, 0.2, 0.3],
    [-0.34, 0.42, -0.5],
    [0.58, -0.05, 1.1],
    [-0.62, -0.12, 2.2],
    [0.3, 0.52, -0.2],
  ].forEach(([x, z, r], i) => {
    const b = boat(x, z, r);
    b.scale.setScalar(1.35);
    b.children[1].material = std(sails[i], { side: THREE.DoubleSide });
    ground.add(b);
  });
  ground.add(litter(60, 0.2, DISC_R - 0.06, ["#ffffff"], 0.012, () => 0.001, (x, z) => z < 0.5));
  const ferry = new THREE.Group();
  ferry.add(mesh(new THREE.BoxGeometry(0.12, 0.016, 0.04), std(0x2f6b3c), 0, 0.008, 0), mesh(new THREE.BoxGeometry(0.1, 0.016, 0.034), std(0xf0e4c0), 0, 0.024, 0), mesh(new THREE.BoxGeometry(0.06, 0.012, 0.028), std(0xe7c25a), 0, 0.038, 0));
  for (let i = 0; i < 5; i++) ferry.add(mesh(new THREE.BoxGeometry(0.012, 0.008, 0.002), std(0x24323e), -0.04 + i * 0.02, 0.026, 0.0172));
  ferry.add(mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.02, 8), std(0x2f6b3c), 0.02, 0.054, 0));
  ferry.position.set(0.48, GY, 0.28);
  ferry.rotation.y = -0.4;
  ferry.scale.setScalar(1.3);
  ground.add(shade(ferry));
  const opera = new THREE.Group();
  const PD = 0.045;
  const granite2 = ctex(256, 256, (c, w, h) => {
    c.fillStyle = "#b48a6c";
    c.fillRect(0, 0, w, h);
    noise(c, w, h, 2500, ["rgba(70,40,30,0.12)", "rgba(255,235,220,0.14)", "rgba(40,30,30,0.1)"], 2);
    c.strokeStyle = "rgba(70,45,30,0.45)";
    c.lineWidth = 2;
    for (let y = 0; y < h; y += 32) {
      c.beginPath();
      c.moveTo(0, y);
      c.lineTo(w, y);
      c.stroke();
      for (let x = (y / 32) % 2 ? 0 : 32; x < w; x += 64) {
        c.beginPath();
        c.moveTo(x, y);
        c.lineTo(x, y + 32);
        c.stroke();
      }
    }
  }, { repeat: true });
  granite2.repeat.set(3, 1);
  const sMat = std(0xffffff, { map: granite2, roughness: 0.75 });
  opera.add(mesh(new THREE.BoxGeometry(0.66, 0.06 + PD, 0.38), sMat, 0, (0.06 - PD) / 2, 0));
  const stepMat = std(0xc49a78, { roughness: 0.7 });
  const NS = 8;
  const rise = (0.06 + PD) / NS;
  const tread = 0.02;
  const stepX0 = -0.31, stepX1 = 0.25;
  for (let k = 0; k < NS; k++) opera.add(mesh(new THREE.BoxGeometry(stepX1 - stepX0, rise * (k + 1), tread), k % 2 ? stepMat : sMat, (stepX0 + stepX1) / 2, -PD + (rise * (k + 1)) / 2, 0.19 + (NS - 1 - k) * tread + tread / 2));
  opera.add(mesh(new THREE.BoxGeometry(0.668, 0.008, 0.388), std(0x8a6048, { roughness: 0.6 }), 0, 0.062, 0));
  for (const sx of [stepX0 - 0.006, stepX1 + 0.006]) opera.add(mesh(new THREE.BoxGeometry(0.012, 0.075 + PD, NS * tread), sMat, sx, (0.075 - PD) / 2, 0.19 + (NS * tread) / 2));
  const tiles = ctex(512, 512, (c, w, h) => {
    c.fillStyle = "#f6f3ec";
    c.fillRect(0, 0, w, h);
    const lane = 32;
    for (let x = 0; x < w; x += lane) {
      c.fillStyle = (x / lane) % 2 ? "#ece5d6" : "#f8f6f0";
      c.fillRect(x, 0, lane, h);
      c.strokeStyle = "rgba(150,138,115,0.45)";
      c.lineWidth = 1.5;
      for (let y = -lane; y < h; y += 12) {
        c.beginPath();
        c.moveTo(x, y);
        c.lineTo(x + lane / 2, y + 8);
        c.lineTo(x + lane, y);
        c.stroke();
      }
      c.strokeStyle = "rgba(120,108,88,0.55)";
      c.lineWidth = 2;
      c.beginPath();
      c.moveTo(x, 0);
      c.lineTo(x, h);
      c.stroke();
    }
    noise(c, w, h, 1200, ["rgba(0,0,0,0.035)", "rgba(255,255,255,0.25)"], 2);
  }, { repeat: true });
  tiles.repeat.set(2, 1);
  const tileMat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, map: tiles, roughness: 0.3, clearcoat: 0.7, clearcoatRoughness: 0.2, side: THREE.DoubleSide });
  const glassTex = ctex(256, 256, (c, w, h) => {
    const gr = c.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0, "#8a5a32");
    gr.addColorStop(1, "#c88a44");
    c.fillStyle = gr;
    c.fillRect(0, 0, w, h);
    for (let i = 0; i < 40; i++) {
      c.fillStyle = `rgba(255,${200 + rnd() * 40},130,${0.2 + rnd() * 0.4})`;
      c.fillRect(rnd() * w, h * (0.4 + rnd() * 0.6), 6 + rnd() * 10, 4);
    }
    c.strokeStyle = "#3a2616";
    c.lineWidth = 3;
    for (let x = 0; x <= w; x += 16) {
      c.beginPath();
      c.moveTo(x, 0);
      c.lineTo(x, h);
      c.stroke();
    }
    c.lineWidth = 2;
    for (let y = 0; y <= h; y += 22) {
      c.beginPath();
      c.moveTo(0, y);
      c.lineTo(w, y);
      c.stroke();
    }
  });
  const mouthMat = new THREE.MeshStandardMaterial({ map: glassTex, emissiveMap: glassTex, emissive: 0xffffff, emissiveIntensity: 0.35, roughness: 0.2, metalness: 0.35, side: THREE.DoubleSide });
  const ribMat = new THREE.MeshPhysicalMaterial({ color: 0xe9e3d6, roughness: 0.4, clearcoat: 0.4 });
  for (const hall of [
    { z: -0.07, shells: [0.2, 0.17, 0.14, 0.1] },
    { z: 0.08, shells: [0.16, 0.135, 0.11, 0.08] },
  ]) {
    hall.shells.forEach((R, i) => {
      const s = operaShell(R, 0.95, tileMat, mouthMat, ribMat);
      s.position.set(-0.2 + i * 0.1, 0.06, hall.z);
      s.rotation.y = Math.PI + 0.15;
      s.scale.set(1, 1.4, 0.85);
      opera.add(s);
    });
    const back = operaShell(hall.shells[0] * 0.55, 0.95, tileMat, mouthMat, ribMat);
    back.position.set(0.24, 0.06, hall.z);
    back.rotation.y = 0.15;
    back.scale.set(1, 1.25, 0.85);
    opera.add(back);
  }
  const bennelong = new THREE.Group();
  [0.075, 0.055].forEach((R, i) => {
    const sh = operaShell(R, 0.95, tileMat, mouthMat, ribMat);
    sh.position.set(i * 0.045, 0, 0);
    sh.rotation.y = Math.PI + 0.15;
    sh.scale.set(1, 1.4, 0.85);
    bennelong.add(sh);
  });
  bennelong.position.set(-0.27, 0.062, 0.115);
  opera.add(bennelong);
  const iron = std(0x2a2c30, { metalness: 0.5, roughness: 0.4 });
  const railPts = [V(-0.33, 0, 0.19), V(0.33, 0, 0.19), V(0.33, 0, -0.19), V(-0.33, 0, -0.19)];
  const posts = [];
  for (let e = 0; e < 4; e++) {
    const a = railPts[e];
    const b = railPts[(e + 1) % 4];
    if (e === 0) {
      opera.add(seg(V(-0.33, 0.077, 0.19), V(-0.31, 0.077, 0.19), 0.0012, iron), seg(V(0.25, 0.077, 0.19), V(0.33, 0.077, 0.19), 0.0012, iron));
    } else opera.add(seg(a.clone().setY(0.077), b.clone().setY(0.077), 0.0012, iron));
    const len = a.distanceTo(b);
    for (let i = 0; i <= Math.floor(len / 0.025); i++) {
      const p = a.clone().lerp(b, (i * 0.025) / len);
      if (e === 0 && p.x > -0.31 && p.x < 0.25) continue;
      posts.push(p);
    }
  }
  const postInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.001, 0.001, 0.015, 4), iron, posts.length);
  const pm = new THREE.Object3D();
  posts.forEach((p, i) => {
    pm.position.set(p.x, 0.0695, p.z);
    pm.updateMatrix();
    postInst.setMatrixAt(i, pm.matrix);
  });
  opera.add(postInst);
  for (const [x, z] of [[-0.31, 0.17], [0.31, 0.17], [0.31, -0.17], [-0.31, -0.17], [0.12, 0.17]]) {
    const lp = lampPost(x, z, 0.04);
    lp.position.y = 0.062;
    lp.scale.setScalar(0.6);
    opera.add(lp);
  }
  [[-0.2, 0.3, "up"], [0.05, 0.27, "cam"], [0.1, 0.16, ""], [-0.02, 0.15, ""], [0.25, 0.08, "up"], [-0.15, 0.22, ""]].forEach(([x, z, pose], i) => {
    const f = figure(pose);
    f.scale.setScalar(0.28);
    const onStep = z > 0.19 ? -PD + (NS - Math.max(0, Math.min(NS - 1, Math.floor((z - 0.19) / tread)))) * rise : 0.066;
    f.position.set(x, onStep, z);
    f.rotation.y = Math.PI + (i - 2) * 0.4;
    opera.add(f);
  });
  shade(opera);
  opera.position.set(-0.08, GY + PD * 1.25, 0.14);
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
  const granite = ctex(64, 256, (c, w, h) => {
    c.fillStyle = "#cdb48a";
    c.fillRect(0, 0, w, h);
    c.strokeStyle = "rgba(90,70,40,0.35)";
    c.lineWidth = 2;
    for (let y = 0; y < h; y += 16) {
      c.beginPath();
      c.moveTo(0, y);
      c.lineTo(w, y);
      c.stroke();
      const off = (y / 16) % 2 ? 0 : w / 2;
      c.beginPath();
      c.moveTo(off, y);
      c.lineTo(off, y + 16);
      c.stroke();
    }
    noise(c, w, h, 300, ["rgba(0,0,0,0.08)", "rgba(255,255,255,0.12)"], 2);
  });
  const gMat = std(0xffffff, { map: granite, roughness: 0.85 });
  for (const sx of [-1, 1]) {
    const px = sx * (span + 0.05);
    for (const pz of [-0.07, 0.07]) {
      bridge.add(mesh(new THREE.BoxGeometry(0.06, 0.27, 0.045), gMat, px, 0.135, pz));
      bridge.add(mesh(new THREE.BoxGeometry(0.066, 0.012, 0.051), stone, px, 0.2, pz));
      bridge.add(mesh(new THREE.BoxGeometry(0.05, 0.03, 0.036), gMat, px, 0.285, pz));
      bridge.add(mesh(new THREE.BoxGeometry(0.054, 0.006, 0.04), stone, px, 0.303, pz));
      for (const dx of [-0.031, 0.031]) bridge.add(mesh(new THREE.BoxGeometry(0.002, 0.012, 0.02), std(0x3a3226), px + dx, 0.25, pz));
    }
    bridge.add(mesh(new THREE.BoxGeometry(0.05, 0.03, 0.1), gMat, px, 0.06, 0));
    for (let k = 1; k <= 2; k++) bridge.add(mesh(new THREE.BoxGeometry(0.03, deckY, 0.06), gMat, sx * (span + 0.05 + k * 0.06), deckY / 2, 0));
  }
  bridge.add(mesh(new THREE.BoxGeometry(1.5, 0.006, 0.095), std(0x3a3d44, { roughness: 0.8 }), 0, deckY + 0.01, 0));
  const pole = std(0x666666);
  bridge.add(mesh(new THREE.CylinderGeometry(0.0018, 0.0018, 0.07, 4), pole, 0, archTop + 0.035, 0));
  const flagTex = ctex(96, 48, (c, w, h) => {
    c.fillStyle = "#1d3f8a";
    c.fillRect(0, 0, w, h);
    c.fillStyle = "#ffffff";
    c.fillRect(0, h * 0.2, w * 0.5, h * 0.1);
    c.fillRect(w * 0.2, 0, w * 0.1, h * 0.5);
    c.fillStyle = "#d2232a";
    c.fillRect(0, h * 0.225, w * 0.5, h * 0.05);
    c.fillRect(w * 0.225, 0, w * 0.05, h * 0.5);
    c.fillStyle = "#ffffff";
    for (const [x, y, r] of [[0.25, 0.75, 5], [0.75, 0.2, 3], [0.65, 0.5, 3], [0.85, 0.45, 3], [0.75, 0.8, 3]]) {
      c.beginPath();
      c.arc(x * w, y * h, r, 0, TAU);
      c.fill();
    }
  });
  bridge.add(mesh(new THREE.PlaneGeometry(0.044, 0.024), std(0xffffff, { map: flagTex, side: THREE.DoubleSide }), 0.022, archTop + 0.058, 0));
  bridge.add(mesh(new THREE.CylinderGeometry(0.0018, 0.0018, 0.05, 4), pole, 0, archTop + 0.025, 0));
  shade(bridge);
  bridge.position.set(0, GY, -0.42);
  bridge.rotation.y = 0.3;
  return {
    sky,
    pieces: [
      ["bridge", bridge, "하버 브리지", V(-0.45, GY + 0.2, -0.42)],
      ["landmark", opera, "시드니 오페라하우스", V(0.1, GY + 0.14, 0.12)],
      ["ground", ground, "시드니 하버·페리|베넬롱 포인트 방파제", V(0.72, GY, 0.25)],
    ],
    face: -0.55,
    particles: [{ type: "bubble", count: 80, size: 0.03, rise: 0.05, clear: 0.28, edge: 0.12 }],
    plate: { text: "Sydney Opera House", style: "silver", trim: 0xb8bcc6, ring: 0xc4c8d0 },
  };
}


function lampPost(x, z, hh = 0.14) {
  const l = new THREE.Group();
  const iron = std(0x1e1e22, { metalness: 0.5, roughness: 0.4 });
  const glow = new THREE.MeshStandardMaterial({ color: 0xffe2a0, emissive: 0xffc060, emissiveIntensity: 1.6 });
  l.add(mesh(new THREE.CylinderGeometry(0.004, 0.006, hh, 8), iron, 0, hh / 2, 0));
  l.add(mesh(new THREE.BoxGeometry(0.022, 0.026, 0.022), iron, 0, hh + 0.012, 0));
  l.add(mesh(new THREE.BoxGeometry(0.016, 0.02, 0.024), glow, 0, hh + 0.012, 0));
  l.add(mesh(new THREE.BoxGeometry(0.024, 0.02, 0.016), glow, 0, hh + 0.012, 0));
  l.add(mesh(new THREE.ConeGeometry(0.018, 0.014, 4), iron, 0, hh + 0.032, 0));
  l.position.set(x, GY, z);
  return shade(l);
}

function logCabin({ w, h, d, rh, wins = 2, door = false, chimney = false }) {
  const g = new THREE.Group();
  const logs = ctex(256, 256, (c, cw, ch) => {
    for (let y = 0; y < ch; y += 32) {
      const gr = c.createLinearGradient(0, y, 0, y + 32);
      gr.addColorStop(0, "#4a2c18");
      gr.addColorStop(0.35, "#8a5a34");
      gr.addColorStop(0.7, "#6e4426");
      gr.addColorStop(1, "#3a2212");
      c.fillStyle = gr;
      c.fillRect(0, y, cw, 32);
    }
    noise(c, cw, ch, 500, ["rgba(0,0,0,0.12)", "rgba(255,220,180,0.08)"], 3);
    c.strokeStyle = "rgba(30,16,8,0.25)";
    c.lineWidth = 1;
    for (let i = 0; i < 60; i++) {
      const y = rnd() * ch;
      c.beginPath();
      c.moveTo(rnd() * cw, y);
      c.lineTo(rnd() * cw, y + (rnd() - 0.5) * 3);
      c.stroke();
    }
  }, { repeat: true });
  logs.repeat.set(Math.max(1, Math.round(w / 0.08)), Math.max(1, Math.round(h / 0.022)));
  const logMat = std(0xffffff, { map: logs, bumpMap: logs, bumpScale: 3, roughness: 0.9 });
  g.add(mesh(new THREE.BoxGeometry(w, h, d), logMat, 0, h / 2, 0));
  const shadowBand = std(0x140c08, { roughness: 1 });
  for (const sz of [-1, 1]) g.add(mesh(new THREE.BoxGeometry(w + 0.002, 0.012, 0.002), shadowBand, 0, h - 0.006, sz * (d / 2 + 0.001)));
  const tri = new THREE.Shape();
  tri.moveTo(-d / 2, 0);
  tri.lineTo(d / 2, 0);
  tri.lineTo(0, rh);
  tri.closePath();
  const gable = new THREE.ExtrudeGeometry(tri, { depth: w, bevelEnabled: false });
  gable.rotateY(Math.PI / 2);
  gable.translate(-w / 2, h, 0);
  g.add(new THREE.Mesh(gable, logMat));
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) g.add(mesh(new THREE.CylinderGeometry(0.008, 0.008, h, 8), std(0x4a2c18), (sx * w) / 2, h / 2, (sz * d) / 2));
  const snow = std(0xf7f9fc, { roughness: 0.9 });
  const D = d / 2 + 0.03;
  const L = Math.hypot(D, rh);
  const a = Math.atan2(rh, D);
  for (const sz of [-1, 1]) {
    const slab = mesh(new THREE.BoxGeometry(w + 0.05, 0.026, L + 0.004), snow, 0, h + rh / 2 - 0.012 * Math.cos(a), (sz * D) / 2);
    slab.rotation.x = sz * a;
    g.add(slab);
    const eave = mesh(new THREE.CylinderGeometry(0.016, 0.016, w + 0.05, 10), snow, 0, h - 0.012, sz * (D - 0.004));
    eave.rotation.z = Math.PI / 2;
    eave.scale.set(1, 1, 0.7);
    g.add(eave);
  }
  const glow = new THREE.MeshStandardMaterial({ color: 0xffd27a, emissive: 0xffb43a, emissiveIntensity: 1.4, roughness: 0.4 });
  const frame = std(0x2a1a10);
  const ww = 0.032;
  const wh = 0.036;
  const span = door ? w * 0.36 : w * 0.3;
  for (let i = 0; i < wins; i++) {
    const t = wins === 1 ? 0 : i / (wins - 1) - 0.5;
    let x = t * 2 * span;
    if (door && Math.abs(x) < 0.05) x += Math.sign(x || 1) * 0.06;
    g.add(mesh(new THREE.BoxGeometry(ww + 0.01, wh + 0.01, 0.006), frame, x, h * 0.52, d / 2 + 0.002));
    g.add(mesh(new THREE.BoxGeometry(ww, wh, 0.006), glow, x, h * 0.52, d / 2 + 0.004));
    g.add(mesh(new THREE.BoxGeometry(0.003, wh, 0.008), frame, x, h * 0.52, d / 2 + 0.005));
    g.add(mesh(new THREE.BoxGeometry(ww + 0.016, 0.006, 0.016), snow, x, h * 0.52 - wh / 2 - 0.006, d / 2 + 0.008));
  }
  for (const sx of [-1, 1]) {
    g.add(mesh(new THREE.BoxGeometry(0.006, wh, ww), glow, sx * (w / 2 + 0.003), h * 0.52, 0));
  }
  if (door) {
    g.add(mesh(new THREE.BoxGeometry(0.05, 0.085, 0.008), std(0xa3161c, { roughness: 0.5 }), 0, 0.0425, d / 2 + 0.004));
    g.add(mesh(new THREE.SphereGeometry(0.004, 8, 6), metal(0xd8b45a), 0.016, 0.042, d / 2 + 0.01));
  }
  if (chimney) {
    const ch = new THREE.Group();
    ch.add(mesh(new THREE.BoxGeometry(0.04, 0.09, 0.04), std(0x6e6a66, { roughness: 0.95 }), 0, 0.045, 0));
    ch.add(mesh(new THREE.BoxGeometry(0.05, 0.016, 0.05), snow, 0, 0.096, 0));
    ch.position.set(w * 0.3, h + rh * 0.45, -d * 0.18);
    g.add(ch);
  }
  return shade(g);
}

const snowLift = (x, z) => {
  const r = Math.hypot(x, z);
  const t = Math.min(1, Math.max(0, (r - 0.5) / 0.32));
  return 0.032 * t * t * (3 - 2 * t) * (0.65 + 0.35 * Math.sin(Math.atan2(z, x) * 3 + 1));
};

function buildFinland() {
  seed = 77;
  const sky = skyPanel(
    skyTex((c, w, h) => {
      const gr = c.createLinearGradient(0, 0, 0, h);
      gr.addColorStop(0, "#0a1230");
      gr.addColorStop(0.5, "#1d2a5c");
      gr.addColorStop(0.82, "#3f4f88");
      gr.addColorStop(1, "#6a7cb0");
      c.fillStyle = gr;
      c.fillRect(0, 0, w, h);
      for (let i = 0; i < 420; i++) {
        c.fillStyle = `rgba(255,255,255,${0.3 + rnd() * 0.7})`;
        const r = rnd() < 0.08 ? 2.4 : 1.2;
        c.beginPath();
        c.arc(rnd() * w, rnd() * h * 0.78, r, 0, TAU);
        c.fill();
      }
      const band = (y0, amp, top, bottom, alpha) =>
        blurred(c, 10, (c) => {
          for (let x = -20; x < w + 20; x += 4) {
            const y = y0 + Math.sin(x * 0.004) * amp + Math.sin(x * 0.011 + 2) * amp * 0.4;
            const len = 110 + 90 * (0.5 + 0.5 * Math.sin(x * 0.023 + y0)) + rnd() * 40;
            const lg = c.createLinearGradient(0, y - len, 0, y + 24);
            lg.addColorStop(0, "rgba(0,0,0,0)");
            lg.addColorStop(0.55, top);
            lg.addColorStop(0.9, bottom);
            lg.addColorStop(1, "rgba(0,0,0,0)");
            c.fillStyle = lg;
            c.globalAlpha = alpha * (0.55 + 0.45 * Math.sin(x * 0.017 + y0 * 0.01) ** 2);
            c.fillRect(x, y - len, 6, len + 24);
          }
        });
      band(h * 0.36, 60, "rgba(160,120,240,0.8)", "rgba(110,210,190,0.8)", 0.7);
      band(h * 0.5, 80, "rgba(90,210,170,0.85)", "rgba(130,250,200,1)", 0.85);
      band(h * 0.62, 40, "rgba(70,180,160,0.7)", "rgba(110,230,185,0.8)", 0.55);
      const firs = (base, hMin, hMax, color) => {
        c.fillStyle = color;
        for (let x = -20; x < w + 20; x += 14 + rnd() * 16) {
          const th = hMin + rnd() * (hMax - hMin);
          c.beginPath();
          c.moveTo(x - th * 0.26, base);
          for (let k = 0; k < 4; k++) {
            const yk = base - th * (k / 4);
            const wk = th * 0.26 * (1 - k / 4);
            c.lineTo(x - wk * 0.6, yk - th * 0.12);
            c.lineTo(x - wk * 0.95, yk - th * 0.1);
          }
          c.lineTo(x, base - th);
          for (let k = 3; k >= 0; k--) {
            const yk = base - th * (k / 4);
            const wk = th * 0.26 * (1 - k / 4);
            c.lineTo(x + wk * 0.95, yk - th * 0.1);
            c.lineTo(x + wk * 0.6, yk - th * 0.12);
          }
          c.lineTo(x + th * 0.26, base);
          c.fill();
        }
        c.fillRect(0, base, w, h - base);
      };
      firs(h * 0.9, 30, 60, "#26365a");
      const mist = c.createLinearGradient(0, h * 0.78, 0, h);
      mist.addColorStop(0, "rgba(30,44,80,0)");
      mist.addColorStop(1, "rgba(40,56,96,0.85)");
      c.fillStyle = mist;
      c.fillRect(0, h * 0.78, w, h * 0.22);
      firs(h * 0.95, 40, 80, "#16223a");
      const mist2 = c.createLinearGradient(0, h * 0.86, 0, h);
      mist2.addColorStop(0, "rgba(20,30,58,0)");
      mist2.addColorStop(1, "rgba(28,40,72,0.7)");
      c.fillStyle = mist2;
      c.fillRect(0, h * 0.86, w, h * 0.14);
    }),
    0x2a3560,
  );
  const ground = new THREE.Group();
  ground.add(
    terrain(
      ctex(1024, 1024, (c, w, h) => {
        c.fillStyle = "#e9eef6";
        c.fillRect(0, 0, w, h);
        const blue = c.createRadialGradient(w / 2, h / 2, w * 0.15, w / 2, h / 2, w * 0.5);
        blue.addColorStop(0, "rgba(150,170,210,0)");
        blue.addColorStop(1, "rgba(130,152,200,0.45)");
        c.fillStyle = blue;
        c.fillRect(0, 0, w, h);
        for (const [gx, gy, gr] of [
          [0.51, 0.36, 0.22],
          [0.27, 0.43, 0.13],
          [0.75, 0.38, 0.15],
        ]) {
          const glow = c.createRadialGradient(w * gx, h * gy, 0, w * gx, h * gy, w * gr);
          glow.addColorStop(0, "rgba(255,190,120,0.5)");
          glow.addColorStop(1, "rgba(255,190,120,0)");
          c.fillStyle = glow;
          c.fillRect(0, 0, w, h);
        }
        noise(c, w, h, 4000, ["rgba(150,170,210,0.25)", "rgba(255,255,255,0.6)"], 6);
        c.lineCap = "round";
        const path = () => {
          c.beginPath();
          c.moveTo(w * 0.47, h * 1.02);
          c.bezierCurveTo(w * 0.62, h * 0.82, w * 0.36, h * 0.72, w * 0.5, h * 0.6);
        };
        c.strokeStyle = "#c9d4e4";
        c.lineWidth = 92;
        path();
        c.stroke();
        c.strokeStyle = "#e4eaf3";
        c.lineWidth = 70;
        path();
        c.stroke();
        c.strokeStyle = "rgba(150,165,190,0.35)";
        c.lineWidth = 3;
        for (const o of [-14, 14]) {
          c.save();
          c.translate(o, 0);
          path();
          c.stroke();
          c.restore();
        }
      }),
      ["#e6ecf4", "#aab6c8"],
      0.11,
      snowLift,
    ),
  );
  const village = new THREE.Group();
  const hall = logCabin({ w: 0.36, h: 0.13, d: 0.22, rh: 0.1, wins: 4, door: true, chimney: true });
  hall.position.set(0.02, 0, -0.16);
  const porch = logCabin({ w: 0.1, h: 0.1, d: 0.1, rh: 0.07, wins: 0, door: true });
  porch.rotation.y = Math.PI / 2;
  porch.position.set(0.02, 0, -0.02);
  const tower = new THREE.Group();
  tower.add(logCabin({ w: 0.07, h: 0.08, d: 0.07, rh: 0.06, wins: 1 }));
  const pole = mesh(new THREE.CylinderGeometry(0.0025, 0.0025, 0.09, 6), std(0x3a2a20), 0, 0.185, 0);
  const flag = mesh(new THREE.PlaneGeometry(0.045, 0.028), std(0xc8202a, { side: THREE.DoubleSide, roughness: 0.6 }), 0.024, 0.215, 0);
  tower.add(pole, flag);
  tower.position.set(0.02, 0.2, -0.16);
  const post = logCabin({ w: 0.2, h: 0.11, d: 0.15, rh: 0.08, wins: 2, door: true, chimney: true });
  post.position.set(-0.4, 0, -0.08);
  post.rotation.y = 0.45;
  const sign = ctex(256, 96, (c, cw, ch) => {
    c.fillStyle = "#a3161c";
    c.fillRect(0, 0, cw, ch);
    c.strokeStyle = "#f3d9a0";
    c.lineWidth = 6;
    c.strokeRect(6, 6, cw - 12, ch - 12);
    c.fillStyle = "#fff3e0";
    c.font = "800 58px Pretendard,Arial,sans-serif";
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillText("POST", cw / 2, ch / 2 + 3);
  });
  const signM = mesh(new THREE.BoxGeometry(0.075, 0.028, 0.004), [std(0xa3161c), std(0xa3161c), std(0xa3161c), std(0xa3161c), std(0xffffff, { map: sign }), std(0xa3161c)], 0, 0.132, 0.083);
  post.add(signM);
  const long = logCabin({ w: 0.3, h: 0.1, d: 0.15, rh: 0.075, wins: 4, chimney: true });
  long.position.set(0.4, 0, -0.2);
  long.rotation.y = -0.4;
  village.add(hall, porch, tower, post, long);
  village.add(
    contactAO(0.02, -0.16, 0.26, { opacity: 0.6, sx: 1, sz: 0.65, y: 0.003 }),
    contactAO(0.02, -0.02, 0.08, { opacity: 0.5, y: 0.003 }),
    contactAO(-0.4, -0.08, 0.15, { opacity: 0.6, sx: 1, sz: 0.8, y: 0.003 }),
    contactAO(0.4, -0.2, 0.2, { opacity: 0.6, sx: 1, sz: 0.6, y: 0.003 }),
  );
  village.position.set(0, GY, 0.05);
  village.scale.setScalar(1.3);
  const pineTiers = [];
  const snowTiers = [];
  const dm = new THREE.Object3D();
  const aoList = [];
  const addPine = (x, z, hh) => {
    const r = hh * 0.36;
    const y0 = GY + snowLift(x, z);
    const tiers = 4 + (rnd() < 0.4 ? 1 : 0);
    let y = y0 + hh * (0.08 + rnd() * 0.06);
    aoList.push([x, z, r * 0.8, y0]);
    for (let i = 0; i < tiers; i++) {
      const f = i / tiers;
      const tr = r * (1 - f * 0.78) * (0.86 + rnd() * 0.28);
      const th = hh * (0.3 + rnd() * 0.1) * (4 / tiers);
      const ox = (rnd() - 0.5) * r * 0.12;
      const oz = (rnd() - 0.5) * r * 0.12;
      dm.position.set(x + ox, y + th / 2, z + oz);
      dm.rotation.set((rnd() - 0.5) * 0.12, rnd() * TAU, (rnd() - 0.5) * 0.12);
      dm.scale.set(tr, th, tr);
      dm.updateMatrix();
      pineTiers.push(dm.matrix.clone());
      dm.position.set(x + ox, y + th * 0.62, z + oz);
      dm.scale.set(tr * (0.7 + rnd() * 0.15), th * 0.55, tr * (0.7 + rnd() * 0.15));
      dm.updateMatrix();
      snowTiers.push(dm.matrix.clone());
      y += hh * (0.17 + rnd() * 0.06) * (4 / tiers);
    }
  };
  for (let i = 0; i < 26; i++) {
    const a = Math.PI * (1.05 + (i / 25) * 0.9) + (rnd() - 0.5) * 0.08;
    const r = 0.6 + rnd() * 0.14;
    addPine(Math.cos(a) * r, Math.sin(a) * r, 0.16 + rnd() * 0.1);
  }
  for (const [x, z, hh] of [
    [-0.62, 0.2, 0.2],
    [-0.55, 0.36, 0.15],
    [0.7, -0.06, 0.18],
    [-0.12, 0.62, 0.13],
    [-0.68, 0.02, 0.22],
  ])
    addPine(x, z, hh);
  const cone = new THREE.ConeGeometry(1, 1, 9);
  const pines = new THREE.InstancedMesh(cone, std(0x1d3f34, { roughness: 0.9, flatShading: true }), pineTiers.length);
  const caps = new THREE.InstancedMesh(cone, std(0xf4f7fb, { roughness: 0.9, flatShading: true }), snowTiers.length);
  pineTiers.forEach((m, i) => pines.setMatrixAt(i, m));
  snowTiers.forEach((m, i) => caps.setMatrixAt(i, m));
  ground.add(shade(pines), shade(caps));
  for (const [x, z, r, y] of aoList) ground.add(contactAO(x, z, r, { opacity: 0.45, y: y + 0.003 }));
  const xmas = new THREE.Group();
  for (let i = 0; i < 4; i++) xmas.add(mesh(new THREE.ConeGeometry(0.075 * (1 - i * 0.2), 0.08, 12), std(0x2f6e3f, { roughness: 0.8 }), 0, 0.05 + i * 0.045, 0));
  xmas.add(mesh(new THREE.CylinderGeometry(0.01, 0.012, 0.03, 8), std(0x5a3a22), 0, 0.012, 0));
  const orn = [0xe0322b, 0xf2c230, 0x3a7bd5, 0xffffff];
  for (let i = 0; i < 22; i++) {
    const t = rnd();
    const y = 0.03 + t * 0.17;
    const rr = 0.07 * (1 - t * 0.85);
    const a = rnd() * TAU;
    const c = pick(orn);
    xmas.add(mesh(new THREE.SphereGeometry(0.0055, 8, 6), new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.5, roughness: 0.3 }), Math.cos(a) * rr, y, Math.sin(a) * rr));
  }
  const star = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const a = Math.PI / 2 + (i / 10) * TAU;
    const r = i % 2 ? 0.008 : 0.02;
    star[i ? "lineTo" : "moveTo"](Math.cos(a) * r, Math.sin(a) * r);
  }
  xmas.add(mesh(new THREE.ExtrudeGeometry(star, { depth: 0.004, bevelEnabled: false }), new THREE.MeshStandardMaterial({ color: 0xffd24a, emissive: 0xffb000, emissiveIntensity: 0.8, metalness: 0.5, roughness: 0.3 }), 0, 0.235, -0.002));
  xmas.position.set(-0.28, GY, 0.3);
  ground.add(shade(xmas), contactAO(-0.28, 0.3, 0.08, { opacity: 0.55 }));
  for (const [x, z] of [
    [-0.1, 0.5],
    [0.14, 0.28],
    [-0.06, 0.1],
  ])
    ground.add(lampPost(x, z));
  const blocks = ctex(512, 256, (c, cw, ch) => {
    c.fillStyle = "#f4f7fb";
    c.fillRect(0, 0, cw, ch);
    c.strokeStyle = "rgba(150,170,200,0.55)";
    c.lineWidth = 3;
    for (let r = 0; r < 8; r++) {
      const y = r * 32;
      c.beginPath();
      c.moveTo(0, y);
      c.lineTo(cw, y);
      c.stroke();
      for (let x = (r % 2) * 32; x < cw; x += 64) {
        c.beginPath();
        c.moveTo(x, y);
        c.lineTo(x, y + 32);
        c.stroke();
      }
    }
  });
  for (const [x, z, r, ry] of [
    [0.58, 0.27, 0.115, -0.45],
    [-0.44, 0.5, 0.1, 0.4],
  ]) {
    const ig = new THREE.Group();
    const wood = std(0x6a4a32, { roughness: 0.8 });
    const frame = std(0x2a2e36, { metalness: 0.6, roughness: 0.35 });
    ig.add(mesh(new THREE.CylinderGeometry(r * 1.04, r * 1.08, r * 0.16, 40), wood, 0, r * 0.08, 0));
    const warm = new THREE.MeshStandardMaterial({ color: 0xffe2b0, emissive: 0xffb860, emissiveIntensity: 1.3 });
    ig.add(mesh(new THREE.CylinderGeometry(r * 0.98, r * 0.98, 0.003, 40), warm, 0, r * 0.165, 0));
    ig.add(mesh(new THREE.BoxGeometry(r * 0.9, r * 0.18, r * 0.6), std(0xf4f1ea, { roughness: 0.7 }), 0, r * 0.26, -r * 0.1));
    ig.add(mesh(new THREE.BoxGeometry(r * 0.9, r * 0.3, r * 0.06), wood, 0, r * 0.32, -r * 0.42));
    const glass = new THREE.MeshStandardMaterial({ color: 0xd8ecff, transparent: true, opacity: 0.32, roughness: 0.05, metalness: 0.2, depthWrite: false, side: THREE.DoubleSide });
    const dome = mesh(new THREE.SphereGeometry(r, 40, 16, 0, TAU, 0, Math.PI / 2), glass, 0, r * 0.16, 0);
    dome.userData.noAO = true;
    ig.add(dome);
    for (let k = 0; k < 10; k++) {
      const a = (k / 10) * TAU;
      const pts = Array.from({ length: 9 }, (_, i) => {
        const t = (i / 8) * (Math.PI / 2);
        return V(Math.cos(a) * Math.cos(t) * r * 1.005, r * 0.16 + Math.sin(t) * r * 1.005, Math.sin(a) * Math.cos(t) * r * 1.005);
      });
      ig.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 16, 0.0016, 4, false), frame));
    }
    for (const t of [0.35, 0.75, 1.15]) ig.add(mesh(new THREE.TorusGeometry(Math.cos(t) * r * 1.005, 0.0016, 4, 40), frame, 0, r * 0.16 + Math.sin(t) * r * 1.005, 0).rotateX(Math.PI / 2));
    const cap = mesh(new THREE.SphereGeometry(r * 1.01, 24, 6, 0, TAU, 0, 0.32), std(0xf6f9fd, { roughness: 0.95 }), 0, r * 0.16, 0);
    ig.add(cap);
    const ves = new THREE.Group();
    ves.add(mesh(new THREE.BoxGeometry(r * 0.6, r * 0.62, r * 0.42), wood, 0, r * 0.31, 0));
    ves.add(mesh(new THREE.BoxGeometry(r * 0.68, r * 0.08, r * 0.5), std(0xf6f9fd, { roughness: 0.95 }), 0, r * 0.66, 0));
    ves.add(mesh(new THREE.BoxGeometry(r * 0.26, r * 0.44, 0.002), std(0x3a2618), 0, r * 0.22, r * 0.212));
    ves.add(mesh(new THREE.SphereGeometry(r * 0.04, 8, 6), warm, r * 0.2, r * 0.5, r * 0.22));
    ves.position.z = r * 0.95;
    ig.add(ves);
    ig.position.set(x, GY, z);
    ig.rotation.y = ry;
    shade(ig);
    dome.castShadow = false;
    ground.add(ig, contactAO(x, z, r * 1.25, { opacity: 0.5 }));
    const halo = contactAO(x, z, r * 1.9, { opacity: 0.32, y: GY + 0.004 });
    halo.material = halo.material.clone();
    halo.material.color.set(0xffb466);
    halo.material.blending = THREE.AdditiveBlending;
    ground.add(halo);
  }
  const fur = std(0x7a5232, { roughness: 0.9 });
  const deer = new THREE.Group();
  const bodyG = new THREE.CapsuleGeometry(0.018, 0.045, 6, 12);
  bodyG.rotateZ(Math.PI / 2);
  deer.add(mesh(bodyG, fur, 0, 0.055, 0));
  for (const [x, z] of [
    [-0.025, -0.01],
    [-0.025, 0.01],
    [0.025, -0.01],
    [0.025, 0.01],
  ])
    deer.add(seg(V(x, 0.05, z), V(x, 0, z), 0.0035, fur));
  deer.add(seg(V(0.035, 0.065, 0), V(0.05, 0.09, 0), 0.007, fur));
  const head = mesh(new THREE.SphereGeometry(0.011, 12, 10), fur, 0.058, 0.094, 0);
  head.scale.set(1.5, 0.9, 0.9);
  deer.add(head);
  deer.add(mesh(new THREE.SphereGeometry(0.0035, 8, 6), new THREE.MeshStandardMaterial({ color: 0xff3030, emissive: 0xff2020, emissiveIntensity: 0.8 }), 0.074, 0.093, 0));
  const ant = std(0xd9c2a0);
  for (const sz of [-1, 1]) {
    const b = V(0.05, 0.103, sz * 0.006);
    const t = V(0.045, 0.135, sz * 0.02);
    deer.add(seg(b, t, 0.0018, ant), seg(V(0.048, 0.118, sz * 0.012), V(0.06, 0.13, sz * 0.016), 0.0015, ant), seg(V(0.046, 0.128, sz * 0.017), V(0.036, 0.142, sz * 0.024), 0.0015, ant));
  }
  const sleigh = new THREE.Group();
  const sred = std(0xb3161c, { roughness: 0.35, metalness: 0.1 });
  sleigh.add(mesh(new THREE.BoxGeometry(0.075, 0.026, 0.045), sred, 0, 0.03, 0));
  sleigh.add(mesh(new THREE.BoxGeometry(0.02, 0.03, 0.045), sred, -0.03, 0.055, 0));
  const goldR = metal(0xd8b45a, 0.3);
  for (const sz of [-1, 1]) {
    const run = new THREE.CatmullRomCurve3([V(-0.045, 0.004, sz * 0.02), V(0.03, 0.004, sz * 0.02), V(0.05, 0.014, sz * 0.02), V(0.045, 0.03, sz * 0.02)]);
    sleigh.add(new THREE.Mesh(new THREE.TubeGeometry(run, 16, 0.0025, 6, false), goldR));
    sleigh.add(seg(V(-0.03, 0.004, sz * 0.02), V(-0.03, 0.02, sz * 0.02), 0.002, goldR), seg(V(0.02, 0.004, sz * 0.02), V(0.02, 0.02, sz * 0.02), 0.002, goldR));
  }
  sleigh.add(mesh(new THREE.BoxGeometry(0.03, 0.02, 0.03), std(0x2e6b3a), 0.012, 0.05, 0));
  sleigh.add(seg(V(0.04, 0.03, 0), V(0.1, 0.055, 0), 0.0012, std(0x3a2a20)));
  const team = new THREE.Group();
  deer.position.set(0.12, 0, 0);
  team.add(sleigh, deer);
  team.position.set(0.36, GY, 0.44);
  team.rotation.y = -0.5;
  team.scale.setScalar(1.4);
  ground.add(shade(team), contactAO(0.4, 0.42, 0.12, { opacity: 0.55, sx: 1.4, sz: 0.7 }));
  const signTex = (text) =>
    ctex(256, 64, (c, cw, ch) => {
      c.fillStyle = "#c9a46a";
      c.fillRect(0, 0, cw, ch);
      noise(c, cw, ch, 300, ["rgba(90,60,20,0.2)"], 3);
      c.fillStyle = "#2a1a0c";
      c.font = "800 30px Pretendard,Arial,sans-serif";
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillText(text, cw / 2, ch / 2 + 2);
    });
  const signpost = new THREE.Group();
  signpost.add(mesh(new THREE.CylinderGeometry(0.005, 0.006, 0.14, 8), std(0x4a2c18), 0, 0.07, 0));
  for (const [txt, y, rot] of [
    ["ARCTIC CIRCLE", 0.12, 0.15],
    ["NAPAPIIRI 66°33′", 0.095, -0.2],
  ]) {
    const wood = std(0xc9a46a);
    const board = mesh(new THREE.BoxGeometry(0.09, 0.02, 0.004), [wood, wood, wood, wood, std(0xffffff, { map: signTex(txt) }), wood], 0.035, y, 0.004);
    const arm = new THREE.Group();
    arm.rotation.y = rot;
    arm.add(board);
    signpost.add(arm);
  }
  signpost.add(mesh(new THREE.BoxGeometry(0.03, 0.008, 0.03), std(0xf4f7fb), 0, 0.142, 0));
  signpost.position.set(0.16, GY, 0.48);
  signpost.rotation.y = -0.3;
  ground.add(shade(signpost), contactAO(0.16, 0.48, 0.03, { opacity: 0.5 }));
  for (let i = 0; i < 14; i++) {
    const a = rnd() * TAU;
    const r = 0.25 + rnd() * 0.5;
    const m = mesh(new THREE.SphereGeometry(0.03 + rnd() * 0.04, 16, 8, 0, TAU, 0, Math.PI / 2), std(0xf4f7fb, { roughness: 0.95 }), Math.cos(a) * r, GY - 0.004, Math.sin(a) * r);
    m.scale.y = 0.35;
    ground.add(shade(m));
  }
  return {
    sky,
    pieces: [
      ["landmark", shade(village), "산타마을 통나무 오두막·유리 이글루", V(0, 0, 0)],
      ["ground", ground, "설원 지면·침엽수", V(0, 0, 0)],
    ],
    particles: [
      ...["flake0", "flake1", "flake2"].map((shape) => ({ type: "leaf", shape, crystal: true, count: 27, size: 0.042, fall: 0.09, colors: ["#ffffff", "#eef5ff", "#dceaff"], fade: [0.3, 0.75] })),
      { type: "points", count: 140, size: 0.07, fall: 0.12, fade: [0.5, 0.55] },
      { type: "points", count: 50, size: 0.08, star: true, additive: true, colors: ["#e8eef8", "#bfe8d8", "#d8d0f0"], fall: 0.06, hover: 0.12, fade: [0.5, 0.5] },
    ],
    plate: { text: "Joulupukin Pajakylä", style: "red", trim: 0xb3262e, ring: 0xa52a2f },
  };
}

function fountainBasin(r, water = 0x7fd8e6) {
  const g = new THREE.Group();
  const stone = std(0xe6dfd0, { roughness: 0.6 });
  const outer = new THREE.LatheGeometry([V(r * 0.9, 0, 0), V(r, 0, 0), V(r, 0.03, 0), V(r * 0.93, 0.03, 0), V(r * 0.93, 0.012, 0)].map((p) => new THREE.Vector2(p.x, p.y)), 48);
  g.add(new THREE.Mesh(outer, stone));
  const w = mesh(new THREE.CircleGeometry(r * 0.93, 40), new THREE.MeshPhysicalMaterial({ color: water, emissive: water, emissiveIntensity: 0.25, roughness: 0.05, metalness: 0, clearcoat: 1 }), 0, 0.022, 0);
  w.rotation.x = -Math.PI / 2;
  g.add(w);
  return shade(g);
}

function jets(g, cx, cz, y, n, R, H, mat) {
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU;
    const pts = [];
    for (let k = 0; k <= 10; k++) {
      const t = k / 10;
      pts.push(V(cx + Math.cos(a) * R * t, y + H * 4 * t * (1 - t), cz + Math.sin(a) * R * t));
    }
    g.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 16, 0.0028, 5, false), mat));
  }
}

const waterJet = () => new THREE.MeshStandardMaterial({ color: 0xdff6ff, emissive: 0x9fdcff, emissiveIntensity: 0.4, transparent: true, opacity: 0.65, roughness: 0.1 });

function flowerBed(n, cx, cz, w, d, colors, ground) {
  const inst = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 8, 6), std(0xffffff, { roughness: 0.6 }), n);
  const stems = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 4), std(0x3f7a3a), n);
  const dm = new THREE.Object3D();
  const col = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const x = cx + (rnd() - 0.5) * w;
    const z = cz + (rnd() - 0.5) * d;
    const hh = 0.02 + rnd() * 0.015;
    dm.position.set(x, GY + hh, z);
    dm.rotation.set(0, 0, 0);
    dm.scale.set(0.007, 0.011, 0.007);
    dm.updateMatrix();
    inst.setMatrixAt(i, dm.matrix);
    inst.setColorAt(i, col.set(pick(colors)));
    dm.position.set(x, GY + hh / 2, z);
    dm.scale.set(0.0015, hh, 0.0015);
    dm.updateMatrix();
    stems.setMatrixAt(i, dm.matrix);
  }
  ground.add(shade(inst), shade(stems));
}

function minaret(h, rings = 3) {
  const g = new THREE.Group();
  const stone = std(0xefe9dc, { roughness: 0.55 });
  const lead = std(0x6f819e, { roughness: 0.35, metalness: 0.35 });
  g.add(mesh(new THREE.CylinderGeometry(0.016, 0.018, 0.05, 12), stone, 0, 0.025, 0));
  g.add(mesh(new THREE.CylinderGeometry(0.0105, 0.0125, h, 14), stone, 0, h / 2, 0));
  for (const t of rings === 3 ? [0.52, 0.7, 0.86] : [0.6, 0.84]) {
    g.add(mesh(new THREE.CylinderGeometry(0.019, 0.013, 0.008, 14), stone, 0, h * t, 0));
    const rail = mesh(new THREE.TorusGeometry(0.018, 0.0016, 4, 18), stone, 0, h * t + 0.008, 0);
    rail.rotation.x = Math.PI / 2;
    g.add(rail);
  }
  g.add(mesh(new THREE.ConeGeometry(0.0125, 0.075, 14), lead, 0, h + 0.0375, 0));
  g.add(mesh(new THREE.CylinderGeometry(0.0012, 0.0012, 0.025, 6), metal(0xe0b44e), 0, h + 0.085, 0));
  return shade(g);
}

function domeOn(g, x, y, z, r, mats, drum = 0.25) {
  const dh = r * drum;
  if (dh > 0) g.add(mesh(new THREE.CylinderGeometry(r * 1.02, r * 1.05, dh, 28), mats.drum, x, y + dh / 2, z));
  const d = mesh(new THREE.SphereGeometry(r, 32, 14, 0, TAU, 0, Math.PI / 2), mats.lead, x, y + dh, z);
  d.scale.y = 0.92;
  g.add(d);
  if (mats.crevice) {
    const ring = mesh(new THREE.TorusGeometry(r * 1.005, r * 0.035, 6, 32), mats.crevice, x, y + dh + r * 0.01, z);
    ring.rotation.x = Math.PI / 2;
    g.add(ring);
    if (dh > 0) {
      const foot = mesh(new THREE.TorusGeometry(r * 1.05, r * 0.03, 6, 32), mats.crevice, x, y + r * 0.01, z);
      foot.rotation.x = Math.PI / 2;
      g.add(foot);
    }
  }
  g.add(mesh(new THREE.CylinderGeometry(r * 0.05, r * 0.12, r * 0.3, 8), mats.gold, x, y + dh + r * 0.92 + r * 0.12, z));
  g.add(mesh(new THREE.SphereGeometry(r * 0.06, 8, 6), mats.gold, x, y + dh + r * 0.92 + r * 0.3, z));
}

function buildIstanbul() {
  seed = 91;
  const sky = skyPanel(
    skyTex((c, w, h) => {
      const gr = c.createLinearGradient(0, 0, 0, h);
      gr.addColorStop(0, "#0a1636");
      gr.addColorStop(0.5, "#16395f");
      gr.addColorStop(0.78, "#2c6582");
      gr.addColorStop(1, "#3f7d92");
      c.fillStyle = gr;
      c.fillRect(0, 0, w, h);
      for (let i = 0; i < 260; i++) {
        c.fillStyle = `rgba(220,240,255,${0.3 + rnd() * 0.6})`;
        c.fillRect(rnd() * w, rnd() * h * 0.6, 2, 2);
      }
      const mx = w * 0.66;
      const my = h * 0.2;
      const gl = c.createRadialGradient(mx, my, 10, mx, my, 120);
      gl.addColorStop(0, "rgba(220,255,250,0.5)");
      gl.addColorStop(1, "rgba(220,255,250,0)");
      c.fillStyle = gl;
      c.fillRect(mx - 130, my - 130, 260, 260);
      c.fillStyle = "#f2fff8";
      c.beginPath();
      c.arc(mx, my, 38, 0, TAU);
      c.fill();
      c.globalCompositeOperation = "destination-out";
      c.beginPath();
      c.arc(mx + 16, my - 10, 34, 0, TAU);
      c.fill();
      c.globalCompositeOperation = "source-over";
      c.fillStyle = "#16395f";
      c.beginPath();
      c.arc(mx + 16, my - 10, 34, 0, TAU);
      c.fill();
      const wy = h * 0.8;
      const row = (base, hMin, hMax, body, lights, alpha, blur) =>
        blurred(c, blur, (c) => {
          for (let x = -10; x < w; x += 20 + rnd() * 30) {
            const bh = hMin + rnd() * (hMax - hMin);
            const bw = 16 + rnd() * 26;
            c.fillStyle = body;
            c.fillRect(x, base - bh, bw, bh);
            for (let k = 0; k < lights; k++) {
              if (rnd() < 0.35) continue;
              c.fillStyle = `rgba(255,${196 + rnd() * 30},${110 + rnd() * 40},${alpha * (0.35 + rnd() * 0.6)})`;
              c.fillRect(x + 3 + rnd() * (bw - 6), base - bh + 4 + rnd() * (bh - 8), 2, 2);
            }
          }
        });
      row(wy - 8, 30, 80, "rgba(40,80,110,0.85)", 4, 0.6, 1.6);
      const haze = c.createLinearGradient(0, wy - 80, 0, wy);
      haze.addColorStop(0, "rgba(60,110,140,0)");
      haze.addColorStop(1, "rgba(60,110,140,0.5)");
      c.fillStyle = haze;
      c.fillRect(0, wy - 80, w, 80);
      row(wy, 18, 56, "#0f2840", 6, 0.95, 0.4);
      c.strokeStyle = "#0e2438";
      c.lineWidth = 3;
      const b0 = w * 0.18;
      const b1 = w * 0.52;
      const top = wy - 120;
      for (const x of [b0 + (b1 - b0) * 0.25, b0 + (b1 - b0) * 0.75]) {
        c.fillStyle = "#0e2438";
        c.fillRect(x - 4, top, 8, 120);
      }
      c.lineWidth = 2;
      c.beginPath();
      c.moveTo(b0, wy - 40);
      c.quadraticCurveTo(b0 + (b1 - b0) * 0.12, wy - 60, b0 + (b1 - b0) * 0.25, top);
      c.quadraticCurveTo((b0 + b1) / 2, wy - 30, b0 + (b1 - b0) * 0.75, top);
      c.quadraticCurveTo(b0 + (b1 - b0) * 0.88, wy - 60, b1, wy - 40);
      c.stroke();
      c.lineWidth = 4;
      c.beginPath();
      c.moveTo(b0, wy - 40);
      c.lineTo(b1, wy - 40);
      c.stroke();
      for (let x = b0; x < b1; x += 14) {
        c.fillStyle = "rgba(255,220,150,0.9)";
        c.fillRect(x, wy - 43, 2, 2);
      }
      const cable = (t) => {
        const xs = [b0, b0 + (b1 - b0) * 0.25, b0 + (b1 - b0) * 0.75, b1];
        const ys = [wy - 40, top, top, wy - 40];
        const seg2 = t < 0.25 ? 0 : t < 0.75 ? 1 : 2;
        const lt = seg2 === 0 ? t / 0.25 : seg2 === 1 ? (t - 0.25) / 0.5 : (t - 0.75) / 0.25;
        const cx = seg2 === 0 ? b0 + (b1 - b0) * 0.12 : seg2 === 1 ? (b0 + b1) / 2 : b0 + (b1 - b0) * 0.88;
        const cy = seg2 === 1 ? wy - 30 : wy - 60;
        const q = 1 - lt;
        return [q * q * xs[seg2] + 2 * q * lt * cx + lt * lt * xs[seg2 + 1], q * q * ys[seg2] + 2 * q * lt * cy + lt * lt * ys[seg2 + 1]];
      };
      for (let i = 0; i <= 60; i++) {
        const [x, y] = cable(i / 60);
        const g2 = c.createRadialGradient(x, y, 0, x, y, 4);
        g2.addColorStop(0, "rgba(255,226,160,0.95)");
        g2.addColorStop(1, "rgba(255,210,140,0)");
        c.fillStyle = g2;
        c.fillRect(x - 4, y - 4, 8, 8);
      }
      const sea = c.createLinearGradient(0, wy, 0, h);
      sea.addColorStop(0, "#1d4d6a");
      sea.addColorStop(1, "#2a6a84");
      c.fillStyle = sea;
      c.fillRect(0, wy, w, h - wy);
      for (let i = 0; i < 90; i++) {
        c.fillStyle = `rgba(255,210,130,${rnd() * 0.35})`;
        c.fillRect(rnd() * w, wy + 4 + rnd() * (h - wy), 6 + rnd() * 14, 1.5);
      }
      for (let i = 0; i < 40; i++) {
        const x = b0 + rnd() * (b1 - b0);
        c.fillStyle = `rgba(255,220,150,${0.12 + rnd() * 0.25})`;
        c.fillRect(x, wy + 6 + rnd() * (h - wy) * 0.6, 1.5, 4 + rnd() * 10);
      }
      for (let i = 0; i < 50; i++) {
        c.fillStyle = `rgba(160,210,230,${0.08 + rnd() * 0.12})`;
        c.fillRect(rnd() * w, wy + 4 + rnd() * (h - wy), 20 + rnd() * 40, 1);
      }
    }),
    0x24486a,
  );
  const ground = new THREE.Group();
  ground.add(
    terrain(
      ctex(1024, 1024, (c, w, h) => {
        c.fillStyle = "#30503c";
        c.fillRect(0, 0, w, h);
        noise(c, w, h, 3500, ["rgba(20,36,26,0.4)", "rgba(70,96,64,0.3)", "rgba(44,66,46,0.35)"], 6);
        c.fillStyle = "#b8b0a2";
        c.fillRect(w * 0.36, 0, w * 0.28, h);
        c.fillRect(0, h * 0.62, w, h * 0.16);
        c.beginPath();
        c.arc(w * 0.5, h * 0.7, w * 0.2, 0, TAU);
        c.fill();
        c.fillRect(w * 0.2, h * 0.05, w * 0.6, h * 0.45);
        c.strokeStyle = "rgba(120,110,95,0.3)";
        c.lineWidth = 1.5;
        for (let x = 0; x < w; x += 26) {
          c.beginPath();
          c.moveTo(x, 0);
          c.lineTo(x, h);
          c.stroke();
        }
        for (let y = 0; y < h; y += 26) {
          c.beginPath();
          c.moveTo(0, y);
          c.lineTo(w, y);
          c.stroke();
        }
      }),
      ["#b9ae98", "#7d7262"],
      0.1,
      null,
      { sideDraw: strata(["#5c5650", "#4e4842", "#423d38", "#38342f", "#2c2925"], { veins: 30, vein: "rgba(200,190,170,0.18)", line: "rgba(0,0,0,0.25)" }) },
    ),
  );
  const leadTex = ctex(512, 128, (c, w, h) => {
    c.fillStyle = "#8a8e98";
    c.fillRect(0, 0, w, h);
    noise(c, w, h, 900, ["rgba(0,0,0,0.08)", "rgba(255,255,255,0.08)"], 3);
    c.strokeStyle = "rgba(30,34,44,0.6)";
    c.lineWidth = 2;
    for (let x = 0; x < w; x += w / 24) {
      c.beginPath();
      c.moveTo(x, 0);
      c.lineTo(x, h);
      c.stroke();
    }
    c.strokeStyle = "rgba(30,34,44,0.3)";
    c.lineWidth = 1;
    for (let y = 12; y < h; y += 18) {
      c.beginPath();
      c.moveTo(0, y);
      c.lineTo(w, y);
      c.stroke();
    }
  });
  const mats = {
    lead: std(0xd0daf0, { map: leadTex, bumpMap: leadTex, bumpScale: 1.6, roughnessMap: grainTex(128, 8, 120, 230), roughness: 0.55, metalness: 0.4 }),
    drum: std(0xd8d0c0, { roughness: 0.7 }),
    gold: new THREE.MeshStandardMaterial({ color: 0xc8a050, metalness: 1, roughness: 0.32 }),
    crevice: std(0x1a1c24, { roughness: 1 }),
  };
  const winTex = (glow) => {
    let k = 3;
    return ctex(256, 256, (c, w, h) => {
      c.fillStyle = glow ? "#000" : "#d4ccbd";
      c.fillRect(0, 0, w, h);
      if (!glow) {
        c.strokeStyle = "rgba(90,80,64,0.18)";
        for (let y = 16; y < h; y += 22) {
          c.beginPath();
          c.moveTo(0, y);
          c.lineTo(w, y);
          c.stroke();
        }
      }
      for (let r = 0; r < 2; r++)
        for (let q = 0; q < 2; q++) {
          k = (k * 7 + 3) % 11;
          const lit = k % 3 !== 0;
          const x = 30 + q * 128;
          const y = 34 + r * 128;
          const ww = 68;
          const hh = 76;
          const arch = () => {
            c.beginPath();
            c.moveTo(x, y + hh);
            c.lineTo(x, y + ww / 2);
            c.arc(x + ww / 2, y + ww / 2, ww / 2, Math.PI, 0);
            c.lineTo(x + ww, y + hh);
            c.closePath();
          };
          if (!glow) {
            c.save();
            c.translate(0, 0);
            c.beginPath();
            c.moveTo(x - 8, y + hh + 4);
            c.lineTo(x - 8, y + ww / 2);
            c.arc(x + ww / 2, y + ww / 2, ww / 2 + 8, Math.PI, 0);
            c.lineTo(x + ww + 8, y + hh + 4);
            c.closePath();
            c.fillStyle = "#a89e8c";
            c.fill();
            c.restore();
          }
          arch();
          if (lit) {
            const g = c.createLinearGradient(0, y, 0, y + hh);
            g.addColorStop(0, glow ? "#c07a28" : "#d89a48");
            g.addColorStop(1, glow ? "#7a4414" : "#a86a2a");
            c.fillStyle = g;
          } else c.fillStyle = glow ? "#000" : "#1a2234";
          c.fill();
          if (!glow) {
            c.strokeStyle = "rgba(40,30,20,0.55)";
            c.lineWidth = 4;
            c.stroke();
            c.strokeStyle = "rgba(40,30,20,0.6)";
            c.lineWidth = 2;
            c.beginPath();
            c.moveTo(x + ww / 2, y + 4);
            c.lineTo(x + ww / 2, y + hh);
            c.moveTo(x, y + hh * 0.55);
            c.lineTo(x + ww, y + hh * 0.55);
            c.stroke();
          }
        }
    }, { repeat: true });
  };
  const stoneTex = winTex(false);
  const stoneGlow = winTex(true);
  const mosque = new THREE.Group();
  mosque.add(facadeBox(0.46, 0.12, 0.36, stoneTex, 0.12, 0xe6dfcf));
  const upper = facadeBox(0.32, 0.06, 0.26, stoneTex, 0.1, 0xe6dfcf);
  upper.position.y += 0.12;
  mosque.add(upper);
  domeOn(mosque, 0, 0.18, 0, 0.12, mats, 0.3);
  for (const [x, z] of [
    [0.15, 0],
    [-0.15, 0],
    [0, 0.12],
    [0, -0.12],
  ])
    domeOn(mosque, x, 0.18, z, 0.075, mats, 0);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) domeOn(mosque, sx * 0.17, 0.12, sz * 0.13, 0.05, mats, 0.35);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) domeOn(mosque, sx * 0.205, 0.12, sz * 0.03, 0.028, mats, 0.4);
  for (const [x, z, hh] of [
    [-0.27, -0.2, 0.42],
    [0.27, -0.2, 0.42],
    [-0.27, 0.2, 0.42],
    [0.27, 0.2, 0.42],
    [-0.215, 0.52, 0.34],
    [0.215, 0.52, 0.34],
  ]) {
    const m = minaret(hh, z > 0.4 ? 2 : 3);
    m.position.set(x, 0, z);
    mosque.add(m);
  }
  mosque.add(mesh(new THREE.BoxGeometry(0.12, 0.08, 0.02), std(0xe3dccb), 0, 0.04, 0.185));
  const door = mesh(new THREE.CircleGeometry(0.03, 20, 0, Math.PI), std(0x2a3a58), 0, 0.045, 0.196);
  mosque.add(door, mesh(new THREE.PlaneGeometry(0.06, 0.045), std(0x2a3a58), 0, 0.0225, 0.196));
  const arcTex = facadeTex({ base: "#ddd7cb", mortar: "rgba(0,0,0,0.06)", win: "#3a3a40", frame: "#c9bfab", cols: 2, rows: 1, arch: true });
  const wallH = 0.045;
  for (const [x0, z0, x1, z1] of [
    [-0.2, 0.19, -0.2, 0.5],
    [0.2, 0.19, 0.2, 0.5],
    [-0.2, 0.5, -0.035, 0.5],
    [0.035, 0.5, 0.2, 0.5],
  ]) {
    const wl = facadeBox(Math.abs(x1 - x0) || 0.024, wallH, Math.abs(z1 - z0) || 0.024, arcTex, 0.04, 0xd8d1c3);
    wl.position.set((x0 + x1) / 2, wallH / 2, (z0 + z1) / 2);
    mosque.add(wl);
  }
  for (let i = 0; i < 5; i++) for (const sx of [-1, 1]) domeOn(mosque, sx * 0.2, wallH, 0.225 + i * 0.065, 0.017, mats, 0);
  for (const x of [-0.17, -0.11, -0.06, 0.06, 0.11, 0.17]) domeOn(mosque, x, wallH, 0.5, 0.017, mats, 0);
  mosque.add(mesh(new THREE.BoxGeometry(0.07, 0.075, 0.03), std(0xe3dccb), 0, 0.0375, 0.5));
  mosque.add(mesh(new THREE.CircleGeometry(0.018, 16, 0, Math.PI), std(0x2a3a58), 0, 0.036, 0.5155), mesh(new THREE.PlaneGeometry(0.036, 0.036), std(0x2a3a58), 0, 0.018, 0.5155));
  domeOn(mosque, 0, 0.075, 0.5, 0.02, mats, 0);
  mosque.traverse((o) => {
    for (const m of Array.isArray(o.material) ? o.material : o.material ? [o.material] : []) {
      if (m.map && m.map.image === stoneTex.image && !m.emissiveMap) {
        const gt = texFor(stoneGlow, m.map.repeat.x, m.map.repeat.y);
        m.emissiveMap = gt;
        m.emissive = new THREE.Color(0xffb860);
        m.emissiveIntensity = 1.1;
        m.bumpMap = m.map;
        m.bumpScale = 1.2;
      }
    }
  });
  shade(mosque);
  mosque.add(contactAO(0, 0, 0.3, { opacity: 0.6, sx: 1, sz: 0.8, y: 0.002 }));
  for (const sx of [-1, 1]) mosque.add(contactAO(sx * 0.2, 0.345, 0.03, { opacity: 0.5, sx: 1, sz: 5.5, y: 0.002 }));
  mosque.add(contactAO(0, 0.5, 0.21, { opacity: 0.5, sx: 1, sz: 0.14, y: 0.002 }));
  for (const [x, z] of [
    [-0.27, -0.2],
    [0.27, -0.2],
    [-0.27, 0.2],
    [0.27, 0.2],
    [-0.215, 0.52],
    [0.215, 0.52],
  ])
    mosque.add(contactAO(x, z, 0.03, { opacity: 0.55, y: 0.002 }));
  mosque.position.set(0, GY, -0.22);
  mosque.scale.setScalar(1.5);
  const court = new THREE.Group();
  const fb = fountainBasin(0.12);
  fb.position.set(0, GY, 0.66);
  court.add(fb, contactAO(0, 0.66, 0.15, { opacity: 0.6 }));
  const stone = std(0xe6dfd0, { roughness: 0.6 });
  court.add(mesh(new THREE.CylinderGeometry(0.035, 0.045, 0.05, 16), stone, 0, GY + 0.045, 0.66));
  court.add(mesh(new THREE.CylinderGeometry(0.055, 0.03, 0.015, 20), stone, 0, GY + 0.075, 0.66));
  court.add(mesh(new THREE.CylinderGeometry(0.012, 0.014, 0.04, 10), stone, 0, GY + 0.1, 0.66));
  court.add(mesh(new THREE.SphereGeometry(0.014, 10, 8), stone, 0, GY + 0.125, 0.66));
  jets(court, 0, 0.66, GY + 0.08, 8, 0.08, 0.05, waterJet());
  for (const [x, z] of [
    [-0.46, 0.08],
    [0.46, 0.08],
    [-0.26, 0.68],
    [0.26, 0.68],
  ]) {
    court.add(lampPost(x, z, 0.12), contactAO(x, z, 0.03, { opacity: 0.5 }));
    const halo = contactAO(x, z, 0.09, { opacity: 0.3, y: GY + 0.004 });
    halo.material = halo.material.clone();
    halo.material.color.set(0xffb466);
    halo.material.blending = THREE.AdditiveBlending;
    court.add(halo);
  }
  const tulips = ["#b8423e", "#c8a040", "#7e5a9e", "#c47a3a", "#cfc8c4", "#b05a80"];
  for (const [cx, cz, w, d] of [
    [-0.5, 0.25, 0.18, 0.12],
    [0.5, 0.25, 0.18, 0.12],
    [-0.42, 0.5, 0.14, 0.1],
    [0.42, 0.5, 0.14, 0.1],
  ]) {
    flowerBed(70, cx, cz, w, d, tulips, court);
    court.add(shade(mesh(new THREE.BoxGeometry(w + 0.03, 0.022, 0.018), std(0x24402c, { roughness: 0.9 }), cx, GY + 0.011, cz + d / 2 + 0.015)), contactAO(cx, cz + d / 2 + 0.015, (w + 0.03) / 2, { opacity: 0.45, sx: 1, sz: 0.18 }));
  }
  for (const [x, z, hh, r] of [
    [-0.62, -0.05, 0.3, 0.1],
    [0.62, -0.05, 0.3, 0.1],
    [-0.55, -0.38, 0.26, 0.09],
    [0.55, -0.38, 0.26, 0.09],
  ]) {
    const t = bentTree({ h: hh, r, tones: [[0x4e6a48, 0x587450], [0x34503a, 0x2e4834], [0x1e3226, 0x1a2c22]], n: 34, trunk: 0x2e2620, branches: 3, lean: 0.04 });
    t.position.set(x, GY, z);
    court.add(t, contactAO(x, z, r * 0.8, { opacity: 0.55 }));
  }
  return {
    sky,
    light: {
      base: "night",
      k: 0.78,
      tint: 0x9aa8d8,
      env: 0.7,
      points: [
        [-0.46, GY + 0.14, 0.08, 0xffb060, 0.25, 0.28],
        [0.46, GY + 0.14, 0.08, 0xffb060, 0.25, 0.28],
        [-0.26, GY + 0.14, 0.68, 0xffb060, 0.25, 0.28],
        [0.26, GY + 0.14, 0.68, 0xffb060, 0.25, 0.28],
      ],
    },
    pieces: [
      ["landmark", mosque],
      ["ground", ground],
      ["court", court],
    ],
    particles: [
      { type: "leaf", shape: "butterfly", count: 32, size: 0.05, fall: 0.05, colors: ["#ffffff", "#e2fff6", "#d6ecff", "#f0e6ff"] },
      { type: "points", count: 70, size: 0.07, star: true, additive: true, colors: ["#bff8f2", "#ffffff"], fall: 0.05, hover: 0.12 },
    ],
    plate: { text: "Sultanahmet Camii", style: "teal", trim: 0x3aa6a0, ring: 0x2e7f7c },
  };
}

function latticeTex() {
  return ctex(128, 256, (c, w, h) => {
    c.clearRect(0, 0, w, h);
    c.strokeStyle = "#ffffff";
    c.lineWidth = 12;
    c.strokeRect(5, 0, w - 10, h);
    c.lineWidth = 6;
    for (let y = 0; y < h; y += 32) {
      c.beginPath();
      c.moveTo(0, y);
      c.lineTo(w, y);
      c.moveTo(0, y);
      c.lineTo(w, y + 32);
      c.moveTo(w, y);
      c.lineTo(0, y + 32);
      c.stroke();
    }
  }, { repeat: true });
}

function buildParis() {
  seed = 61;
  const sky = skyPanel(
    skyTex((c, w, h) => {
      const gr = c.createLinearGradient(0, 0, 0, h);
      gr.addColorStop(0, "#3b3a78");
      gr.addColorStop(0.45, "#7a5a9a");
      gr.addColorStop(0.72, "#e0907a");
      gr.addColorStop(0.86, "#f6c27a");
      gr.addColorStop(1, "#f7d79a");
      c.fillStyle = gr;
      c.fillRect(0, 0, w, h);
      clouds(c, w, h, 6, "rgba(255,200,190,0.35)", 0.25, 0.55, 1.3);
      const by = h * 0.84;
      const row = (base, hMin, hMax, body, lit, litP, blur) =>
        blurred(c, blur, (c) => {
          for (let x = -10; x < w; ) {
            const bw = 44 + rnd() * 40;
            const bh = hMin + rnd() * (hMax - hMin);
            c.fillStyle = body;
            c.fillRect(x, base - bh, bw - 2, bh);
            c.beginPath();
            c.moveTo(x - 2, base - bh);
            c.lineTo(x + 7, base - bh - 13);
            c.lineTo(x + bw - 11, base - bh - 13);
            c.lineTo(x + bw, base - bh);
            c.fill();
            const cols = Math.floor((bw - 8) / 11);
            for (let r = 0; r < Math.floor((bh - 10) / 12); r++)
              for (let k = 0; k < cols; k++) {
                if (rnd() > litP) continue;
                c.fillStyle = lit.replace("A", (0.35 + rnd() * 0.55).toFixed(2));
                c.fillRect(x + 6 + k * 11, base - bh + 8 + r * 12, 4 + (rnd() < 0.3 ? 2 : 0), 6);
              }
            x += bw;
          }
        });
      row(by - 14, 40, 70, "rgba(110,90,140,0.75)", "rgba(255,214,150,A)", 0.25, 2.2);
      const haze = c.createLinearGradient(0, by - 90, 0, by);
      haze.addColorStop(0, "rgba(232,170,150,0)");
      haze.addColorStop(1, "rgba(232,170,150,0.45)");
      c.fillStyle = haze;
      c.fillRect(0, by - 90, w, 90);
      c.fillStyle = "rgba(90,76,120,0.8)";
      c.beginPath();
      c.arc(w * 0.72, by - 95, 26, Math.PI, 0);
      c.fill();
      c.fillRect(w * 0.72 - 30, by - 95, 60, 30);
      row(by, 46, 72, "#3a3358", "rgba(255,200,120,A)", 0.38, 0.6);
      const haze2 = c.createLinearGradient(0, by - 40, 0, by);
      haze2.addColorStop(0, "rgba(200,140,140,0)");
      haze2.addColorStop(1, "rgba(200,140,140,0.3)");
      c.fillStyle = haze2;
      c.fillRect(0, by - 40, w, 40);
      const river = c.createLinearGradient(0, by, 0, h);
      river.addColorStop(0, "#5a4f86");
      river.addColorStop(1, "#7a6aa0");
      c.fillStyle = river;
      c.fillRect(0, by, w, h - by);
      c.strokeStyle = "#2e2848";
      c.lineWidth = 5;
      for (const bx of [w * 0.3, w * 0.62]) {
        c.beginPath();
        c.moveTo(bx - 120, by + 6);
        c.lineTo(bx + 120, by + 6);
        c.stroke();
        for (let k = -2; k <= 1; k++) {
          c.beginPath();
          c.arc(bx + k * 60 + 30, by + 30, 26, Math.PI, 0);
          c.stroke();
        }
      }
      for (let i = 0; i < 80; i++) {
        c.fillStyle = `rgba(255,210,130,${rnd() * 0.6})`;
        c.fillRect(rnd() * w, by + 10 + rnd() * (h - by), 10 + rnd() * 16, 1.5);
      }
    }),
    0x6a5a8a,
  );
  const lat = latticeTex();
  const rust = grainTex(128, 6, 70, 230);
  const iron = (rx, ry) => {
    const t = texFor(lat, rx, ry);
    return new THREE.MeshStandardMaterial({ color: 0x86654a, map: t, alphaMap: t, alphaTest: 0.35, side: THREE.DoubleSide, metalness: 0.6, roughness: 0.62, roughnessMap: rust, emissive: 0x6e4620, emissiveMap: t, emissiveIntensity: 0.4 });
  };
  const solid = new THREE.MeshStandardMaterial({ color: 0x86654a, metalness: 0.65, roughness: 0.55, roughnessMap: rust, emissive: 0x5e3a16, emissiveIntensity: 0.3 });
  const tower = new THREE.Group();
  const frust = (y0, y1, s0, s1, mat) => {
    const m = mesh(new THREE.CylinderGeometry(s1 * Math.SQRT1_2, s0 * Math.SQRT1_2, y1 - y0, 4, 1, true), mat, 0, (y0 + y1) / 2, 0);
    m.rotation.y = Math.PI / 4;
    return m;
  };
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) {
      const a = V(sx * 0.17, 0, sz * 0.17);
      const b = V(sx * 0.085, 0.24, sz * 0.085);
      const d = new THREE.Vector3().subVectors(b, a);
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.04, d.length(), 4, 1, true), iron(1, 3));
      leg.position.copy(a).addScaledVector(d, 0.5);
      leg.quaternion.setFromUnitVectors(V(0, 1, 0), d.clone().normalize());
      leg.rotateY(Math.PI / 4);
      tower.add(leg);
      tower.add(mesh(new THREE.BoxGeometry(0.06, 0.012, 0.06), std(0x9a8a70), a.x, 0.006, a.z));
    }
  for (let i = 0; i < 4; i++) {
    const arch = mesh(new THREE.TorusGeometry(0.12, 0.007, 6, 32, Math.PI), solid, 0, 0.055, 0);
    const a = (i / 4) * TAU;
    arch.position.set(Math.sin(a) * 0.13, 0.05, Math.cos(a) * 0.13);
    arch.rotation.y = a;
    arch.scale.set(1, 0.85, 1);
    tower.add(arch);
  }
  tower.add(mesh(new THREE.BoxGeometry(0.27, 0.03, 0.27), iron(4, 0.5), 0, 0.245, 0));
  tower.add(mesh(new THREE.BoxGeometry(0.27, 0.004, 0.27), solid, 0, 0.26, 0));
  tower.add(frust(0.26, 0.5, 0.2, 0.11, iron(2, 4)));
  tower.add(mesh(new THREE.BoxGeometry(0.14, 0.02, 0.14), iron(2, 0.4), 0, 0.5, 0));
  tower.add(mesh(new THREE.BoxGeometry(0.14, 0.003, 0.14), solid, 0, 0.511, 0));
  tower.add(frust(0.51, 0.95, 0.1, 0.035, iron(1, 7)));
  tower.add(mesh(new THREE.BoxGeometry(0.04, 0.035, 0.04), solid, 0, 0.965, 0));
  tower.add(mesh(new THREE.CylinderGeometry(0.008, 0.012, 0.03, 8), solid, 0, 0.997, 0));
  tower.add(mesh(new THREE.CylinderGeometry(0.0015, 0.003, 0.08, 6), solid, 0, 1.05, 0));
  tower.add(mesh(new THREE.SphereGeometry(0.008, 8, 6), new THREE.MeshStandardMaterial({ color: 0xf6dca8, emissive: 0xe8b866, emissiveIntensity: 2 }), 0, 0.985, 0));
  shade(tower);
  const sp = [];
  const onFace = (y, side) => {
    const h = side / 2 + 0.004;
    const t = (rnd() - 0.5) * side;
    const f = Math.floor(rnd() * 4);
    return f === 0 ? V(h, y, t) : f === 1 ? V(-h, y, t) : f === 2 ? V(t, y, h) : V(t, y, -h);
  };
  for (let i = 0; i < 600; i++) {
    const r = rnd();
    if (r < 0.32) {
      const sx = rnd() < 0.5 ? -1 : 1;
      const sz = rnd() < 0.5 ? -1 : 1;
      const k = rnd();
      const p = V(sx * (0.17 - 0.085 * k), 0.24 * k, sz * (0.17 - 0.085 * k));
      p.x += sx * (0.03 + (rnd() - 0.5) * 0.02);
      p.z += sz * (0.03 + (rnd() - 0.5) * 0.02);
      sp.push(p);
    } else if (r < 0.62) {
      const k = rnd();
      sp.push(onFace(0.26 + k * 0.24, 0.2 - k * 0.09));
    } else {
      const k = Math.sqrt(rnd());
      sp.push(onFace(0.51 + k * 0.44, 0.1 - k * 0.065));
    }
  }
  const spGeo = new THREE.BufferGeometry().setFromPoints(sp);
  const spCol = new Float32Array(sp.length * 3);
  spGeo.setAttribute("color", new THREE.BufferAttribute(spCol, 3));
  const phase = sp.map(() => [rnd() * TAU, 4 + rnd() * 6]);
  const glitter = new THREE.Points(spGeo, new THREE.PointsMaterial({ map: sprite(true), size: 0.17, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  glitter.userData.noAO = true;
  glitter.frustumCulled = false;
  glitter.onBeforeRender = () => {
    const t = performance.now() / 1000;
    for (let i = 0; i < phase.length; i++) {
      const [ph, rate] = phase[i];
      const v = 0.1 + 1.5 * Math.max(0, Math.sin(t * rate + ph)) ** 3;
      spCol[i * 3] = v;
      spCol[i * 3 + 1] = v * 0.84;
      spCol[i * 3 + 2] = v * 0.58;
    }
    spGeo.attributes.color.needsUpdate = true;
  };
  tower.add(glitter);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) tower.add(contactAO(sx * 0.17, sz * 0.17, 0.06, { opacity: 0.6, y: 0.003 }));
  tower.add(contactAO(0, 0, 0.24, { opacity: 0.3, y: 0.002 }));
  tower.position.set(0, GY, -0.12);
  tower.scale.set(1.35, 1.12, 1.35);
  const ground = new THREE.Group();
  ground.add(
    terrain(
      ctex(1024, 1024, (c, w, h) => {
        c.fillStyle = "#7b865a";
        c.fillRect(0, 0, w, h);
        noise(c, w, h, 3500, ["rgba(60,70,40,0.3)", "rgba(156,166,120,0.3)", "rgba(104,116,78,0.35)"], 6);
        c.fillStyle = "#d8c9ac";
        c.fillRect(w * 0.4, 0, w * 0.2, h);
        c.fillRect(0, h * 0.44, w, h * 0.12);
        c.beginPath();
        c.arc(w * 0.5, h * 0.42, w * 0.2, 0, TAU);
        c.fill();
        for (const fx of [0.27, 0.73]) {
          c.beginPath();
          c.arc(w * fx, h * 0.71, w * 0.12, 0, TAU);
          c.fill();
        }
        noise(c, w, h, 1200, ["rgba(140,120,90,0.25)"], 3);
      }),
      ["#c9b48e", "#8a7452"],
    ),
  );
  for (const [x, z, r] of [
    [-0.38, 0.34, 0.11],
    [0.38, 0.34, 0.11],
  ]) {
    const fb = fountainBasin(r, 0x8fd2f0);
    fb.position.set(x, GY, z);
    ground.add(fb, contactAO(x, z, r * 1.25, { opacity: 0.55 }));
    ground.add(mesh(new THREE.CylinderGeometry(r * 0.2, r * 0.3, 0.04, 14), std(0xe6dfd0), x, GY + 0.03, z));
    jets(ground, x, z, GY + 0.04, r > 0.1 ? 10 : 6, r * 0.75, r * 0.9, waterJet());
    ground.add(mesh(new THREE.CylinderGeometry(0.003, 0.004, r * 1.4, 6), waterJet(), x, GY + 0.04 + r * 0.7, z));
  }
  for (const [x, z] of [
    [-0.2, 0.2],
    [0.2, 0.2],
    [-0.62, 0.05],
    [0.62, 0.05],
    [-0.25, 0.6],
  ])
    ground.add(lampPost(x, z, 0.13), contactAO(x, z, 0.03, { opacity: 0.5 }));
  for (const [x, z, hh, r] of [
    [-0.6, -0.3, 0.26, 0.09],
    [0.6, -0.3, 0.26, 0.09],
    [-0.66, 0.24, 0.22, 0.08],
    [0.4, -0.55, 0.22, 0.08],
    [-0.4, -0.55, 0.22, 0.08],
  ]) {
    const t = bentTree({ h: hh, r, tones: [[0x8a9a5a, 0x96a464], [0x5e7444, 0x66793f], [0x3c4c2e, 0x34442a]], n: 34, trunk: 0x3e3026, branches: 3, lean: 0.04 });
    t.position.set(x, GY, z);
    ground.add(t, contactAO(x, z, r * 0.8, { opacity: 0.55 }));
  }
  for (const [x, z, ry] of [
    [-0.32, 0.12, 0.3],
    [0.62, 0.38, -1.2],
  ]) {
    const b = new THREE.Group();
    const wd = std(0x7a4a2a);
    b.add(mesh(new THREE.BoxGeometry(0.07, 0.006, 0.022), wd, 0, 0.025, 0), mesh(new THREE.BoxGeometry(0.07, 0.022, 0.005), wd, 0, 0.042, -0.012));
    for (const sx of [-1, 1]) b.add(mesh(new THREE.BoxGeometry(0.004, 0.025, 0.02), std(0x222222), sx * 0.03, 0.0125, 0));
    b.position.set(x, GY, z);
    b.rotation.y = ry;
    ground.add(shade(b), contactAO(x, z, 0.045, { opacity: 0.5, sx: 1.2, sz: 0.6 }));
  }
  ground.add(litter(500, 0.1, DISC_R - 0.03, ["#8a1a30", "#b03a52", "#6e1426", "#d46a80"], 0.014, () => 0, (x, z) => z > 0.05 && x < 0.15));
  return {
    sky,
    pieces: [
      ["landmark", tower],
      ["ground", ground],
    ],
    particles: [
      { type: "leaf", shape: "rose", count: 120, size: 0.04, fall: 0.1, colors: ["#c8143c", "#e0294f", "#a80f30", "#ee5877", "#f58aa0"], fade: [0.3, 0.75] },
      { type: "points", count: 50, size: 0.07, star: true, additive: true, colors: ["#ffe2b0", "#ffffff"], fall: 0.05, hover: 0.12 },
    ],
    plate: { text: "Tour Eiffel", style: "copper", trim: 0xc07a5a, ring: 0x8a5a44 },
  };
}

function palm(h, lean) {
  const g = new THREE.Group();
  const top = V(lean, h, 0);
  const curve = new THREE.CatmullRomCurve3([V(0, 0, 0), V(lean * 0.2, h * 0.4, 0), V(lean * 0.6, h * 0.8, 0), top]);
  const bark = ctex(64, 256, (c, w, hh) => {
    c.fillStyle = "#8a6a44";
    c.fillRect(0, 0, w, hh);
    for (let y = 0; y < hh; y += 12) {
      c.fillStyle = "#5e4428";
      c.fillRect(0, y, w, 3);
    }
  }, { repeat: true });
  bark.repeat.set(1, 3);
  g.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 16, 0.008, 8, false), std(0xffffff, { map: bark, roughness: 0.9 })));
  const frond = ctex(256, 64, (c, w, hh) => {
    c.clearRect(0, 0, w, hh);
    c.strokeStyle = "#ffffff";
    c.lineWidth = 3;
    c.beginPath();
    c.moveTo(0, hh / 2);
    c.lineTo(w, hh / 2);
    c.stroke();
    c.lineWidth = 4;
    for (let x = 6; x < w - 8; x += 9) {
      const l = (1 - x / w) * 26 + 6;
      c.beginPath();
      c.moveTo(x, hh / 2);
      c.lineTo(x + 10, hh / 2 - l);
      c.moveTo(x, hh / 2);
      c.lineTo(x + 10, hh / 2 + l);
      c.stroke();
    }
  });
  const fm = new THREE.MeshStandardMaterial({ color: 0x4a7a38, map: frond, alphaMap: frond, alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.75 });
  const bent = (vertical) => {
    const geo = new THREE.PlaneGeometry(0.14, 0.04, 12, 1);
    geo.translate(0.07, 0, 0);
    const gp = geo.attributes.position;
    for (let i = 0; i < gp.count; i++) {
      const t = gp.getX(i) / 0.14;
      gp.setY(i, gp.getY(i) * (1 - t * 0.35));
      if (vertical) gp.setY(i, gp.getY(i) - 0.05 * t * t);
      else gp.setZ(i, 0.05 * t * t);
    }
    geo.computeVertexNormals();
    return geo;
  };
  const geos = [bent(true), bent(false)];
  for (let i = 0; i < 9; i++) {
    const yaw = (i / 9) * TAU + rnd() * 0.3;
    const droop = -0.1 - rnd() * 0.3;
    for (const roll of [0, Math.PI / 2]) {
      const f = new THREE.Mesh(geos[roll ? 1 : 0], fm);
      f.position.copy(top);
      f.rotation.set(roll, yaw, droop, "YZX");
      g.add(f);
    }
  }
  return shade(g);
}

function buildGiza() {
  seed = 33;
  const sky = skyPanel(
    skyTex((c, w, h) => {
      const gr = c.createLinearGradient(0, 0, 0, h);
      gr.addColorStop(0, "#4a3a7a");
      gr.addColorStop(0.42, "#a8647e");
      gr.addColorStop(0.7, "#ee9a62");
      gr.addColorStop(1, "#f7cf8a");
      c.fillStyle = gr;
      c.fillRect(0, 0, w, h);
      for (let i = 0; i < 200; i++) {
        c.fillStyle = `rgba(255,230,170,${rnd() * 0.8})`;
        c.fillRect(rnd() * w, rnd() * h * 0.5, 2, 2);
      }
      const sx = w * 0.38;
      const sy = h * 0.72;
      const gl = c.createRadialGradient(sx, sy, 30, sx, sy, 280);
      gl.addColorStop(0, "rgba(255,226,170,0.75)");
      gl.addColorStop(0.35, "rgba(255,200,140,0.35)");
      gl.addColorStop(1, "rgba(255,190,130,0)");
      c.fillStyle = gl;
      c.fillRect(sx - 300, sy - 300, 600, 600);
      const disc = c.createRadialGradient(sx, sy, 0, sx, sy, 56);
      disc.addColorStop(0, "rgba(255,246,214,1)");
      disc.addColorStop(0.7, "rgba(255,236,190,0.95)");
      disc.addColorStop(1, "rgba(255,220,170,0)");
      c.fillStyle = disc;
      c.beginPath();
      c.arc(sx, sy, 56, 0, TAU);
      c.fill();
      for (const [col, base, amp, mist] of [
        ["#d4a070", 0.86, 26, 0.5],
        ["#c08a5a", 0.92, 20, 0.3],
      ]) {
        c.fillStyle = col;
        c.beginPath();
        c.moveTo(0, h);
        for (let x = 0; x <= w; x += 12) c.lineTo(x, h * base - Math.sin(x * 0.006 + base * 9) * amp - Math.sin(x * 0.017) * amp * 0.4);
        c.lineTo(w, h);
        c.fill();
        const hz = c.createLinearGradient(0, h * base - amp * 2, 0, h);
        hz.addColorStop(0, "rgba(240,170,130,0)");
        hz.addColorStop(0.5, `rgba(236,168,128,${mist})`);
        hz.addColorStop(1, `rgba(220,150,110,${mist * 0.4})`);
        c.fillStyle = hz;
        c.fillRect(0, h * base - amp * 2, w, h);
      }
    }),
    0xc08a58,
  );
  const sandTex = (base) =>
    ctex(512, 512, (c, w, h) => {
      c.fillStyle = base;
      c.fillRect(0, 0, w, h);
      for (let y = 6; y < h; y += 14) {
        c.fillStyle = "rgba(90,60,20,0.25)";
        c.fillRect(0, y, w, 2);
        for (let x = (y / 14) % 2 ? 0 : 24; x < w; x += 48) c.fillRect(x, y - 12, 2, 12);
      }
      noise(c, w, h, 1500, ["rgba(120,80,30,0.15)", "rgba(255,240,200,0.15)"], 3);
      for (let i = 0; i < 26; i++) {
        const x = rnd() * w;
        const y = rnd() * h * 0.6;
        const st = c.createLinearGradient(0, y, 0, y + 80 + rnd() * 160);
        st.addColorStop(0, "rgba(70,44,20,0.22)");
        st.addColorStop(1, "rgba(70,44,20,0)");
        c.fillStyle = st;
        c.fillRect(x, y, 6 + rnd() * 18, 240);
      }
      for (let i = 0; i < 40; i++) {
        c.fillStyle = `rgba(${rnd() < 0.5 ? "90,60,30" : "240,220,180"},${0.06 + rnd() * 0.08})`;
        c.beginPath();
        c.ellipse(rnd() * w, rnd() * h, 10 + rnd() * 30, 6 + rnd() * 16, rnd() * 3, 0, TAU);
        c.fill();
      }
    }, { repeat: true });
  const sandMap = sandTex("#b9844a");
  const sandBump = grainTex(256, 8, 80, 255);
  const stoneMat = (rx, ry) => std(0xd9c2a0, { map: texFor(sandMap, rx, ry), bumpMap: texFor(sandMap, rx, ry), bumpScale: 2.4, roughnessMap: texFor(sandBump, rx, ry), roughness: 1, flatShading: true });
  const pyr = new THREE.Group();
  const pyramid = (x, z, side, hh, ry = 0) => {
    const m = mesh(new THREE.ConeGeometry(side * Math.SQRT1_2, hh, 4, 1), stoneMat(3, 3), x, hh / 2, z);
    m.rotation.y = Math.PI / 4 + ry;
    pyr.add(m);
    return m;
  };
  const KB = 0.025;
  pyr.add(mesh(new THREE.BoxGeometry(0.56, KB, 0.56), stoneMat(2, 1), 0, KB / 2, -0.34));
  pyramid(0, -0.34, 0.46, 0.4).position.y += KB;
  const cap = mesh(new THREE.ConeGeometry(0.46 * Math.SQRT1_2 * 0.16, 0.4 * 0.16, 4, 1), std(0xf2e6cc, { flatShading: true, roughness: 0.7 }), 0, KB + 0.4 * 0.92 + 0.001, -0.34);
  cap.rotation.y = Math.PI / 4;
  pyr.add(cap);
  pyramid(0.44, -0.24, 0.44, 0.37, 0.05);
  pyramid(-0.42, -0.38, 0.22, 0.17, -0.08);
  for (const [x, z, s] of [
    [-0.42, 0.0, 0.1],
    [-0.28, 0.06, 0.08],
    [-0.16, 0.1, 0.07],
  ])
    for (let k = 0; k < 3; k++) pyr.add(mesh(new THREE.BoxGeometry(s * (1 - k * 0.28), s * 0.22, s * (1 - k * 0.28)), stoneMat(1, 1), x, s * 0.11 + k * s * 0.22, z));
  shade(pyr);
  pyr.add(contactAO(0, -0.34, 0.36, { opacity: 0.6, y: 0.002 }), contactAO(0.44, -0.24, 0.32, { opacity: 0.6, y: 0.002 }), contactAO(-0.42, -0.38, 0.16, { opacity: 0.55, y: 0.002 }));
  for (const [x, z, s0] of [
    [-0.42, 0.0, 0.1],
    [-0.28, 0.06, 0.08],
    [-0.16, 0.1, 0.07],
  ])
    pyr.add(contactAO(x, z, s0 * 0.8, { opacity: 0.5, y: 0.002 }));
  pyr.position.y = GY;
  const sph = new THREE.Group();
  const sphTex = ctex(256, 256, (c, w, h) => {
    c.fillStyle = "#cfa266";
    c.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 14) {
      c.fillStyle = `rgba(${rnd() < 0.5 ? "120,80,40" : "255,235,190"},${0.1 + rnd() * 0.12})`;
      c.fillRect(0, y, w, 5 + rnd() * 6);
    }
    noise(c, w, h, 1500, ["rgba(90,60,30,0.18)", "rgba(255,240,200,0.15)"], 3);
    for (let i = 0; i < 18; i++) {
      c.fillStyle = `rgba(80,52,26,${0.08 + rnd() * 0.1})`;
      c.beginPath();
      c.ellipse(rnd() * w, rnd() * h, 6 + rnd() * 20, 4 + rnd() * 10, rnd() * 3, 0, TAU);
      c.fill();
    }
  }, { repeat: true });
  const sm = std(0xffffff, { map: sphTex, bumpMap: sphTex, bumpScale: 2.2, roughnessMap: sandBump, roughness: 1 });
  const crevice = std(0x3a2614, { roughness: 1 });
  const blob = (r, sx, sy, sz, x, y, z) => {
    const m = mesh(new THREE.SphereGeometry(r, 28, 20), sm, x, y, z);
    m.scale.set(sx, sy, sz);
    return m;
  };
  sph.add(mesh(new THREE.BoxGeometry(0.17, 0.018, 0.37), std(0xb98d55, { roughness: 0.95 }), 0, 0.009, 0.01));
  sph.add(blob(0.05, 1.05, 0.95, 2.6, 0, 0.068, -0.03));
  for (const sx of [-1, 1]) {
    sph.add(blob(0.042, 0.85, 1, 1.25, sx * 0.032, 0.058, -0.115));
    sph.add(blob(0.016, 1, 0.8, 3, sx * 0.062, 0.03, -0.085));
    const leg = new THREE.CapsuleGeometry(0.017, 0.1, 6, 12);
    leg.rotateX(Math.PI / 2);
    sph.add(mesh(leg, sm, sx * 0.032, 0.036, 0.15));
    sph.add(blob(0.02, 1.1, 0.75, 1.3, sx * 0.032, 0.03, 0.215));
  }
  sph.add(blob(0.048, 1.1, 1.25, 0.95, 0, 0.085, 0.075));
  sph.add(mesh(new THREE.CylinderGeometry(0.03, 0.04, 0.05, 20), sm, 0, 0.125, 0.085));
  sph.add(blob(0.027, 1, 1.2, 1, 0, 0.17, 0.098));
  const stripes = ctex(128, 128, (c, w, h) => {
    c.fillStyle = "#dcb677";
    c.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 12) {
      c.fillStyle = "#9c7444";
      c.fillRect(0, y, w, 5);
    }
  }, { repeat: true });
  stripes.repeat.set(10, 10);
  const nm = std(0xffffff, { map: stripes, roughness: 0.85 });
  const ns = new THREE.Shape();
  ns.moveTo(-0.03, 0.205);
  ns.lineTo(0.03, 0.205);
  ns.lineTo(0.05, 0.16);
  ns.lineTo(0.056, 0.115);
  ns.lineTo(-0.056, 0.115);
  ns.lineTo(-0.05, 0.16);
  ns.closePath();
  const hole = new THREE.Path();
  hole.moveTo(-0.021, 0.193);
  hole.lineTo(0.021, 0.193);
  hole.lineTo(0.022, 0.135);
  hole.lineTo(-0.022, 0.135);
  hole.closePath();
  ns.holes.push(hole);
  const nemes = new THREE.ExtrudeGeometry(ns, { depth: 0.05, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.003, bevelSegments: 2, curveSegments: 4 });
  sph.add(mesh(nemes, nm, 0, 0, 0.064));
  for (const sx of [-1, 1]) {
    sph.add(mesh(new THREE.BoxGeometry(0.02, 0.06, 0.012), nm, sx * 0.036, 0.122, 0.118));
    sph.add(mesh(new THREE.BoxGeometry(0.009, 0.003, 0.004), std(0x4a3018), sx * 0.01, 0.178, 0.124));
  }
  sph.add(mesh(new THREE.BoxGeometry(0.008, 0.016, 0.012), sm, 0, 0.167, 0.125));
  sph.add(mesh(new THREE.BoxGeometry(0.014, 0.002, 0.004), std(0x5a3a1e), 0, 0.152, 0.123));
  for (const sx of [-1, 1]) {
    sph.add(mesh(new THREE.BoxGeometry(0.004, 0.06, 0.006), crevice, sx * 0.024, 0.162, 0.119));
    sph.add(mesh(new THREE.BoxGeometry(0.004, 0.012, 0.004), crevice, sx * 0.007, 0.168, 0.1235));
  }
  sph.add(mesh(new THREE.BoxGeometry(0.05, 0.004, 0.03), crevice, 0, 0.116, 0.11));
  sph.add(mesh(new THREE.CylinderGeometry(0.003, 0.004, 0.014, 8), std(0xc79d63), 0, 0.2, 0.12));
  sph.add(mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([V(0.04, 0.03, -0.175), V(0.062, 0.02, -0.11), V(0.066, 0.014, -0.04)]), 16, 0.006, 6), sm));
  shade(sph);
  sph.add(contactAO(0, 0.0, 0.12, { opacity: 0.6, sx: 0.8, sz: 1.8, y: 0.0005 }));
  for (const sx of [-1, 1]) sph.add(contactAO(sx * 0.032, 0.19, 0.035, { opacity: 0.65, sx: 1, sz: 1.8, y: 0.0185 }));
  sph.add(contactAO(0, -0.08, 0.07, { opacity: 0.55, sx: 1.4, sz: 1.4, y: 0.0185 }));
  sph.position.set(0.26, GY, 0.24);
  sph.rotation.y = -0.5;
  sph.scale.setScalar(1.7);
  const ground = new THREE.Group();
  ground.add(
    terrain(
      ctex(1024, 1024, (c, w, h) => {
        c.fillStyle = "#d3a565";
        c.fillRect(0, 0, w, h);
        c.strokeStyle = "rgba(140,90,40,0.4)";
        c.lineWidth = 3;
        for (let i = 0; i < 40; i++) {
          const y = rnd() * h;
          c.beginPath();
          c.moveTo(0, y);
          c.bezierCurveTo(w * 0.3, y + 30, w * 0.6, y - 30, w, y + 10);
          c.stroke();
        }
        c.strokeStyle = "rgba(255,240,210,0.6)";
        c.lineWidth = 10;
        c.beginPath();
        c.moveTo(w * 0.42, h);
        c.bezierCurveTo(w * 0.6, h * 0.8, w * 0.3, h * 0.65, w * 0.5, h * 0.5);
        c.stroke();
        noise(c, w, h, 4000, ["rgba(150,100,40,0.2)", "rgba(255,240,200,0.3)"], 4);
      }),
      ["#d2a868", "#9a7340"],
    ),
  );
  for (const [x, z, hh, l] of [
    [-0.6, 0.22, 0.26, 0.04],
    [-0.52, 0.34, 0.2, -0.03],
    [-0.68, 0.06, 0.22, 0.05],
    [-0.4, 0.44, 0.17, 0.03],
  ]) {
    const p = palm(hh, l);
    p.position.set(x, GY, z);
    p.rotation.y = rnd() * TAU;
    ground.add(p, contactAO(x, z, 0.03, { opacity: 0.5 }));
  }
  const wet = mesh(new THREE.CircleGeometry(0.112, 40), std(0x8a6034, { roughness: 0.45 }), -0.52, GY + 0.0018, 0.18);
  wet.rotation.x = -Math.PI / 2;
  wet.scale.set(1.3, 0.8, 1);
  const oasis = mesh(new THREE.CircleGeometry(0.09, 32), new THREE.MeshPhysicalMaterial({ color: 0x1d5458, roughness: 0.06, clearcoat: 1 }), -0.52, GY + 0.003, 0.18);
  oasis.rotation.x = -Math.PI / 2;
  oasis.scale.set(1.3, 0.8, 1);
  ground.add(wet, oasis);
  const fur = std(0xb98a58, { roughness: 0.9 });
  const camel = new THREE.Group();
  const cb = new THREE.CapsuleGeometry(0.018, 0.04, 6, 10);
  cb.rotateZ(Math.PI / 2);
  camel.add(mesh(cb, fur, 0, 0.06, 0));
  const hump = mesh(new THREE.SphereGeometry(0.018, 12, 8), fur, 0, 0.078, 0);
  hump.scale.set(1.2, 0.9, 0.9);
  camel.add(hump);
  for (const [x, z] of [
    [-0.024, -0.009],
    [-0.024, 0.009],
    [0.024, -0.009],
    [0.024, 0.009],
  ])
    camel.add(seg(V(x, 0.055, z), V(x, 0, z), 0.0035, fur));
  camel.add(seg(V(0.035, 0.065, 0), V(0.05, 0.1, 0), 0.006, fur));
  const chead = new THREE.CapsuleGeometry(0.007, 0.016, 4, 8);
  chead.rotateZ(Math.PI / 2);
  camel.add(mesh(chead, fur, 0.06, 0.103, 0));
  camel.position.set(0.55, GY, 0.32);
  camel.rotation.y = 2.2;
  camel.scale.setScalar(1.4);
  ground.add(shade(camel), contactAO(0.55, 0.32, 0.05, { opacity: 0.6, sx: 1.4, sz: 0.8 }));
  for (let i = 0; i < 6; i++) {
    const b = mesh(new THREE.BoxGeometry(0.04 + rnd() * 0.03, 0.02, 0.025), std(0xcfa66c, { roughness: 0.95 }), 0.05 + i * 0.045, GY + 0.01 + (i % 2) * 0.01, 0.5 - i * 0.015);
    b.rotation.y = rnd() * 0.4;
    ground.add(shade(b), contactAO(b.position.x, b.position.z, 0.035, { opacity: 0.45 }));
  }
  return {
    sky,
    pieces: [
      ["landmark", pyr],
      ["sphinx", sph],
      ["ground", ground],
    ],
    particles: [
      { type: "points", count: 280, size: 0.04, fall: 0.11, colors: ["#f2cf7a", "#e8b860", "#fff0c0", "#d9a24e"] },
      { type: "points", count: 70, size: 0.07, star: true, additive: true, colors: ["#ffe08a", "#fff4cc"], fall: 0.05, hover: 0.12 },
    ],
    plate: { text: "أهرامات الجيزة", style: "gold", trim: 0xc9a24e, ring: 0x9a6a3a },
  };
}

function treeColumn(h) {
  const g = new THREE.Group();
  const m = std(0xd9c7a3, { roughness: 0.55 });
  const flute = ctex(256, 256, (c, w, hh) => {
    for (let x = 0; x < w; x++) {
      const v = 0.5 + 0.5 * Math.cos((x / w) * TAU * 8);
      const l = Math.round(150 + 105 * v);
      c.fillStyle = `rgb(${l},${l},${l})`;
      c.fillRect(x, 0, 1, hh);
    }
    const top = c.createLinearGradient(0, 0, 0, hh * 0.35);
    top.addColorStop(0, "rgba(40,30,20,0.55)");
    top.addColorStop(1, "rgba(40,30,20,0)");
    c.fillStyle = top;
    c.fillRect(0, 0, w, hh * 0.35);
    const foot = c.createLinearGradient(0, hh * 0.85, 0, hh);
    foot.addColorStop(0, "rgba(40,30,20,0)");
    foot.addColorStop(1, "rgba(40,30,20,0.45)");
    c.fillStyle = foot;
    c.fillRect(0, hh * 0.85, w, hh * 0.15);
  });
  const trunkM = std(0xd9c7a3, { map: flute, bumpMap: flute, bumpScale: 1.5, roughness: 0.62 });
  const trunk = new THREE.LatheGeometry(
    Array.from({ length: 9 }, (_, i) => {
      const t = i / 8;
      return new THREE.Vector2(0.052 - t * 0.014 + (i === 0 ? 0.012 : 0), t * h * 0.6);
    }),
    16,
  );
  const tp = trunk.attributes.position;
  for (let i = 0; i < tp.count; i++) {
    const a = Math.atan2(tp.getZ(i), tp.getX(i));
    const k = 1 + 0.12 * Math.cos(a * 8);
    tp.setX(i, tp.getX(i) * k);
    tp.setZ(i, tp.getZ(i) * k);
  }
  trunk.computeVertexNormals();
  g.add(mesh(trunk, trunkM));
  g.add(mesh(new THREE.SphereGeometry(0.03, 12, 8), std(0x2e2418, { roughness: 1 }), 0, h * 0.8, 0));
  const knot = mesh(new THREE.OctahedronGeometry(0.056, 0), std(0xc9a45c, { roughness: 0.35, metalness: 0.45, flatShading: true }), 0, h * 0.6, 0);
  knot.scale.y = 1.45;
  knot.rotation.y = Math.PI / 4;
  g.add(knot);
  for (const yy of [h * 0.6 - 0.076, h * 0.6 + 0.076]) g.add(mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.009, 12), metal(0xc8a24a, 0.35), 0, yy, 0));
  g.add(mesh(new THREE.TorusGeometry(0.046, 0.007, 8, 20), metal(0xc8a24a, 0.35), 0, h * 0.25, 0).rotateX(Math.PI / 2));
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * TAU + 0.3;
    const mid = V(Math.cos(a) * 0.05, h * 0.8, Math.sin(a) * 0.05);
    g.add(seg(V(0, h * 0.62, 0), mid, 0.015, m));
    for (const da of [-0.32, 0, 0.32]) g.add(seg(mid, V(Math.cos(a + da) * 0.1, h, Math.sin(a + da) * 0.1), 0.008, m));
  }
  return shade(g);
}

function buildBarcelona() {
  seed = 47;
  const sky = skyPanel(
    skyTex((c, w, h) => {
      c.fillStyle = "#a89c88";
      c.fillRect(0, 0, w, h);
      c.strokeStyle = "rgba(150,130,100,0.2)";
      c.lineWidth = 2;
      for (let y = 20; y < h; y += 34) {
        c.beginPath();
        c.moveTo(0, y);
        c.lineTo(w, y);
        c.stroke();
      }
      noise(c, w, h, 2500, ["rgba(120,100,70,0.08)", "rgba(255,255,255,0.06)"], 4);
      const bays = 8;
      const bw = w / bays;
      const hues = [6, 22, 14, 30, 200, 150, 215, 165];
      const arch = (x, top, ww, bot) => {
        c.beginPath();
        c.moveTo(x, bot);
        c.lineTo(x, top + ww * 0.5);
        c.quadraticCurveTo(x, top, x + ww / 2, top - ww * 0.45);
        c.quadraticCurveTo(x + ww, top, x + ww, top + ww * 0.5);
        c.lineTo(x + ww, bot);
        c.closePath();
      };
      const rose = (cx, cy, r, hue0, span) => {
        c.fillStyle = "#a2957e";
        c.beginPath();
        c.arc(cx, cy, r + 12, 0, TAU);
        c.fill();
        for (let ring = 0; ring < 3; ring++) {
          const rr = r * (1 - ring * 0.3);
          for (let k = 0; k < 16; k++) {
            c.fillStyle = `hsl(${hue0 + (k / 16) * span + ring * 20},88%,${55 + ring * 6}%)`;
            c.beginPath();
            c.moveTo(cx, cy);
            c.arc(cx, cy, rr, (k / 16) * TAU, ((k + 1) / 16) * TAU);
            c.closePath();
            c.fill();
            c.strokeStyle = "#3a3026";
            c.lineWidth = 2;
            c.stroke();
          }
        }
        c.fillStyle = "#fff3c4";
        c.beginPath();
        c.arc(cx, cy, r * 0.14, 0, TAU);
        c.fill();
        c.strokeStyle = "#8e816c";
        c.lineWidth = 8;
        c.beginPath();
        c.arc(cx, cy, r + 4, 0, TAU);
        c.stroke();
      };
      for (let i = 0; i < bays; i++) {
        const x0 = i * bw;
        const cx = x0 + bw / 2;
        const hue = hues[i];
        const pil = c.createLinearGradient(x0 - 14, 0, x0 + 14, 0);
        pil.addColorStop(0, "rgba(150,130,100,0.3)");
        pil.addColorStop(0.5, "rgba(214,204,184,0.35)");
        pil.addColorStop(1, "rgba(150,130,100,0.25)");
        c.fillStyle = pil;
        c.fillRect(x0 - 14, h * 0.18, 28, h);
        const ww = bw * 0.6;
        const x = cx - ww / 2;
        const top = h * 0.44;
        const bot = h * 0.8;
        c.save();
        arch(x, top, ww, bot);
        c.clip();
        const cell = 13;
        for (let yy = top - ww * 0.5; yy < bot; yy += cell)
          for (let xx = x; xx < x + ww; xx += cell) {
            const k = (yy - top) / (bot - top);
            c.fillStyle = `hsl(${hue + (rnd() - 0.5) * 18},${72 + rnd() * 14}%,${56 - k * 14 + (rnd() - 0.5) * 16}%)`;
            c.fillRect(xx, yy, cell, cell);
          }
        const deepen = c.createLinearGradient(x, 0, x + ww, 0);
        deepen.addColorStop(0, "rgba(24,12,30,0.55)");
        deepen.addColorStop(0.25, "rgba(24,12,30,0)");
        deepen.addColorStop(0.75, "rgba(24,12,30,0)");
        deepen.addColorStop(1, "rgba(24,12,30,0.55)");
        c.fillStyle = deepen;
        c.fillRect(x, top - ww, ww, bot);
        c.strokeStyle = "rgba(34,26,20,0.85)";
        c.lineWidth = 2.5;
        for (let yy = top - ww * 0.5; yy < bot; yy += cell * 2) {
          c.beginPath();
          c.moveTo(x, yy);
          c.lineTo(x + ww, yy);
          c.stroke();
        }
        c.lineWidth = 4;
        for (const f of [1 / 3, 2 / 3]) {
          c.beginPath();
          c.moveTo(x + ww * f, top - ww * 0.5);
          c.lineTo(x + ww * f, bot);
          c.stroke();
        }
        const sh = c.createLinearGradient(x, 0, x + ww, 0);
        sh.addColorStop(0, "rgba(255,255,255,0)");
        sh.addColorStop(0.45, "rgba(255,255,240,0.3)");
        sh.addColorStop(1, "rgba(255,255,255,0)");
        c.fillStyle = sh;
        c.fillRect(x, top - ww, ww, bot);
        c.restore();
        c.fillStyle = "#968a74";
        c.fillRect(cx - 5, top + ww * 0.32, 10, bot - top);
        c.strokeStyle = "#968a74";
        c.lineWidth = 7;
        c.beginPath();
        c.arc(cx, top + ww * 0.08, ww * 0.2, 0, TAU);
        c.stroke();
        for (const dx of [-1, 1]) {
          c.beginPath();
          c.moveTo(cx, top + ww * 0.32);
          c.quadraticCurveTo(cx + dx * ww * 0.25, top + ww * 0.05, cx + dx * ww * 0.5, top + ww * 0.45);
          c.stroke();
        }
        arch(x, top, ww, bot);
        c.lineWidth = 16;
        c.strokeStyle = "#5a4c3c";
        c.stroke();
        c.lineWidth = 6;
        c.strokeStyle = "#b8a88c";
        c.stroke();
        c.lineWidth = 2;
        c.strokeStyle = "rgba(30,22,14,0.7)";
        c.stroke();
        if (i % 2 === 0) rose(cx + bw / 2, h * 0.3, bw * 0.24, i < 4 ? 0 : 150, i < 4 ? 40 : 70);
      }
      const by = h * 0.82;
      c.fillStyle = "#918672";
      c.fillRect(0, by, w, h - by);
      c.fillStyle = "#a49985";
      c.fillRect(0, by, w, 14);
      c.fillStyle = "rgba(90,70,40,0.25)";
      c.fillRect(0, by + 14, w, 4);
      for (let x = 6; x < w; x += 22) {
        const g = c.createLinearGradient(x, 0, x + 12, 0);
        g.addColorStop(0, "#857a66");
        g.addColorStop(0.5, "#ada18b");
        g.addColorStop(1, "#7e735f");
        c.fillStyle = g;
        c.beginPath();
        c.ellipse(x + 6, by + 44, 6, 24, 0, 0, TAU);
        c.fill();
      }
      c.fillStyle = "#9e927e";
      c.fillRect(0, by + 66, w, 10);
    }),
    0xd9ccb4,
  );
  sky.traverse((o) => o.material?.isMeshBasicMaterial && o.material.color.set(0xc4bcb2));
  const ground = new THREE.Group();
  ground.add(
    terrain(
      ctex(1024, 1024, (c, w, h) => {
        c.fillStyle = "#e2d6be";
        c.fillRect(0, 0, w, h);
        c.strokeStyle = "rgba(150,130,100,0.18)";
        for (let i = 0; i < 60; i++) {
          c.lineWidth = 0.6 + rnd() * 1.4;
          c.beginPath();
          let x = rnd() * w;
          let y = rnd() * h;
          c.moveTo(x, y);
          for (let k = 0; k < 7; k++) c.quadraticCurveTo(x + (rnd() - 0.5) * 60, y + (rnd() - 0.5) * 60, (x += (rnd() - 0.3) * 90), (y += (rnd() - 0.5) * 50));
          c.stroke();
        }
        c.strokeStyle = "rgba(120,95,60,0.28)";
        c.lineWidth = 2;
        for (let r = 60; r < w; r += 60) {
          c.beginPath();
          c.arc(w / 2, h / 2, r, 0, TAU);
          c.stroke();
        }
        for (let k = 0; k < 24; k++) {
          const a = (k / 24) * TAU;
          c.beginPath();
          c.moveTo(w / 2, h / 2);
          c.lineTo(w / 2 + Math.cos(a) * w, h / 2 + Math.sin(a) * h);
          c.stroke();
        }
        c.save();
        c.filter = "blur(40px)";
        for (let i = 0; i < 18; i++) {
          const warm = i % 2 === 0;
          c.fillStyle = warm ? pick(["rgba(236,110,60,0.32)", "rgba(244,170,70,0.3)", "rgba(226,80,60,0.28)"]) : pick(["rgba(60,120,220,0.3)", "rgba(60,180,170,0.28)", "rgba(80,140,230,0.3)"]);
          const sx = warm ? w * (0.05 + rnd() * 0.32) : w * (0.63 + rnd() * 0.32);
          c.beginPath();
          c.ellipse(sx, h * (0.15 + rnd() * 0.7), 90, 40, (warm ? 0.6 : -0.6) + (rnd() - 0.5) * 0.4, 0, TAU);
          c.fill();
        }
        c.restore();
      }),
      ["#d8cbb2", "#9c8c70"],
      0.1,
      null,
      { sideDraw: strata(["#efe6d4", "#e2d4bc", "#d2c0a2", "#bfa988", "#a48e6e"], { veins: 34, vein: "rgba(150,124,90,0.35)", line: "rgba(110,90,60,0.2)" }) },
    ),
  );
  const nave = new THREE.Group();
  const stone = std(0xd8c8a8, { roughness: 0.55 });
  for (let k = 0; k < 4; k++) {
    nave.add(mesh(new THREE.BoxGeometry(0.4 - k * 0.07, 0.022, 0.24 - k * 0.04), stone, 0, 0.011 + k * 0.022, -0.31 + k * 0.012));
    nave.add(mesh(new THREE.BoxGeometry(0.4 - k * 0.07 + 0.004, 0.004, 0.004), metal(0xc8a24a, 0.4), 0, 0.02 + k * 0.022, -0.31 + k * 0.012 + (0.12 - k * 0.02)));
  }
  const A = 0.088;
  nave.add(mesh(new THREE.BoxGeometry(0.12, 0.05, 0.06), std(0xf6f1e6, { roughness: 0.4 }), 0, A + 0.025, -0.27));
  nave.add(mesh(new THREE.BoxGeometry(0.13, 0.006, 0.07), metal(0xd8b45a), 0, A + 0.053, -0.27));
  for (const sx of [-1, 1]) {
    nave.add(mesh(new THREE.CylinderGeometry(0.003, 0.004, 0.05, 6), metal(0xd8b45a), sx * 0.05, A + 0.081, -0.27));
    nave.add(mesh(new THREE.SphereGeometry(0.005, 8, 6), new THREE.MeshStandardMaterial({ color: 0xfff0b0, emissive: 0xffc040, emissiveIntensity: 2 }), sx * 0.05, A + 0.11, -0.27));
  }
  const cross = new THREE.Group();
  cross.add(mesh(new THREE.BoxGeometry(0.008, 0.07, 0.006), metal(0xd8b45a)), mesh(new THREE.BoxGeometry(0.04, 0.008, 0.006), metal(0xd8b45a), 0, 0.015, 0));
  cross.position.set(0, A + 0.12, -0.29);
  nave.add(cross);
  const gold = metal(0xd8b45a, 0.3);
  const cz = -0.27;
  const ctop = A + 0.27;
  const umb = new THREE.Group();
  const cream = std(0xc8902e, { roughness: 0.4, metalness: 0.35, side: THREE.DoubleSide });
  const umbG = new THREE.LatheGeometry(Array.from({ length: 10 }, (_, i) => {
    const t = i / 9;
    return new THREE.Vector2(0.006 + t * 0.12, 0.06 * (1 - t) ** 1.6);
  }), 7);
  umb.add(mesh(umbG, cream));
  for (let k = 0; k < 7; k++) {
    const a = (k / 7) * TAU;
    umb.add(seg(V(Math.sin(a) * 0.126, 0, Math.cos(a) * 0.126), V(0, 0.06, 0), 0.0026, std(0x7a2a22, { roughness: 0.5 })));
    const b = (k / 7 + 1 / 14) * TAU;
    const tip = mesh(new THREE.ConeGeometry(0.012, 0.026, 4), gold, Math.sin(b) * 0.112, -0.016, Math.cos(b) * 0.112);
    tip.rotation.x = Math.PI;
    umb.add(tip);
    umb.add(mesh(new THREE.SphereGeometry(0.0065, 8, 6), new THREE.MeshStandardMaterial({ color: 0xfff0b0, emissive: 0xffc040, emissiveIntensity: 2.4 }), Math.sin(a) * 0.126, -0.006, Math.cos(a) * 0.126));
    const grape = mesh(new THREE.SphereGeometry(0.007, 8, 6), std(0x6a2a5a, { roughness: 0.4 }), Math.sin(b) * 0.09, -0.012, Math.cos(b) * 0.09);
    grape.scale.y = 1.5;
    umb.add(grape);
  }
  umb.add(mesh(new THREE.CylinderGeometry(0.127, 0.127, 0.012, 7, 1, true), std(0xb8322a, { roughness: 0.6, side: THREE.DoubleSide }), 0, -0.004, 0));
  umb.add(mesh(new THREE.SphereGeometry(0.014, 12, 8), gold, 0, 0.066, 0));
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * TAU;
    umb.add(seg(V(Math.sin(a) * 0.05, 0.035, Math.cos(a) * 0.05), V(0, 0.3, 0), 0.0008, std(0x2a2a2a)));
  }
  const hang = new THREE.Group();
  hang.add(mesh(new THREE.BoxGeometry(0.005, 0.05, 0.004), gold), mesh(new THREE.BoxGeometry(0.03, 0.005, 0.004), gold, 0, 0.012, 0));
  hang.position.set(0, -0.06, 0);
  umb.add(hang, seg(V(0, -0.035, 0), V(0, 0, 0), 0.0006, std(0x2a2a2a)));
  umb.position.set(0, ctop, cz);
  umb.scale.setScalar(1.5);
  nave.add(umb);
  for (const sx of [-1, 1])
    for (let r = 0; r < 3; r++) {
      const pew = new THREE.Group();
      const wd = std(0x8a5a34, { roughness: 0.7 });
      pew.add(mesh(new THREE.BoxGeometry(0.16, 0.006, 0.03), wd, 0, 0.025, 0), mesh(new THREE.BoxGeometry(0.16, 0.03, 0.005), wd, 0, 0.04, 0.015));
      for (const ex of [-1, 1]) pew.add(mesh(new THREE.BoxGeometry(0.005, 0.045, 0.032), wd, ex * 0.08, 0.0225, 0));
      pew.position.set(sx * 0.14, 0, -0.08 + r * 0.09);
      nave.add(pew);
    }
  shade(nave);
  nave.add(contactAO(0, -0.31, 0.24, { opacity: 0.6, sx: 1, sz: 0.62, y: 0.002 }));
  for (const sx of [-1, 1]) for (let r = 0; r < 3; r++) nave.add(contactAO(sx * 0.14, -0.08 + r * 0.09, 0.09, { opacity: 0.5, sx: 1, sz: 0.3, y: 0.002 }));
  nave.position.y = GY;
  const cols = new THREE.Group();
  for (const [x, z] of [
    [-0.3, -0.5],
    [0.3, -0.5],
    [-0.54, -0.3],
    [0.54, -0.3],
    [-0.64, -0.02],
    [0.64, -0.02],
    [-0.58, 0.26],
    [0.58, 0.26],
    [-0.4, 0.45],
    [0.4, 0.45],
  ]) {
    const t = treeColumn(0.88);
    t.position.set(x, GY, z);
    cols.add(t, contactAO(x, z, 0.1, { opacity: 0.6 }));
  }
  const prof = [];
  for (let i = 0; i <= 16; i++) {
    const t = i / 16;
    prof.push(new THREE.Vector2(0.001 + t * 0.7, 0.12 * (1 - t * t)));
  }
  const vg = new THREE.LatheGeometry(prof, 120);
  const vp = vg.attributes.position;
  for (let i = 0; i < vp.count; i++) {
    const x = vp.getX(i);
    const z = vp.getZ(i);
    const r = Math.hypot(x, z) / 0.7;
    const a = Math.atan2(z, x);
    const k = 1 + 0.07 * Math.cos(a * 12) * r;
    vp.setX(i, x * k);
    vp.setZ(i, z * k);
    vp.setY(i, vp.getY(i) - Math.max(0, Math.cos(a * 12)) * r * r * 0.11);
  }
  vg.computeVertexNormals();
  const vaultTex = ctex(1024, 1024, (c, w, h) => {
    const cx = w / 2;
    const cy = h / 2;
    const bg = c.createRadialGradient(cx, cy, 0, cx, cy, w / 2);
    bg.addColorStop(0, "#f2e6c8");
    bg.addColorStop(0.4, "#d8c6a0");
    bg.addColorStop(1, "#9c8a6c");
    c.fillStyle = bg;
    c.fillRect(0, 0, w, h);
    const star = (x, y, r, pts, rot) => {
      c.beginPath();
      for (let i = 0; i < pts * 2; i++) {
        const a = rot + (i / (pts * 2)) * TAU;
        const rr = i % 2 ? r * 0.55 : r;
        c.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
      }
      c.closePath();
    };
    for (const [rr, n, sz, pts] of [
      [0.16, 8, 30, 8],
      [0.28, 12, 34, 6],
      [0.4, 16, 28, 8],
    ])
      for (let k = 0; k < n; k++) {
        const a = ((k + 0.5) / n) * TAU;
        const x = cx + Math.cos(a) * rr * w;
        const y = cy + Math.sin(a) * rr * h;
        star(x, y, sz * 1.35, pts, a);
        c.fillStyle = "rgba(60,46,30,0.55)";
        c.fill();
        star(x, y, sz, pts, a);
        const o = c.createRadialGradient(x, y, 0, x, y, sz);
        o.addColorStop(0, "#fffbe6");
        o.addColorStop(0.5, "#f4dc9a");
        o.addColorStop(1, "#b89a5a");
        c.fillStyle = o;
        c.fill();
        c.strokeStyle = "rgba(70,52,30,0.7)";
        c.lineWidth = 2;
        c.stroke();
      }
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * TAU;
      const g = c.createLinearGradient(cx, cy, cx + Math.cos(a) * w * 0.5, cy + Math.sin(a) * h * 0.5);
      g.addColorStop(0, "rgba(70,50,28,0.2)");
      g.addColorStop(1, "rgba(70,50,28,0.65)");
      c.strokeStyle = g;
      c.lineWidth = 7;
      c.beginPath();
      c.moveTo(cx, cy);
      c.lineTo(cx + Math.cos(a) * w, cy + Math.sin(a) * h);
      c.stroke();
      c.strokeStyle = "rgba(255,240,210,0.35)";
      c.lineWidth = 2;
      c.beginPath();
      c.moveTo(cx + Math.cos(a + 0.008) * 20, cy + Math.sin(a + 0.008) * 20);
      c.lineTo(cx + Math.cos(a + 0.008) * w, cy + Math.sin(a + 0.008) * h);
      c.stroke();
    }
  });
  vaultTex.center.set(0.5, 0.5);
  const uv = vg.attributes.uv;
  for (let i = 0; i < vp.count; i++) uv.setXY(i, 0.5 + vp.getX(i) / 1.5, 0.5 + vp.getZ(i) / 1.5);
  const vault = mesh(vg, new THREE.MeshStandardMaterial({ map: vaultTex, bumpMap: vaultTex, bumpScale: 3, roughnessMap: grainTex(256, 10, 120, 255), side: THREE.DoubleSide, roughness: 0.7, metalness: 0.05, emissive: 0xffe2a0, emissiveMap: vaultTex, emissiveIntensity: 0.22 }), 0, GY + 0.9, 0);
  const sun = mesh(new THREE.SphereGeometry(0.04, 16, 12), new THREE.MeshStandardMaterial({ color: 0xfff6d0, emissive: 0xffd060, emissiveIntensity: 2.2 }), 0, GY + 1.03, 0);
  const vaultG = shade(new THREE.Group().add(vault, sun));
  const rim = [];
  for (let i = 0; i <= 240; i++) {
    const a = (i / 240) * TAU;
    const k = 1 + 0.07 * Math.cos(a * 12);
    rim.push(V(Math.cos(a) * 0.7 * k, GY + 0.9 - Math.max(0, Math.cos(a * 12)) * 0.11 + 0.003, Math.sin(a) * 0.7 * k));
  }
  vaultG.add(shade(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(rim, true), 480, 0.008, 6, true), gold)));
  const horn = new THREE.LatheGeometry(
    Array.from({ length: 10 }, (_, i) => {
      const y = -0.07 * (i / 9);
      return new THREE.Vector2(Math.sqrt(0.012 ** 2 + (y * 0.75) ** 2), y);
    }),
    18,
  );
  const hornMat = new THREE.MeshStandardMaterial({ color: 0xe8c26a, metalness: 0.5, roughness: 0.3, emissive: 0xffd27a, emissiveIntensity: 0.35, side: THREE.DoubleSide });
  for (let k = 0; k < 12; k++) {
    const a = ((k + 0.5) / 12) * TAU;
    const r = k % 2 ? 0.44 : 0.26;
    const t = r / 0.7;
    const hm = mesh(horn, hornMat, Math.cos(a) * r, GY + 0.9 + 0.12 * (1 - t * t) - 0.004, Math.sin(a) * r);
    vaultG.add(hm, mesh(new THREE.CircleGeometry(0.05, 18), new THREE.MeshBasicMaterial({ color: 0xfff6d8, side: THREE.DoubleSide }), hm.position.x, hm.position.y - 0.07, hm.position.z).rotateX(Math.PI / 2));
  }
  const wallDraw = (glow) => (c, w, h) => {
    c.fillStyle = glow ? "#000" : "#ece1cb";
    c.fillRect(0, 0, w, h);
    if (!glow) {
      c.strokeStyle = "rgba(150,130,100,0.22)";
      c.lineWidth = 2;
      for (let y = 10; y < h; y += 26) {
        c.beginPath();
        c.moveTo(0, y);
        c.lineTo(w, y);
        c.stroke();
      }
    }
    const bays = 12;
    const bw = w / bays;
    const top = h * 0.14;
    if (!glow) {
      c.fillStyle = "#e4d7bd";
      c.fillRect(0, 0, w, top);
      c.fillStyle = "#f5ecda";
      c.fillRect(0, top - 8, w, 8);
      c.fillRect(0, 0, w, 6);
      for (let x = 4; x < w; x += 18) {
        const g = c.createLinearGradient(x, 0, x + 10, 0);
        g.addColorStop(0, "#bcae92");
        g.addColorStop(0.5, "#f6eedd");
        g.addColorStop(1, "#b5a68a");
        c.fillStyle = g;
        c.beginPath();
        c.ellipse(x + 5, top * 0.5 + 2, 5, top * 0.3, 0, 0, TAU);
        c.fill();
      }
    }
    for (let i = 0; i < bays; i++) {
      const x0 = i * bw;
      const cx = x0 + bw / 2;
      const hue = i < bays / 2 ? [200, 150, 215, 165, 190, 140][i] : [4, 24, 14, 32, 8, 20][i - bays / 2];
      if (!glow) {
        const pil = c.createLinearGradient(x0 - 10, 0, x0 + 10, 0);
        pil.addColorStop(0, "rgba(140,120,90,0.35)");
        pil.addColorStop(0.5, "rgba(255,255,255,0.7)");
        pil.addColorStop(1, "rgba(140,120,90,0.3)");
        c.fillStyle = pil;
        c.fillRect(x0 - 10, top, 20, h);
      }
      const rr = bw * 0.2;
      const ry = top + h * 0.15;
      for (let ring = 0; ring < 3; ring++)
        for (let k = 0; k < 12; k++) {
          c.fillStyle = `hsl(${hue + (k % 3) * 6 + ring * 8},88%,${56 + ring * 8}%)`;
          c.beginPath();
          c.moveTo(cx, ry);
          c.arc(cx, ry, rr * (1 - ring * 0.32), (k / 12) * TAU, ((k + 1) / 12) * TAU);
          c.closePath();
          c.fill();
        }
      if (!glow) {
        c.strokeStyle = "#d4c6ab";
        c.lineWidth = 6;
        c.beginPath();
        c.arc(cx, ry, rr + 3, 0, TAU);
        c.stroke();
        c.lineWidth = 1.5;
        c.strokeStyle = "#3a3026";
        for (let k = 0; k < 12; k++) {
          c.beginPath();
          c.moveTo(cx, ry);
          c.lineTo(cx + Math.cos((k / 12) * TAU) * rr, ry + Math.sin((k / 12) * TAU) * rr);
          c.stroke();
        }
      }
      for (const dx of [-1, 1]) {
        const lw = bw * 0.2;
        const lx = cx + dx * bw * 0.14 - lw / 2;
        const lt = ry + rr + h * 0.08;
        const lb = h * 0.9;
        c.save();
        c.beginPath();
        c.moveTo(lx, lb);
        c.lineTo(lx, lt + lw * 0.6);
        c.quadraticCurveTo(lx, lt, lx + lw / 2, lt - lw * 0.5);
        c.quadraticCurveTo(lx + lw, lt, lx + lw, lt + lw * 0.6);
        c.lineTo(lx + lw, lb);
        c.closePath();
        c.clip();
        for (let yy = lt - lw; yy < lb; yy += 9)
          for (let xx = lx; xx < lx + lw; xx += 9) {
            const k = (yy - lt) / (lb - lt);
            c.fillStyle = `hsl(${hue + (rnd() - 0.5) * 16},${72 + rnd() * 14}%,${58 - k * 14 + (rnd() - 0.5) * 14}%)`;
            c.fillRect(xx, yy, 9, 9);
          }
        const deepen = c.createLinearGradient(lx, 0, lx + lw, 0);
        deepen.addColorStop(0, "rgba(20,10,26,0.6)");
        deepen.addColorStop(0.3, "rgba(20,10,26,0)");
        deepen.addColorStop(0.7, "rgba(20,10,26,0)");
        deepen.addColorStop(1, "rgba(20,10,26,0.6)");
        c.fillStyle = deepen;
        c.fillRect(lx, lt - lw, lw, lb);
        c.strokeStyle = "rgba(24,18,12,0.85)";
        c.lineWidth = 2;
        for (let yy = lt - lw; yy < lb; yy += 18) {
          c.beginPath();
          c.moveTo(lx, yy);
          c.lineTo(lx + lw, yy);
          c.stroke();
        }
        c.beginPath();
        c.moveTo(lx + lw / 2, lt - lw);
        c.lineTo(lx + lw / 2, lb);
        c.stroke();
        c.restore();
        if (!glow) {
          c.strokeStyle = "#4e4234";
          c.lineWidth = 6;
          c.beginPath();
          c.moveTo(lx, lb);
          c.lineTo(lx, lt + lw * 0.6);
          c.quadraticCurveTo(lx, lt, lx + lw / 2, lt - lw * 0.5);
          c.quadraticCurveTo(lx + lw, lt, lx + lw, lt + lw * 0.6);
          c.lineTo(lx + lw, lb);
          c.stroke();
          c.strokeStyle = "rgba(200,186,160,0.8)";
          c.lineWidth = 1.5;
          c.stroke();
        }
      }
    }
    if (!glow) {
      c.fillStyle = "#d9ccb2";
      c.fillRect(0, h * 0.92, w, h * 0.08);
    }
  };
  seed = 91;
  const wallTex = ctex(2048, 512, wallDraw(false));
  seed = 91;
  const wallGlow = ctex(2048, 512, wallDraw(true));
  const WH = 0.44;
  const apse = new THREE.Group();
  apse.add(mesh(new THREE.CylinderGeometry(0.76, 0.76, WH, 120, 1, true), new THREE.MeshStandardMaterial({ map: wallTex, emissiveMap: wallGlow, emissive: 0xffffff, emissiveIntensity: 0.55, roughness: 0.75, side: THREE.BackSide }), 0, GY + WH / 2, 0));
  apse.add(mesh(new THREE.CylinderGeometry(0.775, 0.775, 0.018, 120, 1, true), std(0xf2e8d4, { roughness: 0.6, side: THREE.BackSide }), 0, GY + WH + 0.006, 0));
  apse.traverse((o) => (o.userData.noAO = true));
  const shaft = (warm) =>
    ctex(64, 256, (c, w, hh) => {
      const g = c.createLinearGradient(0, 0, 0, hh);
      g.addColorStop(0, warm ? "rgba(255,150,80,0.9)" : "rgba(90,170,255,0.9)");
      g.addColorStop(1, "rgba(0,0,0,0)");
      c.fillStyle = g;
      c.fillRect(0, 0, w, hh);
      const e = c.createLinearGradient(0, 0, w, 0);
      e.addColorStop(0, "rgba(0,0,0,1)");
      e.addColorStop(0.5, "rgba(0,0,0,0)");
      e.addColorStop(1, "rgba(0,0,0,1)");
      c.globalCompositeOperation = "destination-out";
      c.fillStyle = e;
      c.fillRect(0, 0, w, hh);
    });
  const beams = new THREE.Group();
  for (const [side, n] of [
    [-1, 3],
    [1, 3],
  ]) {
    const mat = new THREE.MeshBasicMaterial({ map: shaft(side < 0), transparent: true, opacity: 0.22, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false });
    for (let i = 0; i < n; i++) {
      const z = -0.3 + i * 0.28;
      const b = mesh(new THREE.PlaneGeometry(0.1, 0.62), mat, side * 0.48, GY + 0.28, z);
      b.rotation.set(0, side * 0.35, side * 0.55);
      b.userData.noAO = true;
      beams.add(b);
    }
  }
  apse.add(beams);
  return {
    sky,
    pieces: [
      ["landmark", nave],
      ["apse", apse],
      ["columns", cols],
      ["vault", vaultG],
      ["ground", ground],
    ],
    light: {
      base: "day",
      k: 0.58,
      tint: 0xe8e0d6,
      env: 0.6,
      points: [
        [-0.5, GY + 0.32, -0.05, 0xff8a48, 0.9, 0.8],
        [-0.4, GY + 0.12, 0.25, 0xffb060, 0.5, 0.6],
        [0.5, GY + 0.32, -0.05, 0x4aa0ff, 0.9, 0.8],
        [0.4, GY + 0.12, 0.25, 0x48d0c0, 0.5, 0.6],
      ],
    },
    particles: [
      { type: "leaf", shape: "glint", count: 110, size: 0.05, fall: 0.1, colors: ["#d86a50", "#e8a050", "#ecc868", "#5a88d8", "#5ab8d8", "#58b88a", "#a07ad0"], glow: 0.35, additive: true, fade: [0.5, 0.6] },
      { type: "points", count: 60, size: 0.07, star: true, additive: true, colors: ["#fff2c0", "#ffffff"], fall: 0.05, hover: 0.12 },
    ],
    plate: { text: "Sagrada Família", style: "green", trim: 0x4f9a76, ring: 0x3f6a54 },
  };
}

function figure(pose) {
  const g = new THREE.Group();
  const m = std(0x2b2a36, { roughness: 0.7 });
  for (const sx of [-1, 1]) g.add(seg(V(sx * 0.008, 0, 0), V(sx * 0.006, 0.046, 0), 0.0055, m));
  g.add(mesh(new THREE.CapsuleGeometry(0.011, 0.03, 4, 10), m, 0, 0.066, 0));
  g.add(mesh(new THREE.SphereGeometry(0.009, 12, 10), m, 0, 0.1, 0));
  for (const sx of [-1, 1]) {
    if (pose === "up") g.add(seg(V(sx * 0.012, 0.08, 0), V(sx * 0.026, 0.118, 0), 0.0042, m));
    else if (pose === "cam" && sx > 0) {
      g.add(seg(V(0.012, 0.08, 0), V(0.008, 0.094, 0.02), 0.0042, m));
      g.add(mesh(new THREE.BoxGeometry(0.014, 0.01, 0.01), std(0x111114), 0.002, 0.098, 0.024));
    } else g.add(seg(V(sx * 0.013, 0.08, 0), V(sx * 0.017, 0.048, 0.004), 0.0042, m));
  }
  if (pose === "cam") g.add(mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.003, 14), m, 0, 0.107, 0), mesh(new THREE.CylinderGeometry(0.007, 0.008, 0.008, 12), m, 0, 0.111, 0));
  return shade(g);
}

function roundBox(w, h, d, r) {
  const sh = new THREE.Shape();
  const x = -w / 2 + r;
  const y = -h / 2 + r;
  sh.moveTo(x, -h / 2);
  sh.lineTo(w / 2 - r, -h / 2);
  sh.quadraticCurveTo(w / 2, -h / 2, w / 2, y);
  sh.lineTo(w / 2, h / 2 - r);
  sh.quadraticCurveTo(w / 2, h / 2, w / 2 - r, h / 2);
  sh.lineTo(x, h / 2);
  sh.quadraticCurveTo(-w / 2, h / 2, -w / 2, h / 2 - r);
  sh.lineTo(-w / 2, y);
  sh.quadraticCurveTo(-w / 2, -h / 2, x, -h / 2);
  const b = Math.min(r * 0.6, d * 0.2);
  const geo = new THREE.ExtrudeGeometry(sh, { depth: d - 2 * b, bevelEnabled: true, bevelSize: b, bevelThickness: b, bevelSegments: 3, curveSegments: 6 });
  geo.translate(0, 0, -(d - 2 * b) / 2);
  geo.computeVertexNormals();
  return geo;
}

function car({ body, glass = 0x26323e, rack = false, taxi = false, round = false }) {
  const g = new THREE.Group();
  const bm = std(body, { roughness: 0.35, metalness: 0.25 });
  const dark = std(0x1c1c20, { roughness: 0.8 });
  g.add(mesh(round ? roundBox(0.16, 0.038, 0.076, 0.012) : new THREE.BoxGeometry(0.16, 0.038, 0.076), bm, 0, 0.036, 0));
  g.add(mesh(round ? roundBox(0.1, 0.036, 0.07, 0.01) : new THREE.BoxGeometry(0.1, 0.036, 0.07), std(glass, { roughness: 0.08, metalness: 0.4 }), -0.012, 0.073, 0));
  g.add(mesh(new THREE.BoxGeometry(0.108, 0.007, 0.074), bm, -0.012, 0.094, 0));
  for (const x of [-0.058, 0.034]) for (const z of [-0.034, 0.034]) g.add(mesh(new THREE.BoxGeometry(0.006, 0.036, 0.006), bm, x, 0.073, z));
  for (const x of [-0.052, 0.052])
    for (const z of [-0.039, 0.039]) {
      const w = mesh(new THREE.CylinderGeometry(0.019, 0.019, 0.014, 18), dark, x, 0.019, z);
      w.rotation.x = Math.PI / 2;
      const hub = mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.015, 12), metal(0xc8c8cc), x, 0.019, z);
      hub.rotation.x = Math.PI / 2;
      g.add(w, hub);
    }
  const lamp = new THREE.MeshStandardMaterial({ color: 0xfff6d8, emissive: 0xfff0c0, emissiveIntensity: 1.6 });
  for (const z of [-0.025, 0.025]) g.add(mesh(new THREE.BoxGeometry(0.004, 0.01, 0.014), lamp, 0.081, 0.042, z), mesh(new THREE.BoxGeometry(0.004, 0.008, 0.012), new THREE.MeshStandardMaterial({ color: 0xff3030, emissive: 0xff2020, emissiveIntensity: 1.2 }), -0.081, 0.042, z));
  g.add(mesh(new THREE.BoxGeometry(0.008, 0.012, 0.08), dark, 0.082, 0.022, 0), mesh(new THREE.BoxGeometry(0.008, 0.012, 0.08), dark, -0.082, 0.022, 0));
  if (rack) {
    g.add(mesh(new THREE.BoxGeometry(0.09, 0.004, 0.062), dark, -0.012, 0.101, 0));
    g.add(mesh(new THREE.BoxGeometry(0.05, 0.016, 0.04), std(0x5a6a7a), -0.02, 0.11, 0));
    const sp = mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.008, 18), std(0x8c8478, { roughness: 0.7 }), -0.085, 0.05, 0);
    sp.rotation.z = Math.PI / 2;
    const spHub = mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.009, 12), metal(0xc8c8cc), -0.086, 0.05, 0);
    spHub.rotation.z = Math.PI / 2;
    g.add(sp, spHub);
  }
  if (taxi) {
    g.add(mesh(new THREE.BoxGeometry(0.026, 0.012, 0.016), new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff2b0, emissiveIntensity: 0.8 }), -0.012, 0.104, 0));
    g.add(mesh(new THREE.BoxGeometry(0.16, 0.006, 0.077), std(0x1c1c20), 0, 0.03, 0));
  }
  return shade(g);
}

function mirrored(objs, depth, k = 0.58, fade = 0) {
  const lo = new THREE.Plane(V(0, 1, 0), -(GY - depth));
  const hi = new THREE.Plane(V(0, -1, 0), GY);
  const g = new THREE.Group();
  for (const o of objs) {
    const c = o.clone(true);
    c.traverse((m) => {
      if (!m.isMesh) return;
      m.castShadow = m.receiveShadow = false;
      m.material = (Array.isArray(m.material) ? m.material : [m.material]).map((x) => {
        const y = x.clone();
        y.clippingPlanes = [lo, hi];
        if (y.color) y.color.multiplyScalar(0.85);
        if (fade) {
          y.transparent = true;
          y.depthWrite = false;
          y.userData.noGrade = false;
          y.customProgramCacheKey = () => "mirror-fade-" + fade;
          y.onBeforeCompile = (sh) => {
            sh.vertexShader = "varying float vWy;\n" + sh.vertexShader.replace("#include <project_vertex>", "#include <project_vertex>\nvWy = (modelMatrix * vec4(transformed, 1.0)).y;");
            sh.fragmentShader = "varying float vWy;\n" + sh.fragmentShader.replace("#include <dithering_fragment>", `#include <dithering_fragment>\ngl_FragColor.a *= 0.5 * (1.0 - smoothstep(0.0, ${fade.toFixed(3)}, ${GY.toFixed(4)} - vWy));`);
          };
        }
        return y;
      });
      if (m.material.length === 1) m.material = m.material[0];
    });
    g.add(c);
  }
  g.scale.y = -k;
  g.position.y = GY * (1 + k);
  g.traverse((o) => (o.userData.noAO = true));
  return g;
}

function throughTop(m) {
  const R2 = (DISC_R * 0.99) ** 2;
  m.customProgramCacheKey = () => "salt-mirror";
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = "varying vec3 vL;\nvarying vec3 vC;\n" + sh.vertexShader.replace("#include <project_vertex>", "#include <project_vertex>\nvL = position;\nvC = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;");
    sh.fragmentShader =
      "varying vec3 vL;\nvarying vec3 vC;\n" +
      sh.fragmentShader.replace("void main() {", `void main() {\nif (vL.y > ${GY.toFixed(4)}) discard;\nfloat tt = (${GY.toFixed(4)} - vC.y) / (vL.y - vC.y);\nvec2 hp = mix(vC.xz, vL.xz, tt);\nif (dot(hp, hp) > ${R2.toFixed(5)}) discard;`);
  };
  return m;
}

function buildUyuni() {
  seed = 71;
  const skyUp = skyPanel(
    skyTex((c, w, h) => {
      const gr = c.createLinearGradient(0, 0, 0, h);
      gr.addColorStop(0, "#6f98c8");
      gr.addColorStop(0.36, "#93b2d6");
      gr.addColorStop(0.6, "#bdbfd8");
      gr.addColorStop(0.78, "#dcbcb4");
      gr.addColorStop(0.9, "#e8b88e");
      gr.addColorStop(1, "#e6b67c");
      c.fillStyle = gr;
      c.fillRect(0, 0, w, h);
      const mx = w * 0.5;
      const my = h * 0.86;
      const sun = c.createRadialGradient(mx, my, 10, mx, my, 360);
      sun.addColorStop(0, "rgba(255,236,196,0.75)");
      sun.addColorStop(0.3, "rgba(250,206,150,0.4)");
      sun.addColorStop(1, "rgba(245,196,150,0)");
      c.fillStyle = sun;
      c.fillRect(mx - 380, my - 380, 760, 760);
      clouds(c, w, h, 10, "rgba(246,244,250,0.6)", 0.3, 0.62, 1.1);
      clouds(c, w, h, 6, "rgba(244,222,226,0.5)", 0.5, 0.7, 0.8);
      const ridge = (color, line, base, amp, ph) => {
        const y = (x) => h * base - Math.sin(x * 0.004 + ph) * amp - Math.sin(x * 0.013 + 1 + ph) * amp * 0.4;
        const g = c.createLinearGradient(0, h * base - amp * 1.6, 0, h);
        g.addColorStop(0, color);
        g.addColorStop(1, "#d8b8a0");
        c.fillStyle = g;
        c.beginPath();
        c.moveTo(0, h);
        for (let x = 0; x <= w; x += 16) c.lineTo(x, y(x));
        c.lineTo(w, h);
        c.fill();
        c.strokeStyle = line;
        c.lineWidth = 2.5;
        c.beginPath();
        for (let x = 0; x <= w; x += 16) c.lineTo(x, y(x));
        c.stroke();
      };
      ridge("#9a97b8", "rgba(100,96,140,0.35)", 0.885, 26, 0);
      ridge("#8e9ab4", "rgba(90,100,130,0.4)", 0.91, 14, 2);
      const hz = c.createLinearGradient(0, h * 0.9, 0, h);
      hz.addColorStop(0, "rgba(242,206,170,0)");
      hz.addColorStop(1, "rgba(242,206,170,0.6)");
      c.fillStyle = hz;
      c.fillRect(0, h * 0.9, w, h * 0.1);
      c.fillStyle = "#f0d4b4";
      c.fillRect(0, h * 0.985, w, h * 0.015);
    }),
    0xeeeaf4,
  );
  const sky = new THREE.Group().add(skyUp);
  const skyDown = skyUp.clone();
  const flip = new THREE.Matrix4().makeTranslation(0, 2 * GY, 0).multiply(new THREE.Matrix4().makeScale(0.87, -1, 0.87));
  skyDown.traverse((o) => {
    if (!o.isMesh) return;
    o.updateMatrix();
    o.geometry = o.geometry.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(flip, o.matrix));
    o.position.set(0, 0, 0);
    o.rotation.set(0, 0, 0);
    o.scale.set(1, 1, 1);
    const m = o.material.clone();
    m.side = THREE.DoubleSide;
    if (m.color) m.color.multiplyScalar(0.86);
    o.material = throughTop(m);
  });
  const floorTex = ctex(512, 512, (c, w, h) => {
    const g = c.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    g.addColorStop(0, "#7c9cc6");
    g.addColorStop(0.6, "#a6b4d0");
    g.addColorStop(1, "#dcb89c");
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
  });
  const deep = mesh(new THREE.CircleGeometry(0.8, 64), throughTop(new THREE.MeshBasicMaterial({ map: floorTex })), 0, GY - 0.09, 0);
  deep.rotation.x = -Math.PI / 2;
  deep.updateMatrix();
  deep.geometry.applyMatrix4(deep.matrix);
  deep.position.set(0, 0, 0);
  deep.rotation.set(0, 0, 0);
  deep.userData.noAO = true;
  skyDown.position.set(0, 0, 0);
  skyDown.scale.set(1, 1, 1);
  sky.add(skyDown);
  const crust = ctex(1024, 1024, (c, w, h) => {
    c.clearRect(0, 0, w, h);
    const R = 34;
    const hx = R * Math.sqrt(3);
    for (let row = -1; row * R * 1.5 < h + R; row++)
      for (let col = -1; col * hx < w + hx; col++) {
        const x = col * hx + (row % 2 ? hx / 2 : 0);
        const y = row * R * 1.5;
        const d = Math.hypot(x - w / 2, y - h / 2) / (w / 2);
        const a = 0.25 + 0.75 * Math.min(1, Math.max(0, (d - 0.55) / 0.4));
        c.beginPath();
        for (let k = 0; k < 6; k++) {
          const an = Math.PI / 6 + (k / 6) * TAU;
          const j = R - 3 + (rnd() - 0.5) * 3;
          c.lineTo(x + Math.cos(an) * j, y + Math.sin(an) * j);
        }
        c.closePath();
        c.fillStyle = `rgba(236,240,248,${a * (0.05 + rnd() * 0.07)})`;
        c.fill();
        c.strokeStyle = `rgba(250,250,252,${a * 0.28})`;
        c.lineWidth = 2;
        c.stroke();
      }
    c.strokeStyle = "rgba(255,255,255,0.08)";
    c.lineWidth = 1.5;
    for (let i = 0; i < 70; i++) {
      const y = rnd() * h;
      const x = rnd() * w;
      const l = 40 + rnd() * 120;
      c.beginPath();
      c.moveTo(x, y);
      c.quadraticCurveTo(x + l / 2, y + (rnd() - 0.5) * 6, x + l, y);
      c.stroke();
    }
    const film = c.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    film.addColorStop(0, "rgba(255,255,255,0.02)");
    film.addColorStop(0.7, "rgba(255,255,255,0.05)");
    film.addColorStop(1, "rgba(246,236,230,0.2)");
    c.fillStyle = film;
    c.fillRect(0, 0, w, h);
  });
  const ground = terrain(ctex(8, 8, (c) => ((c.fillStyle = "#fff"), c.fillRect(0, 0, 8, 8))), ["#e6eaf2", "#9aa6ba"], 0.1, null, {
    sideDraw: strata(["#eef1f6", "#dfe5ee", "#c9d3e2", "#b4c0d4", "#9ca9c0"], { veins: 26, vein: "rgba(255,255,255,0.35)", line: "rgba(120,136,164,0.18)" }),
  });
  ground.userData.top.visible = false;
  const salt = mesh(new THREE.CircleGeometry(DISC_R, 96), new THREE.MeshBasicMaterial({ color: 0xffffff, map: crust, transparent: true, opacity: 0.9, depthWrite: false }), 0, GY + 0.001, 0);
  salt.rotation.x = -Math.PI / 2;
  salt.receiveShadow = true;
  salt.renderOrder = -5;
  salt.userData.noAO = true;
  ground.add(salt);
  const jeep = car({ body: 0xe6dcc4, rack: true });
  jeep.scale.setScalar(1.6);
  jeep.position.set(-0.36, GY, 0.02);
  jeep.rotation.y = 0.5;
  const people = new THREE.Group();
  for (const [x, z, pose, ry] of [
    [-0.02, 0.2, "", 0.2],
    [0.12, 0.14, "up", 0],
    [0.27, 0.2, "cam", -0.5],
  ]) {
    const f = figure(pose);
    f.position.set(x, GY, z);
    f.rotation.y = ry;
    f.scale.setScalar(1.6);
    people.add(f);
  }
  const flags = new THREE.Group();
  const cols = [
    ["#d52b1e", "#ffffff", "#2a7a3a"],
    ["#f4c300", "#d21034", "#1a7a3a"],
    ["#2a4aa6", "#ffffff", "#d52b1e"],
    ["#e30a17", "#ffd200", "#0b6623"],
    ["#1a3a8a", "#f6c200", "#c8102e"],
  ];
  cols.forEach((cc, i) => {
    const x = 0.12 + i * 0.075;
    const z = -0.42 + Math.sin(i * 1.3) * 0.05;
    const mound = mesh(new THREE.ConeGeometry(0.034, 0.03, 20), std(0xeef0f4, { roughness: 0.6 }), x, GY + 0.015, z);
    flags.add(mound, mesh(new THREE.CylinderGeometry(0.0016, 0.0019, 0.13, 10), metal(0xc8ccd4, 0.22), x, GY + 0.08, z), mesh(new THREE.SphereGeometry(0.0032, 10, 8), metal(0xd8c48a, 0.25), x, GY + 0.147, z));
    const fg = new THREE.PlaneGeometry(0.05, 0.032, 16, 4);
    const fp = fg.attributes.position;
    const ph = i * 1.7;
    for (let k = 0; k < fp.count; k++) {
      const u = (fp.getX(k) + 0.025) / 0.05;
      const v = fp.getY(k) / 0.032;
      fp.setZ(k, (Math.sin(u * 7 + ph) * 0.0045 + Math.sin(u * 13 + v * 3 + ph) * 0.0012) * u);
      fp.setY(k, fp.getY(k) - u * u * 0.003);
    }
    fg.computeVertexNormals();
    fg.translate(0.025, 0, 0);
    const tex = ctex(96, 64, (c, w, h) => {
      cc.forEach((col, k) => {
        c.fillStyle = col;
        c.fillRect(0, (k * h) / 3, w, h / 3 + 1);
      });
    });
    const fl = mesh(fg, std(0xffffff, { map: tex, side: THREE.DoubleSide, roughness: 0.8 }), x + 0.002, GY + 0.128, z);
    fl.rotation.y = -0.3;
    flags.add(fl);
  });
  shade(flags);
  const hexes = new THREE.Group();
  for (let i = 0; i < 4; i++) {
    const hb = mesh(new THREE.CylinderGeometry(0.03, 0.032, 0.012, 6), std(0xf4f6fa, { roughness: 0.5 }), -0.45 + i * 0.07, GY + 0.006, 0.38 + (i % 2) * 0.05);
    hexes.add(hb);
  }
  shade(hexes);
  jeep.add(contactAO(0, 0, 0.1, { opacity: 0.35, sx: 1, sz: 0.55, y: 0.002 }));
  for (const f of [...people.children]) people.add(contactAO(f.position.x, f.position.z, 0.03, { opacity: 0.35 }));
  return {
    sky,
    light: { base: "day", k: 0.86, tint: 0xf4ece8, env: 0.8 },
    still: [deep],
    pieces: [
      ["landmark", people],
      ["car", jeep],
      ["flags", flags],
      ["ground", ground],
      ["salt", hexes],
      ["mirror", mirrored([people, jeep, flags], 0.3, 1, 0.14)],
    ],
    particles: [
      { type: "leaf", shape: "shard", count: 80, size: 0.032, fall: 0.08, colors: ["#ffffff", "#eef6ff", "#dbe9ff", "#f6eaff"], glow: 0.3, fade: [0.5, 0.6] },
      { type: "points", count: 70, size: 0.07, star: true, additive: true, colors: ["#ffffff", "#fff1e0", "#e6f0ff"], fall: 0.05, hover: 0.12, fade: [0.5, 0.55] },
    ],
    plate: { text: "Salar de Uyuni", style: "rose", trim: 0xd8a2a6, ring: 0x8a5a5e },
  };
}

const NEON = ["#ff4fa8", "#4ff0ff", "#ffd23f", "#ff5a3c", "#b07cff", "#5cff9a"];
const CJK = '"Noto Sans TC","Noto Sans CJK TC","PingFang TC","Microsoft JhengHei",sans-serif';

function neonTex(text, color, vertical) {
  const n = [...text].length;
  const W = vertical ? 128 : Math.max(256, n * 96 + 64);
  const H = vertical ? n * 96 + 64 : 128;
  return ctex(W, H, (c, w, h) => {
    c.fillStyle = "#170c1c";
    c.fillRect(0, 0, w, h);
    c.shadowColor = color;
    c.shadowBlur = 14;
    c.strokeStyle = color;
    c.lineWidth = 5;
    c.strokeRect(10, 10, w - 20, h - 20);
    c.fillStyle = "#fff6d0";
    for (let x = 18; x < w - 12; x += 16) c.fillRect(x, 4, 4, 4), c.fillRect(x, h - 8, 4, 4);
    for (let y = 18; y < h - 12; y += 16) c.fillRect(4, y, 4, 4), c.fillRect(w - 8, y, 4, 4);
    c.fillStyle = color;
    c.font = `900 80px ${CJK}`;
    c.textAlign = "center";
    c.textBaseline = "middle";
    if (vertical) [...text].forEach((ch, i) => c.fillText(ch, w / 2, 32 + 48 + i * 96));
    else c.fillText(text, w / 2, h / 2 + 4);
    c.shadowBlur = 0;
    c.fillStyle = "rgba(255,255,255,0.55)";
    if (vertical) [...text].forEach((ch, i) => c.fillText(ch, w / 2, 32 + 48 + i * 96));
    else c.fillText(text, w / 2, h / 2 + 4);
  });
}

function neonSign(text, color, vertical, size) {
  const tex = neonTex(text, color, vertical);
  const ratio = tex.image.width / tex.image.height;
  const hh = vertical ? size : size / ratio;
  const ww = vertical ? size * ratio : size;
  const g = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false });
  const a = new THREE.Mesh(new THREE.PlaneGeometry(ww, hh), mat);
  const b = new THREE.Mesh(new THREE.PlaneGeometry(ww, hh), mat);
  a.position.z = 0.003;
  b.position.z = -0.003;
  b.rotation.y = Math.PI;
  g.add(a, b, mesh(new THREE.BoxGeometry(ww + 0.004, hh + 0.004, 0.005), std(0x1a1a20)));
  g.userData.noAO = true;
  return g;
}

function buildXimending() {
  seed = 83;
  const sky = skyPanel(
    skyTex((c, w, h) => {
      const gr = c.createLinearGradient(0, 0, 0, h);
      gr.addColorStop(0, "#160f33");
      gr.addColorStop(0.45, "#33215e");
      gr.addColorStop(0.75, "#8a3f86");
      gr.addColorStop(1, "#f08aa8");
      c.fillStyle = gr;
      c.fillRect(0, 0, w, h);
      for (let i = 0; i < 220; i++) {
        c.fillStyle = `rgba(255,255,255,${0.3 + rnd() * 0.7})`;
        c.fillRect(rnd() * w, rnd() * h * 0.5, 2, 2);
      }
      const glow = c.createRadialGradient(w / 2, h, 20, w / 2, h, 500);
      glow.addColorStop(0, "rgba(255,170,200,0.9)");
      glow.addColorStop(1, "rgba(255,120,180,0)");
      c.fillStyle = glow;
      c.fillRect(0, h - 520, w, 520);
      let x = 0;
      while (x < w) {
        const bw = 60 + rnd() * 90;
        const top = h * (0.62 + rnd() * 0.2);
        c.fillStyle = pick(["#241a3a", "#2c2246", "#1e1830", "#30264c"]);
        c.fillRect(x, top, bw - 4, h - top);
        const dens = 0.14 + rnd() * 0.34;
        for (let wy = top + 10; wy < h - 10; wy += 16) {
          const rowK = rnd() < 0.25 ? 0.2 : 1;
          for (let wx = x + 8; wx < x + bw - 12; wx += 14) {
            if (rnd() < dens * rowK) {
              c.fillStyle = `rgba(255,${190 + rnd() * 40},${110 + rnd() * 50},${0.35 + rnd() * 0.55})`;
              c.fillRect(wx, wy, 7, 9);
            } else if (rnd() < 0.35) {
              c.fillStyle = "rgba(70,58,96,0.5)";
              c.fillRect(wx, wy, 7, 9);
            }
          }
        }
        if (rnd() < 0.6) {
          const col = pick(NEON);
          c.save();
          c.shadowColor = col;
          c.shadowBlur = 16;
          c.strokeStyle = col;
          c.lineWidth = 4;
          c.strokeRect(x + bw * 0.3, top + 12, 18, 60 + rnd() * 50);
          c.restore();
        }
        x += bw;
      }
      const haze = c.createLinearGradient(0, h * 0.72, 0, h);
      haze.addColorStop(0, "rgba(150,80,170,0)");
      haze.addColorStop(1, "rgba(160,86,176,0.5)");
      c.fillStyle = haze;
      c.fillRect(0, h * 0.72, w, h * 0.28);
      const x0 = w * 0.24;
      const x1 = w * 0.76;
      const y0 = h * 0.4;
      const arches = 4;
      const wireY = (px) => {
        const t = ((px - x0) / (x1 - x0)) * arches;
        const f = t - Math.floor(t);
        return y0 + Math.sin(f * Math.PI) * 26;
      };
      c.strokeStyle = "rgba(24,14,20,0.9)";
      c.lineWidth = 1.6;
      c.beginPath();
      c.moveTo(x0 - 60, h * 0.62);
      c.lineTo(x0, y0);
      for (let px = x0; px <= x1; px += 4) c.lineTo(px, wireY(px));
      c.lineTo(x1 + 60, h * 0.62);
      c.stroke();
      for (let k = 0; k < arches; k++)
        for (let j = 1; j < 4; j++) {
          const px = x0 + ((k + j / 4) / arches) * (x1 - x0);
          const py = wireY(px) + 14;
          const halo = c.createRadialGradient(px, py, 0, px, py, 40);
          halo.addColorStop(0, "rgba(255,120,60,0.3)");
          halo.addColorStop(1, "rgba(255,100,60,0)");
          c.fillStyle = halo;
          c.fillRect(px - 40, py - 40, 80, 80);
          c.strokeStyle = "rgba(24,14,20,0.9)";
          c.lineWidth = 1.2;
          c.beginPath();
          c.moveTo(px, wireY(px));
          c.lineTo(px, py - 12);
          c.stroke();
          const lg = c.createRadialGradient(px - 3, py - 3, 1, px, py, 13);
          lg.addColorStop(0, "#ffb070");
          lg.addColorStop(0.6, "#f04a26");
          lg.addColorStop(1, "#b02a18");
          c.fillStyle = lg;
          c.beginPath();
          c.ellipse(px, py, 10, 13, 0, 0, TAU);
          c.fill();
          c.fillStyle = "#c89a40";
          c.fillRect(px - 5, py - 15, 10, 3);
          c.fillRect(px - 5, py + 12, 10, 3);
        }
    }),
    0x3a2a5e,
  );
  const ground = terrain(
    ctex(1024, 1024, (c, w, h) => {
      c.fillStyle = "#4c4858";
      c.fillRect(0, 0, w, h);
      c.strokeStyle = "rgba(30,28,38,0.55)";
      c.lineWidth = 2;
      for (let i = 0; i < w; i += 32) {
        c.beginPath();
        c.moveTo(i, 0);
        c.lineTo(i, h);
        c.moveTo(0, i);
        c.lineTo(w, i);
        c.stroke();
      }
      const rw = w * 0.24;
      c.fillStyle = "#34303e";
      c.fillRect(w / 2 - rw / 2, 0, rw, h);
      c.strokeStyle = "rgba(30,28,36,0.45)";
      c.lineWidth = 1.5;
      for (let y = 0; y < h; y += 24) {
        c.beginPath();
        c.moveTo(w / 2 - rw / 2, y);
        c.lineTo(w / 2 + rw / 2, y);
        c.stroke();
      }
      for (let x = w / 2 - rw / 2; x < w / 2 + rw / 2; x += 24) {
        c.beginPath();
        c.moveTo(x, 0);
        c.lineTo(x, h);
        c.stroke();
      }
      c.fillStyle = "#7c7888";
      c.fillRect(w / 2 - rw / 2 - 10, 0, 10, h);
      c.fillRect(w / 2 + rw / 2, 0, 10, h);
      c.save();
      c.filter = "blur(10px)";
      for (let i = 0; i < 26; i++) {
        c.fillStyle = pick(NEON) + "66";
        c.fillRect(w / 2 - rw / 2 + rnd() * rw, rnd() * h, 10 + rnd() * 14, 60 + rnd() * 90);
      }
      c.restore();
      c.fillStyle = "#2a2a33";
      c.fillRect(0, h * 0.86, w, h * 0.1);
      c.fillStyle = "#f4f2ea";
      for (let x = 10; x < w; x += 70) c.fillRect(x, h * 0.91 - 3, 38, 6);
      for (let k = 0; k < 7; k++) c.fillRect(w / 2 - rw / 2 + 12 + k * (rw / 7), h * 0.86 - 34, rw / 7 - 14, 30);
      noise(c, w, h, 2500, ["rgba(255,255,255,0.05)", "rgba(0,0,0,0.12)"], 3);
    }),
    ["#3a3646", "#1c1a24"],
    0.1,
    null,
    { sideDraw: strata(["#4a4656", "#3c3848", "#302c3a", "#26232e", "#1c1a22"], { veins: 10, vein: "rgba(200,190,220,0.12)", line: "rgba(0,0,0,0.3)" }) },
  );
  ground.add(contactAO(-0.2, 0, 0.7, { opacity: 0.45, sx: 0.035, sz: 1 }), contactAO(0.2, 0, 0.7, { opacity: 0.45, sx: 0.035, sz: 1 }));
  const shopTex = (base, sd, glow) => {
    let q = sd;
    const r = () => ((q = (q * 9301 + 49297) % 233280) / 233280);
    return ctex(256, 256, (c, w, h) => {
      c.fillStyle = glow ? "#000" : base;
      c.fillRect(0, 0, w, h);
      if (!glow) {
        c.strokeStyle = "rgba(0,0,0,0.08)";
        for (let x = 0; x < w; x += 8) {
          c.beginPath();
          c.moveTo(x, 0);
          c.lineTo(x, h);
          c.stroke();
        }
        noise(c, w, h, 600, ["rgba(0,0,0,0.08)", "rgba(255,255,255,0.05)"], 3);
      }
      for (let row = 0; row < 6; row++) {
        const y = row * 42 + 8;
        if (!glow) {
          c.fillStyle = "rgba(10,8,16,0.45)";
          c.fillRect(0, y + 30, w, 4);
          c.fillStyle = "rgba(255,255,255,0.12)";
          c.fillRect(0, y + 29, w, 1);
        }
        for (let col = 0; col < 6; col++) {
          const x = col * 42 + 8;
          const lit = r() < 0.38;
          const blind = r();
          if (lit) {
            const g = c.createLinearGradient(0, y, 0, y + 24);
            g.addColorStop(0, glow ? "#d0802c" : "#e8a85a");
            g.addColorStop(1, glow ? "#8a4a16" : "#b8783a");
            c.fillStyle = g;
          } else c.fillStyle = glow ? "#000" : "#181a24";
          c.fillRect(x, y, 26, 24);
          if (lit && blind < 0.4) {
            c.fillStyle = glow ? "#000" : "rgba(40,30,24,0.7)";
            c.fillRect(x, y, 26, 8 + blind * 20);
          }
          if (!glow) {
            c.strokeStyle = "rgba(20,20,28,0.7)";
            c.lineWidth = 2;
            c.strokeRect(x, y, 26, 24);
            if (r() < 0.22) {
              c.fillStyle = "#9a9aa2";
              c.fillRect(x + 28, y + 12, 10, 9);
              c.fillStyle = "rgba(0,0,0,0.5)";
              c.fillRect(x + 28, y + 21, 10, 3);
            }
          } else r();
        }
      }
    }, { repeat: true });
  };
  const town = new THREE.Group();
  const signs = new THREE.Group();
  const eaves = [];
  const acs = [];
  const vText = ["西門町", "電影街", "牛肉麵", "當舖", "西門徒步區", "奶茶", "刺青", "唱片行", "小吃", "古著"];
  const hText = ["西門町", "當舖", "牛肉麵", "珍珠奶茶", "KTV", "鞋店", "書店", "藥妝"];
  let vi = 0;
  let hi = 0;
  for (const sx of [-1, 1])
    for (let z = -0.62; z < 0.56; z += 0.19) {
      const zc = z + 0.085;
      const inner = 0.2;
      const outer = Math.min(0.46, Math.sqrt(DISC_R * DISC_R - (Math.abs(zc) + 0.09) ** 2) - 0.03);
      if (outer - inner < 0.08) continue;
      const tall = 0.3 + rnd() * 0.22 + (zc < -0.2 ? 0.14 : 0) - (zc > 0.3 ? 0.08 : 0);
      const base = pick(["#8a8ea4", "#a49a92", "#7c8296", "#b4aaa0", "#968aa0", "#9ea4ac"]);
      const sd = Math.floor(rnd() * 200000);
      const tex = shopTex(base, sd, false);
      const glowT = shopTex(base, sd, true);
      const b = facadeBox(outer - inner, tall, 0.17, tex, 0.16, 0x3a3846);
      const grain = grainTex(64, 6, 140, 255);
      for (const m of b.material)
        if (m.map) {
          m.emissiveMap = texFor(glowT, m.map.repeat.x, m.map.repeat.y);
          m.emissive = new THREE.Color(0xffb060);
          m.emissiveIntensity = 0.9;
          m.roughnessMap = grain;
          m.roughness = 0.9;
          m.bumpMap = m.map;
          m.bumpScale = 0.8;
        }
      b.position.set(sx * (inner + (outer - inner) / 2), b.position.y, zc);
      town.add(b, contactAO(sx * (inner + 0.004), zc, 0.085, { opacity: 0.55, sx: 0.22, sz: 1, y: 0.002 }));
      for (let fy = 0.075; fy < tall - 0.02; fy += 0.0525) eaves.push([sx * (inner - 0.004), fy, zc, 0.15]);
      for (let k = 0; k < 3; k++) if (rnd() < 0.6) acs.push([sx * (inner - 0.007), 0.08 + rnd() * (tall - 0.12), zc + (rnd() - 0.5) * 0.12]);
      town.add(mesh(new THREE.BoxGeometry(0.004, 0.032, 0.15), new THREE.MeshBasicMaterial({ color: pick(["#ffe2a0", "#fff0d0", "#ffd0e0", "#d0f4ff"]), toneMapped: false }), sx * (inner - 0.002), 0.02, zc));
      town.add(mesh(new THREE.BoxGeometry(0.03, 0.004, 0.16), std(pick([0xc83a3a, 0x2a6a9a, 0xe0a020, 0x3a8a5a])), sx * (inner - 0.015), 0.045, zc));
      const vs = neonSign(vText[vi++ % vText.length], pick(NEON), true, 0.15 + rnd() * 0.08);
      vs.position.set(sx * (inner - 0.035), Math.max(0.14, Math.min(tall - 0.08, 0.16 + rnd() * 0.1)), zc + (rnd() - 0.5) * 0.06);
      signs.add(vs);
      if (rnd() < 0.7) {
        const hs = neonSign(hText[hi++ % hText.length], pick(NEON), false, 0.15);
        hs.rotation.y = sx * -Math.PI / 2;
        hs.position.set(sx * (inner - 0.004), Math.min(tall - 0.03, 0.08 + rnd() * 0.12), zc);
        signs.add(hs);
      }
    }
  const dmE = new THREE.Object3D();
  const eaveI = new THREE.InstancedMesh(new THREE.BoxGeometry(0.012, 0.004, 1), std(0x2a2832, { roughness: 0.8 }), eaves.length);
  eaves.forEach(([x, y, z, d], i) => {
    dmE.position.set(x, y, z);
    dmE.scale.set(1, 1, d);
    dmE.updateMatrix();
    eaveI.setMatrixAt(i, dmE.matrix);
  });
  const acI = new THREE.InstancedMesh(new THREE.BoxGeometry(0.012, 0.011, 0.016), std(0x8a8c94, { roughness: 0.6, metalness: 0.3 }), acs.length);
  acs.forEach(([x, y, z], i) => {
    dmE.position.set(x, y, z);
    dmE.scale.set(1, 1, 1);
    dmE.updateMatrix();
    acI.setMatrixAt(i, dmE.matrix);
  });
  town.add(eaveI, acI);
  const redBrick = ctex(512, 128, (c, w, h) => {
    c.fillStyle = "#a8442e";
    c.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 6) for (let x = (y / 6) % 2 ? -8 : 0; x < w; x += 16) {
      c.fillStyle = `rgba(${rnd() < 0.5 ? "60,20,10" : "255,170,140"},${0.08 + rnd() * 0.1})`;
      c.fillRect(x + 1, y + 1, 14, 4);
    }
    c.fillStyle = "#efe6d6";
    c.fillRect(0, h * 0.46, w, 6);
    c.fillRect(0, 0, w, 5);
    for (let i = 0; i < 16; i++) {
      const x = (i + 0.5) * (w / 16);
      for (const [y0, y1] of [[h * 0.16, h * 0.4], [h * 0.6, h * 0.92]]) {
        c.fillStyle = "#efe6d6";
        c.beginPath();
        c.arc(x, y0 + 5, 9, Math.PI, 0);
        c.fillRect(x - 9, y0 + 5, 18, y1 - y0 - 5);
        c.fill();
        c.fillStyle = rnd() < 0.7 ? "#ffd690" : "#3a2a24";
        c.beginPath();
        c.arc(x, y0 + 6, 6, Math.PI, 0);
        c.fillRect(x - 6, y0 + 6, 12, y1 - y0 - 8);
        c.fill();
      }
    }
  });
  const redHouse = new THREE.Group();
  const rb = new THREE.MeshStandardMaterial({ map: redBrick, emissiveMap: redBrick, emissive: 0xffffff, emissiveIntensity: 0.18, roughness: 0.8 });
  redHouse.add(mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.15, 8), rb, 0, 0.075, 0));
  redHouse.add(mesh(new THREE.CylinderGeometry(0.106, 0.106, 0.008, 8), std(0xefe6d6), 0, 0.154, 0));
  redHouse.add(mesh(new THREE.CylinderGeometry(0.03, 0.105, 0.045, 8), std(0x4a4650, { roughness: 0.6 }), 0, 0.18, 0));
  redHouse.add(mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.03, 8), rb, 0, 0.215, 0));
  redHouse.add(mesh(new THREE.ConeGeometry(0.032, 0.03, 8), std(0x4a4650, { roughness: 0.6 }), 0, 0.245, 0));
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * TAU + Math.PI / 8;
    redHouse.add(mesh(new THREE.BoxGeometry(0.008, 0.15, 0.008), std(0xefe6d6), Math.sin(a) * 0.098, 0.075, Math.cos(a) * 0.098));
  }
  redHouse.add(mesh(new THREE.BoxGeometry(0.3, 0.12, 0.12), rb, 0, 0.06, -0.12));
  const rhSign = neonSign("西門紅樓", "#ffd24a", false, 0.12);
  rhSign.position.set(0, 0.128, 0.104);
  redHouse.add(rhSign);
  redHouse.position.set(0, 0, -0.56);
  shade(redHouse, false);
  town.add(redHouse);
  const roof = neonSign("西門町", "#4ff0ff", false, 0.2);
  roof.position.set(-0.32, 0.62, -0.42);
  roof.rotation.y = 0.5;
  signs.add(roof);
  town.position.y = GY;
  signs.position.y = GY;
  shade(town);
  const lanterns = new THREE.Group();
  const lm = new THREE.MeshStandardMaterial({ color: 0xff3a22, emissive: 0xff3010, emissiveIntensity: 1.4, roughness: 0.4 });
  const cm = std(0x2a1a1a);
  for (const z of [-0.42, -0.12, 0.18]) {
    const pts = Array.from({ length: 17 }, (_, i) => {
      const t = i / 16;
      return V(-0.2 + t * 0.4, 0.3 - Math.sin(t * Math.PI) * 0.045, z);
    });
    lanterns.add(mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 32, 0.0018, 4), cm));
    for (let k = 1; k < 6; k++) {
      const p = pts[Math.round((k / 6) * 16)];
      const l = mesh(new THREE.SphereGeometry(0.013, 14, 10), lm, p.x, p.y - 0.018, p.z);
      l.scale.y = 1.25;
      lanterns.add(l, mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.004, 10), metal(0xd8b040), p.x, p.y - 0.002, p.z));
    }
  }
  lanterns.position.y = GY;
  shade(lanterns, false);
  const taxi = car({ body: 0xe2b21c, taxi: true, round: true });
  for (const x of [-0.052, 0.052]) for (const z of [-0.039, 0.039]) taxi.add(contactAO(x, z, 0.02, { opacity: 0.65, y: 0.002 }));
  taxi.add(contactAO(0, 0, 0.095, { opacity: 0.45, sx: 1, sz: 0.5, y: 0.0015 }));
  const beam = (color, x, len) => {
    const b = contactAO(x, 0, len, { opacity: 0.35, sx: 1, sz: 0.45, y: 0.003 });
    b.material = b.material.clone();
    b.material.color.set(color);
    b.material.blending = THREE.AdditiveBlending;
    return b;
  };
  taxi.add(beam(0xffe6b0, 0.15, 0.08), beam(0xff3020, -0.12, 0.04));
  for (const z of [-0.025, 0.025]) {
    for (const [x, col, r0] of [
      [0.085, 0xfff0c8, 0.008],
      [-0.085, 0xff3a2a, 0.006],
    ]) {
      const gl = mesh(new THREE.SphereGeometry(r0, 10, 8), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }), x, 0.042, z);
      gl.userData.noAO = true;
      taxi.add(gl);
    }
  }
  taxi.scale.setScalar(1.15);
  taxi.rotation.y = 0;
  taxi.position.set(0.3, GY, 0.68);
  return {
    sky,
    light: {
      base: "night",
      k: 0.9,
      tint: 0x9a96d0,
      env: 0.7,
      points: [
        [0, GY + 0.26, -0.42, 0xff6a30, 0.35, 0.4],
        [0, GY + 0.26, -0.12, 0xff6a30, 0.35, 0.4],
        [0, GY + 0.26, 0.18, 0xff6a30, 0.35, 0.4],
        [-0.15, GY + 0.14, -0.25, 0xff5a8a, 0.3, 0.35],
        [0.15, GY + 0.14, 0.12, 0xffa040, 0.3, 0.35],
      ],
    },
    pieces: [
      ["landmark", town],
      ["signs", signs],
      ["lanterns", lanterns],
      ["taxi", taxi],
      ["ground", ground],
    ],
    particles: [
      { type: "points", count: 70, size: 0.09, additive: true, colors: ["#ff6ac1", "#6af0ff", "#ffd86a", "#b48cff", "#7cffb0"], fall: 0.04, hover: 0.1 },
      { type: "points", count: 50, size: 0.06, star: true, additive: true, colors: ["#ffffff", "#ffd0f0"], fall: 0.05, hover: 0.12 },
    ],
    plate: { text: "Ximending", style: "purple", trim: 0x9a7ae0, ring: 0x5a4a8a },
  };
}

const BUILDERS = { bolivia: buildUyuni, taiwan: buildXimending, turkey: buildIstanbul, france: buildParis, egypt: buildGiza, spain: buildBarcelona, finland: buildFinland, japan: buildFuji, korea: buildSeoul, canada: buildQuebec, china: buildBeijing, australia: buildSydney };

let engine = null;

function getEngine(host) {
  if (engine) return engine;
  const canvas = document.createElement("canvas");
  canvas.className = "globe3d-gl";
  const safe = isSafe();
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: !safe, alpha: true, powerPreference: safe ? "default" : "high-performance" });
  const lite = LITE || safe;
  renderer.setClearColor(0x000000, 0);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, safe ? 1.5 : 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  renderer.localClippingEnabled = true;
  renderer.shadowMap.enabled = !safe;
  renderer.shadowMap.type = lite ? THREE.PCFSoftShadowMap : THREE.VSMShadowMap;
  const scene = new THREE.Scene();
  scene.environment = envMap(renderer);
  scene.environmentIntensity = 0.7;
  const camera = new THREE.PerspectiveCamera(28, 2 / 3, 0.1, 80);
  scene.add(new THREE.HemisphereLight(0xc9dcff, 0x2e2620, 0.5));
  const key = new THREE.DirectionalLight(0xffe2bf, 3.4);
  key.position.set(-2.9, 4.0, 2.5);
  key.castShadow = true;
  const sm = lite ? 1024 : 2048;
  key.shadow.mapSize.set(sm, sm);
  key.shadow.camera.left = key.shadow.camera.bottom = -1.7;
  key.shadow.camera.right = key.shadow.camera.top = 1.7;
  key.shadow.camera.far = 20;
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.01;
  key.shadow.radius = lite ? 4 : 5;
  key.shadow.blurSamples = lite ? 8 : 12;
  const fill = new THREE.DirectionalLight(0xa9c6ff, 0.6);
  fill.position.set(2.6, -0.8, 2.2);
  const rim = new THREE.DirectionalLight(0xd4e2ff, 0.35);
  rim.position.set(2.4, 2, -3);
  scene.add(rim);
  scene.add(key, fill);
  let composer = null;
  let gtao = null;
  if (!lite) {
    composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }));
    composer.addPass(new RenderPass(scene, camera));
    gtao = new GTAOPass(scene, camera, 1, 1);
    gtao.updateGtaoMaterial({ radius: 0.12, distanceExponent: 1.4, thickness: 1, scale: 1.4, samples: 16 });
    gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 16 });
    gtao.blendIntensity = 1;
    const baseOverride = gtao.overrideVisibility.bind(gtao);
    gtao.overrideVisibility = () => {
      baseOverride();
      scene.traverse((o) => o.userData.noAO && (o.visible = false));
    };
    composer.addPass(gtao);
    composer.addPass(new OutputPass());
  }
  const VIS_H = 3.53;
  const CY = -0.235;
  let dist = 7;
  let pitch = 0.1;
  const aim = (p = pitch) => {
    pitch = p;
    camera.position.set(0, CY + Math.sin(p) * dist, Math.cos(p) * dist);
    camera.lookAt(0, CY, 0);
  };
  const resize = () => {
    const r = host.getBoundingClientRect();
    const w = Math.max(1, r.width);
    const h = Math.max(1, r.height);
    renderer.setSize(w, h, false);
    composer?.setPixelRatio(renderer.getPixelRatio());
    composer?.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    dist = Math.max(VIS_H, 2.353 / camera.aspect) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
    aim();
  };
  new ResizeObserver(resize).observe(host);
  host.append(canvas);
  canvas.addEventListener("webglcontextlost", () => trace("lost"));
  resize();
  let frames = 0;
  let cost = 0;
  let prev = 0;
  const draw = () => {
    const t0 = performance.now();
    if (gtao?.enabled) composer.render();
    else renderer.render(scene, camera);
    const gap = t0 - prev;
    prev = t0;
    if (frames < 40 && gap < 250) {
      frames++;
      cost += gap;
      if (frames === 40 && cost / 40 > 26) {
        if (gtao) gtao.enabled = false;
        else if (renderer.getPixelRatio() > 2) {
          renderer.setPixelRatio(2);
          resize();
        }
      }
    }
    canvas.classList.add("on");
  };
  let gpu = "";
  try {
    const gl = renderer.getContext();
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    gpu = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)).slice(0, 60);
  } catch {}
  engine = { scene, renderer, camera, draw, aim, VIS_H, gpu };
  return engine;
}

const GROW = {
  japan: { landmark: 1.4 },
  korea: { landmark: 1.25 },
  canada: { landmark: 1.35 },
  china: { landmark: 1.3 },
  australia: { landmark: 1.35, bridge: 1.15 },
  finland: { landmark: 1.2 },
  turkey: { landmark: 1.25 },
  france: { landmark: 1.2 },
  egypt: { landmark: 1.35, sphinx: 1.1 },
  spain: {},
  bolivia: {},
  taiwan: {},
};

const _box = new THREE.Box3();
const _p = new THREE.Vector3();

function corners(obj) {
  const pts = [];
  const add = (geo, m) => {
    const pos = geo.attributes.position;
    const step = Math.max(1, Math.floor(pos.count / 300));
    for (let i = 0; i < pos.count; i += step) pts.push(_p.fromBufferAttribute(pos, i).applyMatrix4(m).clone());
  };
  obj.updateWorldMatrix(true, true);
  const im = new THREE.Matrix4();
  obj.traverse((o) => {
    if (!o.isMesh || !o.geometry?.attributes.position || o.userData.contact) return;
    if (o.isInstancedMesh) {
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      const bb = o.geometry.boundingBox;
      for (let j = 0; j < o.count; j++) {
        o.getMatrixAt(j, im);
        im.premultiply(o.matrixWorld);
        for (let i = 0; i < 8; i++) pts.push(V(i & 1 ? bb.max.x : bb.min.x, i & 2 ? bb.max.y : bb.min.y, i & 4 ? bb.max.z : bb.min.z).applyMatrix4(im));
      }
    } else add(o.geometry, o.matrixWorld);
  });
  return pts;
}

function grow(obj, want) {
  const pts = corners(obj);
  if (!pts.length) return obj;
  _box.setFromPoints(pts);
  const cx = (_box.min.x + _box.max.x) / 2;
  const cz = (_box.min.z + _box.max.z) / 2;
  const ok = (kx, ky) =>
    pts.every((q) => {
      _p.set(cx + (q.x - cx) * kx, GY + (q.y - GY) * ky, cz + (q.z - cz) * kx);
      if (q.y < GY + 0.03) {
        const r = Math.hypot(_p.x, _p.z);
        return r < DISC_R - 0.01 || (Math.hypot(q.x, q.z) >= DISC_R - 0.01 && r < DISC_R + 0.02);
      }
      const r = _p.length();
      return r < 0.9 || (q.length() >= 0.9 && r < 0.96);
    });
  const search = (f) => {
    let lo = 0;
    let hi = 1;
    if (f(1)) return 1;
    for (let i = 0; i < 9; i++) {
      const m = (lo + hi) / 2;
      if (f(m)) lo = m;
      else hi = m;
    }
    return lo;
  };
  const t = search((u) => ok(1 + (want - 1) * u, 1 + (want - 1) * u));
  let kx = 1 + (want - 1) * t;
  let ky = kx;
  if (t < 1) {
    const top = Math.min(want, kx * 1.18);
    ky = kx + (top - kx) * search((u) => ok(kx, kx + (top - kx) * u));
  }
  const pivot = new THREE.Group();
  pivot.position.set(cx, GY, cz);
  pivot.scale.set(kx, ky, kx);
  obj.position.sub(pivot.position);
  pivot.add(obj);
  return pivot;
}

const TEX_KEYS = ["map", "alphaMap", "emissiveMap", "bumpMap", "roughnessMap", "matcap"];

const PLAIN_KEYS = ["color", "map", "roughness", "metalness", "roughnessMap", "metalnessMap", "emissive", "emissiveMap", "emissiveIntensity", "bumpMap", "bumpScale", "normalMap", "alphaMap", "side", "transparent", "opacity", "depthWrite", "envMapIntensity", "vertexColors", "flatShading"];

function simplify(root) {
  const done = new Map();
  root.traverse((o) => {
    if (!o.material) return;
    const swap = (m) => {
      if (!m.isMeshPhysicalMaterial) return m;
      if (!done.has(m)) {
        const n = new THREE.MeshStandardMaterial();
        for (const k of PLAIN_KEYS) if (m[k] !== undefined) n[k] = m[k]?.isColor ? m[k].clone() : m[k];
        n.roughness = Math.max(0.2, m.roughness * (1 - (m.clearcoat || 0) * 0.3));
        done.set(m, n);
        m.dispose();
      }
      return done.get(m);
    };
    o.material = Array.isArray(o.material) ? o.material.map(swap) : swap(o.material);
  });
}

async function prepare(E, obj) {
  const frame = () => new Promise((r) => requestAnimationFrame(r));
  const texs = new Set();
  obj.traverse((o) => {
    for (const m of Array.isArray(o.material) ? o.material : o.material ? [o.material] : []) for (const k of TEX_KEYS) if (m[k]) texs.add(m[k]);
  });
  let n = 0;
  for (const t of texs) {
    try {
      E.renderer.initTexture(t);
    } catch {}
    if (++n % 3 === 0) await frame();
  }
  try {
    if (E.renderer.compileAsync) await E.renderer.compileAsync(E.scene, E.camera);
  } catch {}
  await frame();
}

function disposeTree(root) {
  const canvases = new Set();
  root.traverse((o) => {
    o.geometry?.dispose();
    for (const m of Array.isArray(o.material) ? o.material : o.material ? [o.material] : []) {
      for (const k of TEX_KEYS) {
        const t = m[k];
        if (!t) continue;
        t.dispose();
        if (t !== aoTex && t.image instanceof HTMLCanvasElement) canvases.add(t.image);
      }
      m.dispose();
    }
  });
  for (const c of canvases) c.width = c.height = 0;
}

const INNER = 0.92;
const PITCH_MIN = 0;
const PITCH_MAX = 0.6;
const wrap = (a) => a - Math.round(a / TAU) * TAU;

const LIGHTS = {
  day: { tint: 0xffffff, k: 1, glow: 1, env: 1 },
  sunset: { tint: 0xffdcc4, k: 0.86, glow: 1.15, env: 0.85 },
  night: { tint: 0x7d88bf, k: 0.5, glow: 1.3, env: 0.55 },
};

function gradeScene(root, light) {
  const L = { ...LIGHTS[light.base || light], ...(typeof light === "object" ? light : {}) };
  const tint = new THREE.Color(L.tint).multiplyScalar(L.k);
  const seen = new Set();
  root.traverse((o) => {
    if (!o.isMesh || o.userData.contact || o.userData.noGrade) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      if (!m || seen.has(m) || m.userData.noGrade) continue;
      seen.add(m);
      if (m.isMeshBasicMaterial || m.blending === THREE.AdditiveBlending) continue;
      if (m.color) m.color.multiply(tint);
      if (m.emissive && m.emissiveIntensity) m.emissiveIntensity *= L.glow;
      if ("envMapIntensity" in m) m.envMapIntensity = (m.envMapIntensity ?? 1) * L.env;
    }
  });
  for (const [x, y, z, color, power, dist] of L.points || []) {
    const pl = new THREE.PointLight(color, power, dist, 2);
    pl.position.set(x, y, z);
    root.add(pl);
  }
}

export function mount3D(host, id, { paused = () => false, plate = "" } = {}) {
  if (!BUILDERS[id]) return null;
  let E;
  trace("engine");
  try {
    E = getEngine(host);
  } catch {
    trace("no-webgl");
    return null;
  }
  trace("build:" + id, E.gpu + (isSafe() ? " safe" : ""));
  const spec = BUILDERS[id]();
  trace("built");
  const lift = new THREE.Group();
  const root = new THREE.Group();
  lift.position.y = -1.52;
  root.position.y = 1.52;
  lift.add(root);
  const glass = makeGlass(E.renderer);
  const pt = particles(spec.particles);
  const sky = new THREE.Group();
  sky.add(spec.sky);
  const skyMats = [];
  spec.sky.traverse((o) => {
    if (!o.isMesh) return;
    o.material.transparent = true;
    o.renderOrder = o.material.isMeshBasicMaterial ? -11 : -10;
    skyMats.push(o.material);
  });
  const plateBase = plate || spec.plate.text;
  const ped = pedestal(spec.plate.trim, plateBase, spec.plate.style);
  root.add(glass.domeGroup, pt.group, sky, glass.low, mountRing(spec.plate.ring), ped, basePlate());
  const still = new THREE.Group();
  for (const o of spec.still || []) still.add(o);
  root.add(still);
  const placed = spec.pieces.map(([key, obj]) => (GROW[id]?.[key] ? grow(obj, GROW[id][key]) : obj));
  const content = new THREE.Group();
  content.position.y = GY;
  content.scale.setScalar(INNER);
  const inner = new THREE.Group();
  inner.position.y = -GY;
  content.add(inner);
  const turn = new THREE.Group();
  turn.rotation.y = spec.face || 0;
  root.add(turn);
  for (const obj of placed) {
    turn.add(obj);
    const lands = [];
    obj.traverse((o) => o.userData.isTerrain && lands.push(o));
    root.updateMatrixWorld(true);
    for (const t of lands) if (t !== obj) turn.attach(t);
    if (lands.includes(obj)) continue;
    inner.add(obj);
  }
  turn.add(content);
  if (spec.light) gradeScene(turn, spec.light);
  if (LITE) simplify(turn);
  glass.lip.visible = false;
  E.scene.add(lift);
  let yaw = 0;
  let vyaw = 0;
  let pitch = 0.1;
  let vpitch = 0;
  let lastSpin = -1e9;
  let bob = 0;
  let squash = 0;
  let raf = 0;
  let last = performance.now();
  let alive = true;
  const frame = (now) => {
    if (!alive) return;
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (paused()) return;
    if (now - lastSpin > 60) {
      const k = Math.pow(0.93, dt * 60);
      vyaw *= k;
      vpitch *= k;
      yaw += vyaw * dt * 60;
      pitch = Math.max(PITCH_MIN, Math.min(PITCH_MAX, pitch + vpitch * dt * 60));
    }
    if (now - lastSpin > 2500) {
      yaw = wrap(yaw);
      const sway = Math.sin(now / 4000) * 0.25;
      yaw += (sway - yaw) * Math.min(1, dt * 0.6);
      pitch += (0.1 - pitch) * Math.min(1, dt * 0.8);
    }
    E.aim(pitch);
    root.rotation.y = yaw;
    sky.rotation.y = -yaw;
    still.rotation.y = -yaw;
    const fade = Math.min(1, Math.max(0, (pitch - 0.3) / 0.3));
    sky.visible = fade < 1;
    for (const m of skyMats) m.opacity = 1 - fade;
    lift.position.y = -1.52 - bob * (E.VIS_H / 600);
    lift.scale.set(1 - squash * 0.7, 1 + squash, 1 - squash * 0.7);
    pt.step(dt, now / 1000, yaw);
    E.draw();
    if (drawn < 60) {
      drawn++;
      if (drawn === 1 || drawn === 30) trace("frame" + drawn);
      if (drawn === 60) trace("ok");
    }
  };
  let drawn = 0;
  pt.stir(0.9);
  prepare(E, lift).then(() => {
    if (!alive) return;
    trace("compiled");
    raf = requestAnimationFrame(frame);
  });
  return {
    stir: (power) => pt.stir(power),
    setPlate: (text) => ped.userData.setPlate(text || plateBase),
    snapTo: (out) => {
      E.renderer.render(E.scene, E.camera);
      const src = E.renderer.domElement;
      out.width = Math.round(src.width / 2);
      out.height = Math.round(src.height / 2);
      const g = out.getContext("2d");
      g.clearRect(0, 0, out.width, out.height);
      g.drawImage(src, 0, 0, out.width, out.height);
    },
    spin: (dx, dy) => {
      const a = dx * 0.012;
      const b = dy * 0.008;
      yaw += a;
      vyaw = a;
      pitch = Math.max(PITCH_MIN, Math.min(PITCH_MAX, pitch + b));
      vpitch = b;
      lastSpin = performance.now();
    },
    pose: (offsetPx, sq) => {
      bob = offsetPx;
      squash = sq;
    },
    dispose: () => {
      alive = false;
      cancelAnimationFrame(raf);
      E.scene.remove(lift);
      disposeTree(lift);
    },
  };
}
