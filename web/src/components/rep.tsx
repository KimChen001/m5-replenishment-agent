"use client";

import { useEffect, useRef, useState } from "react";
import type { RepStage } from "./rep3d";

/* Rep, the beaver on the sign-in page, and the string of lights across the holiday panel beside the form.
   Rep is an original character, not MIT's Tim the Beaver and without the MIT logo (both are MIT trademarks).
   He is drawn in 3D (components/rep3d.ts, three.js) when WebGL works; this flat drawing is the fallback.
   Soft 3D look: no outlines, every shape lit from the top left, drop shadows between the layers.
   He turns his head toward the pointer (face, eyes, hat and ears shift by different amounts), reads along as
   the username is typed, covers his eyes with his paws for the password, shakes his head when sign-in fails
   and jumps when it works. Click him and he bounces and waves. All of it is decoration (aria-hidden);
   with reduced motion only the head turn is left. */

export type RepMood = "idle" | "watch" | "shy" | "think" | "yay";
type Pt = { x: number; y: number };

const CREAM = "#fbf6ec";
const SWEATER = "M76 148 C62 152 58 166 58 180 C58 202 78 218 110 218 C142 218 162 202 162 180 C162 166 158 152 144 148 Z";
const ZIGZAG = "M58 205" + " l5 -5 l5 5".repeat(11);
const HAT = "M48 68 C44 30 78 6 114 5 C152 4 180 24 199 58 C188 52 174 54 170 66 Z";
const BAND = "M46 70 Q110 38 174 70";
const WAVE_ARM = "M72 170 Q50 168 43 146";
const REST_ARM = "M148 168 Q164 180 157 196";
const COVER: [string, number][] = [["M70 172 Q42 150 74 114", 84], ["M150 172 Q178 150 146 114", 136]];

// head turn: -1..1 each way, as CSS variables the face, eyes, hat and ears read (no React render per move)
function turn(svg: SVGSVGElement, x: number, y: number) {
  svg.style.setProperty("--tx", x.toFixed(3));
  svg.style.setProperty("--ty", y.toFixed(3));
}
function aim(svg: SVGSVGElement | null, p: Pt | null) {
  if (!svg || !p) return;
  const r = svg.getBoundingClientRect();
  const dx = p.x - (r.left + (r.width * 110) / 220);
  const dy = p.y - (r.top + (r.height * 98) / 250);
  const d = Math.hypot(dx, dy) || 1;
  const m = Math.min(1, d / 220);
  turn(svg, (dx / d) * m, (dy / d) * m);
}

// a sphere-like light: bright top left, darker toward the edge
const Ball = ({ id, stops, cx = 0.38, cy = 0.3, r = 0.78 }: { id: string; stops: [number, string][]; cx?: number; cy?: number; r?: number }) => (
  <radialGradient id={id} cx={cx} cy={cy} r={r} fx={cx} fy={cy}>
    {stops.map(([o, c]) => <stop key={o} offset={o} stopColor={c} />)}
  </radialGradient>
);

function Sleeve({ d, w = 18 }: { d: string; w?: number }) {
  return (
    <>
      <path d={d} fill="none" stroke="#8f241f" strokeWidth={w + 4} />
      <path d={d} fill="none" stroke="url(#rep-sleeve)" strokeWidth={w} />
    </>
  );
}

type RepProps = {
  mood: RepMood;
  look: Pt | null;      // where to look instead of the pointer (the end of the username as it is typed)
  shake: number;        // failed sign-ins so far: he shakes his head each time it goes up
  cheer?: number;       // each time it goes up he hops and waves, as when clicked (3D only)
  onPoke?: () => void;
  size?: number;
};

/** Rep in 3D, on a snow mound; the flat drawing until three.js is loaded if WebGL fails */
export function Rep(props: RepProps) {
  const { mood, look, shake, cheer = 0, onPoke, size = 140 } = props;
  const gl = useRef<HTMLCanvasElement>(null);
  const stage = useRef<RepStage | null>(null);
  const [mode, setMode] = useState<"wait" | "3d" | "flat">("wait");
  const now = useRef({ mood, look, pointer: null as Pt | null });

  const point = () => {
    const s = stage.current, n = now.current;
    if (!s) return;
    s.mood(n.mood);
    const p = n.mood === "think" || n.mood === "shy" ? null : n.look ?? n.pointer;
    if (p) s.aim(p.x, p.y);
  };

  useEffect(() => {
    let dead = false, made: RepStage | null = null;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const el = gl.current;
    const ro = new ResizeObserver(() => { if (el) made?.resize(el.clientWidth, el.clientHeight); });
    import("./rep3d").then(({ createRep }) => {
      if (dead || !el) return;
      made = createRep(el, { reduced });
      if (!made) { setMode("flat"); return; }
      stage.current = made;
      made.resize(el.clientWidth, el.clientHeight);
      ro.observe(el);
      point();
      setMode("3d");
    }).catch(() => { if (!dead) setMode("flat"); });
    const move = (e: PointerEvent) => {
      now.current.pointer = { x: e.clientX, y: e.clientY };
      const n = now.current;
      if (!n.look && n.mood !== "think" && n.mood !== "shy") stage.current?.aim(e.clientX, e.clientY);
    };
    window.addEventListener("pointermove", move, { passive: true });
    return () => { dead = true; ro.disconnect(); window.removeEventListener("pointermove", move); made?.dispose(); stage.current = null; };
  }, []);

  useEffect(() => {
    now.current.mood = mood;
    now.current.look = look;
    point();
  }, [mood, look]);
  useEffect(() => { if (shake) stage.current?.shake(); }, [shake]);
  useEffect(() => { if (cheer) stage.current?.poke(); }, [cheer]);

  if (mode === "flat") return <RepFlat {...props} />;
  const h = Math.round((size * 250) / 220);
  return (
    <div aria-hidden="true" className="rep3d relative shrink-0 cursor-pointer select-none" style={{ width: size, height: h }}
      onClick={() => { stage.current?.poke(); onPoke?.(); }}>
      <canvas ref={gl} className={`absolute pointer-events-none transition-opacity duration-500 ${mode === "3d" ? "opacity-100" : "opacity-0"}`}
        style={{ left: -size * 0.2, top: h - size * 1.5, width: size * 1.4, height: size * 1.5 }} />
    </div>
  );
}

function RepFlat({ mood, look, shake, onPoke, size = 140 }: RepProps) {
  const svg = useRef<SVGSVGElement>(null);
  const pointer = useRef<Pt | null>(null);
  const held = useRef(false);            // reading the username, thinking or covering his eyes: ignore the pointer
  const [wave, setWave] = useState(0);   // each click remounts the arm, which replays the wave
  const [boing, setBoing] = useState(false);

  useEffect(() => {
    held.current = !!look || mood === "think" || mood === "shy";
    const el = svg.current;
    if (!el) return;
    if (mood === "think") turn(el, -0.55, -0.8);
    else if (mood === "shy") turn(el, 0, 0);
    else aim(el, look ?? pointer.current);
  }, [look, mood]);

  useEffect(() => {
    const move = (e: PointerEvent) => {
      pointer.current = { x: e.clientX, y: e.clientY };
      if (!held.current) aim(svg.current, pointer.current);
    };
    window.addEventListener("pointermove", move, { passive: true });
    return () => window.removeEventListener("pointermove", move);
  }, []);

  const open = mood !== "shy" && mood !== "yay";

  return (
    <svg ref={svg} viewBox="0 0 220 250" width={size} height={Math.round((size * 250) / 220)} data-mood={mood}
      className="rep shrink-0 overflow-visible cursor-pointer select-none" aria-hidden="true"
      onClick={() => { setWave((w) => w + 1); setBoing(true); onPoke?.(); }}
      onAnimationEnd={(e) => { if (e.animationName === "rep-boing") setBoing(false); }}>
      <defs>
        <Ball id="rep-fur" stops={[[0, "#e6b183"], [0.45, "#b77b4f"], [0.85, "#8d5534"], [1, "#71412a"]]} />
        <Ball id="rep-fur-d" stops={[[0, "#b07447"], [0.6, "#7f4b2d"], [1, "#5a331f"]]} />
        <Ball id="rep-ear" stops={[[0, "#f6c2a8"], [1, "#cf8a6a"]]} cx={0.45} cy={0.4} r={0.7} />
        <Ball id="rep-cream" stops={[[0, "#fffaf3"], [0.6, "#f7e1c6"], [1, "#e5bf96"]]} cx={0.4} />
        <Ball id="rep-red" stops={[[0, "#f5867a"], [0.5, "#d4473c"], [1, "#a02a23"]]} />
        <Ball id="rep-green" stops={[[0, "#46b685"], [0.55, "#1c7c55"], [1, "#0f4a34"]]} />
        <Ball id="rep-gold" stops={[[0, "#ffe69a"], [0.6, "#f6c14d"], [1, "#d79a25"]]} />
        <Ball id="rep-eye" stops={[[0, "#6a4434"], [0.45, "#26150f"], [1, "#0c0604"]]} cx={0.35} cy={0.28} r={0.8} />
        <Ball id="rep-nose" stops={[[0, "#8a5a45"], [0.55, "#3d2218"], [1, "#1a0d08"]]} cx={0.35} r={0.8} />
        <Ball id="rep-white" stops={[[0, "#ffffff"], [0.7, "#f4eee6"], [1, "#ddd2c4"]]} />
        <linearGradient id="rep-band" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" /><stop offset="1" stopColor="#e4dacb" />
        </linearGradient>
        <linearGradient id="rep-sleeve" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#f27a6f" /><stop offset="1" stopColor="#b5322b" />
        </linearGradient>
        <clipPath id="rep-tail-clip"><ellipse cx="168" cy="204" rx="21" ry="34" /></clipPath>
        <clipPath id="rep-sweater-clip"><path d={SWEATER} /></clipPath>
        <filter id="rep-soft" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="2.5" /></filter>
        <filter id="rep-softer" x="-50%" y="-100%" width="200%" height="300%"><feGaussianBlur stdDeviation="4" /></filter>
        <filter id="rep-drop" x="-25%" y="-25%" width="150%" height="160%">
          <feDropShadow dx="0" dy="2.5" stdDeviation="2.2" floodColor="#3a1a0c" floodOpacity="0.3" />
        </filter>
      </defs>

      <ellipse className="rep-shadow" cx="104" cy="239" rx="86" ry="7" fill="#1d1208" opacity="0.18" filter="url(#rep-softer)" />

      <g className="rep-body" strokeLinejoin="round" strokeLinecap="round">
        <g className={boing ? "rep-boing" : undefined}>
          <g className="rep-breathe">
            {/* tail: a flat paddle with a soft cross-hatch, wagging slowly */}
            <g className="rep-tail">
              <g transform="rotate(38 168 204)">
                <ellipse cx="168" cy="204" rx="21" ry="34" fill="url(#rep-fur-d)" />
                <g clipPath="url(#rep-tail-clip)" stroke="#3e2213" strokeWidth="1.8" opacity="0.35">
                  {Array.from({ length: 13 }, (_, i) => (
                    <path key={i} d={`M144 ${112 + i * 10} l50 50 M144 ${170 + i * 10} l50 -50`} />
                  ))}
                </g>
                <ellipse cx="160" cy="190" rx="7" ry="12" fill="#fff" opacity="0.14" filter="url(#rep-soft)" />
              </g>
            </g>

            {/* legs and feet */}
            <rect x="80" y="204" width="20" height="26" rx="9" fill="url(#rep-fur-d)" />
            <rect x="120" y="204" width="20" height="26" rx="9" fill="url(#rep-fur-d)" />
            <g filter="url(#rep-drop)">
              <ellipse cx="86" cy="230" rx="19" ry="9.5" fill="url(#rep-fur)" />
              <ellipse cx="134" cy="230" rx="19" ry="9.5" fill="url(#rep-fur)" />
            </g>
            <path d="M75 232 q2 -4 4 0 M83 233.5 q2 -4 4 0 M133 233.5 q2 -4 4 0 M141 232 q2 -4 4 0"
              fill="none" stroke="#5a331f" strokeWidth="1.6" opacity="0.5" />

            {/* holiday sweater: a knit zigzag, a ribbed hem and a snowflake; shaded under the head */}
            <g filter="url(#rep-drop)"><path d={SWEATER} fill="url(#rep-red)" /></g>
            <g clipPath="url(#rep-sweater-clip)">
              <rect x="50" y="209" width="120" height="12" fill="#9c2721" opacity="0.85" />
              {Array.from({ length: 14 }, (_, i) => (
                <path key={i} d={`M${64 + i * 7} 210 v9`} stroke="#7f1d18" strokeWidth="1.4" opacity="0.6" />
              ))}
              <path d={ZIGZAG} fill="none" stroke={CREAM} strokeWidth="2.4" opacity="0.92" />
              <ellipse cx="110" cy="152" rx="50" ry="10" fill="#4a0e0a" opacity="0.4" filter="url(#rep-soft)" />
            </g>
            <g stroke={CREAM} strokeWidth="2.2" fill="none" opacity="0.95">
              {[0, 60, 120, 180, 240, 300].map((a) => (
                <path key={a} transform={`rotate(${a} 110 186)`} d="M110 186 V178 M107.5 180.5 L110 182.5 L112.5 180.5" />
              ))}
            </g>

            {/* scarf: the hanging end, then the band round the neck */}
            <g filter="url(#rep-drop)">
              <path d="M128 158 L144 155 L149 192 L133 195 Z" fill="url(#rep-green)" />
              <path d="M64 140 C84 158 136 158 156 140 L158 152 C136 170 84 170 62 152 Z" fill="url(#rep-green)" />
            </g>
            <path d="M130.5 170 L145.5 167.5 M132 180 L147 177.5" stroke={CREAM} strokeWidth="2.6" opacity="0.9" />
            <path d="M136 195 v5 M140 194.3 v5 M144 193.6 v5" stroke="#1c7c55" strokeWidth="2.2" />
            <path d="M68 147 C88 163 132 163 152 147" fill="none" stroke={CREAM} strokeWidth="1.8" strokeDasharray="3 5" opacity="0.85" />

            {/* arms: one waving, one resting (both hide while he covers his eyes) */}
            <g className="rep-arms">
              <g key={`wave-${wave}`} className="rep-wave" filter="url(#rep-drop)">
                <Sleeve d={WAVE_ARM} />
                <path d="M45 152 L43.2 146" stroke={CREAM} strokeWidth="18" strokeLinecap="butt" />
                <circle cx="41" cy="134" r="13" fill="url(#rep-fur)" />
                <path d="M35 124 v4 M41 122.5 v4 M47 124 v4" stroke="#6b3d24" strokeWidth="1.8" opacity="0.55" />
              </g>
              <g filter="url(#rep-drop)">
                <Sleeve d={REST_ARM} />
                <circle cx="156" cy="200" r="12" fill="url(#rep-fur)" />
              </g>
            </g>

            {/* head (remounted on each failed sign-in, so the head shake plays again) */}
            <g key={`head-${shake}`} className={shake ? "rep-shake" : undefined}>
              <g filter="url(#rep-drop)">
                <g className="rep-turn-ears">
                  <circle cx="50" cy="80" r="17" fill="url(#rep-fur)" />
                  <circle cx="52" cy="82" r="9" fill="url(#rep-ear)" />
                  <circle cx="170" cy="80" r="17" fill="url(#rep-fur)" />
                  <circle cx="168" cy="82" r="9" fill="url(#rep-ear)" />
                </g>
                <ellipse cx="110" cy="98" rx="68" ry="58" fill="url(#rep-fur)" />
              </g>
              <ellipse cx="80" cy="82" rx="16" ry="9" transform="rotate(-25 80 82)" fill="#fff" opacity="0.16" filter="url(#rep-soft)" />

              <g className="rep-turn-face">
                <ellipse cx="66" cy="124" rx="12" ry="7.5" fill="#ff8b96" opacity={mood === "shy" ? 0.8 : 0.5} filter="url(#rep-soft)" />
                <ellipse cx="154" cy="124" rx="12" ry="7.5" fill="#ff8b96" opacity={mood === "shy" ? 0.8 : 0.5} filter="url(#rep-soft)" />
                <g filter="url(#rep-drop)">
                  <ellipse cx="98" cy="129" rx="21" ry="16" fill="url(#rep-cream)" />
                  <ellipse cx="122" cy="129" rx="21" ry="16" fill="url(#rep-cream)" />
                </g>
                {mood === "yay" && (
                  <>
                    <path d="M99 129 Q110 147 121 129 Z" fill="#8c2f2a" />
                    <ellipse cx="110" cy="139" rx="5.5" ry="3.5" fill="#f2918f" />
                  </>
                )}
                <path d="M104 130 h12 v8 a3 3 0 0 1 -3 3 h-6 a3 3 0 0 1 -3 -3 Z" fill="url(#rep-white)" stroke="#d6c8b6" strokeWidth="1" />
                <path d="M110 130.5 v10" stroke="#d6c8b6" strokeWidth="1.2" />
                {mood !== "yay" && (
                  <path d="M101 128.5 Q105.5 133.5 110 128.5 Q114.5 133.5 119 128.5" fill="none" stroke="#3b2218" strokeWidth="2.6" />
                )}
                <g filter="url(#rep-drop)"><ellipse cx="110" cy="115" rx="12" ry="8.5" fill="url(#rep-nose)" /></g>
                <ellipse cx="106" cy="112" rx="4" ry="2.2" fill="#fff" opacity="0.75" />
                {open ? (
                  <g className="rep-turn-eyes">
                    <g className="rep-blink">
                      {[86, 134].map((x) => (
                        <g key={x}>
                          <ellipse cx={x} cy="100" rx="13" ry="15" fill="url(#rep-eye)" />
                          <ellipse cx={x} cy="108" rx="7" ry="4" fill="#8a573f" opacity="0.5" />
                          <circle cx={x + 4.5} cy="94" r="5.2" fill="#fff" />
                          <circle cx={x - 4} cy="106" r="2.4" fill="#fff" opacity="0.9" />
                        </g>
                      ))}
                    </g>
                  </g>
                ) : (
                  <path d="M75 103 Q86 92 97 103 M123 103 Q134 92 145 103" fill="none" stroke="#2a1810" strokeWidth="4" />
                )}
              </g>

              {/* Santa hat with a fluffy brim and a shadow on the forehead */}
              <g className="rep-turn-hat">
                <path d="M50 79 Q110 47 170 79" fill="none" stroke="#3b1d10" strokeWidth="9" opacity="0.3" filter="url(#rep-soft)" />
                <g filter="url(#rep-drop)"><path d={HAT} fill="url(#rep-red)" /></g>
                <path d="M64 56 C68 34 88 17 114 13" fill="none" stroke="#fff" strokeWidth="5" opacity="0.3" filter="url(#rep-soft)" />
                <g filter="url(#rep-drop)">
                  <path d={BAND} fill="none" stroke="url(#rep-band)" strokeWidth="22" strokeDasharray="0 10" />
                  <path d={BAND} fill="none" stroke="url(#rep-band)" strokeWidth="19" />
                  <circle cx="201" cy="61" r="13" fill="url(#rep-white)" />
                </g>
              </g>

              {/* both paws over his eyes while the password is typed */}
              <g className="rep-cover" filter="url(#rep-drop)">
                {COVER.map(([d, x]) => (
                  <g key={x}>
                    <Sleeve d={d} />
                    <circle cx={x} cy="101" r="18" fill="url(#rep-fur)" />
                    <path d={`M${x - 7} 88 v5 M${x} 86 v5 M${x + 7} 88 v5`} stroke="#6b3d24" strokeWidth="1.8" opacity="0.5" />
                  </g>
                ))}
              </g>
            </g>
          </g>
        </g>
      </g>

      {/* a present on the ground beside him (it stays put when he jumps) */}
      <g filter="url(#rep-drop)">
        <path d="M18 210 L29 201 L61 201 L50 210 Z" fill="#ffe08a" />
        <path d="M50 210 L61 201 L61 227 L50 236 Z" fill="#c98d1d" />
        <rect x="18" y="210" width="32" height="26" fill="url(#rep-gold)" />
        <rect x="31" y="210" width="6" height="26" fill="#d4473c" />
        <path d="M31 210 L42 201 L48 201 L37 210 Z" fill="#e8665b" />
        <rect x="18" y="220" width="32" height="5" fill="#d4473c" />
        <path d="M50 220 L61 211 L61 216 L50 225 Z" fill="#a8302a" />
        <ellipse cx="34" cy="202" rx="7" ry="4.2" transform="rotate(-28 34 202)" fill="url(#rep-red)" />
        <ellipse cx="45" cy="202" rx="7" ry="4.2" transform="rotate(28 45 202)" fill="url(#rep-red)" />
        <circle cx="39.5" cy="204" r="3" fill="#b8352d" />
      </g>
    </svg>
  );
}

/* a string of lights along the top: four swoops, three bulbs on each, twinkling out of step */
const BULB_COLORS = ["#ff6b5e", "#ffd166", "#7bd389", "#fff4d6"];
const BULBS = [0, 1, 2, 3].flatMap((k) => [0.2, 0.5, 0.8].map((t, j) => ({
  x: (((k + t) * 150) / 6).toFixed(2),                      // % of the width
  y: Math.round((1 - t) ** 2 * 6 + 2 * t * (1 - t) * 40 + t * t * 6),
  c: BULB_COLORS[(k * 3 + j) % 4],
  d: (((k * 3 + j) * 0.37) % 2.4).toFixed(2),
})));

export function Lights() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-12">
      <svg className="absolute inset-0 w-full h-full" viewBox="0 0 600 48" preserveAspectRatio="none">
        <path d="M0 6 Q75 40 150 6 Q225 40 300 6 Q375 40 450 6 Q525 40 600 6" fill="none" stroke="#06231a"
          strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
      </svg>
      {BULBS.map((b, i) => (
        <span key={i} className="rep-bulb absolute -translate-x-1/2" style={{ left: `${b.x}%`, top: b.y - 1, animationDelay: `-${b.d}s` }}>
          <span className="block mx-auto w-1.5 h-1 rounded-[1px] bg-[#06231a]" />
          <span className="block w-2.5 h-3.5 rounded-full" style={{ background: b.c, boxShadow: `0 0 10px 2px ${b.c}88` }} />
        </span>
      ))}
    </div>
  );
}
