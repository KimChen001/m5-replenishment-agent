import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { SPH, ball, bump, hatCone, put, shadowTexture } from "./winter3d";

/* Rep, the beaver on the sign-in page, in 3D: soft matte clay (one round body, dot eyes, rosy cheeks, stubby arms),
   a Santa hat and a green scarf, standing on a snow mound beside a present. An original character: not MIT's
   Tim the Beaver and without the MIT logo. Loaded on demand by components/rep.tsx, which falls back to the flat
   drawing when WebGL is missing.
   He looks at the pointer (or along the username as it is typed), looks up while thinking, covers his eyes with
   his paws for the password, shakes his head when sign-in fails, jumps when it works, and hops and waves when
   clicked. Breathing, blinking and a wagging tail in between. Units: his feet at the origin, about 2.6 tall. */

export type RepMood = "idle" | "watch" | "shy" | "think" | "yay";
export type RepStage = {
  resize(w: number, h: number): void;
  /** look toward a point on the page, in client px */
  aim(x: number, y: number): void;
  mood(m: RepMood): void;
  shake(): void;
  poke(): void;
  dispose(): void;
};

const DOWN = new THREE.Vector3(0, -1, 0);

function tailTexture() {
  const c = document.createElement("canvas");
  c.width = 128; c.height = 128;
  const x = c.getContext("2d")!;
  x.fillStyle = "#7a4426";
  x.fillRect(0, 0, 128, 128);
  x.strokeStyle = "rgba(48, 22, 10, 0.5)";
  x.lineWidth = 2.2;
  for (let i = -128; i < 256; i += 14) {
    x.beginPath(); x.moveTo(i, 0); x.lineTo(i + 128, 128); x.stroke();
    x.beginPath(); x.moveTo(i, 128); x.lineTo(i + 128, 0); x.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(4, 2);
  return t;
}

function makeMats() {
  const white = new THREE.Color("#ffffff");
  const clay = (color: string, o: THREE.MeshPhysicalMaterialParameters = {}) => new THREE.MeshPhysicalMaterial({
    color, roughness: 0.56, sheen: 0.55, sheenRoughness: 0.6, sheenColor: new THREE.Color(color).lerp(white, 0.5),
    clearcoat: 0.12, clearcoatRoughness: 0.55, ...o,
  });
  return {
    fur: clay("#a96b3e"),
    furD: clay("#80492a"),
    cream: clay("#f7e4c8"),
    pink: clay("#f59a94", { transparent: true, opacity: 0.8 }),
    ear: clay("#eaa48a"),
    nose: clay("#3a2116", { roughness: 0.28, clearcoat: 0.9, clearcoatRoughness: 0.15 }),
    eye: clay("#1d1410", { roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.08 }),
    shine: new THREE.MeshBasicMaterial({ color: "#ffffff" }),
    tooth: clay("#fffdf6", { roughness: 0.32, clearcoat: 0.6 }),
    red: clay("#d8312f", { roughness: 0.5 }),
    fluff: clay("#fbf8f3", { roughness: 0.85, sheen: 1 }),
    green: clay("#2f9a5c"),
    stripe: clay("#fbf1df"),
    gold: clay("#f2bd45", { roughness: 0.42, clearcoat: 0.45 }),
    ribbon: clay("#d8312f", { roughness: 0.42 }),
    snow: clay("#e8f0f8", { roughness: 0.88, sheen: 1, sheenColor: white, clearcoat: 0 }),
    tail: clay("#ffffff", { map: tailTexture(), roughness: 0.6 }),
  };
}
type Mats = ReturnType<typeof makeMats>;

type Arm = { pivot: THREE.Group; limb: THREE.Mesh; hand: THREE.Mesh; dir: THREE.Vector3; len: number; s: number };

function beaver(M: Mats) {
  const root = new THREE.Group();          // jumps and squashes
  const body = put(root, new THREE.Group()); // turns a little with the head
  ball(body, M.fur, 0.85, 0, 0.78, 0, 1, 0.93, 0.9);
  ball(body, M.cream, 0.55, 0, 0.7, 0.47, 1, 1.05, 0.6);
  for (const s of [-1, 1]) ball(root, M.furD, 0.2, s * 0.34, 0.07, 0.5, 1.1, 0.55, 1.4);

  // the flat paddle tail with its cross-hatch, out to one side behind him
  const tail = put(body, new THREE.Group(), 0.42, 0.28, -0.5);
  tail.rotation.set(-0.55, 0.35, -1.05);
  ball(tail, M.tail, 1, 0, 0.5, 0, 0.34, 0.58, 0.075);

  // scarf: the band round the neck and the hanging end with two stripes
  put(body, new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.14, 20, 60), M.green), 0, 1.2, 0.03).rotation.x = Math.PI / 2 - 0.16;
  const end = put(body, new THREE.Group(), 0.3, 1.13, 0.64);
  end.rotation.set(-0.3, 0, 0.16);
  put(end, new THREE.Mesh(new RoundedBoxGeometry(0.24, 0.5, 0.09, 3, 0.04), M.green), 0, -0.22, 0);
  for (const y of [-0.3, -0.4]) put(end, new THREE.Mesh(new RoundedBoxGeometry(0.245, 0.045, 0.095, 2, 0.02), M.stripe), 0, y, 0);

  const arm = (s: number): Arm => {
    const pivot = put(body, new THREE.Group(), s * 0.6, 1.16, 0.3);
    const g = new THREE.CylinderGeometry(0.115, 0.115, 1, 20);
    g.translate(0, -0.5, 0);
    const limb = put(pivot, new THREE.Mesh(g, M.fur));
    ball(pivot, M.fur, 0.115, 0, 0, 0);
    const hand = ball(pivot, M.fur, 0.155, 0, -0.48, 0);
    return { pivot, limb, hand, dir: new THREE.Vector3(s * 0.5, -1, 0.3).normalize(), len: 0.48, s };
  };
  const arms = [arm(-1), arm(1)];

  const head = put(body, new THREE.Group(), 0, 1.3, 0);
  ball(head, M.fur, 0.8, 0, 0.57, 0.05, 1.03, 0.93, 0.93);
  for (const s of [-1, 1]) {
    ball(head, M.fur, 0.17, s * 0.6, 0.98, -0.02, 1, 1, 0.65);
    ball(head, M.ear, 0.095, s * 0.6, 0.98, 0.07, 1, 1, 0.45);
    ball(head, M.cream, 0.2, s * 0.125, 0.43, 0.68, 1, 0.82, 0.75);
    put(head, new THREE.Mesh(new RoundedBoxGeometry(0.085, 0.13, 0.05, 2, 0.02), M.tooth), s * 0.046, 0.27, 0.77);
  }
  const cheeks = [-1, 1].map((s) => {
    const c = ball(head, M.pink, 0.13, s * 0.5, 0.46, 0.6, 1, 0.62, 0.35);
    c.rotation.y = s * 0.65;
    return c;
  });
  ball(head, M.nose, 0.105, 0, 0.56, 0.8, 1.3, 0.85, 0.8);
  ball(head, M.shine, 0.024, -0.045, 0.6, 0.875);
  const eyes = put(head, new THREE.Group(), 0, 0.7, 0);
  const happy = put(head, new THREE.Group(), 0, 0.67, 0);
  happy.visible = false;
  const arc = new THREE.TorusGeometry(0.06, 0.019, 8, 20, Math.PI);
  for (const s of [-1, 1]) {
    ball(eyes, M.eye, 0.075, s * 0.3, 0, 0.71, 0.9, 1.12, 0.5).rotation.y = s * 0.38;
    ball(eyes, M.shine, 0.022, s * 0.3 + 0.022, 0.035, 0.75);
    put(happy, new THREE.Mesh(arc, M.eye), s * 0.3, 0, 0.72).rotation.y = s * 0.38;
  }
  const hat = put(head, new THREE.Group(), 0, 1.17, -0.06);
  hat.rotation.set(-0.2, 0, -0.12);
  hat.scale.setScalar(0.021);
  put(hat, new THREE.Mesh(hatCone(), M.red));
  ball(hat, M.fluff, 8.4, 27, 25, -4);
  put(hat, new THREE.Mesh(new THREE.TorusGeometry(25.5, 8, 24, 72), M.fluff)).rotation.x = Math.PI / 2;

  return { root, body, head, eyes, happy, cheeks, tail, arms };
}

function present(M: Mats) {
  const g = new THREE.Group();
  put(g, new THREE.Mesh(new RoundedBoxGeometry(0.42, 0.36, 0.42, 3, 0.05), M.gold), 0, 0.18, 0);
  put(g, new THREE.Mesh(new RoundedBoxGeometry(0.085, 0.37, 0.43, 2, 0.02), M.ribbon), 0, 0.18, 0);
  put(g, new THREE.Mesh(new RoundedBoxGeometry(0.43, 0.37, 0.085, 2, 0.02), M.ribbon), 0, 0.18, 0);
  const loop = new THREE.TorusGeometry(0.07, 0.028, 10, 24);
  for (const s of [-1, 1]) {
    const m = put(g, new THREE.Mesh(loop, M.ribbon), s * 0.065, 0.4, 0);
    m.rotation.set(0, 0, s * 0.5);
    m.scale.set(1, 0.7, 1);
  }
  ball(g, M.ribbon, 0.035, 0, 0.385, 0);
  return g;
}

export function createRep(canvas: HTMLCanvasElement, opt: { reduced: boolean }): RepStage | null {
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: "low-power" });
  } catch {
    return null;
  }
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.02;

  const scene = new THREE.Scene();
  const pm = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const env = pm.fromScene(room, 0.04).texture;
  scene.environment = env;
  scene.environmentIntensity = 0.7;
  scene.add(new THREE.HemisphereLight(0xffffff, 0xcdb89f, 1.0));
  const key = new THREE.DirectionalLight(0xfff1e0, 2.1);
  key.position.set(-0.6, 1, 0.9);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xd6e9ff, 1.3);
  rim.position.set(0.9, 0.5, -0.8);
  scene.add(rim);

  const camera = new THREE.PerspectiveCamera(26, 1, 0.1, 50);
  camera.position.set(0, 2.1, 9);
  camera.lookAt(0, 1.12, 0);

  const M = makeMats();
  const B = beaver(M);
  scene.add(B.root);
  const ground = new THREE.Group();
  scene.add(ground);
  // a snow hill: a dome with two snowballs at its foot
  const dome = put(ground, new THREE.Mesh(new THREE.SphereGeometry(1, 64, 24, 0, Math.PI * 2, 0, Math.PI / 2), M.snow), 0, -0.5, 0);
  dome.scale.set(1.5, 0.54, 1.1);
  ball(ground, M.snow, 0.19, 1.18, -0.36, 0.6);
  ball(ground, M.snow, 0.12, 1.45, -0.44, 0.42);
  const gift = put(ground, present(M), -0.98, -0.16, 0.42);
  gift.rotation.y = 0.5;
  const shade = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: shadowTexture(), transparent: true, depthWrite: false, opacity: 0.55 }));
  shade.rotation.x = -Math.PI / 2;
  shade.position.set(0, 0.045, 0.05);
  ground.add(shade);

  const st = { mood: "idle" as RepMood, yaw: 0, pitch: 0, tyaw: 0, tpitch: 0, hop: -1, jump: -1, wave: -1, shake: -1, blink: 2.2, blinkT: -1, blush: 0 };
  const v = new THREE.Vector3(), w = new THREE.Vector3();
  const eyeAt = (s: number) => w.set(s * 0.27, 0.66, 0.86).applyMatrix4(B.head.matrix);
  let t = 0;

  function armTo(a: Arm, dir: THREE.Vector3, len: number, k: number) {
    a.dir.lerp(dir, k).normalize();
    a.len += (len - a.len) * k;
    a.pivot.quaternion.setFromUnitVectors(DOWN, a.dir);
    a.limb.scale.y = a.len;
    a.hand.position.y = -a.len;
  }

  function update(dt: number) {
    t += dt;
    const m = st.mood;
    const k = dt === 0 ? 1 : 1 - Math.exp(-dt * 8);
    const ty = m === "think" ? -0.42 : m === "shy" ? 0 : st.tyaw;
    const tp = m === "think" ? -0.3 : m === "shy" ? 0.28 : st.tpitch;
    st.yaw += (ty - st.yaw) * k;
    st.pitch += (tp - st.pitch) * k;
    let shake = 0;
    if (st.shake >= 0) {
      st.shake += dt;
      const u = st.shake / 0.6;
      shake = 0.34 * Math.sin(u * Math.PI * 5) * (1 - u);
      if (u >= 1) st.shake = -1;
    }
    B.head.rotation.set(st.pitch, st.yaw * 0.75 + shake, -st.yaw * 0.1 + (m === "think" ? 0.12 : 0));
    B.body.rotation.y = st.yaw * 0.22;
    B.eyes.position.set(st.yaw * 0.035, 0.7 - st.pitch * 0.03, 0);
    B.head.updateMatrix();

    // eyes: blink now and then; closed happy arcs when he is pleased or covering them
    B.eyes.visible = m !== "yay" && m !== "shy";
    B.happy.visible = !B.eyes.visible;
    st.blink -= dt;
    if (st.blink <= 0) { st.blinkT = 0; st.blink = 2.4 + Math.random() * 3.4; }
    if (st.blinkT >= 0) {
      st.blinkT += dt;
      B.eyes.scale.y = Math.max(0.1, Math.abs(Math.cos((st.blinkT / 0.15) * Math.PI)));
      if (st.blinkT > 0.15) { st.blinkT = -1; B.eyes.scale.y = 1; }
    }
    st.blush += ((m === "shy" || m === "yay" ? 1 : 0) - st.blush) * k;
    for (const c of B.cheeks) c.scale.set(0.13 * (1 + 0.25 * st.blush), 0.13 * 0.62 * (1 + 0.25 * st.blush), 0.13 * 0.35);
    (M.pink as THREE.MeshPhysicalMaterial).opacity = 0.7 + 0.3 * st.blush;

    // arms: resting, a paw on each eye, both up, a paw at the chin, or a wave
    const ka = dt === 0 ? 1 : 1 - Math.exp(-dt * 13);
    for (const a of B.arms) {
      const s = a.s;
      let len = 0.48;
      v.set(s * 0.5, -1, 0.3);
      if (m === "shy") {
        v.copy(eyeAt(s)).sub(a.pivot.position);
        len = v.length() - 0.05;
      } else if (m === "yay") { v.set(s * 0.6, 1, 0.25); len = 0.56; }
      else if (m === "think" && s === 1) {
        v.set(0.1, 0.3, 0.82).applyMatrix4(B.head.matrix).sub(a.pivot.position);
        len = v.length() - 0.06;
      }
      if (s === 1 && st.wave >= 0 && m !== "shy") {
        const q = bump(st.wave, 1.6, 0.22), ang = 1.0 + 0.36 * Math.sin(st.wave * 12);
        v.normalize().lerp(w.set(Math.sin(ang), Math.cos(ang), 0.3), q);
        len += (0.62 - len) * q;
      }
      armTo(a, v.normalize(), len, ka);
    }
    if (st.wave >= 0) { st.wave += dt; if (st.wave > 1.6) st.wave = -1; }

    B.tail.rotation.y = 0.35 + 0.16 * Math.sin(t * 1.8);

    // breathing, a hop when clicked, a big jump when sign-in works
    const br = Math.sin(t * 2.2);
    let sx = 1 - 0.008 * br, sy = 1 + 0.016 * br, oy = 0;
    const leap = (p: number, len: number, h: number) => {
      const u = p / len;
      if (u < 0.2) { const q = Math.sin((u / 0.2) * Math.PI); sy *= 1 - 0.12 * q; sx *= 1 + 0.07 * q; }
      else if (u < 0.85) { const q = (u - 0.2) / 0.65; oy = h * Math.sin(q * Math.PI); sy *= 1 + 0.06 * Math.sin(q * Math.PI); sx *= 1 - 0.03 * Math.sin(q * Math.PI); }
      else if (u < 1) { const q = Math.sin(((u - 0.85) / 0.15) * Math.PI); sy *= 1 - 0.1 * q; sx *= 1 + 0.06 * q; }
      return u >= 1;
    };
    if (st.jump >= 0) { st.jump += dt; if (leap(st.jump, 0.72, 0.55)) st.jump = -1; }
    else if (st.hop >= 0) { st.hop += dt; if (leap(st.hop, 0.5, 0.26)) st.hop = -1; }
    B.root.position.y = oy;
    B.root.scale.set(sx, sy, sx);
    const lift = Math.min(1, oy / 0.6);
    shade.scale.set(1.75 * (1 - 0.4 * lift), 1.05 * (1 - 0.4 * lift), 1);
    (shade.material as THREE.MeshBasicMaterial).opacity = 0.55 * (1 - 0.6 * lift);
  }

  let last = performance.now(), raf = 0, seen = true, alive = true;
  const render = () => renderer.render(scene, camera);
  function loop(now: number) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    update(dt);
    render();
    if (alive && seen && !document.hidden) raf = requestAnimationFrame(loop);
  }
  const wake = () => { if (!opt.reduced && alive && seen && !document.hidden) { cancelAnimationFrame(raf); last = performance.now(); raf = requestAnimationFrame(loop); } };
  const io = new IntersectionObserver(([e]) => { seen = e.isIntersecting; wake(); });
  io.observe(canvas);
  document.addEventListener("visibilitychange", wake);
  // with reduced motion: no movement, just the pose for the current mood
  const still = () => { if (opt.reduced) { st.hop = st.jump = st.wave = st.shake = -1; update(0); render(); } };
  const headPos = new THREE.Vector3();

  return {
    resize(wd, ht) {
      if (wd < 1 || ht < 1) return;
      renderer.setSize(wd, ht, false);
      camera.aspect = wd / ht;
      camera.updateProjectionMatrix();
      still();
      wake();
    },
    aim(x, y) {
      const r = canvas.getBoundingClientRect();
      if (r.width < 1) return;
      B.root.updateMatrixWorld(true);
      headPos.set(0, 0.6, 0.3);
      B.head.localToWorld(headPos).project(camera);
      const hx = r.left + ((headPos.x + 1) / 2) * r.width, hy = r.top + ((1 - headPos.y) / 2) * r.height;
      const dx = x - hx, dy = y - hy, d = Math.hypot(dx, dy) || 1, m = Math.min(1, d / 240);
      st.tyaw = (dx / d) * m * 0.8;
      st.tpitch = Math.max(-0.35, Math.min(0.4, (dy / d) * m * 0.42));
      still();
    },
    mood(m) {
      if (m === "yay" && st.mood !== "yay") st.jump = 0;
      st.mood = m;
      still();
    },
    shake() { st.shake = 0; still(); },
    poke() { if (st.jump < 0) st.hop = 0; st.wave = 0; still(); },
    dispose() {
      alive = false;
      cancelAnimationFrame(raf);
      io.disconnect();
      document.removeEventListener("visibilitychange", wake);
      scene.traverse((o) => { if (o instanceof THREE.Mesh && o.geometry !== SPH) o.geometry.dispose(); });
      M.tail.map?.dispose();
      Object.values(M).forEach((x) => x.dispose());
      (shade.material as THREE.MeshBasicMaterial).map?.dispose();
      (shade.material as THREE.Material).dispose();
      env.dispose();
      pm.dispose();
      room.dispose();
      renderer.dispose();
    },
  };
}
