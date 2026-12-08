import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";

/* Santa, two reindeer and a sleigh in real 3D, modelled here from spheres, capsules and curves to match the glossy
   clay icons in public/xmas. Loaded only when a holiday scene is on (holiday.tsx imports this file on demand).
   Units are CSS pixels of the canvas: an orthographic camera, x to the right, y up from the bottom edge.
   Santa: looks at the pointer, blinks and breathes, waves, hops, spins when dragged and throws presents.
   The sleigh: pulled by two galloping reindeer across the canvas, it drops presents at given x positions. */

export type Pt = { x: number; y: number };
/** y: height of the flight above the bottom edge (default 40% of the canvas); k: the sleigh's scale (default 0.62) */
export type Ride = { drops: number[]; onDrop: (i: number, p: Pt) => void; onTrail?: (p: Pt) => void; done?: () => void; y?: number; k?: number };
export type Stage = {
  resize(w: number, h: number): void;
  /** where the standing Santa is: centre x and feet y in canvas px (from the top), his height in px (0 hides him) */
  place(x: number, feet: number, height: number): void;
  look(x: number, y: number): void;
  spin(dx: number): void;
  letGo(): void;
  hop(): void;
  wave(): void;
  /** throws with his raised hand; where the hand is, in canvas px */
  toss(): Pt | null;
  /** the sleigh crosses the canvas; false if it is already out or motion is reduced */
  ride(r: Ride): boolean;
  dispose(): void;
};

const TAU = Math.PI * 2;
export const SPH = new THREE.SphereGeometry(1, 48, 32);

function makeMats() {
  const clay = (color: string, o: THREE.MeshPhysicalMaterialParameters = {}) =>
    new THREE.MeshPhysicalMaterial({ color, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.12, ...o });
  return {
    red: clay("#d6232b"),
    fur: clay("#f7f3ed", { roughness: 0.6, clearcoat: 0.45, clearcoatRoughness: 0.35 }),
    skin: clay("#f6c4a2", { roughness: 0.42, clearcoat: 0.55 }),
    cheek: clay("#f2968c", { roughness: 0.5, clearcoat: 0.3 }),
    nose: clay("#ef8c82", { roughness: 0.25 }),
    black: clay("#1b1b1f", { roughness: 0.2 }),
    gold: new THREE.MeshStandardMaterial({ color: "#eab54a", metalness: 1, roughness: 0.22 }),
    eye: clay("#3a1f15", { roughness: 0.06 }),
    shine: new THREE.MeshBasicMaterial({ color: "#ffffff" }),
    mouth: clay("#a63c36", { roughness: 0.4 }),
    brown: clay("#8c4f26", { roughness: 0.28 }),
    muzzle: clay("#eec9a0", { roughness: 0.4 }),
    antler: clay("#5b3419", { roughness: 0.45 }),
    hoof: clay("#38210f", { roughness: 0.3 }),
    glow: new THREE.MeshPhysicalMaterial({ color: "#ff3b2e", emissive: "#ff2a18", emissiveIntensity: 1.5, roughness: 0.15, clearcoat: 1 }),
    sack: clay("#b27a44", { roughness: 0.78, clearcoat: 0.15 }),
    green: clay("#2a9a57"), blue: clay("#3b77dc"), yellow: clay("#f0bd43"),
    ribbon: clay("#fbf2e2", { roughness: 0.4 }),
    rein: clay("#8f2a22", { roughness: 0.45 }),
  };
}
type Mats = ReturnType<typeof makeMats>;

export function put<T extends THREE.Object3D>(parent: THREE.Object3D, o: T, x = 0, y = 0, z = 0): T {
  o.position.set(x, y, z);
  parent.add(o);
  return o;
}
export function ball(parent: THREE.Object3D, mat: THREE.Material, r: number, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1) {
  const m = new THREE.Mesh(SPH, mat);
  m.scale.set(r * sx, r * sy, r * sz);
  return put(parent, m, x, y, z);
}
export const lathe = (pts: number[][], seg = 64) => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), seg);
const curve = (pts: number[][]) => new THREE.CatmullRomCurve3(pts.map(([x, y, z]) => new THREE.Vector3(x, y, z)));

/** the floppy Santa hat: a cone bent over to +x, base radius 25 and 40 tall (Santa's and Rep's) */
export function hatCone() {
  let cone: THREE.BufferGeometry = lathe([[0, 0], [25, 0], [24, 6], [21, 13], [16, 21], [10, 29], [5, 35], [1.6, 39], [0, 40]], 56);
  cone.deleteAttribute("uv");
  cone.deleteAttribute("normal");
  cone = mergeVertices(cone);
  const p = cone.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i), t = y / 40;
    p.setXYZ(i, p.getX(i) + 27 * t * t, y - 15 * t * t * t, p.getZ(i) - 4 * t);
  }
  cone.computeVertexNormals();
  return cone;
}

// ---------- Santa (feet at the origin, about 136 px tall, facing +z) ----------
type Santa = { root: THREE.Group; lower: THREE.Group; torso: THREE.Group; head: THREE.Group; eyes: THREE.Group; armL: THREE.Group; armR: THREE.Group; hand: THREE.Object3D; handL: THREE.Object3D };

function santa(M: Mats): Santa {
  const root = new THREE.Group();
  const lower = put(root, new THREE.Group());
  for (const s of [-1, 1]) {
    ball(lower, M.black, 1, s * 10.5, 5.6, 3.5, 9, 6.2, 11.5);
    put(lower, new THREE.Mesh(new THREE.CylinderGeometry(7.6, 8.2, 12, 32), M.red), s * 10, 15, 0);
  }

  const torso = put(root, new THREE.Group(), 0, 16, 0);
  put(torso, new THREE.Mesh(lathe([[0, 0], [14, 0.4], [21, 3], [24.5, 9], [25.5, 16], [24.5, 24], [21.5, 31], [16, 37], [8, 41], [0, 42]]), M.red));
  put(torso, new THREE.Mesh(new THREE.TorusGeometry(21.6, 5.6, 24, 72), M.fur), 0, 3.4, 0).rotation.x = Math.PI / 2;
  put(torso, new THREE.Mesh(new THREE.CylinderGeometry(26.1, 26.3, 6.6, 72), M.black), 0, 15.5, 0);
  put(torso, new THREE.Mesh(new RoundedBoxGeometry(13.5, 10.5, 3.2, 3, 1.5), M.gold), 0, 15.5, 25.8);
  put(torso, new THREE.Mesh(new RoundedBoxGeometry(7.6, 4.6, 2, 2, 0.8), M.black), 0, 15.5, 27.1);

  const arm = (s: number) => {
    const pivot = put(torso, new THREE.Group(), s * 18.5, 31, 0);
    const limb = put(pivot, new THREE.Group());
    limb.rotation.z = s * 0.55;
    put(limb, new THREE.Mesh(new THREE.CapsuleGeometry(6.6, 13, 10, 24), M.red), 0, -8, 0);
    put(limb, new THREE.Mesh(new THREE.TorusGeometry(6.3, 2.9, 16, 36), M.fur), 0, -16.6, 0).rotation.x = Math.PI / 2;
    const hand = ball(limb, M.red, 7.3, 0, -22.8, 0);
    return { pivot, hand };
  };
  const L = arm(-1), R = arm(1);

  const head = put(torso, new THREE.Group(), 0, 40, 0);
  ball(head, M.skin, 27, 0, 29, 0, 1, 0.94, 0.9);
  for (const s of [-1, 1]) ball(head, M.skin, 6.5, s * 26, 28, -1, 0.7, 1, 1);
  ball(head, M.fur, 17, 0, 10, 10, 1.2, 0.85, 0.8);
  ball(head, M.fur, 14, 0, 4, 4, 1.15, 0.8, 0.8);
  for (const s of [-1, 1]) {
    ball(head, M.fur, 12.5, s * 15, 17, 8);
    ball(head, M.fur, 6.8, s * 7, 22.6, 22.4, 1.3, 0.75, 0.75).rotation.z = -s * 0.3;
    ball(head, M.cheek, 5, s * 17.5, 25.5, 18.9, 1.25, 0.85, 0.45).rotation.y = s * 0.65;
    put(head, new THREE.Mesh(new THREE.CapsuleGeometry(1.9, 5, 4, 12), M.fur), s * 10.5, 41.8, 20.4).rotation.z = Math.PI / 2 + s * 0.22;
  }
  put(head, new THREE.Mesh(new THREE.TorusGeometry(3.6, 1.15, 10, 24, Math.PI), M.mouth), 0, 17.9, 23.4).rotation.z = Math.PI;
  ball(head, M.nose, 5.6, 0, 26.6, 24.4);
  const eyes = put(head, new THREE.Group(), 0, 33.5, 0);
  for (const s of [-1, 1]) {
    ball(eyes, M.eye, 4.6, s * 10.5, 0, 22.1, 0.82, 1, 0.55).rotation.y = s * 0.4;
    ball(eyes, M.shine, 1.3, s * 10.5 - 1.2 + s * 0.8, 1.8, 24.9);
  }
  put(head, new THREE.Mesh(new THREE.TorusGeometry(25.5, 8.2, 24, 72), M.fur), 0, 46, -2).rotation.x = Math.PI / 2 - 0.16;
  const hat = put(head, new THREE.Group(), 0, 47.5, -3);
  hat.rotation.x = -0.16;
  put(hat, new THREE.Mesh(hatCone(), M.red));
  ball(hat, M.fur, 8.4, 27, 25, -4);

  return { root, lower, torso, head, eyes, armL: L.pivot, armR: R.pivot, hand: R.hand, handL: L.hand };
}

// ---------- a reindeer (hooves at the origin, facing +x) ----------
type Deer = { root: THREE.Group; body: THREE.Group; head: THREE.Group; legs: THREE.Group[]; collar: THREE.Object3D };

function reindeer(M: Mats): Deer {
  const root = new THREE.Group();
  const body = put(root, new THREE.Group(), 0, -2.7, 0);
  const trunk = put(body, new THREE.Mesh(new THREE.CapsuleGeometry(13, 22, 12, 28), M.brown), 0, 28, 0);
  trunk.rotation.z = Math.PI / 2;
  trunk.scale.set(1, 1, 0.92);
  ball(body, M.muzzle, 9, 4, 21.5, 0, 1.6, 0.6, 0.9);
  put(body, new THREE.Mesh(new THREE.CapsuleGeometry(7.5, 10, 8, 20), M.brown), 18, 38, 0).rotation.z = -0.65;
  const neckRing = put(body, new THREE.Group(), 17, 36.5, 0);
  neckRing.rotation.z = -0.65;
  put(neckRing, new THREE.Mesh(new THREE.TorusGeometry(8, 2.3, 12, 32), M.red)).rotation.x = Math.PI / 2;
  const collar = ball(neckRing, M.gold, 3.3, 0, -1, 9.5);
  const head = put(body, new THREE.Group(), 25, 48, 0);
  ball(head, M.brown, 11.5, 0, 0, 0);
  ball(head, M.muzzle, 7.5, 8, -4, 0, 1.05, 0.82, 0.95);
  ball(head, M.glow, 3.9, 15.2, -2.6, 0);
  for (const s of [-1, 1]) {
    ball(head, M.eye, 2.2, 6.6, 4, s * 7.4);
    ball(head, M.shine, 0.7, 7.8, 4.9, s * 8.6);
    ball(head, M.brown, 4.6, -4, 7.5, s * 10.2, 1.6, 0.7, 0.9).rotation.x = s * 0.7;
    put(head, new THREE.Mesh(new THREE.TubeGeometry(curve([[-2, 9, s * 5], [-4, 18, s * 8], [-9, 25, s * 11]]), 16, 1.8, 10), M.antler));
    put(head, new THREE.Mesh(new THREE.TubeGeometry(curve([[-3.6, 16, s * 7.4], [1, 21, s * 9], [3, 25, s * 10]]), 12, 1.5, 10), M.antler));
    ball(head, M.antler, 1.8, -9, 25, s * 11);
    ball(head, M.antler, 1.5, 3, 25, s * 10);
  }
  const legs = [[11, 1], [11, -1], [-11, 1], [-11, -1]].map(([x, s]) => {
    const hip = put(body, new THREE.Group(), x, 22, s * 7);
    put(hip, new THREE.Mesh(new THREE.CapsuleGeometry(4, 10, 6, 16), M.brown), 0, -8, 0);
    ball(hip, M.hoof, 4.3, 0, -16.5, 0.5, 1.05, 0.65, 1.05);
    return hip;
  });
  ball(body, M.fur, 4.4, -25, 33, 0);
  return { root, body, head, legs, collar };
}

// ---------- the sleigh (runners at the origin, facing +x), with presents and a sack ----------
function sleigh(M: Mats) {
  const root = new THREE.Group();
  const sh = new THREE.Shape();
  sh.moveTo(-34, 9);
  sh.lineTo(24, 9);
  sh.quadraticCurveTo(40, 9, 41, 21);
  sh.quadraticCurveTo(41.5, 31, 33, 29.5);
  sh.quadraticCurveTo(27, 27, 23, 23);
  sh.lineTo(-13, 23);
  sh.quadraticCurveTo(-22, 23, -26, 34);
  sh.quadraticCurveTo(-30, 47, -40, 45);
  sh.quadraticCurveTo(-47, 43, -43, 31);
  sh.quadraticCurveTo(-40, 14, -34, 9);
  const g = new THREE.ExtrudeGeometry(sh, { depth: 28, bevelEnabled: true, bevelThickness: 3.5, bevelSize: 3, bevelSegments: 6, curveSegments: 32 });
  g.translate(0, 0, -14);
  put(root, new THREE.Mesh(g, M.red));
  for (const s of [-1, 1]) {
    put(root, new THREE.Mesh(new THREE.TubeGeometry(curve([[-37, 16, s * 17.8], [-10, 15, s * 17.8], [16, 15.5, s * 17.8], [31, 20, s * 17.8], [34.5, 25, s * 17.8]]), 48, 1.4, 10), M.gold));
    put(root, new THREE.Mesh(new THREE.TubeGeometry(curve([[-42, 1.6, s * 11], [-10, 0.8, s * 11], [24, 0.8, s * 11], [40, 3, s * 11], [47, 10, s * 11], [44, 17, s * 11], [39, 15, s * 11]]), 64, 2, 12), M.gold));
    for (const x of [-26, -2, 22]) put(root, new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.5, 9, 12), M.gold), x, 5.5, s * 11);
  }
  ball(root, M.sack, 13, -21, 37, -3, 1, 1.12, 1);
  put(root, new THREE.Mesh(new THREE.CylinderGeometry(3.2, 4.5, 5, 20), M.sack), -21, 51, -3);
  put(root, new THREE.Mesh(new THREE.TorusGeometry(4.2, 1.2, 10, 24), M.rein), -21, 50, -3).rotation.x = Math.PI / 2;
  const gift = (w: number, mat: THREE.Material, x: number, y: number, z: number, ry: number) => {
    const b = put(root, new THREE.Group(), x, y, z);
    b.rotation.y = ry;
    put(b, new THREE.Mesh(new RoundedBoxGeometry(w, w, w, 3, w * 0.12), mat));
    put(b, new THREE.Mesh(new THREE.BoxGeometry(w * 1.03, w * 1.03, w * 0.22), M.ribbon));
    put(b, new THREE.Mesh(new THREE.BoxGeometry(w * 0.22, w * 1.03, w * 1.03), M.ribbon));
    for (const s of [-1, 1]) ball(b, M.ribbon, w * 0.2, s * w * 0.16, w * 0.58, 0, 1.2, 0.7, 0.6).rotation.z = s * 0.5;
  };
  gift(12, M.green, -7, 31, 9, 0.4);
  gift(10, M.yellow, -10, 29.5, -10, -0.3);
  gift(9, M.blue, 25, 29, -5, 0.2);
  return root;
}

export function shadowTexture() {
  const c = document.createElement("canvas");
  c.width = 128; c.height = 32;
  const x = c.getContext("2d")!;
  const g = x.createRadialGradient(64, 16, 2, 64, 16, 62);
  g.addColorStop(0, "rgba(0,0,0,0.55)");
  g.addColorStop(1, "rgba(0,0,0,0)");
  x.setTransform(1, 0, 0, 0.25, 0, 12);
  x.fillStyle = g;
  x.fillRect(0, -64, 128, 192);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export const ease = (u: number) => (u < 0 ? 0 : u > 1 ? 1 : u * u * (3 - 2 * u));
export const bump = (t: number, len: number, edge: number) => ease(t / edge) * ease((len - t) / edge);

export function createStage(canvas: HTMLCanvasElement, opt: { santa: boolean; reduced: boolean }): Stage | null {
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: "low-power" });
  } catch {
    return null;
  }
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.05;

  const scene = new THREE.Scene();
  const pm = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const env = pm.fromScene(room, 0.04).texture;
  scene.environment = env;
  scene.environmentIntensity = 0.75;
  scene.add(new THREE.HemisphereLight(0xe8f1ff, 0x1c3a2c, 0.9));
  const key = new THREE.DirectionalLight(0xfff1e0, 2.3);
  key.position.set(-0.6, 1, 0.9);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xcfe8ff, 1.4);
  rim.position.set(0.8, 0.5, -0.8);
  scene.add(rim);

  const camera = new THREE.OrthographicCamera(0, 1, 1, 0, 1, 2000);
  camera.position.z = 900;
  let W = 1, H = 1;
  const M = makeMats();
  const v = new THREE.Vector3();
  const toCanvas = (o: THREE.Object3D): Pt => { o.getWorldPosition(v); return { x: v.x, y: H - v.y }; };

  // the standing Santa and his shadow on the snow
  const S = opt.santa ? santa(M) : null;
  const stand = new THREE.Group();
  const shade = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: shadowTexture(), transparent: true, depthWrite: false }));
  if (S) {
    S.root.rotation.x = 0.12;
    stand.add(S.root);
    scene.add(stand, shade);
  }
  let base = { x: -999, y: 0, k: 1 };
  const st = { yaw: 0, pitch: 0, tyaw: 0, tpitch: 0, spin: 0, spinV: 0, drag: false, lastDx: 0, hop: -1, wave: -1, toss: -1, leave: -1, back: -1, blink: 2.5, blinkT: -1 };

  // the sleigh, Santa in it and two reindeer
  const fly = new THREE.Group();
  fly.visible = false;
  scene.add(fly);
  const sl = sleigh(M);
  fly.add(sl);
  const rider = santa(M);
  rider.lower.visible = false;
  rider.root.scale.setScalar(0.42);
  rider.root.position.set(8, 19.5, 1);
  rider.root.rotation.y = 0.85;
  rider.armL.rotation.x = rider.armR.rotation.x = -1.05;
  fly.add(rider.root);
  const deer = [reindeer(M), reindeer(M)];
  deer.forEach((d, i) => { d.root.position.set(86 + i * 76, 9, 0); fly.add(d.root); });
  const reins = [0, 1, 2].map(() => put(fly, new THREE.Mesh(new THREE.BufferGeometry(), M.rein)));
  const cargo = new THREE.Object3D();
  put(sl, cargo, -8, 34, 0);
  const tail = new THREE.Object3D();
  put(sl, tail, -40, 3, 0);
  let ride: (Ride & { t: number; lead: number; D: number; x0: number; x1: number; next: number }) | null = null;
  let backDone: (() => void) | undefined;

  function rope(i: number, a: THREE.Object3D, b: THREE.Object3D, sag: number) {
    const p = fly.worldToLocal(a.getWorldPosition(new THREE.Vector3()));
    const q = fly.worldToLocal(b.getWorldPosition(new THREE.Vector3()));
    const m = p.clone().lerp(q, 0.5);
    m.y -= sag;
    reins[i].geometry.dispose();
    reins[i].geometry = new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(p, m, q), 16, 0.95, 6);
  }

  let t = 0, last = performance.now(), raf = 0, seen = true, alive = true;

  function update(dt: number) {
    t += dt;
    if (S) {
      const k = base.k;
      st.yaw += (st.tyaw - st.yaw) * (1 - Math.exp(-dt * 7));
      st.pitch += (st.tpitch - st.pitch) * (1 - Math.exp(-dt * 7));
      if (!st.drag) {
        st.spin += st.spinV * dt;
        st.spinV *= Math.exp(-dt * 2.2);
        if (Math.abs(st.spinV) < 2.5) {
          const home = Math.round(st.spin / TAU) * TAU;
          st.spin += (home - st.spin) * (1 - Math.exp(-dt * 5));
        }
      }
      S.root.rotation.y = st.spin + st.yaw * 0.3;
      S.head.rotation.y = st.yaw * 0.7;
      S.head.rotation.x = st.pitch;
      const br = Math.sin(t * 2.3);
      let sx = 1 - 0.006 * br, sy = 1 + 0.014 * br, oy = 0;
      // blink
      st.blink -= dt;
      if (st.blink <= 0) { st.blinkT = 0; st.blink = 2.5 + Math.random() * 3.5; }
      if (st.blinkT >= 0) { st.blinkT += dt; S.eyes.scale.y = Math.max(0.12, Math.abs(Math.cos((st.blinkT / 0.16) * Math.PI))); if (st.blinkT > 0.16) { st.blinkT = -1; S.eyes.scale.y = 1; } }
      // arms: a little sway, a wave, a throw
      const rl = -0.05 * Math.sin(t * 1.7);
      let rr = 0.05 * Math.sin(t * 1.7 + 1), rx = 0;
      if (st.wave >= 0) { st.wave += dt; rr += bump(st.wave, 1.7, 0.25) * (2.35 + 0.4 * Math.sin(st.wave * 13)); if (st.wave > 1.7) st.wave = -1; }
      if (st.toss >= 0) {
        st.toss += dt;
        const u = Math.min(1, st.toss / 0.5), a = Math.sin(u * Math.PI);
        rr += a * 2.5; rx = -a * 0.7;
        if (st.toss >= 0.5) st.toss = -1;
      }
      S.armL.rotation.z = rl; S.armR.rotation.z = rr; S.armR.rotation.x = rx;
      // hop, leave for the sleigh, land again
      if (st.hop >= 0) {
        st.hop += dt;
        const u = st.hop / 0.62;
        if (u < 0.18) { const q = Math.sin((u / 0.18) * Math.PI); sy *= 1 - 0.1 * q; sx *= 1 + 0.06 * q; }
        else if (u < 0.86) { const q = (u - 0.18) / 0.68; oy = 15 * Math.sin(q * Math.PI); sy *= 1 + 0.05 * Math.sin(q * Math.PI); }
        else if (u < 1) { const q = Math.sin(((u - 0.86) / 0.14) * Math.PI); sy *= 1 - 0.08 * q; sx *= 1 + 0.05 * q; }
        else st.hop = -1;
      }
      const sky = H + 160;
      if (st.leave >= 0) {
        st.leave += dt;
        const u = st.leave / 0.5;
        if (u < 0.3) { const q = Math.sin((u / 0.3) * Math.PI * 0.5); sy *= 1 - 0.14 * q; sx *= 1 + 0.08 * q; }
        else { const q = (u - 0.3) / 0.7; oy = q * q * sky; sy *= 1.08; sx *= 0.95; }
        if (u >= 1) { st.leave = -1; stand.visible = false; }
      }
      if (st.back >= 0) {
        st.back += dt;
        const u = st.back / 0.6;
        if (u < 0.75) { const q = 1 - u / 0.75; oy = q * q * sky; sy *= 1.06; sx *= 0.96; }
        else if (u < 1) { const q = Math.sin(((u - 0.75) / 0.25) * Math.PI); sy *= 1 - 0.13 * q; sx *= 1 + 0.08 * q; }
        else { st.back = -1; const d = backDone; backDone = undefined; d?.(); }
      }
      stand.position.set(base.x, base.y + oy, 0);
      S.root.scale.set(k * sx, k * sy, k * sx);
      const lift = Math.min(1, oy / 60);
      shade.visible = stand.visible;
      shade.position.set(base.x, base.y + 1, -60);
      shade.scale.set(86 * k * (1 - 0.45 * lift), 18 * k * (1 - 0.45 * lift), 1);
      (shade.material as THREE.MeshBasicMaterial).opacity = 1 - 0.7 * lift;
    }

    if (ride) {
      ride.t += dt;
      const r = ride;
      if (r.t >= r.lead) {
        fly.visible = true;
        const u = Math.min(1, (r.t - r.lead) / r.D);
        const x = r.x0 + (r.x1 - r.x0) * u;
        const yb = r.y ?? H * 0.46;
        const y = yb + 10 * Math.sin(u * TAU * 1.2);
        const dy = 10 * TAU * 1.2 * Math.cos(u * TAU * 1.2) / (r.x1 - r.x0);
        fly.position.set(x, y, 0);
        fly.rotation.set(0.14, -0.35, Math.atan(dy) * 0.9);
        const ph = t * 13;
        deer.forEach((d, i) => {
          const q = ph + i * 1.3;
          d.legs.forEach((leg, j) => { leg.rotation.z = Math.sin(q + (j < 2 ? 0 : Math.PI) + (j % 2) * 0.5) * 0.75; });
          d.body.position.y = -2.7 + 2.2 * Math.sin(q * 2);
          d.head.rotation.z = 0.08 * Math.sin(q);
        });
        rider.head.rotation.y = 0.12 * Math.sin(t * 3);
        fly.updateMatrixWorld(true);
        rope(0, rider.hand, deer[0].collar, 4);
        rope(1, rider.handL, deer[0].collar, 5);
        rope(2, deer[0].collar, deer[1].collar, 3);
        const c = toCanvas(cargo);
        while (r.next < r.drops.length && c.x >= r.drops[r.next]) { r.onDrop(r.next, c); r.next += 1; }
        r.onTrail?.(toCanvas(tail));
        if (u >= 1) {
          fly.visible = false;
          ride = null;
          if (S) { stand.visible = true; st.back = 0; backDone = r.done; }
          else r.done?.();
        }
      }
    }
  }

  function render() { renderer.render(scene, camera); }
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
  const still = () => { if (opt.reduced) { update(0); render(); } };

  return {
    resize(w, h) {
      if (w < 1 || h < 1) return;
      W = w; H = h;
      renderer.setSize(w, h, false);
      camera.left = 0; camera.right = w; camera.top = h; camera.bottom = 0;
      camera.updateProjectionMatrix();
      still();
      wake();
    },
    place(x, feet, height) {
      if (!S) return;
      stand.visible = height > 0 && st.leave < 0 && !ride;
      base = { x, y: H - feet, k: height / 136 };
      still();
    },
    look(x, y) {
      if (!S) return;
      const hx = base.x, hy = H - (base.y + 95 * base.k);
      st.tyaw = Math.max(-0.75, Math.min(0.75, (x - hx) / 260));
      st.tpitch = Math.max(-0.3, Math.min(0.35, (y - hy) / 320));
    },
    spin(dx) {
      st.drag = true;
      st.spin += dx * 0.022;
      st.lastDx = dx;
    },
    letGo() {
      if (!st.drag) return;
      st.drag = false;
      st.spinV = Math.max(-14, Math.min(14, st.lastDx * 0.9));
      st.lastDx = 0;
    },
    hop() { if (st.hop < 0 && st.leave < 0 && st.back < 0) st.hop = 0; },
    wave() { if (st.wave < 0) st.wave = 0; },
    toss() {
      if (!S || !stand.visible) return null;
      st.toss = 0;
      stand.updateMatrixWorld(true);
      return toCanvas(S.hand);
    },
    ride(r) {
      if (ride || opt.reduced || W < 2) return false;
      const k = r.k ?? Math.min(0.8, H / 190);
      fly.scale.setScalar(k);
      const lead = S && stand.visible ? 0.5 : 0;
      const x0 = -(205 * k) - 40, x1 = W + 60 * k + 40;
      ride = { ...r, t: 0, lead, D: (x1 - x0) / 330, x0, x1, next: 0 };
      if (S && stand.visible) st.leave = 0;
      wake();
      return true;
    },
    dispose() {
      alive = false;
      cancelAnimationFrame(raf);
      io.disconnect();
      document.removeEventListener("visibilitychange", wake);
      scene.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          if (o.geometry !== SPH) o.geometry.dispose();
        }
      });
      Object.values(M).forEach((m) => m.dispose());
      (shade.material as THREE.MeshBasicMaterial).map?.dispose();
      (shade.material as THREE.Material).dispose();
      env.dispose();
      pm.dispose();
      room.dispose();
      renderer.dispose();
    },
  };
}
