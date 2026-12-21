import * as THREE from "./vendor/three.module.min.js";

const GY = -0.55;
const DISC_R = 0.82;
const TAU = Math.PI * 2;

let seed = 11;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const lerp = (a, b, t) => a + (b - a) * t;
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

function canvasTex(w, h, draw, { flip = false, repeat = false } = {}) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  draw(c.getContext("2d"), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  if (flip) {
    t.wrapS = THREE.RepeatWrapping;
    t.repeat.x = -1;
  }
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

const std = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.8, metalness: 0, ...o });

function shade(m) {
  m.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
  return m;
}

function envMap(renderer, night) {
  const env = new THREE.Scene();
  const room = new THREE.Mesh(new THREE.SphereGeometry(10, 16, 8), new THREE.MeshBasicMaterial({ color: night ? 0x2a2f4d : 0xc9d1e2, side: THREE.BackSide }));
  env.add(room);
  const panel = (x, y, z, w, h, c) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: c, side: THREE.DoubleSide }));
    m.position.set(x, y, z);
    m.lookAt(0, 0, 0);
    env.add(m);
  };
  panel(-4, 5, 4, 5, 3, night ? 0x8899cc : 0xffffff);
  panel(5, 2, 2, 3, 4, night ? 0x554466 : 0xffeedd);
  panel(0, -6, 0, 8, 8, night ? 0x0a0a14 : 0x444450);
  const pm = new THREE.PMREMGenerator(renderer);
  const tex = pm.fromScene(env, 0.04).texture;
  pm.dispose();
  return tex;
}

function glass() {
  const mat = () =>
    new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.03,
      metalness: 0,
      transparent: true,
      opacity: 0.09,
      envMapIntensity: 1.6,
      clearcoat: 1,
      clearcoatRoughness: 0.04,
      depthWrite: false,
    });
  const domeMat = mat();
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 72, 36, 0, TAU, 0, Math.PI / 2), domeMat);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(1, 0.008, 8, 96), new THREE.MeshBasicMaterial({ color: 0xdfeaff, transparent: true, opacity: 0.0, depthWrite: false }));
  rim.rotation.x = Math.PI / 2;
  const domeGroup = new THREE.Group();
  domeGroup.add(dome, rim);
  dome.renderOrder = rim.renderOrder = 20;
  const lowMat = mat();
  const low = new THREE.Mesh(new THREE.SphereGeometry(1, 72, 24, 0, TAU, Math.PI / 2, Math.acos(-0.8) - Math.PI / 2), lowMat);
  low.renderOrder = 20;
  return { domeGroup, rim, low, lowMat };
}

function skyPanel(texture) {
  const theta = Math.acos(GY / 0.93);
  const m = new THREE.Mesh(new THREE.SphereGeometry(0.93, 64, 32, Math.PI, Math.PI, 0, theta), new THREE.MeshBasicMaterial({ map: texture, side: THREE.DoubleSide }));
  return m;
}

function groundDisc(topTex, sideColor, height = 0.1, r = DISC_R) {
  const g = new THREE.Group();
  const side = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 0.98, height, 72, 1, true), std(sideColor, { roughness: 0.9, side: THREE.DoubleSide }));
  side.position.y = -height / 2;
  const top = new THREE.Mesh(new THREE.CircleGeometry(r, 72), std(0xffffff, { map: topTex, roughness: 0.95 }));
  top.rotation.x = -Math.PI / 2;
  const bottom = new THREE.Mesh(new THREE.CircleGeometry(r * 0.98, 48), std(sideColor));
  bottom.rotation.x = Math.PI / 2;
  bottom.position.y = -height;
  g.add(side, top, bottom);
  return shade(g);
}

function ring(metal) {
  const m = new THREE.Mesh(new THREE.TorusGeometry(0.6, 0.035, 16, 80), std(metal, { metalness: 1, roughness: 0.25, envMapIntensity: 1.6 }));
  m.rotation.x = Math.PI / 2;
  m.position.y = -0.8;
  return shade(m);
}

function pedestal(trim, plateText, plateStyle) {
  const g = new THREE.Group();
  const pts = [
    [0, -0.79],
    [0.6, -0.79],
    [0.64, -0.8],
    [0.67, -0.84],
    [0.69, -0.88],
    [0.86, -1.36],
    [0.9, -1.39],
    [0.9, -1.45],
    [0, -1.45],
  ]
    .reverse()
    .map(([x, y]) => new THREE.Vector2(x, y));
  const wood = canvasTex(256, 256, (c, w, h) => {
    const gr = c.createLinearGradient(0, 0, w, 0);
    gr.addColorStop(0, "#2a1c17");
    gr.addColorStop(0.5, "#3c2a22");
    gr.addColorStop(1, "#24170f");
    c.fillStyle = gr;
    c.fillRect(0, 0, w, h);
    for (let i = 0; i < 60; i++) {
      c.strokeStyle = `rgba(0,0,0,${0.08 + rnd() * 0.1})`;
      c.lineWidth = 1 + rnd() * 2;
      const x = rnd() * w;
      c.beginPath();
      c.moveTo(x, 0);
      c.bezierCurveTo(x + 8, h * 0.3, x - 8, h * 0.6, x + 4, h);
      c.stroke();
    }
  }, { repeat: true });
  wood.repeat.set(4, 1);
  const body = new THREE.Mesh(new THREE.LatheGeometry(pts, 96), std(0xffffff, { map: wood, roughness: 0.35, metalness: 0.05, envMapIntensity: 0.8 }));
  g.add(body);
  for (const [r, y, t] of [
    [0.875, -1.35, 0.012],
    [0.68, -0.86, 0.008],
  ]) {
    const band = new THREE.Mesh(new THREE.TorusGeometry(r, t, 8, 96), std(trim, { metalness: 1, roughness: 0.3 }));
    band.rotation.x = Math.PI / 2;
    band.position.y = y;
    g.add(band);
  }
  const plateTex = canvasTex(512, 128, (c, w, h) => {
    const gr = c.createLinearGradient(0, 0, 0, h);
    if (plateStyle === "silver") {
      gr.addColorStop(0, "#f2f3f5");
      gr.addColorStop(0.5, "#b9bec7");
      gr.addColorStop(1, "#e2e5ea");
    } else {
      gr.addColorStop(0, "#f3dc98");
      gr.addColorStop(0.5, "#c79a45");
      gr.addColorStop(1, "#e9c977");
    }
    c.fillStyle = gr;
    c.fillRect(0, 0, w, h);
    c.strokeStyle = plateStyle === "silver" ? "#8a8f99" : "#8a6424";
    c.lineWidth = 6;
    c.strokeRect(6, 6, w - 12, h - 12);
    c.fillStyle = plateStyle === "silver" ? "#2b2f38" : "#3a2508";
    c.font = `700 ${plateText.length > 4 ? 62 : 78}px "Noto Serif KR", "Noto Serif CJK KR", "Hiragino Mincho ProN", serif`;
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillText(plateText, w / 2, h / 2 + 4);
  });
  const plate = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.115, 0.012), [
    std(0x8a6424),
    std(0x8a6424),
    std(0x8a6424),
    std(0x8a6424),
    std(0xffffff, { map: plateTex, metalness: 0.75, roughness: 0.3, envMapIntensity: 1.4 }),
    std(0x8a6424),
  ]);
  const y = -1.1;
  const r = lerp(0.69, 0.86, (0.88 + y * -1 - 0.88 - 0) / 0.48);
  plate.position.set(0, y, 0.775);
  plate.rotation.x = -Math.atan(0.17 / 0.48);
  g.add(plate);
  g.userData.plate = plate;
  g.userData.r = r;
  return shade(g);
}

function basePlate() {
  const g = new THREE.Group();
  const p = new THREE.Mesh(new THREE.CylinderGeometry(0.97, 0.99, 0.06, 96), std(0x1c1310, { roughness: 0.5 }));
  p.position.y = -1.49;
  const lip = new THREE.Mesh(new THREE.TorusGeometry(0.9, 0.012, 8, 96), std(0x3b2a22, { roughness: 0.5 }));
  lip.rotation.x = Math.PI / 2;
  lip.position.y = -1.455;
  g.add(p, lip);
  return shade(g);
}

function dotSprite(star) {
  return canvasTex(64, 64, (c) => {
    const gr = c.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, "rgba(255,255,255,1)");
    gr.addColorStop(0.35, "rgba(255,255,255,0.8)");
    gr.addColorStop(1, "rgba(255,255,255,0)");
    c.fillStyle = gr;
    if (star) {
      c.fillRect(0, 0, 64, 64);
      c.globalCompositeOperation = "destination-in";
      c.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * TAU;
        const r = i % 2 ? 7 : 32;
        c.lineTo(32 + Math.cos(a) * r, 32 + Math.sin(a) * r);
      }
      c.fill();
      c.globalCompositeOperation = "source-over";
      c.fillStyle = gr;
      c.beginPath();
      c.arc(32, 32, 10, 0, TAU);
      c.fill();
    } else {
      c.beginPath();
      c.arc(32, 32, 32, 0, TAU);
      c.fill();
    }
  });
}

function particles(kind) {
  const g = new THREE.Group();
  const list = [];
  const spawn = (n, make) => {
    for (let i = 0; i < n; i++) {
      const a = rnd() * TAU;
      const r = Math.sqrt(rnd()) * 0.75;
      list.push({ p: new THREE.Vector3(Math.cos(a) * r, GY + 0.02 + rnd() * 0.05, Math.sin(a) * r), v: new THREE.Vector3(), ...make(i) });
    }
  };
  const snowCount = kind === "korea" ? 140 : 160;
  const snowGeo = new THREE.BufferGeometry();
  snowGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(snowCount * 3), 3));
  const snow = new THREE.Points(snowGeo, new THREE.PointsMaterial({ map: dotSprite(false), size: 0.035, transparent: true, depthWrite: false, color: 0xffffff, sizeAttenuation: true }));
  const start = list.length;
  spawn(snowCount, () => ({ kind: "snow", fall: 0.25 + rnd() * 0.25 }));
  g.add(snow);
  let extra = null;
  let extraStart = list.length;
  if (kind === "japan") {
    const petalTex = canvasTex(64, 64, (c) => {
      c.fillStyle = "#f6a9c2";
      c.beginPath();
      c.moveTo(32, 4);
      c.bezierCurveTo(60, 18, 52, 52, 32, 60);
      c.bezierCurveTo(12, 52, 4, 18, 32, 4);
      c.fill();
      c.fillStyle = "rgba(255,255,255,0.45)";
      c.beginPath();
      c.ellipse(28, 26, 6, 14, -0.3, 0, TAU);
      c.fill();
    });
    const n = 110;
    extra = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.05, 0.05), new THREE.MeshBasicMaterial({ map: petalTex, transparent: true, side: THREE.DoubleSide, depthWrite: false, alphaTest: 0.2 }), n);
    spawn(n, () => ({ kind: "petal", fall: 0.12 + rnd() * 0.12, rot: new THREE.Euler(rnd() * 3, rnd() * 3, rnd() * 3), spin: 1 + rnd() * 2 }));
    g.add(extra);
  } else {
    const n = 90;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    const colors = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const warm = rnd() < 0.5;
      colors.set(warm ? [1, 0.85, 0.55] : [0.85, 0.9, 1], i * 3);
    }
    geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    extra = new THREE.Points(geo, new THREE.PointsMaterial({ map: dotSprite(true), size: 0.07, transparent: true, depthWrite: false, vertexColors: true, blending: THREE.AdditiveBlending }));
    spawn(n, () => ({ kind: "spark", fall: 0.05 + rnd() * 0.05, tw: rnd() * TAU }));
    g.add(extra);
  }
  const dummy = new THREE.Object3D();
  const stir = (power) => {
    for (const q of list) {
      const s = power * (0.6 + rnd() * 0.8);
      q.v.x += (rnd() - 0.5) * 1.4 * s;
      q.v.z += (rnd() - 0.5) * 1.4 * s;
      q.v.y += (1.2 + rnd() * 1.6) * s;
    }
  };
  const step = (dt, t) => {
    for (const q of list) {
      q.v.y -= q.fall * dt;
      const swirl = 0.35;
      q.v.x += -q.p.z * swirl * dt;
      q.v.z += q.p.x * swirl * dt;
      q.v.multiplyScalar(1 - 1.6 * dt);
      q.p.addScaledVector(q.v, dt);
      const floor = GY + 0.015 + (q.kind === "spark" ? 0.12 : 0);
      if (q.p.y < floor) {
        q.p.y = floor;
        q.v.y = Math.abs(q.v.y) * 0.1;
        q.v.x *= 0.5;
        q.v.z *= 0.5;
      }
      const d = q.p.length();
      if (d > 0.9) q.p.multiplyScalar(0.9 / d);
      const flat = Math.hypot(q.p.x, q.p.z);
      if (flat > DISC_R - 0.04 && q.p.y < GY + 0.1) {
        q.p.x *= (DISC_R - 0.04) / flat;
        q.p.z *= (DISC_R - 0.04) / flat;
      }
    }
    const pos = snowGeo.attributes.position.array;
    for (let i = 0; i < snowCount; i++) {
      const q = list[start + i];
      pos.set([q.p.x, q.p.y, q.p.z], i * 3);
    }
    snowGeo.attributes.position.needsUpdate = true;
    if (extra.isInstancedMesh) {
      for (let i = 0; i < extra.count; i++) {
        const q = list[extraStart + i];
        q.rot.x += q.v.length() * q.spin * dt * 4 + dt * 0.3;
        q.rot.z += q.v.length() * q.spin * dt * 3;
        dummy.position.copy(q.p);
        dummy.rotation.copy(q.rot);
        if (q.p.y < GY + 0.03) dummy.rotation.set(-Math.PI / 2, 0, q.rot.z);
        dummy.updateMatrix();
        extra.setMatrixAt(i, dummy.matrix);
      }
      extra.instanceMatrix.needsUpdate = true;
    } else {
      const pos2 = extra.geometry.attributes.position.array;
      for (let i = 0; i < list.length - extraStart; i++) {
        const q = list[extraStart + i];
        pos2.set([q.p.x, q.p.y, q.p.z], i * 3);
      }
      extra.geometry.attributes.position.needsUpdate = true;
      extra.material.size = 0.065 + Math.sin(t * 3) * 0.008;
    }
  };
  stir(0.6);
  return { group: g, stir, step };
}

function sakura(height, scale = 1) {
  const g = new THREE.Group();
  const bark = std(0x5a3a2e, { roughness: 0.9 });
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.018 * scale, 0.03 * scale, height * 0.6, 8), bark);
  trunk.position.y = height * 0.3;
  trunk.rotation.z = 0.08;
  g.add(trunk);
  for (const [dx, dy, rz] of [
    [-0.05, 0.42, 0.7],
    [0.06, 0.45, -0.6],
  ]) {
    const b = new THREE.Mesh(new THREE.CylinderGeometry(0.008 * scale, 0.014 * scale, height * 0.3, 6), bark);
    b.position.set(dx * scale, height * dy, 0);
    b.rotation.z = rz;
    g.add(b);
  }
  const pinks = [0xf7b6cc, 0xf9cfdc, 0xee9ab6, 0xfbe1ea];
  for (let i = 0; i < 14; i++) {
    const r = (0.07 + rnd() * 0.05) * scale;
    const blob = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 1), std(pinks[i % pinks.length], { roughness: 0.85, flatShading: true }));
    const a = rnd() * TAU;
    const rr = rnd() * 0.12 * scale;
    blob.position.set(Math.cos(a) * rr, height * (0.62 + rnd() * 0.3), Math.sin(a) * rr);
    blob.scale.y = 0.8;
    g.add(blob);
  }
  return shade(g);
}

function pagoda() {
  const g = new THREE.Group();
  const wall = std(0x7a3b2a, { roughness: 0.8 });
  const roof = std(0x2f333c, { roughness: 0.6 });
  const base = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.02, 0.14), std(0x8d8579));
  base.position.y = 0.01;
  g.add(base);
  let y = 0.02;
  for (let i = 0; i < 5; i++) {
    const s = 0.1 - i * 0.012;
    const body = new THREE.Mesh(new THREE.BoxGeometry(s, 0.045, s), wall);
    body.position.y = y + 0.0225;
    y += 0.045;
    const cap = new THREE.Mesh(new THREE.ConeGeometry(s * 1.05, 0.035, 4, 1, false), roof);
    cap.rotation.y = Math.PI / 4;
    cap.position.y = y + 0.012;
    const eave = new THREE.Mesh(new THREE.BoxGeometry(s * 1.5, 0.008, s * 1.5), roof);
    eave.position.y = y + 0.002;
    y += 0.02;
    g.add(body, cap, eave);
  }
  const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.006, 0.09, 6), std(0xc9a24e, { metalness: 0.9, roughness: 0.3 }));
  spire.position.y = y + 0.05;
  g.add(spire);
  for (let i = 0; i < 4; i++) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.008, 0.002, 4, 12), std(0xc9a24e, { metalness: 0.9, roughness: 0.3 }));
    ring.rotation.x = Math.PI / 2;
    ring.position.y = y + 0.025 + i * 0.015;
    g.add(ring);
  }
  return shade(g);
}

function fujiMountain() {
  const prof = [
    [0.52, 0],
    [0.44, 0.06],
    [0.34, 0.16],
    [0.24, 0.3],
    [0.15, 0.45],
    [0.09, 0.56],
    [0.065, 0.6],
    [0.05, 0.585],
    [0, 0.58],
  ].map(([x, y]) => new THREE.Vector2(x, y));
  const tex = canvasTex(1024, 512, (c, w, h) => {
    const gr = c.createLinearGradient(0, h, 0, 0);
    gr.addColorStop(0, "#5b6fa3");
    gr.addColorStop(0.5, "#3f5285");
    gr.addColorStop(1, "#33426f");
    c.fillStyle = gr;
    c.fillRect(0, 0, w, h);
    c.fillStyle = "rgba(255,255,255,0.06)";
    for (let i = 0; i < 80; i++) c.fillRect(rnd() * w, rnd() * h, 2, 20 + rnd() * 60);
    c.fillStyle = "#f4f6fb";
    c.beginPath();
    c.moveTo(0, 0);
    for (let x = 0; x <= w; x += 16) {
      const base = h * 0.42;
      const drip = Math.sin(x * 0.05) * 18 + Math.sin(x * 0.17) * 10 + (rnd() < 0.3 ? 40 + rnd() * 60 : rnd() * 20);
      c.lineTo(x, base + drip);
    }
    c.lineTo(w, 0);
    c.fill();
    c.fillStyle = "rgba(190,205,235,0.55)";
    for (let i = 0; i < 40; i++) c.fillRect(rnd() * w, h * 0.05 + rnd() * h * 0.3, 3, 30 + rnd() * 50);
  });
  const geo = new THREE.LatheGeometry(prof, 128);
  const m = new THREE.Mesh(geo, std(0xffffff, { map: tex, roughness: 0.85, flatShading: false }));
  return shade(m);
}

function fujiGroundTex() {
  return canvasTex(1024, 1024, (c, w, h) => {
    c.fillStyle = "#86b86a";
    c.fillRect(0, 0, w, h);
    for (let i = 0; i < 900; i++) {
      c.fillStyle = rnd() < 0.5 ? "rgba(70,120,60,0.25)" : "rgba(170,210,130,0.25)";
      c.fillRect(rnd() * w, rnd() * h, 6, 6);
    }
    c.fillStyle = "#f7d9e3";
    c.beginPath();
    c.ellipse(w * 0.52, h * 0.58, w * 0.36, h * 0.3, 0.1, 0, TAU);
    c.fill();
    c.strokeStyle = "#e8d6c0";
    c.lineWidth = 40;
    c.lineCap = "round";
    c.beginPath();
    c.moveTo(w * 0.5, h);
    c.bezierCurveTo(w * 0.45, h * 0.75, w * 0.62, h * 0.6, w * 0.5, h * 0.4);
    c.stroke();
    for (let i = 0; i < 2600; i++) {
      const a = rnd() * TAU;
      const r = Math.sqrt(rnd());
      const x = w * 0.52 + Math.cos(a) * r * w * 0.42;
      const y = h * 0.58 + Math.sin(a) * r * h * 0.36;
      c.fillStyle = ["#f2a7c0", "#fbe3ea", "#ee8fb0", "#ffffff"][i % 4];
      c.beginPath();
      c.ellipse(x, y, 4 + rnd() * 4, 2.5 + rnd() * 2, rnd() * 3, 0, TAU);
      c.fill();
    }
  });
}

function fujiSkyTex() {
  return canvasTex(2048, 1024, (c, w, h) => {
    const gr = c.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0, "#6f98d8");
    gr.addColorStop(0.45, "#a9c0ec");
    gr.addColorStop(0.8, "#efc6d6");
    gr.addColorStop(1, "#f6d6e2");
    c.fillStyle = gr;
    c.fillRect(0, 0, w, h);
    c.filter = "blur(18px)";
    for (let i = 0; i < 9; i++) {
      c.fillStyle = "rgba(255,255,255,0.75)";
      const x = rnd() * w;
      const y = h * (0.2 + rnd() * 0.35);
      for (let k = 0; k < 4; k++) {
        c.beginPath();
        c.ellipse(x + k * 60, y + Math.sin(k) * 10, 110, 34, 0, 0, TAU);
        c.fill();
      }
    }
    c.filter = "none";
    c.fillStyle = "rgba(150,140,190,0.45)";
    c.beginPath();
    c.moveTo(0, h);
    for (let x = 0; x <= w; x += 20) c.lineTo(x, h * 0.86 - Math.sin(x * 0.004) * 40 - Math.sin(x * 0.011) * 20);
    c.lineTo(w, h);
    c.fill();
  });
}

function buildFuji() {
  seed = 21;
  const parts = {};
  parts.sky = skyPanel(fujiSkyTex());
  const mountain = fujiMountain();
  mountain.position.set(0, GY, -0.3);
  mountain.scale.set(1, 1.15, 1);
  parts.landmark = new THREE.Group();
  parts.landmark.add(mountain);
  const ground = new THREE.Group();
  const disc = groundDisc(fujiGroundTex(), 0x6b5643);
  disc.position.y = GY;
  ground.add(disc);
  const trees = [
    [-0.5, 0.05, 0.46, 1.1],
    [0.52, -0.08, 0.42, 1],
    [-0.22, -0.55, 0.3, 0.8],
    [0.12, 0.45, 0.22, 0.7],
  ];
  for (const [x, z, h, s] of trees) {
    const t = sakura(h, s);
    t.position.set(x, GY, z);
    t.rotation.y = rnd() * TAU;
    ground.add(t);
  }
  const pg = pagoda();
  pg.position.set(0.3, GY, 0.2);
  pg.scale.setScalar(1.35);
  ground.add(pg);
  for (let i = 0; i < 9; i++) {
    const b = new THREE.Mesh(new THREE.IcosahedronGeometry(0.05 + rnd() * 0.03, 1), std(rnd() < 0.5 ? 0x4f8a45 : 0x6aa357, { flatShading: true }));
    const a = rnd() * TAU;
    const r = 0.45 + rnd() * 0.3;
    b.position.set(Math.cos(a) * r, GY + 0.02, Math.sin(a) * r);
    b.scale.y = 0.6;
    ground.add(shade(b));
  }
  parts.ground = ground;
  return {
    parts,
    labels: {
      sky: "하늘 배경",
      landmark: "후지산",
      ground: "벚나무·5층 목조탑|지면",
      particles: "눈·벚꽃잎",
    },
    anchors: {
      sky: new THREE.Vector3(-0.85, 0.25, -0.3),
      landmark: new THREE.Vector3(-0.2, -0.15, -0.3),
      ground: new THREE.Vector3(-0.78, GY, 0.1),
      particles: new THREE.Vector3(0.75, 0.2, 0.2),
    },
    plate: { text: "富士山", style: "gold", trim: 0xc9a24e, ring: 0xb98a4a },
    light: { hemi: [0xdfe8ff, 0x6b5a50, 1.1], sun: [0xfff4e6, 2.2], exposure: 1.05, night: false },
  };
}

function seoulSkyTex() {
  return canvasTex(2048, 1024, (c, w, h) => {
    const gr = c.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0, "#0b1030");
    gr.addColorStop(0.55, "#1e1d4a");
    gr.addColorStop(1, "#3b2b5d");
    c.fillStyle = gr;
    c.fillRect(0, 0, w, h);
    for (let i = 0; i < 700; i++) {
      c.fillStyle = `rgba(255,255,255,${0.3 + rnd() * 0.7})`;
      const s = rnd() < 0.08 ? 3 : 1.5;
      c.fillRect(rnd() * w, rnd() * h * 0.8, s, s);
    }
    for (let i = 0; i < 14; i++) {
      const x = rnd() * w;
      const y = rnd() * h * 0.6;
      c.strokeStyle = "rgba(255,240,220,0.8)";
      c.lineWidth = 1.5;
      c.beginPath();
      c.moveTo(x - 12, y);
      c.lineTo(x + 12, y);
      c.moveTo(x, y - 12);
      c.lineTo(x, y + 12);
      c.stroke();
    }
    const mx = w * 0.7;
    const my = h * 0.28;
    const glow = c.createRadialGradient(mx, my, 10, mx, my, 120);
    glow.addColorStop(0, "rgba(255,245,210,0.5)");
    glow.addColorStop(1, "rgba(255,245,210,0)");
    c.fillStyle = glow;
    c.fillRect(mx - 130, my - 130, 260, 260);
    c.fillStyle = "#fbf2d4";
    c.beginPath();
    c.arc(mx, my, 34, 0, TAU);
    c.fill();
    c.fillStyle = "rgba(200,190,160,0.35)";
    c.beginPath();
    c.arc(mx - 10, my - 6, 7, 0, TAU);
    c.arc(mx + 12, my + 10, 5, 0, TAU);
    c.fill();
    c.fillStyle = "#231b3c";
    let x = 0;
    while (x < w) {
      const bw = 30 + rnd() * 60;
      const bh = 40 + rnd() * 140;
      c.fillRect(x, h - bh, bw, bh);
      c.fillStyle = "rgba(255,210,130,0.7)";
      for (let k = 0; k < bh / 14; k++) if (rnd() < 0.4) c.fillRect(x + 6 + rnd() * (bw - 14), h - bh + 8 + k * 14, 5, 4);
      c.fillStyle = "#231b3c";
      x += bw + 4;
    }
  }, { flip: true });
}

function cityGroundTex() {
  return canvasTex(1024, 1024, (c, w, h) => {
    c.fillStyle = "#1b2130";
    c.fillRect(0, 0, w, h);
    c.strokeStyle = "rgba(255,200,120,0.35)";
    c.lineWidth = 3;
    for (let i = 0; i < 18; i++) {
      c.beginPath();
      const y = rnd() * h * 0.65;
      c.moveTo(0, y);
      c.lineTo(w, y + (rnd() - 0.5) * 80);
      c.stroke();
    }
    const river = c.createLinearGradient(0, h * 0.68, 0, h);
    river.addColorStop(0, "#1f4c86");
    river.addColorStop(1, "#16335c");
    c.fillStyle = river;
    c.beginPath();
    c.moveTo(0, h * 0.7);
    c.bezierCurveTo(w * 0.3, h * 0.66, w * 0.7, h * 0.76, w, h * 0.7);
    c.lineTo(w, h * 0.92);
    c.bezierCurveTo(w * 0.7, h * 0.96, w * 0.3, h * 0.9, 0, h * 0.94);
    c.fill();
    for (let i = 0; i < 220; i++) {
      c.fillStyle = `rgba(255,${200 + rnd() * 50},${120 + rnd() * 80},${0.25 + rnd() * 0.5})`;
      c.fillRect(rnd() * w, h * (0.72 + rnd() * 0.18), 14 + rnd() * 30, 2);
    }
    c.fillStyle = "#283043";
    c.fillRect(0, h * 0.94, w, h * 0.06);
  });
}

function windowsTex() {
  return canvasTex(128, 256, (c, w, h) => {
    c.fillStyle = "#1c2233";
    c.fillRect(0, 0, w, h);
    for (let y = 8; y < h; y += 14)
      for (let x = 6; x < w; x += 14) {
        if (rnd() < 0.55) {
          c.fillStyle = rnd() < 0.8 ? "#ffd690" : "#bfe2ff";
          c.fillRect(x, y, 7, 7);
        }
      }
  }, { repeat: true });
}

const HILL = { x: 0, z: -0.05, r: 0.44, h: 0.24 };
const hillY = (x, z) => {
  const d = Math.hypot(x - HILL.x, z - HILL.z) / HILL.r;
  if (d >= 1) return 0;
  return HILL.h * (Math.cos(d * Math.PI) * 0.5 + 0.5) ** 0.9;
};

function nSeoulTower() {
  const g = new THREE.Group();
  const white = std(0xece9e2, { roughness: 0.5, metalness: 0.1 });
  const prof = [
    [0.055, 0],
    [0.055, 0.025],
    [0.03, 0.035],
    [0.022, 0.05],
    [0.02, 0.3],
    [0.034, 0.305],
    [0.034, 0.315],
    [0.02, 0.32],
    [0.02, 0.33],
    [0.05, 0.345],
    [0.062, 0.37],
    [0.062, 0.405],
    [0.052, 0.425],
    [0.032, 0.435],
    [0.03, 0.47],
    [0, 0.47],
  ].map(([x, y]) => new THREE.Vector2(x, y));
  g.add(new THREE.Mesh(new THREE.LatheGeometry(prof, 48), white));
  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.0635, 0.0635, 0.022, 48, 1, true), new THREE.MeshStandardMaterial({ color: 0x332a1c, emissive: 0xffc46b, emissiveIntensity: 1.6, side: THREE.DoubleSide }));
  band.position.y = 0.387;
  g.add(band);
  for (let i = 0; i < 6; i++) {
    const seg = new THREE.Mesh(new THREE.CylinderGeometry(0.0065, 0.0075, 0.036, 10), i % 2 ? white : std(0xd23b32, { roughness: 0.5 }));
    seg.position.y = 0.47 + 0.018 + i * 0.036;
    g.add(seg);
  }
  const tip = new THREE.Mesh(new THREE.SphereGeometry(0.009, 10, 8), new THREE.MeshStandardMaterial({ color: 0xff3a3a, emissive: 0xff2020, emissiveIntensity: 2 }));
  tip.position.y = 0.47 + 0.216 + 0.006;
  g.add(tip);
  return shade(g);
}

function pavilion() {
  const g = new THREE.Group();
  const deck = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.065, 0.012, 8), std(0x9b917f));
  deck.position.y = 0.006;
  g.add(deck);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU;
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.05, 6), std(0xa8322b));
    p.position.set(Math.cos(a) * 0.045, 0.037, Math.sin(a) * 0.045);
    g.add(p);
  }
  const roof = new THREE.Mesh(new THREE.ConeGeometry(0.085, 0.045, 8), std(0x2e4e4f, { roughness: 0.6 }));
  roof.position.y = 0.085;
  const roof2 = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.03, 8), std(0x2e4e4f, { roughness: 0.6 }));
  roof2.position.y = 0.11;
  const lamp = new THREE.PointLight(0xffb060, 0.25, 0.3);
  lamp.position.y = 0.04;
  g.add(roof, roof2, lamp);
  return shade(g);
}

function buildSeoul() {
  seed = 33;
  const parts = {};
  parts.sky = skyPanel(seoulSkyTex());
  const city = new THREE.Group();
  const disc = groundDisc(cityGroundTex(), 0x262b38, 0.09);
  disc.position.y = GY;
  city.add(disc);
  const winTex = windowsTex();
  const bMat = new THREE.MeshStandardMaterial({ color: 0xffffff, map: winTex, emissiveMap: winTex, emissive: 0xffffff, emissiveIntensity: 0.7, roughness: 0.6 });
  const boxes = [];
  for (let i = 0; i < 160 && boxes.length < 70; i++) {
    const a = rnd() * TAU;
    const r = 0.45 + rnd() * 0.33;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r - 0.05;
    if (z > 0.28) continue;
    if (Math.hypot(x - HILL.x, z - HILL.z) < HILL.r + 0.02) continue;
    if (Math.hypot(x, z) > DISC_R - 0.05) continue;
    const tall = rnd() < 0.08;
    boxes.push([x, z, 0.035 + rnd() * 0.04, tall ? 0.22 + rnd() * 0.12 : 0.05 + rnd() * 0.14]);
  }
  boxes.push([0.6, -0.32, 0.045, 0.4]);
  const inst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), bMat, boxes.length);
  const dummy = new THREE.Object3D();
  boxes.forEach(([x, z, s, h], i) => {
    dummy.position.set(x, GY + h / 2, z);
    dummy.scale.set(s, h, s * (0.8 + rnd() * 0.5));
    dummy.rotation.y = rnd() * 0.6;
    dummy.updateMatrix();
    inst.setMatrixAt(i, dummy.matrix);
  });
  inst.castShadow = true;
  inst.receiveShadow = true;
  city.add(inst);
  const bridge = new THREE.Group();
  const deck = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.012, 0.04), std(0x8e9099, { roughness: 0.5 }));
  deck.position.set(0, GY + 0.03, 0.58);
  bridge.add(deck);
  for (let i = -5; i <= 5; i++) {
    const pier = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.03, 0.03), std(0x6c6f78));
    pier.position.set(i * 0.11, GY + 0.015, 0.58);
    bridge.add(pier);
  }
  const lights = new THREE.InstancedMesh(new THREE.SphereGeometry(0.006, 6, 4), new THREE.MeshStandardMaterial({ color: 0xffd27a, emissive: 0xffc060, emissiveIntensity: 2.5 }), 26);
  for (let i = 0; i < 26; i++) {
    dummy.position.set(-0.6 + i * 0.048, GY + 0.042, 0.58 + (i % 2 ? 0.02 : -0.02));
    dummy.scale.setScalar(1);
    dummy.rotation.set(0, 0, 0);
    dummy.updateMatrix();
    lights.setMatrixAt(i, dummy.matrix);
  }
  bridge.add(lights);
  city.add(shade(bridge));
  parts.ground = city;

  const hill = new THREE.Group();
  const hp = [];
  for (let i = 0; i <= 24; i++) {
    const r = HILL.r * (1 - i / 24);
    hp.push(new THREE.Vector2(r, hillY(HILL.x + r, HILL.z)));
  }
  hp.unshift(new THREE.Vector2(HILL.r, -0.02));
  const hillTex = canvasTex(512, 512, (c, w, h) => {
    c.fillStyle = "#2f4a2c";
    c.fillRect(0, 0, w, h);
    for (let i = 0; i < 1500; i++) {
      c.fillStyle = rnd() < 0.5 ? "rgba(20,40,20,0.35)" : "rgba(80,120,60,0.3)";
      c.fillRect(rnd() * w, rnd() * h, 5, 5);
    }
  });
  const mound = new THREE.Mesh(new THREE.LatheGeometry(hp, 64), std(0xffffff, { map: hillTex, roughness: 0.95 }));
  mound.position.set(HILL.x, GY, HILL.z);
  hill.add(shade(mound));
  const pathPts = [];
  for (let i = 0; i <= 80; i++) {
    const t = i / 80;
    const a = -1.2 + t * TAU * 1.15;
    const r = HILL.r * (0.95 - t * 0.75);
    const x = HILL.x + Math.cos(a) * r;
    const z = HILL.z + Math.sin(a) * r;
    pathPts.push(new THREE.Vector3(x, GY + hillY(x, z) + 0.012, z));
  }
  const curve = new THREE.CatmullRomCurve3(pathPts);
  const wall = new THREE.Mesh(new THREE.TubeGeometry(curve, 160, 0.008, 6, false), std(0xbdb6a5, { roughness: 0.8 }));
  hill.add(shade(wall));
  const lampInst = new THREE.InstancedMesh(new THREE.SphereGeometry(0.0065, 6, 4), new THREE.MeshStandardMaterial({ color: 0xffdf9a, emissive: 0xffc46b, emissiveIntensity: 3 }), 44);
  for (let i = 0; i < 44; i++) {
    const p = curve.getPoint(i / 43);
    dummy.position.set(p.x, p.y + 0.012, p.z);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    lampInst.setMatrixAt(i, dummy.matrix);
  }
  hill.add(lampInst);
  const treeMat = std(0x2a5a31, { flatShading: true, roughness: 0.9 });
  for (let i = 0; i < 34; i++) {
    const a = rnd() * TAU;
    const r = HILL.r * (0.25 + rnd() * 0.65);
    const x = HILL.x + Math.cos(a) * r;
    const z = HILL.z + Math.sin(a) * r;
    const h = 0.04 + rnd() * 0.035;
    const t = new THREE.Mesh(new THREE.ConeGeometry(h * 0.4, h, 6), treeMat);
    t.position.set(x, GY + hillY(x, z) + h / 2 - 0.004, z);
    hill.add(shade(t));
  }
  const pav = pavilion();
  const px = HILL.x - 0.24;
  const pz = HILL.z + 0.14;
  pav.position.set(px, GY + hillY(px, pz) - 0.005, pz);
  pav.scale.setScalar(1.3);
  hill.add(pav);
  parts.hill = hill;

  const tower = nSeoulTower();
  tower.position.set(HILL.x, GY + HILL.h - 0.01, HILL.z);
  tower.scale.setScalar(1.2);
  const glow = new THREE.PointLight(0xffc46b, 0.8, 1.2);
  glow.position.set(0, 0.47, 0.1);
  tower.add(glow);
  parts.landmark = tower;
  return {
    parts,
    labels: {
      sky: "밤하늘 배경",
      landmark: "N서울타워",
      hill: "남산·팔각정",
      ground: "서울 야경|한강 지면",
      particles: "눈·별빛",
    },
    anchors: {
      sky: new THREE.Vector3(-0.85, 0.25, -0.3),
      landmark: new THREE.Vector3(0.04, GY + 0.62, -0.05),
      hill: new THREE.Vector3(-0.38, GY + 0.05, 0.05),
      ground: new THREE.Vector3(0.75, GY - 0.02, 0.3),
      particles: new THREE.Vector3(0.75, 0.2, 0.2),
    },
    plate: { text: "N서울타워", style: "silver", trim: 0xb8bcc6, ring: 0xc4c8d0 },
    light: { hemi: [0x6c79b8, 0x1a1420, 0.55], sun: [0xc8d4ff, 0.9], exposure: 1.15, night: true },
  };
}

const BUILDERS = { japan: buildFuji, korea: buildSeoul };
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
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas: glCanvas, antialias: true, alpha: true });
  } catch {
    el.querySelector(".s3d-hint").textContent = "이 기기에서는 3D를 열 수 없어요.";
    el.querySelector(".s3d-close").addEventListener("click", () => {
      el.remove();
      document.body.classList.remove("letter-open", "s3d-open");
    });
    return;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = spec.light.exposure;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  scene.environment = envMap(renderer, spec.light.night);
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 60);
  const hemi = new THREE.HemisphereLight(...spec.light.hemi);
  const sun = new THREE.DirectionalLight(...spec.light.sun);
  sun.position.set(-2.2, 3.2, 2.6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.left = sun.shadow.camera.bottom = -1.6;
  sun.shadow.camera.right = sun.shadow.camera.top = 1.6;
  sun.shadow.bias = -0.0008;
  sun.shadow.normalBias = 0.02;
  scene.add(hemi, sun);

  const root = new THREE.Group();
  scene.add(root);
  const g = glass();
  const pt = particles(id);
  const P = spec.parts;
  const ringMesh = ring(spec.plate.ring);
  const ped = pedestal(spec.plate.trim, spec.plate.text, spec.plate.style);
  const plateBase = basePlate();
  const groups = {};
  const add = (key, obj) => {
    const wrap = new THREE.Group();
    wrap.add(obj);
    root.add(wrap);
    groups[key] = wrap;
  };
  add("dome", g.domeGroup);
  add("particles", pt.group);
  add("sky", P.sky);
  add("landmark", P.landmark);
  if (P.hill) add("hill", P.hill);
  add("ground", P.ground);
  add("low", g.low);
  add("ring", ringMesh);
  add("pedestal", ped);
  add("plate", plateBase);

  const OFF = P.hill
    ? { dome: 1.55, particles: 1.05, sky: 0.65, landmark: 0.42, hill: 0.12, ground: -0.2, low: 0, ring: -0.55, pedestal: -0.85, plate: -1.15 }
    : { dome: 1.4, particles: 0.9, sky: 0.5, landmark: 0.2, ground: 0, low: 0, ring: -0.42, pedestal: -0.72, plate: -1.02 };
  const ORDER = Object.keys(OFF);
  const LABELS = [
    ["dome", "유리 돔", new THREE.Vector3(0.62, 0.62, 0.3)],
    ["particles", spec.labels.particles, spec.anchors.particles],
    ["sky", spec.labels.sky, spec.anchors.sky],
    ["landmark", spec.labels.landmark, spec.anchors.landmark],
    ...(P.hill ? [["hill", spec.labels.hill, spec.anchors.hill]] : []),
    ["ground", spec.labels.ground, spec.anchors.ground],
    ["ring", "고정 링", new THREE.Vector3(-0.6, -0.8, 0)],
    ["pedestal", "받침대", new THREE.Vector3(0.8, -1.2, 0.2)],
    ["pedestal", `명판|${spec.plate.text}`, new THREE.Vector3(-0.2, -1.1, 0.78)],
    ["plate", "바닥판", new THREE.Vector3(0.95, -1.49, 0)],
  ];

  let explode = 0;
  let exFrom = 0;
  let exTo = 0;
  let exStart = 0;
  let yaw = -0.35;
  let pitch = 0.06;
  let vyaw = 0;
  let dragging = false;
  let moved = 0;
  let lastX = 0;
  let lastY = 0;
  let idle = 0;
  let w = 0;
  let h = 0;

  const resize = () => {
    const r = stage.getBoundingClientRect();
    w = Math.max(1, r.width);
    h = Math.max(1, r.height);
    renderer.setSize(w, h, false);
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
    const height = top - bottom + 0.7;
    const width = e > 0.05 ? 2.3 + 1.7 * e : 2.4;
    const t = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const d = Math.max(height / (2 * t), width / (2 * t * camera.aspect));
    return { d, cy: (top + bottom) / 2 };
  };

  const onDown = (e) => {
    dragging = true;
    moved = 0;
    lastX = e.clientX;
    lastY = e.clientY;
    glCanvas.setPointerCapture(e.pointerId);
  };
  const onMove = (e) => {
    if (!dragging) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    moved += Math.abs(dx) + Math.abs(dy);
    vyaw = dx * 0.008;
    yaw += vyaw;
    pitch = Math.max(-0.25, Math.min(0.55, pitch + dy * 0.004));
    idle = 0;
  };
  const onUp = () => {
    if (!dragging) return;
    dragging = false;
    if (moved < 8) {
      pt.stir(0.9);
      navigator.vibrate?.(10);
    }
  };
  glCanvas.addEventListener("pointerdown", onDown);
  glCanvas.addEventListener("pointermove", onMove);
  glCanvas.addEventListener("pointerup", onUp);
  glCanvas.addEventListener("pointercancel", onUp);

  const btn = el.querySelector(".s3d-explode");
  const toggle = () => {
    exFrom = explode;
    exTo = exTo ? 0 : 1;
    exStart = performance.now();
    btn.textContent = exTo ? "다시 합치기" : "분해해 보기";
    if (exTo) pt.stir(0.4);
  };
  btn.addEventListener("click", toggle);

  const tmp = new THREE.Vector3();
  const drawLabels = (alpha) => {
    lg.clearRect(0, 0, w, h);
    if (alpha <= 0) return;
    lg.save();
    lg.globalAlpha = alpha;
    lg.font = "600 13px Pretendard, sans-serif";
    lg.textBaseline = "middle";
    const used = { left: [], right: [] };
    for (const [key, text, anchor] of LABELS) {
      tmp.copy(anchor);
      groups[key].localToWorld(tmp);
      tmp.project(camera);
      const x = (tmp.x * 0.5 + 0.5) * w;
      let y = (-tmp.y * 0.5 + 0.5) * h;
      const side = x < w / 2 ? "left" : "right";
      for (const u of used[side]) if (Math.abs(u - y) < 30) y = u + (y < u ? -30 : 30);
      used[side].push(y);
      const tx = side === "left" ? 8 : w - 8;
      const lx = side === "left" ? Math.min(x - 14, 110) : Math.max(x + 14, w - 110);
      lg.strokeStyle = "rgba(236,235,232,0.55)";
      lg.lineWidth = 1;
      lg.beginPath();
      lg.moveTo(x, (-tmp.y * 0.5 + 0.5) * h);
      lg.lineTo(lx, y);
      lg.lineTo(side === "left" ? tx + 96 : tx - 96, y);
      lg.stroke();
      lg.fillStyle = "#ecebe8";
      lg.beginPath();
      lg.arc(x, (-tmp.y * 0.5 + 0.5) * h, 2.5, 0, TAU);
      lg.fill();
      lg.textAlign = side === "left" ? "left" : "right";
      const [a, ...b] = text.split("|");
      lg.font = "700 13px Pretendard, sans-serif";
      lg.fillText(a, tx, y - (b.length ? 8 : 0), 100);
      if (b.length) {
        lg.font = "500 11px Pretendard, sans-serif";
        lg.fillStyle = "rgba(236,235,232,0.65)";
        lg.fillText(b.join(" "), tx, y + 8, 100);
      }
    }
    lg.restore();
  };

  let raf = 0;
  let last = performance.now();
  let alive = true;
  const frame = (now) => {
    if (!alive) return;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (exStart) {
      const f = Math.min(1, (now - exStart) / 1400);
      explode = lerp(exFrom, exTo, f);
      if (f >= 1) exStart = 0;
    }
    ORDER.forEach((key, i) => {
      const k = ease(Math.min(1, Math.max(0, (explode * (1 + ORDER.length * 0.04) - i * 0.04))));
      groups[key].position.y = OFF[key] * k;
    });
    g.lowMat.opacity = 0.09 * (1 - explode);
    g.low.visible = explode < 0.98;
    g.rim.material.opacity = 0.6 * explode;
    if (!dragging) {
      idle += dt;
      vyaw *= 0.94;
      yaw += vyaw + (idle > 2 ? dt * 0.18 : 0);
    }
    root.rotation.y = yaw;
    const { d, cy } = fit(ease(explode));
    camera.position.set(0, cy + Math.sin(pitch) * d, Math.cos(pitch) * d);
    camera.lookAt(0, cy, 0);
    pt.step(dt, now / 1000);
    renderer.render(scene, camera);
    drawLabels(Math.max(0, (explode - 0.7) / 0.3));
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);

  const close = () => {
    alive = false;
    cancelAnimationFrame(raf);
    ro.disconnect();
    document.removeEventListener("keydown", onKey);
    scene.traverse((o) => {
      o.geometry?.dispose();
      const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
      for (const m of mats) {
        m.map?.dispose();
        m.dispose();
      }
    });
    scene.environment?.dispose();
    renderer.dispose();
    el.remove();
    document.body.classList.remove("letter-open", "s3d-open");
  };
  const onKey = (e) => e.key === "Escape" && close();
  document.addEventListener("keydown", onKey);
  el.querySelector(".s3d-close").addEventListener("click", close);
}
