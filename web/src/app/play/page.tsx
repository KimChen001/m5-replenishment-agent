"use client";

/* The phone for the class game: no sign-in, the code comes from the QR link (/play?c=CODE). Join, wait for the big
   screen to start, then tap: every tap is a box for the shelves. Taps go to the server once a second. The phone keeps
   only a random id (so it can find its own boxes); the name is made up by the server, like "Frosty Penguin". */
import clsx from "clsx";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { PRODUCTS, gameCall, type Game } from "@/components/live";

const noop = () => () => {};
const useCode = () => useSyncExternalStore(noop, () => new URLSearchParams(window.location.search).get("c") ?? "", () => "");
const DEVICE_KEY = "replenish.game.device";
function deviceId() {
  let d = localStorage.getItem(DEVICE_KEY);
  if (!d) {
    d = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");
    localStorage.setItem(DEVICE_KEY, d);
  }
  return d;
}
const CONFETTI = ["#ffd774", "#ff8a7a", "#9be3c0", "#ffffff", "#b8a4ff"];

export default function PlayPage() {
  const code = useCode();
  const [g, setG] = useState<Game | null>(null);
  const [err, setErr] = useState("");
  const [count, setCount] = useState(0);         // my taps this round, counted here at once
  const [goAt, setGoAt] = useState(0);
  const [now, setNow] = useState(0);
  const pending = useRef(0);                     // taps not sent yet
  const last = useRef("");                       // the state at the last update: a new round starts my count at 0
  const ups = useRef<HTMLDivElement>(null);

  // join, then follow the game once a second; the taps go with it
  useEffect(() => {
    if (!code) return;
    let dead = false;
    const d = deviceId();
    const apply = (x: Game) => {
      if (dead) return;
      if (x.state === "play" && last.current !== "play") setCount(0);
      last.current = x.state;
      if (x.state === "play" && x.go_in != null) setGoAt(Date.now() + x.go_in * 1000);
      setG(x);
      setErr("");
    };
    const tick = async () => {
      const n = pending.current;
      pending.current = 0;
      try {
        let x = n > 0 ? await gameCall<Game>("/game/tap", { code, device: d, n })
          : await gameCall<Game>(`/game/public?c=${encodeURIComponent(code)}&d=${d}`);
        if ((x.state === "lobby" || x.state === "play" || x.state === "done") && !x.me) x = await gameCall<Game>("/game/join", { code, device: d });
        apply(x);
      } catch (e) {
        pending.current += n;
        if (!dead) setErr((e as Error).message);
      }
    };
    tick();
    const t = setInterval(tick, 1000);
    const c = setInterval(() => setNow(Date.now()), 100);
    return () => { dead = true; clearInterval(t); clearInterval(c); };
  }, [code]);

  const state = g?.state ?? "joining";
  const countdown = state === "play" && goAt > now ? Math.ceil((goAt - now) / 1000) : 0;
  const playing = state === "play" && countdown === 0;
  const pct = g ? Math.min(100, Math.round((g.boxes / g.goal) * 100)) : 0;

  function tap() {
    if (!playing) return;
    pending.current += 1;
    setCount((c) => c + 1);
    navigator.vibrate?.(8);
    const box = ups.current;
    if (box && box.childElementCount < 18 && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const img = document.createElement("img");
      img.src = PRODUCTS[Math.floor(Math.random() * PRODUCTS.length)];
      img.alt = "";
      img.className = "live-up";
      img.style.left = `calc(50% - 19px + ${(Math.random() - 0.5) * 80}px)`;
      img.style.top = "30%";
      img.style.setProperty("--dx", `${(Math.random() - 0.5) * 160}px`);
      img.style.setProperty("--rot", `${(Math.random() - 0.5) * 60}deg`);
      img.onanimationend = () => img.remove();
      box.appendChild(img);
    }
  }

  return (
    <div className="fixed inset-0 overflow-hidden text-white select-none" onContextMenu={(e) => e.preventDefault()}>
      <div className="absolute inset-0 finale-sky" />
      <div className="absolute inset-x-0 top-0 h-[45%] finale-aurora pointer-events-none" />
      <div className="absolute inset-0 live-snow pointer-events-none" />

      <main className="relative h-full max-w-[480px] mx-auto px-5 pt-[max(20px,4vh)] pb-6 flex flex-col">
        <p className="finale-sub text-white/70 text-[15px]">Restock the shelves</p>
        <h1 className="finale-serif text-[28px] leading-tight">
          {g?.me ? <>You are <span className="finale-ice finale-ice-gold">{g.me.name}</span></> : <span className="finale-ice">Hello, elf!</span>}
        </h1>

        {g && (g.state === "play" || g.state === "done") && (
          <div className="mt-4">
            <div className="flex justify-between text-12 text-white/70 tabular-nums">
              <span>The store: {g.boxes.toLocaleString()} of {g.goal.toLocaleString()} boxes</span><span>{g.players} {g.players === 1 ? "elf" : "elves"}</span>
            </div>
            <div className="mt-1.5 h-2.5 rounded-full bg-white/10 overflow-hidden"><div className="live-bar h-full rounded-full" style={{ width: `${pct}%` }} /></div>
          </div>
        )}

        {g?.state === "lobby" && <p className="mt-4 text-14 text-white/70 tabular-nums">{g.players} {g.players === 1 ? "elf has" : "elves have"} joined</p>}
        <div className="relative flex-1 grid place-items-center">
          {!code || state === "unknown" ? (
            <Note>This link has no game behind it. Scan the code on the big screen again.</Note>
          ) : state === "off" ? (
            <Note>The game isn&apos;t open right now. Thanks for playing!</Note>
          ) : state === "joining" ? (
            <Note>Joining…</Note>
          ) : state === "done" ? (
            <div className="text-center">
              <Confetti />
              <p className="finale-serif text-[40px] leading-tight"><span className="finale-ice finale-ice-gold">Fully stocked!</span></p>
              <p className="mt-3 text-[18px] text-white/90">You sent <b className="tabular-nums">{g?.me?.boxes ?? count}</b> boxes.</p>
              {g?.me && <p className="mt-1 text-[15px] text-white/70">Number {g.me.rank} of {g.players} {g.players === 1 ? "elf" : "elves"}{g.took_s ? `, all done in ${g.took_s} seconds` : ""}.</p>}
              <p className="mt-6 text-14 text-white/60">Merry Christmas! Look at the big screen.</p>
            </div>
          ) : (
            <div className="relative grid place-items-center">
              <button type="button" onPointerDown={tap} disabled={!playing} aria-label="Send a box"
                className={clsx("live-tap relative size-[min(70vw,42vh)] rounded-full grid place-items-center", !playing && "opacity-60")}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/xmas/gift.webp" alt="" draggable={false} className="w-[44%] pointer-events-none drop-shadow-[0_6px_8px_rgb(0_0_0/0.3)]" />
                <span className="absolute bottom-[15%] text-[22px] font-bold tracking-[0.12em] text-white drop-shadow">
                  {countdown ? countdown : playing ? "TAP!" : "WAIT"}
                </span>
              </button>
              <div ref={ups} className="absolute inset-0 pointer-events-none overflow-visible" />
              <p className="mt-8 text-center text-[17px] text-white/85">
                {state === "lobby" ? "Get ready: the big screen starts the game." : countdown ? "Get ready…" : <>Your boxes: <b className="tabular-nums text-[22px]">{count}</b></>}
              </p>
            </div>
          )}
        </div>
        {err && state !== "unknown" && <p role="alert" className="text-center text-12 text-[#ffc2b8]">{err}</p>}
        <p className="mt-2 text-center text-12 text-white/40">No sign-in, no name: just taps. Nothing is kept after the game.</p>
      </main>
    </div>
  );
}

function Note({ children }: { children: React.ReactNode }) {
  return <p className="rounded-[18px] bg-white/10 ring-1 ring-inset ring-white/15 p-5 text-16 text-white/90 text-pretty text-center">{children}</p>;
}

function Confetti() {
  return (
    <div aria-hidden className="fixed inset-0 pointer-events-none overflow-hidden">
      {Array.from({ length: 36 }, (_, i) => (
        <span key={i} className="live-confetti" style={{
          left: `${(i * 37) % 100}%`, background: CONFETTI[i % CONFETTI.length],
          animationDuration: `${2.6 + ((i * 13) % 20) / 10}s`, animationDelay: `${((i * 7) % 15) / 10}s`,
          "--dx": `${((i * 29) % 80) - 40}px`,
        } as React.CSSProperties} />
      ))}
    </div>
  );
}
