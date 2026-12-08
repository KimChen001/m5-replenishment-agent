"use client";

import { MessageCircle, Music, RotateCcw, Snowflake, VolumeX, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import useSWR from "swr";
import { fetcher, type AgentHome } from "@/lib/api";
import { GameInvite } from "./live";
import { playMusicBox } from "./musicbox";
import { Rep, type RepMood } from "./rep";
import type { Stage } from "./winter3d";

/* The holiday scenes. Decoration: the snowflake button turns them off and reduced motion stops the movement.
   - HolidayBand, behind a page title: snow that moves aside for the pointer and 3D ornaments that swing when the
     pointer brushes them and spin when clicked.
       kind "home": Santa in real 3D (winter3d.ts, three.js): he looks at the pointer, waves when it comes near,
         spins when dragged and, when clicked, hops and opens "Ask Santa": questions about the plan on screen, each
         answered with a present thrown onto the column it is about, or a question of your own for the agent's chat.
         When a plan is ready he jumps into his sleigh and two reindeer pull it across the band, dropping a present
         on every column. An email approved on the page flies into his sack.
       kind "inbox": a sack with presents; every email approved flies into it.
       kind "data": a snow globe and a tree; shake the globe for a flurry.
       kind "settings": a bell, a gingerbread man and a tree; ring the bell.
   - Finale, full screen when the last email is approved (or from /inbox#finale), like the last scene of a film:
     the sleigh crosses the moon and delivers every email sent down the store's chimney, the town lights up, and
     after a shooting star the night sky tells what the run did, to a music box playing "Silent Night".
   - LoginScene, the sign-in panel: a 3D store and delivery truck in the snow (generated with Figma AI) with
     parallax, snow, ornaments hanging from the string of lights, a truck and a store that answer clicks, and the
     sleigh flying over to restock the store.
   3D icons: Figma Community, "3D Icon Pack | Christmas | Happy New Year" (free for personal and commercial use),
   in public/xmas. Santa, the reindeer and the sleigh are modelled in code; the Santa hats are drawn here. */

const ICON = (n: string) => `/xmas/${n}.webp`;
export const GIFT_EVENT = "holiday:gift";        // detail: { from: {x, y}, n } in viewport pixels
type Pt = { x: number; y: number };
/** q: Santa's question chip; text: his answer; col: the column (1-4) his present lands on;
    ask: the full question for the agent, so the chip opens the chat and the agent answers there */
export type SantaLine = { q?: string; text: string; col?: number; ask?: string };

// ---------- on / off, remembered in the browser; on by default from December to Epiphany ----------
const KEY = "replenish.holiday";
const subs = new Set<() => void>();
const season = () => { const d = new Date(); return d.getMonth() === 11 || (d.getMonth() === 0 && d.getDate() <= 6); };
const readOn = () => { const v = localStorage.getItem(KEY); return v ? v === "on" : season(); };
export function useHoliday() {
  const on = useSyncExternalStore((cb) => { subs.add(cb); return () => { subs.delete(cb); }; }, readOn, () => false);
  const toggle = () => { localStorage.setItem(KEY, readOn() ? "off" : "on"); subs.forEach((f) => f()); };
  return [on, toggle] as const;
}

const RM = "(prefers-reduced-motion: reduce)";
const still = () => typeof window !== "undefined" && window.matchMedia(RM).matches;
function useStill() {
  return useSyncExternalStore((cb) => { const m = window.matchMedia(RM); m.addEventListener("change", cb); return () => m.removeEventListener("change", cb); },
    still, () => false);
}

/** Tell the page's sack that something was approved: presents fly from this spot into it. */
export function sendGift(from: DOMRect | null | undefined, n = 1) {
  if (!from || !from.width) return;
  window.dispatchEvent(new CustomEvent(GIFT_EVENT, { detail: { from: { x: from.left + from.width / 2, y: from.top + from.height / 2 }, n } }));
}
// the control pressed last (Safari does not focus a button on click, so focus alone can't tell)
let pressed: { el: Element; t: number } | null = null;
if (typeof window !== "undefined") {
  window.addEventListener("pointerdown", (e) => {
    const el = e.target instanceof Element ? e.target.closest("button, a, [role=button]") : null;
    if (el) pressed = { el, t: performance.now() };
  }, true);
}
/** Where the control that was just clicked sits; read it before an await (a button that turns disabled can move). */
export function clicked() {
  const el = pressed && performance.now() - pressed.t < 4000 ? pressed.el : document.activeElement;
  return el instanceof HTMLElement && el !== document.body && el.isConnected ? el.getBoundingClientRect() : null;
}

/** A present flying along an arc, from one point of the screen to another. */
export function flyGift(from: Pt, to: Pt, { size = 34, delay = 0, lift = 70, done }: { size?: number; delay?: number; lift?: number; done?: () => void } = {}) {
  if (still()) { done?.(); return; }
  const img = document.createElement("img");
  img.src = ICON("gift");
  img.alt = "";
  img.setAttribute("aria-hidden", "true");
  Object.assign(img.style, {
    position: "fixed", left: "0", top: "0", width: `${size}px`, height: `${size}px`, zIndex: "70", pointerEvents: "none",
    filter: "drop-shadow(0 6px 8px rgba(0,0,0,0.28))",
  });
  document.body.appendChild(img);
  const peak = Math.min(from.y, to.y) - lift - Math.abs(to.x - from.x) * (lift > 30 ? 0.12 : 0);
  const mid = (from.x + to.x) / 2;
  const frames = Array.from({ length: 31 }, (_, i) => {
    const t = i / 30, u = 1 - t;
    const x = u * u * from.x + 2 * u * t * mid + t * t * to.x;
    const y = u * u * from.y + 2 * u * t * peak + t * t * to.y;
    return { transform: `translate(${x - size / 2}px, ${y - size / 2}px) rotate(${t * 300 - 20}deg) scale(${1 - 0.3 * t})`, opacity: t > 0.94 ? 0 : 1 };
  });
  const a = img.animate(frames, { duration: 950, delay, easing: "cubic-bezier(0.35, 0.05, 0.35, 1)", fill: "both" });
  a.onfinish = () => { img.remove(); done?.(); };
}

/** The element pops (a column number when a present lands on it, the sack when it gets one). */
function pop(el: Element | null) {
  if (!el || still()) return;
  el.classList.remove("holiday-pop");
  void (el as HTMLElement).offsetWidth;
  el.classList.add("holiday-pop");
}
const centre = (el: Element): Pt => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
const target = (col: number) => document.querySelector(`[data-gift-target="${col}"]`);

/** A small Santa hat for the round column numbers. */
export function SantaHat({ className, style }: { className?: string; style?: CSSProperties }) {
  return (
    <svg viewBox="0 0 26 22" className={className} style={style} aria-hidden="true">
      <defs>
        <linearGradient id="hat-red" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#f0645a" /><stop offset="1" stopColor="#b32a24" /></linearGradient>
      </defs>
      <path d="M3 15 C4 7 10 2 16 3 C20 3.5 22.5 6 23 9.5 C21 8.5 19 9 18.5 11 L19 15 Z" fill="url(#hat-red)" />
      <rect x="1.5" y="13.5" width="19" height="6" rx="3" fill="#fbf7f1" />
      <circle cx="23" cy="10.5" r="2.8" fill="#fbf7f1" />
    </svg>
  );
}

// ---------- snow, ornaments and sparkles: one animation loop per scene ----------
type Orn = { x: number; y: number; len: number; size: number; icon: string };
type Sim = { th: number; w: number; phase: number; cool: number };
type Flake = { x: number; y: number; r: number; vy: number; ph: number; a: number };
type Spark = { x: number; y: number; vx: number; vy: number; life: number; c: string; r?: number; g?: number };

const ORN_ICONS = ["star", "bell", "ornament", "candycane", "gingerbread", "snowflake", "globe"];
const SPARK = ["#ffd166", "#fff4d6", "#ff8a7a", "#9be3b8"];
const GOLD = ["#ffd166", "#fff1c2", "#ffe08a"];

/** A burst of little sparks (or a flurry of snow) where something was clicked, drawn on the snow canvas. */
function sparkle(x: number, y: number, n = 14, snow = false): Spark[] {
  return Array.from({ length: n }, (_, i) => {
    const a = snow ? -Math.PI / 2 + (Math.random() - 0.5) * 2.4 : Math.random() * 6.283, v = (snow ? 80 : 50) + Math.random() * 110;
    return snow
      ? { x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 1 + Math.random() * 0.9, c: "#ffffff", r: 1 + Math.random() * 2, g: 50 }
      : { x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 40, life: 0.8 + Math.random() * 0.4, c: SPARK[i % SPARK.length] };
  });
}
/** Gold dust behind the sleigh. */
const dust = (x: number, y: number): Spark[] => Array.from({ length: 2 }, (_, i) => ({
  x: x + (Math.random() - 0.5) * 6, y: y + (Math.random() - 0.5) * 6, vx: -20 - Math.random() * 30, vy: (Math.random() - 0.5) * 20,
  life: 0.5 + Math.random() * 0.4, c: GOLD[i % GOLD.length], r: 0.8 + Math.random() * 1.6, g: 30,
}));

/** Snow, swinging ornaments and sparks over the element root, drawn on canvas. */
function useWinter(orns: Orn[], reduced: boolean, density = 13) {
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const els = useRef<(HTMLDivElement | null)[]>([]);
  const sim = useRef<Sim[]>([]);
  const sparks = useRef<Spark[]>([]);
  const ptr = useRef<{ x: number; y: number; vx: number; t: number } | null>(null);

  useEffect(() => {
    sim.current = orns.map((_, i) => sim.current[i] ?? { th: 0, w: 0, phase: i * 1.7, cool: 0 });
  }, [orns]);

  useEffect(() => {
    const move = (e: PointerEvent) => {
      const now = performance.now(), p = ptr.current;
      const vx = p ? ((e.clientX - p.x) / Math.max(8, now - p.t)) * 1000 : 0;
      ptr.current = { x: e.clientX, y: e.clientY, vx, t: now };
    };
    window.addEventListener("pointermove", move, { passive: true });
    return () => window.removeEventListener("pointermove", move);
  }, []);

  useEffect(() => {
    const c = canvas.current, band = root.current;
    if (!c || !band) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    let W = 0, H = 0, dpr = 1;
    let flakes: Flake[] = [];
    const size = () => {
      const r = band.getBoundingClientRect();
      dpr = Math.min(2, window.devicePixelRatio || 1);
      W = r.width; H = r.height;
      c.width = Math.round(W * dpr); c.height = Math.round(H * dpr);
      const n = Math.round(Math.min(150, (W * Math.max(1, H / 150)) / density));
      flakes = Array.from({ length: n }, (_, i) => flakes[i] ?? {
        x: Math.random() * W, y: Math.random() * H, r: 0.8 + Math.random() * 2.1, vy: 10 + Math.random() * 22, ph: Math.random() * 6.3, a: 0.35 + Math.random() * 0.55,
      });
    };
    size();
    const ro = new ResizeObserver(size);
    ro.observe(band);

    let raf = 0, last = performance.now(), wind = 0, seen = true;
    const go = () => { if (seen && !reduced && !document.hidden) { cancelAnimationFrame(raf); last = performance.now(); raf = requestAnimationFrame(frame); } };
    const io = new IntersectionObserver(([e]) => { seen = e.isIntersecting; go(); });
    io.observe(band);

    function draw(t: number) {
      ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx!.clearRect(0, 0, W, H);
      ctx!.fillStyle = "#ffffff";
      for (const f of flakes) {
        ctx!.globalAlpha = f.a;
        ctx!.beginPath();
        ctx!.arc(f.x + Math.sin(t / 1300 + f.ph) * 3, f.y, f.r, 0, 6.283);
        ctx!.fill();
      }
      for (const s of sparks.current) {
        ctx!.globalAlpha = Math.max(0, Math.min(1, s.life));
        ctx!.fillStyle = s.c;
        ctx!.beginPath();
        ctx!.arc(s.x, s.y, s.r ?? 1.2 + 2 * s.life, 0, 6.283);
        ctx!.fill();
      }
      ctx!.globalAlpha = 1;
    }

    function frame(now: number) {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const b = band!.getBoundingClientRect();
      const p = ptr.current;
      const fresh = !!p && now - p.t < 120;
      const px = p ? p.x - b.left : -999, py = p ? p.y - b.top : -999;
      if (fresh) wind += (p!.vx * 0.02 - wind) * 0.1;
      wind *= 0.985;

      for (const f of flakes) {
        f.y += f.vy * dt;
        f.x += wind * dt * (0.5 + f.r / 3);
        const dx = f.x - px, dy = f.y - py, d2 = dx * dx + dy * dy;
        if (d2 < 3600) { const d = Math.sqrt(d2) || 1; const k = ((60 - d) / 60) * 90 * dt; f.x += (dx / d) * k; f.y += (dy / d) * k; }
        if (f.y > H + 4) { f.y = -4; f.x = Math.random() * W; }
        if (f.x < -6) f.x = W + 4; else if (f.x > W + 6) f.x = -4;
      }

      // ornaments: damped pendulums with a slow idle sway; a fast pointer nearby gives them a push
      sim.current.forEach((s, i) => {
        const o = orns[i], el = els.current[i];
        if (!o || !el) return;
        const L = o.len + o.size / 2;
        const bx = o.x + Math.sin(s.th) * L, by = o.y + Math.cos(s.th) * L;
        if (fresh && s.cool <= 0 && Math.hypot(px - bx, py - by) < o.size * 0.7 + 10) {
          s.w += Math.max(-1.6, Math.min(1.6, p!.vx * 0.0025)) * Math.min(1, 50 / L);
          s.cool = 0.25;
        }
        s.cool -= dt;
        s.w += (-(900 / L) * Math.sin(s.th) + Math.sin((now / 1000) * 0.7 + s.phase) * 0.6) * dt;
        s.w *= Math.exp(-0.8 * dt);
        s.th += s.w * dt;
        if (Math.abs(s.th) > 1) { s.th = Math.sign(s.th); s.w *= -0.4; }   // never past about 57 degrees
        el.style.transform = `rotate(${s.th}rad)`;
      });

      for (const s of sparks.current) { s.x += s.vx * dt; s.y += s.vy * dt; s.vy += (s.g ?? 160) * dt; s.vx *= s.g ? Math.exp(-dt) : 1; s.life -= dt * (s.r ? 0.9 : 1.4); }
      sparks.current = sparks.current.filter((s) => s.life > 0);

      draw(now);
      if (seen && !document.hidden) raf = requestAnimationFrame(frame);
    }
    document.addEventListener("visibilitychange", go);
    if (reduced) draw(0);
    else raf = requestAnimationFrame(frame);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); document.removeEventListener("visibilitychange", go); };
  }, [orns, reduced, density]);

  return {
    root, canvas, els,
    /** a click on ornament i: a push, a spin and a burst of sparks at the ornament */
    kick(i: number) {
      const s = sim.current[i], o = orns[i];
      if (!s || !o) return;
      s.w += (s.w >= 0 ? 1 : -1) * 2.2;
      const L = o.len + o.size / 2;
      if (!reduced) sparks.current.push(...sparkle(o.x + Math.sin(s.th) * L, o.y + Math.cos(s.th) * L));
    },
    /** sparks, or a flurry of snow, from a point of the scene (in its own pixels) */
    burst(x: number, y: number, snow = false, n = snow ? 46 : 14) { if (!reduced) sparks.current.push(...sparkle(x, y, n, snow)); },
    trail(x: number, y: number) { if (!reduced) sparks.current.push(...dust(x, y)); },
  };
}

function Ornaments({ orns, els, onKick }: { orns: Orn[]; els: RefObject<(HTMLDivElement | null)[]>; onKick: (i: number) => void }) {
  const [spin, setSpin] = useState<Record<number, number>>({});
  return orns.map((o, i) => (
    <div key={i} ref={(el) => { els.current[i] = el; }} className="absolute z-[1]" style={{ left: o.x, top: o.y, transformOrigin: "0 0" }}>
      <span className="absolute left-0 top-0 w-px bg-white/35" style={{ height: o.len + 4 }} />
      <button type="button" tabIndex={-1} onClick={() => { onKick(i); setSpin((m) => ({ ...m, [i]: (m[i] ?? 0) + 1 })); }}
        className="absolute block cursor-pointer" style={{ left: -o.size / 2, top: o.len, width: o.size, height: o.size, perspective: 300 }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img key={spin[i] ?? 0} src={ICON(o.icon)} alt="" draggable={false}
          className={(spin[i] ?? 0) > 0 ? "holiday-spin size-full" : "size-full"} style={{ filter: "drop-shadow(0 5px 6px rgba(0,0,0,0.3))" }} />
      </button>
    </div>
  ));
}

// a fixed scatter of stars, the same on every load
const STARS = (() => {
  let s = 7;
  const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  return Array.from({ length: 26 }, () => ({ x: r() * 100, y: r() * 70, s: 1 + r() * 1.6, d: r() * 3 }));
})();
const Stars = () => STARS.map((s, i) => (
  <span key={i} className="holiday-star" style={{ left: `${s.x}%`, top: `${s.y}%`, width: s.s, height: s.s, animationDelay: `-${s.d}s` }} />
));

/** The 3D stage (three.js), loaded only when it is needed; null until it is ready or when WebGL is missing. */
function useStage(on: boolean, santa: boolean, reduced: boolean) {
  const gl = useRef<HTMLCanvasElement>(null);
  const stage = useRef<Stage | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!on) return;
    let dead = false, made: Stage | null = null;
    import("./winter3d").then(({ createStage }) => {
      if (dead || !gl.current) return;
      made = createStage(gl.current, { santa, reduced });
      stage.current = made;
      setReady(!!made);
    }).catch(() => {});
    return () => { dead = true; made?.dispose(); stage.current = null; };
  }, [on, santa, reduced]);
  return [gl, stage, ready] as const;
}

// ---------- the band behind a page title ----------
const shadow = (px: number) => ({ filter: `drop-shadow(0 ${px}px ${px}px rgba(0,0,0,0.3))` });
const bubble = "holiday-bubble absolute top-3 z-[4] w-max max-w-[250px] rounded-[12px] bg-white px-3 py-2 text-12 leading-snug text-ink shadow-[0_8px_24px_rgba(0,0,0,0.25)]";

export function HolidayBand({ kind = "home", lines = [], celebrate = 0, ride = false, onAsk, onOff }: {
  kind?: "home" | "inbox" | "data" | "settings";
  lines?: SantaLine[];          // home: Santa's questions and answers about the plan on screen
  celebrate?: number;           // home: goes up when a new plan is ready, and the sleigh brings presents to the columns
  ride?: boolean;               // home: a plan is on screen, so "Ride the sleigh" is offered
  onAsk?: (q: string) => void;  // home: a question of your own goes to the agent's chat
  onOff: () => void;
}) {
  const santa = useRef<HTMLDivElement>(null);
  const sack = useRef<HTMLButtonElement>(null);
  const globe = useRef<HTMLButtonElement>(null);
  const bell = useRef<HTMLButtonElement>(null);
  const [orns, setOrns] = useState<Orn[]>([]);
  const [say, setSay] = useState<{ text: string; k: number } | null>(null);
  const [hop, setHop] = useState(0);
  const [shake, setShake] = useState(0);
  const [ask, setAsk] = useState<{ top: number; right: number } | null>(null);
  const [answer, setAnswer] = useState<number | null>(null);
  const sayT = useRef<ReturnType<typeof setTimeout>>(undefined);
  const drag = useRef<{ x: number; moved: number } | null>(null);
  const dragged = useRef(false);
  const reduced = useStill();
  const home = kind === "home";
  const { root, canvas, els, kick, burst, trail } = useWinter(orns, reduced);
  const [gl, stage, three] = useStage(home, true, reduced);

  function speak(text: string, ms = 3600) {
    clearTimeout(sayT.current);
    setSay({ text, k: Date.now() });
    if (home && !stage.current) setHop((h) => h + 1);
    sayT.current = setTimeout(() => setSay(null), ms);
  }
  useEffect(() => () => clearTimeout(sayT.current), []);

  // ornaments hang in the free strip between the title and what stands at the right
  useEffect(() => {
    const band = root.current?.parentElement;
    if (!band) return;
    const title = band.querySelector("[data-holiday-title]");
    const layout = () => {
      const b = band.getBoundingClientRect();
      const t = title?.getBoundingClientRect();
      const stands = [...band.querySelectorAll("[data-stand]")].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0);
      const left = home ? (t ? t.right - b.left : 0) + 36 : Math.max(b.width * 0.32, (t ? t.right - b.left : 0) + 36);
      const right = (stands.length ? Math.min(...stands.map((r) => r.left)) - b.left : b.width) - 30;
      const n = Math.max(0, Math.min(kind === "data" || kind === "settings" ? 6 : 7, Math.floor((right - left) / 66)));   // Data and Settings have their own
      const step = n > 0 ? (right - left) / n : 0;
      const LEN = home ? [20, 46, 28, 54, 24, 40, 32] : [6, 20, 10, 24, 8, 18, 12];
      const SIZE = home ? [34, 38, 38, 40, 36, 36, 38] : [28, 30, 30, 32, 28, 30, 30];
      setOrns(Array.from({ length: n }, (_, i) => ({ x: left + step * (i + 0.5), y: 0, len: LEN[i], size: SIZE[i], icon: ORN_ICONS[i] })));
    };
    layout();
    const ro = new ResizeObserver(layout);
    ro.observe(band);
    if (title) ro.observe(title);
    return () => ro.disconnect();
  }, [home, kind, root]);

  // the 3D canvas follows the band; Santa stands where his place holder is
  useEffect(() => {
    const band = root.current;
    if (!three || !band) return;
    santa.current?.style.removeProperty("--rx");   // the flat picture's tilt, before the 3D Santa took over
    santa.current?.style.removeProperty("--ry");
    const sync = () => {
      const s = stage.current;
      if (!s) return;
      const b = band.getBoundingClientRect();
      s.resize(b.width, b.height);
      const a = santa.current?.getBoundingClientRect();
      if (a && a.width) s.place(a.left - b.left + a.width / 2, a.bottom - b.top, a.height);
      else s.place(0, 0, 0);
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(band);
    if (santa.current) ro.observe(santa.current);
    return () => ro.disconnect();
  }, [three, stage, root]);

  // Santa looks at the pointer, waves when it comes near and spins when dragged
  useEffect(() => {
    if (!home || reduced) return;
    let waved = 0;
    const move = (e: PointerEvent) => {
      const s = santa.current, band = root.current;
      if (!s || !band) return;
      const r = s.getBoundingClientRect();
      if (!r.width) return;
      const st = stage.current;
      if (st) {
        const b = band.getBoundingClientRect();
        st.look(e.clientX - b.left, e.clientY - b.top);
        const near = Math.hypot(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2)) < 120;
        if (near && !drag.current && performance.now() - waved > 9000) { waved = performance.now(); st.wave(); }
        const d = drag.current;
        if (d) { st.spin(e.clientX - d.x); d.moved += Math.abs(e.clientX - d.x); d.x = e.clientX; }
      } else {
        const dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height * 0.3);
        const dd = Math.hypot(dx, dy) || 1, m = Math.min(1, dd / 420);
        s.style.setProperty("--rx", ((dx / dd) * m).toFixed(3));
        s.style.setProperty("--ry", ((dy / dd) * m).toFixed(3));
      }
    };
    const up = () => {
      if (!drag.current) return;
      dragged.current = drag.current.moved > 6;
      drag.current = null;
      stage.current?.letGo();
    };
    window.addEventListener("pointermove", move, { passive: true });
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", up); };
  }, [home, reduced, stage, root]);

  const sackPt = () => (sack.current && sack.current.getBoundingClientRect().width ? centre(sack.current) : null);

  /** A present for column col: thrown by Santa if he is in 3D, else out of the sack. */
  function present(col?: number, delay = 0) {
    const t = col ? target(col) : null;
    if (!t) return;
    const st = stage.current, b = root.current?.getBoundingClientRect();
    const hand = st && b ? st.toss() : null;
    const from = hand && b ? { x: b.left + hand.x, y: b.top + hand.y - 18 } : sackPt();
    if (from) flyGift(from, centre(t), { delay: delay + (hand ? 140 : 0), done: () => pop(t) });
  }

  function clickSanta() {
    if (dragged.current) { dragged.current = false; return; }
    if (!lines.length) return;
    stage.current?.hop();
    if (!stage.current) setHop((h) => h + 1);
    const r = santa.current?.getBoundingClientRect();
    if (!r) return;
    clearTimeout(sayT.current);
    setSay(null);
    setAnswer(null);
    setAsk(ask ? null : { top: r.top + 4, right: window.innerWidth - r.left + 6 });
  }
  function pick(i: number) {
    const l = lines[i];
    stage.current?.hop();
    if (l?.ask && onAsk) { setAsk(null); speak("Let me check my list…", 2600); onAsk(l.ask); return; }
    setAnswer(i);
    present(l?.col);
  }
  function rideSleigh(intro?: string) {
    setAsk(null);
    const cols = [2, 3, 4].map(target).filter((t): t is Element => !!t);
    const b = root.current?.getBoundingClientRect();
    const ok = !!b && !!stage.current?.ride({
      drops: cols.map((t) => centre(t).x - b.left),
      onDrop: (i, p) => {
        const bb = root.current?.getBoundingClientRect(), t = cols[i];
        if (bb && t) flyGift({ x: bb.left + p.x, y: bb.top + p.y }, centre(t), { size: 30, lift: 12, done: () => pop(t) });
      },
      onTrail: (p) => trail(p.x, p.y),
      done: () => speak(intro ?? "Ho ho ho! A present on every column.", 3800),
    });
    if (!ok) {
      if (intro) speak(intro, 4200);
      cols.forEach((t, k) => { const from = sackPt(); if (from) flyGift(from, centre(t), { delay: 250 + k * 220, done: () => pop(t) }); });
    }
  }

  // Ask Santa closes on Escape or a click elsewhere
  useEffect(() => {
    if (!ask) return;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setAsk(null); };
    const down = (e: PointerEvent) => {
      const n = e.target as Node;
      if (document.getElementById("ask-santa")?.contains(n) || santa.current?.contains(n)) return;
      setAsk(null);
    };
    window.addEventListener("keydown", key);
    window.addEventListener("pointerdown", down);
    window.addEventListener("resize", () => setAsk(null), { once: true });
    return () => { window.removeEventListener("keydown", key); window.removeEventListener("pointerdown", down); };
  }, [ask]);

  // a new plan: Santa takes the sleigh and drops a present on every column (not for a plan already there when the scene was turned on)
  const seenPlan = useRef(celebrate);
  useEffect(() => {
    if (celebrate === seenPlan.current) return;
    seenPlan.current = celebrate;
    rideSleigh("Ho ho ho! The plan is ready: a present on every column. Click me to ask about it.");
  }, [celebrate]);   // eslint-disable-line react-hooks/exhaustive-deps

  // an email approved anywhere on the page flies into the sack
  useEffect(() => {
    const got = (e: Event) => {
      const d = (e as CustomEvent<{ from: Pt; n?: number }>).detail, to = sackPt();
      if (!d?.from || !to) return;
      const n = Math.max(1, Math.min(5, d.n ?? 1));
      for (let i = 0; i < n; i++) {
        flyGift({ x: d.from.x + (i - (n - 1) / 2) * 14, y: d.from.y }, to, {
          size: 30, delay: i * 140,
          done: i === n - 1 ? () => { speak((d.n ?? 1) > 1 ? `${d.n} sent! Ho ho ho!` : home ? "Sent! Ho ho ho!" : "Sent!", 2400); pop(sack.current); stage.current?.hop(); } : undefined,
        });
      }
    };
    window.addEventListener(GIFT_EVENT, got);
    return () => window.removeEventListener(GIFT_EVENT, got);
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps

  function clickSack() {
    if (home) { clickSanta(); return; }
    speak("Every email you approve lands in here.", 2600);
    pop(sack.current);
  }
  function clickBell() {
    setShake((s) => s + 1);
    const b = root.current?.getBoundingClientRect(), g = bell.current?.getBoundingClientRect();
    if (b && g) burst(g.left - b.left + g.width / 2, g.top - b.top + g.height * 0.8);
    speak("Ding! I ring when something needs a person. The rules below decide when.", 3400);
  }
  function clickGlobe() {
    setShake((s) => s + 1);
    const b = root.current?.getBoundingClientRect(), g = globe.current?.getBoundingClientRect();
    if (b && g) burst(g.left - b.left + g.width / 2, g.top - b.top + g.height * 0.35, true);
  }

  const img = (n: string, cls: string, px: number) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={ICON(n)} alt="" draggable={false} className={cls} style={shadow(px)} />
  );

  return (
    <div ref={root} className="absolute inset-0 select-none">
      <div aria-hidden="true">
        <Stars />
        <canvas ref={canvas} className="absolute inset-0 w-full h-full pointer-events-none" />
        <svg className="absolute inset-x-0 bottom-0 w-full h-7 pointer-events-none" viewBox="0 0 1000 28" preserveAspectRatio="none">
          <path d="M0 20 C160 10 300 18 460 16 C640 14 760 6 1000 12 V28 H0 Z" fill="#fff" opacity="0.07" />
          <path d="M560 26 C700 14 820 8 1000 10 V28 H560 Z" fill="#fff" opacity="0.1" />
        </svg>
        <Ornaments orns={orns} els={els} onKick={kick} />

        {/* what stands on the snow at the right (wide screens only) */}
        {home ? (
          <div className="hidden @[960px]:block">
            {img("tree", "absolute bottom-1 right-5 h-[92px] pointer-events-none", 6)}
            <button type="button" tabIndex={-1} ref={sack} data-stand onClick={clickSack}
              className="absolute bottom-1 right-[178px] h-[62px] w-[58px] cursor-pointer">
              {img("sack", "size-full object-contain", 6)}
            </button>
            <div ref={santa} data-stand className="holiday-santa absolute bottom-0 right-[84px] h-[124px] w-[96px] z-[3]">
              <button type="button" tabIndex={-1} onClick={clickSanta} onPointerDown={(e) => { drag.current = { x: e.clientX, moved: 0 }; dragged.current = false; }}
                className="size-full cursor-grab active:cursor-grabbing touch-none">
                <span key={hop} className={hop && !three ? "holiday-hop block size-full" : "block size-full"}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={ICON("santa")} alt="" draggable={false} className={three ? "size-full object-contain opacity-0" : "holiday-breathe size-full object-contain"} style={shadow(8)} />
                </span>
              </button>
            </div>
            {say && <div key={say.k} className={`${bubble} right-[176px]`}>{say.text}<span className="absolute -right-1.5 bottom-3 size-3 rotate-45 bg-white" /></div>}
          </div>
        ) : kind === "inbox" ? (
          <div className="hidden @[720px]:block">
            {img("tree", "absolute bottom-1 right-[150px] h-[64px] pointer-events-none", 5)}
            <button type="button" tabIndex={-1} ref={sack} data-stand onClick={clickSack} className="absolute bottom-1 right-[66px] h-[64px] w-[60px] cursor-pointer">
              {img("sack", "size-full object-contain", 6)}
            </button>
            {img("gift", "absolute bottom-1 right-[24px] h-[38px] pointer-events-none", 4)}
            {say && <div key={say.k} className={`${bubble} right-[132px]`}>{say.text}<span className="absolute -right-1.5 bottom-3 size-3 rotate-45 bg-white" /></div>}
          </div>
        ) : kind === "settings" ? (
          <div className="hidden @[720px]:block">
            {img("tree", "absolute bottom-1 right-[24px] h-[70px] pointer-events-none", 5)}
            <button type="button" tabIndex={-1} ref={bell} data-stand onClick={clickBell} className="absolute bottom-2 right-[104px] h-[58px] w-[54px] cursor-pointer">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img key={shake} src={ICON("bell")} alt="" draggable={false} className={shake ? "holiday-shake size-full object-contain" : "size-full object-contain"} style={shadow(5)} />
            </button>
            {img("gingerbread", "absolute bottom-1 right-[170px] h-[50px] pointer-events-none", 4)}
            {say && <div key={say.k} className={`${bubble} right-[166px]`}>{say.text}<span className="absolute -right-1.5 bottom-3 size-3 rotate-45 bg-white" /></div>}
          </div>
        ) : (
          <div className="hidden @[720px]:block">
            {img("tree", "absolute bottom-1 right-[24px] h-[70px] pointer-events-none", 5)}
            <button type="button" tabIndex={-1} ref={globe} data-stand onClick={clickGlobe} className="absolute bottom-1 right-[100px] h-[64px] w-[56px] cursor-pointer">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img key={shake} src={ICON("globe")} alt="" draggable={false} className={shake ? "holiday-shake size-full object-contain" : "size-full object-contain"} style={shadow(5)} />
            </button>
          </div>
        )}

        <button type="button" tabIndex={-1} onClick={onOff} title="Turn off the holiday scene"
          className="absolute right-2 top-2 z-[5] size-7 grid place-items-center rounded-full text-white/55 hover:text-white hover:bg-white/10">
          <Snowflake className="size-4" strokeWidth={1.75} />
        </button>
      </div>
      {home && <canvas ref={gl} aria-hidden="true" className="absolute inset-0 z-[2] w-full h-full pointer-events-none" />}

      {ask && createPortal(
        <AskSanta at={ask} lines={lines} answer={answer} onPick={pick} onClose={() => setAsk(null)}
          onRide={ride && three && !reduced ? () => rideSleigh() : undefined}
          onAsk={onAsk ? (q) => { setAsk(null); speak("Let me check my list…", 2600); onAsk(q); } : undefined} />,
        document.body)}
    </div>
  );
}

/** Santa's questions about the plan on screen; each answer comes with a present on its column. */
function AskSanta({ at, lines, answer, onPick, onRide, onAsk, onClose }: {
  at: { top: number; right: number }; lines: SantaLine[]; answer: number | null;
  onPick: (i: number) => void; onRide?: () => void; onAsk?: (q: string) => void; onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const chips = lines.map((l, i) => ({ ...l, i, chat: !!(l.ask && onAsk) })).filter((l) => l.q);
  const text = answer != null ? lines[answer]?.text
    : chips.some((l) => l.chat) ? "Ho ho ho! Pick a question and I’ll answer it in the chat."
    : chips.length ? "Ho ho ho! What would you like to know about this plan?" : lines[0]?.text;
  return (
    <div id="ask-santa" role="dialog" aria-label="Ask Santa" className="holiday-bubble fixed z-[60] w-[312px] rounded-[14px] bg-white p-3 shadow-pop ring-1 ring-black/5"
      style={{ top: at.top, right: at.right }}>
      <span aria-hidden="true" className="absolute -right-1.5 top-10 size-3 rotate-45 bg-white" />
      <div className="flex items-start gap-2">
        <p aria-live="polite" className="flex-1 text-14 leading-snug text-ink text-pretty">{text}</p>
        <button type="button" onClick={onClose} aria-label="Close" className="-mr-1 -mt-1 size-7 shrink-0 grid place-items-center rounded-ctl text-ink-3 hover:bg-subtle hover:text-ink">
          <X className="size-4" strokeWidth={1.75} />
        </button>
      </div>
      <div className="mt-2.5 flex flex-wrap gap-1.5">
          {chips.map((l) => (
            <button key={l.i} type="button" onClick={() => onPick(l.i)} aria-pressed={answer === l.i}
              title={l.chat ? "Opens the chat" : undefined}
              className={answer === l.i ? "h-7 px-2.5 rounded-full text-12 font-medium bg-[#fbe8e8] text-[#ae2f2b] ring-1 ring-[#f3c4c2]"
                : "h-7 px-2.5 inline-flex items-center gap-1 rounded-full text-12 font-medium text-ink-2 ring-1 ring-line-strong hover:bg-[#fbe8e8] hover:text-[#ae2f2b] hover:ring-[#f3c4c2]"}>
              {l.chat && <MessageCircle className="size-3.5 shrink-0" strokeWidth={1.75} />}{l.q}
            </button>
          ))}
          {onRide && (
            <button type="button" onClick={onRide} className="h-7 px-2.5 rounded-full text-12 font-medium bg-[#c8352b] text-white hover:bg-[#ae2f2b]">
              Ride the sleigh
            </button>
          )}
          <Link href="/live" className="h-7 px-2.5 inline-flex items-center rounded-full text-12 font-medium bg-[#17694a] text-white hover:bg-[#115a3e]">
            Play with the class
          </Link>
      </div>
      {onAsk && (
        <form className="mt-2.5" onSubmit={(e) => { e.preventDefault(); const v = q.trim(); if (v) onAsk(v); }}>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={chips.some((l) => l.chat) ? "Or ask your own question…" : "Ask Santa about this plan…"} aria-label="Ask Santa about this plan"
            className="w-full h-8 rounded-ctl border border-line-strong bg-white px-2.5 text-14 placeholder:text-ink-3 focus:outline-none focus:border-accent" />
        </form>
      )}
    </div>
  );
}

// ---------- the sign-in panel ----------
// spots on the generated scene (1376 x 768), as % of the picture
const GLOWS = [
  { x: 45.6, y: 56.3, w: 12, c: "255 206 120", k: "lamp" },
  { x: 63.1, y: 71, w: 15, c: "255 190 100", k: "house" },
  { x: 67.4, y: 48.4, w: 7, c: "255 196 110", k: "house" },
  { x: 84.3, y: 70.5, w: 8, c: "255 190 100", k: "house" },
  { x: 33.7, y: 81.1, w: 6, c: "255 240 200", k: "truck" },
  { x: 39.1, y: 79.7, w: 6, c: "255 240 200", k: "truck" },
];
// ornaments hang from the string of lights (rep.tsx Lights: four swoops across the width, 48 px high)
const HANG = [
  { f: 0.4125, len: 44, size: 40, icon: "bell" },
  { f: 0.5875, len: 78, size: 44, icon: "ornament" },
  { f: 0.6625, len: 30, size: 38, icon: "star" },
  { f: 0.8375, len: 60, size: 42, icon: "candycane" },
  { f: 0.9125, len: 22, size: 36, icon: "gingerbread" },
];
const swoopY = (f: number) => { const t = (f * 4) % 1; return (1 - t) ** 2 * 6 + 2 * t * (1 - t) * 40 + t * t * 6; };
export type SceneEvent = "truck" | "house" | "sleigh" | "delivered";

export function LoginScene({ onScene }: { onScene?: (what: SceneEvent) => void }) {
  const pic = useRef<HTMLDivElement>(null);
  const [orns, setOrns] = useState<Orn[]>([]);
  const [lit, setLit] = useState<"" | "truck" | "house">("");
  const [puffs, setPuffs] = useState(0);
  const litT = useRef<ReturnType<typeof setTimeout>>(undefined);
  const scene = useRef(onScene);
  const reduced = useStill();
  const { root, canvas, els, kick, trail } = useWinter(orns, reduced, 11);
  const [gl, stage, three] = useStage(true, false, reduced);

  useEffect(() => { scene.current = onScene; }, [onScene]);

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const lay = () => {
      const r = el.getBoundingClientRect();
      setOrns(HANG.map((h) => ({ x: r.width * h.f, y: swoopY(h.f) - 1, len: h.len, size: h.size, icon: h.icon })));
      stage.current?.resize(r.width, r.height);
    };
    lay();
    const ro = new ResizeObserver(lay);
    ro.observe(el);
    return () => { ro.disconnect(); clearTimeout(litT.current); };
  }, [three, stage, root]);

  // the picture drifts a little against the pointer, so the scene has depth
  useEffect(() => {
    if (reduced) return;
    const move = (e: PointerEvent) => {
      const el = root.current, p = pic.current;
      if (!el || !p) return;
      const r = el.getBoundingClientRect();
      p.style.setProperty("--px", Math.max(-1, Math.min(1, (e.clientX - r.left - r.width / 2) / (r.width / 2))).toFixed(3));
      p.style.setProperty("--py", Math.max(-1, Math.min(1, (e.clientY - r.top - r.height / 2) / (r.height / 2))).toFixed(3));
    };
    window.addEventListener("pointermove", move, { passive: true });
    return () => window.removeEventListener("pointermove", move);
  }, [reduced, root]);

  function light(k: "truck" | "house") {
    clearTimeout(litT.current);
    setLit(k);
    litT.current = setTimeout(() => setLit(""), 1800);
  }
  function truck() {
    light("truck");
    scene.current?.("truck");
    const p = pic.current?.getBoundingClientRect();
    if (!p) return;
    const from = { x: p.left + p.width * 0.21, y: p.top + p.height * 0.52 };
    [-1, 1, -0.4, 0.6].forEach((d, i) => flyGift(from, { x: from.x + d * p.width * 0.12, y: p.top + p.height * (0.88 + (i % 2) * 0.05) }, { size: 30, delay: i * 120 }));
  }
  function house() {
    light("house");
    setPuffs((n) => n + 1);
    scene.current?.("house");
  }
  /** The sleigh flies over and drops presents down the store's chimney. */
  const sleigh = (user: boolean) => {
    const r = root.current?.getBoundingClientRect(), p = pic.current?.getBoundingClientRect();
    if (!r || !p || !stage.current) return;
    const chimney = (q: DOMRect) => ({ x: q.left + q.width * 0.81, y: q.top + q.height * 0.34 });
    const ok = stage.current.ride({
      y: r.bottom - (p.top + p.height * 0.21), k: Math.min(0.9, r.width / 900),
      drops: [chimney(p).x - r.left - 30, chimney(p).x - r.left + 10],
      onDrop: (_, at) => {
        const rr = root.current?.getBoundingClientRect(), pp = pic.current?.getBoundingClientRect();
        if (!rr || !pp) return;
        flyGift({ x: rr.left + at.x, y: rr.top + at.y }, chimney(pp), { size: 28, lift: 14, done: () => { light("house"); setPuffs((n) => n + 1); } });
      },
      onTrail: (at) => trail(at.x, at.y),
      done: user ? () => scene.current?.("delivered") : undefined,
    });
    if (ok && user) scene.current?.("sleigh");
  };
  const fly = useRef(sleigh);
  useEffect(() => { fly.current = sleigh; });
  // now and then the sleigh comes by on its own
  useEffect(() => {
    if (!three || reduced) return;
    const first = setTimeout(() => fly.current(false), 2200);
    const every = setInterval(() => fly.current(false), 20000);
    return () => { clearTimeout(first); clearInterval(every); };
  }, [three, reduced]);

  return (
    <div ref={root} className="absolute inset-0 select-none">
      <div aria-hidden="true">
        {/* the sky above the picture: a click calls the sleigh */}
        <button type="button" tabIndex={-1} onClick={() => sleigh(true)} className="absolute inset-0 cursor-default" />
        <div ref={pic} className="login-scene absolute inset-x-0 bottom-0" style={{ aspectRatio: "1376 / 768" }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={ICON("login-scene")} alt="" draggable={false} className="login-scene-img absolute inset-0 size-full pointer-events-none" />
          {GLOWS.map((g, i) => (
            <span key={i} className={`login-glow${g.k === "lamp" ? " login-flicker" : ""}${lit === g.k ? " login-lit" : ""}`}
              style={{ left: `${g.x}%`, top: `${g.y}%`, width: `${g.w}%`, "--glow": g.c } as CSSProperties} />
          ))}
          {puffs > 0 && [0, 1, 2].map((i) => (
            <span key={`${puffs}-${i}`} className="login-puff" style={{ left: "81.2%", top: "27%", animationDelay: `${i * 0.35}s` }} />
          ))}
          <button type="button" tabIndex={-1} onClick={truck} className="absolute cursor-pointer rounded-[24px]" style={{ left: "12.4%", top: "49%", width: "27.6%", height: "41%" }} />
          <button type="button" tabIndex={-1} onClick={house} className="absolute cursor-pointer rounded-[24px]" style={{ left: "53.4%", top: "24%", width: "37.4%", height: "64%" }} />
        </div>
        <canvas ref={canvas} className="absolute inset-0 w-full h-full pointer-events-none" />
        <Ornaments orns={orns} els={els} onKick={kick} />
      </div>
      <canvas ref={gl} aria-hidden="true" className="absolute inset-0 w-full h-full pointer-events-none" />
    </div>
  );
}

// ---------- the finale: when the last email is approved, the sleigh delivers them all ----------
const NO_ORNS: Orn[] = [];
const MUSIC_KEY = "replenish.finale.music";
// soft out-of-focus snowflakes in front of the scene (left %, size px, blur px, seconds to fall, delay s)
const BOKEH = [[6, 46, 10, 19, 0], [17, 22, 5, 14, 6], [29, 64, 14, 24, 3], [44, 18, 4, 13, 9], [58, 38, 9, 17, 1],
  [69, 26, 6, 15, 7], [81, 58, 13, 22, 4], [92, 20, 5, 12, 10], [36, 30, 7, 16, 12], [75, 44, 10, 20, 14]];
const Gold = ({ children }: { children: ReactNode }) => <b className="font-semibold text-[#ffd98c]">{children}</b>;

/** Frost that grows in from the corners like ice crystals (six-fold branches), then melts as the town lights up. */
type Seg = { x: number; y: number; x2: number; y2: number; t0: number; t1: number; w: number };
function frost(W: number, H: number): Seg[] {
  let seed = 11;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const out: Seg[] = [];
  const speed = Math.max(W, H) * 0.32;    // px per second
  const grow = (x: number, y: number, a: number, len: number, depth: number, t0: number) => {
    if (len < 5) return;
    const x2 = x + Math.cos(a) * len, y2 = y + Math.sin(a) * len, t1 = t0 + len / speed;
    out.push({ x, y, x2, y2, t0, t1, w: depth });
    if (depth <= 0) return;
    for (const f of [0.3, 0.55, 0.8]) {
      const bx = x + (x2 - x) * f, by = y + (y2 - y) * f, bt = t0 + (t1 - t0) * f;
      for (const s of [-1, 1]) if (rnd() < 0.85) grow(bx, by, a + s * (Math.PI / 3), len * (0.42 - f * 0.18) * (0.8 + rnd() * 0.4), depth - 1, bt);
    }
    grow(x2, y2, a + (rnd() - 0.5) * 0.3, len * 0.62, depth - 1, t1);
  };
  const L = Math.min(W, H) * 0.2;
  const corners: [number, number, number][] = [[0, 0, 0.78], [W, 0, Math.PI - 0.78], [0, H, -0.78], [W, H, Math.PI + 0.78]];
  for (const [cx, cy, mid] of corners) for (const d of [-0.55, 0, 0.55]) grow(cx, cy, mid + d + (rnd() - 0.5) * 0.2, L * (d ? 0.75 : 1), 3, rnd() * 0.25);
  // a few small crystals along the top and bottom edges
  for (let i = 1; i < 6; i++) for (const [y, a] of [[0, Math.PI / 2], [H, -Math.PI / 2]] as const) grow(W * (i / 6) + (rnd() - 0.5) * 60, y, a + (rnd() - 0.5) * 0.5, L * (0.25 + rnd() * 0.2), 2, 0.3 + rnd() * 0.6);
  return out;
}

function Frost({ melt, reduced }: { melt: number; reduced: boolean }) {
  const cv = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = cv.current, ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1), W = c.clientWidth, H = c.clientHeight;
    c.width = Math.round(W * dpr); c.height = Math.round(H * dpr);
    const segs = frost(W, H);
    const end = Math.max(...segs.map((s) => s.t1));
    const draw = (T: number) => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      for (const [x, y] of [[0, 0], [W, 0], [0, H], [W, H]]) {
        const g = ctx.createRadialGradient(x, y, 0, x, y, Math.min(W, H) * 0.32 * Math.min(1, T / end + 0.2));
        g.addColorStop(0, "rgba(205,232,255,0.28)");
        g.addColorStop(1, "rgba(205,232,255,0)");
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, H);
      }
      ctx.lineCap = "round";
      ctx.shadowColor = "rgba(190,226,255,0.9)";
      ctx.shadowBlur = 6;
      for (const s of segs) {
        if (T < s.t0) continue;
        const p = Math.min(1, (T - s.t0) / (s.t1 - s.t0));
        ctx.strokeStyle = `rgba(232,246,255,${0.35 + s.w * 0.12})`;
        ctx.lineWidth = 0.6 + s.w * 0.55;
        ctx.beginPath();
        ctx.moveTo(s.x, s.y);
        ctx.lineTo(s.x + (s.x2 - s.x) * p, s.y + (s.y2 - s.y) * p);
        ctx.stroke();
      }
    };
    if (reduced) { draw(end); return; }
    let raf = 0;
    const t0 = performance.now();
    const step = (now: number) => {
      const T = (now - t0) / 1000;
      draw(T);
      if (T < end) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [reduced]);
  return <canvas ref={cv} className="finale-frost absolute inset-0 w-full h-full pointer-events-none" style={{ opacity: 1 - 0.88 * melt }} />;
}

/** Full screen, like the last scene of a film: night falls on the store, Santa leaps into his sleigh and crosses
    the moon, one present per email sent goes down the chimney and the town lights up. Then a shooting star; Rep and
    Santa look up while the night sky tells what the run did (figures from /api/agent, as on Home), and the line
    every screen ends on. A music box plays "Silent Night" (public domain) unless turned off.
    Escape or Close ends it; Replay plays it again. */
export function Finale({ onClose }: { onClose: () => void }) {
  const { data } = useSWR<AgentHome>("/agent", fetcher);
  const reduced = useStill();
  const pic = useRef<HTMLDivElement>(null);
  const moon = useRef<HTMLDivElement>(null);
  const [run, setRun] = useState(0);
  const [phase, setPhase] = useState<"fly" | "story">("fly");
  const [got, setGot] = useState(0);
  const [puffs, setPuffs] = useState(0);
  const [stars, setStars] = useState(0);
  const [cheer, setCheer] = useState(0);
  const [mood, setMood] = useState<RepMood>("watch");
  const [gaze, setGaze] = useState<Pt | null>(null);
  const [music, setMusic] = useState<"on" | "off" | "tap">("off");
  const stopMusic = useRef<(() => void) | null>(null);
  const { root, canvas, trail } = useWinter(NO_ORNS, reduced, 8);
  const trailRef = useRef(trail);
  const [gl, stage, three] = useStage(true, true, reduced);
  useEffect(() => { trailRef.current = trail; });

  const s = data?.summary, p = data?.plan, o = data?.outcome;
  const people = o?.by_people ?? o?.approved ?? 0;
  const sent = people + (o?.auto ?? 0);
  const gifts = Math.max(3, Math.min(14, sent || 3));
  const glow = phase === "story" ? 1 : got / gifts;     // the town lights up as the presents arrive

  const moonAt = (): Pt => {
    const m = moon.current?.getBoundingClientRect();
    return m ? { x: m.left + m.width / 2, y: m.top + m.height / 2 } : { x: window.innerWidth * 0.85, y: window.innerHeight * 0.16 };
  };

  // the music box: on unless turned off; a page opened from a link needs a click first (browsers block sound)
  function play() {
    stopMusic.current?.();
    stopMusic.current = null;
    let ctx: AudioContext;
    try { ctx = new AudioContext(); } catch { return; }
    const go = () => { stopMusic.current = playMusicBox(ctx); setMusic("on"); };
    if (ctx.state === "running") go();
    else ctx.resume().then(() => { if (ctx.state === "running") go(); }).catch(() => {});
    setTimeout(() => { if (ctx.state !== "running") { ctx.close().catch(() => {}); setMusic("tap"); } }, 400);
  }
  function quiet() { stopMusic.current?.(); stopMusic.current = null; setMusic("off"); }
  useEffect(() => {
    if (localStorage.getItem(MUSIC_KEY) !== "off") play();
    return () => { stopMusic.current?.(); };
  }, []);

  // the stage follows the window; Santa stands in the snow on the right
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const lay = () => {
      const r = el.getBoundingClientRect();
      stage.current?.resize(r.width, r.height);
      stage.current?.place(r.width - Math.max(84, r.width * 0.075), r.height - 26, Math.min(150, r.height * 0.19));
    };
    lay();
    const ro = new ResizeObserver(lay);
    ro.observe(el);
    return () => ro.disconnect();
  }, [three, stage, root]);

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);

  // after the delivery: a shooting star they both look up at, the story in the sky, then they cheer
  const tell = useRef(() => {});
  useEffect(() => {
    tell.current = () => {
      setPhase("story");
      setStars((n) => n + 1);
      const m = moonAt(), look = { x: m.x - 260, y: m.y + 40 };
      setGaze(look);
      setMood("watch");
      stage.current?.look(look.x, look.y);
    };
  });
  // a trail of sparkles behind each shooting star (the star itself is CSS: finale-shoot)
  useEffect(() => {
    if (!stars || reduced) return;
    const W = window.innerWidth, H = window.innerHeight, dx = Math.cos(2.79), dy = Math.sin(2.79);
    const t0 = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const u = Math.min(1, (now - t0) / 1300), e = 1 - (1 - u) ** 2, d = 170 * (0.3 + 0.7 * e) + 560 * e;
      if (u > 0.08 && u < 0.9) trailRef.current(W * 0.78 + dx * d, H * 0.06 + dy * d);
      if (u < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [stars, reduced]);
  useEffect(() => {
    if (phase !== "story") return;
    if (reduced) { const t = setTimeout(() => setMood("yay"), 0); return () => clearTimeout(t); }
    const yay = setTimeout(() => { setMood("yay"); stage.current?.wave(); }, 5200);
    const again = setInterval(() => { setStars((n) => n + 1); stage.current?.wave(); setCheer((c) => c + 1); }, 7000);
    return () => { clearTimeout(yay); clearInterval(again); };
  }, [phase, reduced, stage]);

  // the delivery, once the 3D stage and the figures are there (straight to the story with reduced motion)
  const ready = !!data;
  useEffect(() => {
    if (!ready) return;
    if (reduced) { const t = setTimeout(() => tell.current(), 0); return () => clearTimeout(t); }
    if (!three) return;
    const look = requestAnimationFrame(() => setGaze(moonAt()));
    const go = setTimeout(() => {
      const st = stage.current, el = root.current;
      if (!st || !el || !pic.current) return tell.current();
      const q = pic.current.getBoundingClientRect(), m = moonAt();
      const chimney = () => { const r = pic.current!.getBoundingClientRect(); return { x: r.left + r.width * 0.81, y: r.top + r.height * 0.34 }; };
      const ch = chimney(), gap = Math.min(28, 360 / gifts);
      const ok = st.ride({
        y: el.clientHeight - m.y + 6, k: Math.min(0.95, el.clientWidth / 1300),
        drops: Array.from({ length: gifts }, (_, i) => Math.min(ch.x - 60, q.right) - (gifts - 1 - i) * gap),
        onDrop: (_, at) => flyGift(at, chimney(), { size: 30, lift: 10, done: () => { setGot((g) => g + 1); setPuffs((n) => n + 1); } }),
        onTrail: (at) => trailRef.current(at.x, at.y),
        done: () => setTimeout(() => tell.current(), 500),
      });
      if (!ok) tell.current();
    }, 1400);
    return () => { cancelAnimationFrame(look); clearTimeout(go); };
  }, [ready, three, reduced, run, gifts, stage, root]);

  function replay() {
    setGot(0); setPhase("fly"); setMood("watch"); setRun((r) => r + 1);
    if (music === "on") play();
  }

  const covered = s ? Math.min(s.covered ?? 0, s.critical) : 0;
  const lines: ReactNode[] = [];
  if (s && s.critical > 0) lines.push(covered >= s.critical
    ? <><Gold>{s.critical}</Gold> shelves that were about to run empty are covered.</>
    : <><Gold>{covered}</Gold> of {s.critical} shelves about to run empty are covered.</>);
  if (p?.transfer_saving) lines.push(<><Gold>{p.transfer_saving}</Gold> saved by sharing stock between stores.</>);
  if (people) lines.push(<><Gold>{people}</Gold> {people === 1 ? "email" : "emails"} approved by a person{o?.with_manager ? <>, {o.with_manager} now with the line manager</> : null}.</>);
  if (o?.auto) lines.push(<><Gold>{o.auto}</Gold> routine {o.auto === 1 ? "one" : "ones"} went out on {o.auto === 1 ? "its" : "their"} own, within your limits.</>);
  const t = (i: number) => ({ animationDelay: `${0.9 + i * 1.5}s` });
  const after = 0.9 + lines.length * 1.5;

  return createPortal(
    <div ref={root} role="dialog" aria-modal="true" aria-label="The run is delivered" className="finale fixed inset-0 z-[60] overflow-hidden select-none"
      style={{ "--lit": glow } as CSSProperties}>
      <div aria-hidden="true">
        <div className="absolute inset-0 finale-sky" />
        <div className="absolute inset-0 finale-aurora" />
        <Stars />
        <div ref={moon} className="finale-moon absolute" />
        {stars > 0 && <span key={stars} className="finale-shoot" />}
        <div className="absolute inset-x-0 bottom-0 finale-snow" style={{ height: "calc(min(64vh, 56vw) * 0.3 + 6px)" }} />
        <div ref={pic} className="finale-pic absolute bottom-0 left-1/2 -translate-x-1/2" style={{ height: "min(64vh, 56vw)", aspectRatio: "1376 / 768" }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={ICON("login-scene")} alt="" draggable={false} className="absolute inset-0 size-full pointer-events-none" />
          {GLOWS.map((g, i) => (
            <span key={i} className="login-glow finale-glow" style={{ left: `${g.x}%`, top: `${g.y}%`, width: `${g.w}%`, "--glow": g.c } as CSSProperties} />
          ))}
          {puffs > 0 && <span key={puffs} className="login-puff" style={{ left: "81.2%", top: "27%" }} />}
        </div>
        <div className="absolute inset-0 finale-night" />
        <div className="absolute inset-0 finale-dusk" />
        <canvas ref={canvas} className="absolute inset-0 w-full h-full pointer-events-none" />
        <canvas ref={gl} className="absolute inset-0 w-full h-full pointer-events-none" />
        <div className="absolute left-[max(28px,5vw)] bottom-3">
          <Rep mood={mood} look={mood === "yay" ? null : gaze} shake={0} cheer={cheer} size={140} />
        </div>
        {BOKEH.map(([x, size, blur, dur, delay], i) => (
          <span key={i} className="finale-bokeh" style={{ left: `${x}%`, width: size, height: size, filter: `blur(${blur}px)`, animationDuration: `${dur}s`, animationDelay: `-${delay}s` }} />
        ))}
        <div className="absolute inset-0 finale-vignette" />
        <Frost key={run} melt={glow} reduced={reduced} />
      </div>

      {phase === "fly" ? (
        <p aria-live="polite" className="finale-sub absolute inset-x-0 bottom-[max(18px,3vh)] text-center">
          {got < gifts ? "Christmas Eve. Everything you approved is on its way…" : "Every present delivered."}
          <span className="ml-3 tabular-nums text-white/60">{Math.min(sent, Math.round((got / gifts) * sent))} / {sent}</span>
        </p>
      ) : (
        <div key={run} className="absolute left-1/2 -translate-x-1/2 w-full max-w-[min(820px,72vw)] top-[max(36px,9vh)] flex flex-col items-center px-6 text-center text-balance pointer-events-none">
          {lines.map((l, i) => <p key={i} className="finale-line finale-serif" style={t(i)}>{l}</p>)}
          <p className="finale-line finale-serif finale-title mt-[4vh]" style={t(lines.length)}>
            <span className="finale-ice" style={{ animationDelay: `${after + 1.1}s` }}>The routine runs itself.</span>
          </p>
          <p className="finale-line finale-serif finale-title" style={{ animationDelay: `${after + 1.3}s` }}>
            <span className="finale-ice finale-ice-gold" style={{ animationDelay: `${after + 2.4}s` }}>You decide the exceptions.</span>
          </p>
          <p className="finale-line mt-[3vh] text-12 tracking-[0.18em] uppercase text-white/55" style={{ animationDelay: `${after + 2.8}s` }}>
            Merry Christmas from the stockroom · M5 Walmart data · XGBoost forecast
          </p>
          <div className="finale-line mt-5 flex gap-2 pointer-events-auto" style={{ animationDelay: `${after + 3.4}s` }}>
            {!reduced && <button type="button" onClick={replay} className="finale-btn"><RotateCcw className="size-3.5" strokeWidth={2} />Replay</button>}
            <button type="button" data-close onClick={onClose} className="finale-btn finale-btn-main">Close</button>
          </div>
        </div>
      )}
      {/* then the class joins in: a QR code to restock the shelves together (the game on /live, phones on /play) */}
      {phase === "story" && (
        <div key={`invite${run}`} className="finale-line absolute right-[max(24px,3vw)] top-[max(150px,25vh)]" style={{ animationDelay: `${after + 4}s` }}>
          <GameInvite />
        </div>
      )}

      <div className="absolute top-5 right-5 flex gap-2">
        <button type="button" onClick={() => { if (music === "on") { quiet(); localStorage.setItem(MUSIC_KEY, "off"); } else { localStorage.setItem(MUSIC_KEY, "on"); play(); } }}
          className="finale-btn" aria-pressed={music === "on"}>
          {music === "on" ? <Music className="size-3.5" strokeWidth={2} /> : <VolumeX className="size-3.5" strokeWidth={2} />}
          {music === "on" ? "Music on" : music === "tap" ? "Play music" : "Music off"}
        </button>
        {phase === "fly" && <button type="button" onClick={() => tell.current()} className="finale-btn">Skip</button>}
      </div>
    </div>,
    document.body,
  );
}
