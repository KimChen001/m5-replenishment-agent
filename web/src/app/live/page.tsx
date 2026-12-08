"use client";

/* The big screen for the class game: scan the QR code, then everyone taps on their phone and each tap is a box that
   flies onto the shelf. Full shelves: fireworks and Silent Night. Signed-in only (it opens and starts the game); the
   phones use /play, no sign-in. /live?code=XMAS26 opens it with a fixed code, so a QR code on a slide keeps working.
   The cameo (components/cameo.tsx): a face, a line and a song for the end, picked on this computer and kept here. */
import clsx from "clsx";
import { ArrowLeft, Download, Lock, Play, RotateCcw, Sparkles } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import useSWR from "swr";
import { CameoPanel, CameoShow, playEnding, useCameo, type Ending } from "@/components/cameo";
import { Fireworks, Qr, SHELF, Shelf, downloadQr, playUrl, useOrigin, PRODUCTS, type Game } from "@/components/live";
import { Rep } from "@/components/rep";
import { fetcher, post } from "@/lib/api";

const noop = () => () => {};
const useWanted = () => useSyncExternalStore(noop, () => new URLSearchParams(window.location.search).get("code"), () => null);
const SLOTS = SHELF.rows * SHELF.cols;
const MEDAL = ["1st", "2nd", "3rd"];
// how often to ask: fast while playing. Kept outside the component: SWR restarts its timer when this changes, and the
// countdown clock renders the page ten times a second
const every = (d?: Game) => (d?.state === "play" ? 400 : 1200);

export default function LivePage() {
  const origin = useOrigin();
  const wanted = useWanted();
  const fly = useRef<HTMLDivElement>(null);
  const prev = useRef<{ boxes: number; state: string } | null>(null);
  const audio = useRef<AudioContext | null>(null);
  const goIn = useRef<number | null>(null);        // seconds to go, as the last update said (the clock turns it into a time)
  const [goAt, setGoAt] = useState(0);
  const [now, setNow] = useState(0);
  const [boom, setBoom] = useState(0);
  const [err, setErr] = useState("");
  const cameoApi = useCameo();
  const cameo = cameoApi.cameo;
  const [panel, setPanel] = useState(false);
  const [show, setShow] = useState(0);              // goes up each time the cameo plays; 0 hides it
  const ending = useRef<Ending | null>(null);       // the end music, which plays to its end

  const { data, mutate } = useSWR<Game>("/game", fetcher, {
    refreshInterval: every,
    refreshWhenHidden: true,    // the presenter may be looking at their phone, or another window may cover this one
    onSuccess: (d) => {
      const p = prev.current;
      if (d.state === "play" && d.go_in != null) goIn.current = d.go_in;
      if (p && d.boxes > p.boxes) boxes(p.boxes, d.boxes, d.goal);
      // full shelves: celebrate once, even if this screen missed the round being played (it was in the background)
      if (p && p.state !== "done" && d.state === "done") {
        setBoom((b) => b + 1);
        celebrate();
      }
      prev.current = { boxes: d.boxes, state: d.state };
    },
  });

  // the big screen opens the game when it comes up (the finale may have opened it already: then it stays as it is)
  useEffect(() => {
    post<Game>("/game/open", { code: wanted }).then((g) => mutate(g, false)).catch((e) => setErr((e as Error).message));
  }, [wanted, mutate]);
  // leaving the page stops the music, and so does switching it off
  useEffect(() => () => ending.current?.stop(), []);
  useEffect(() => { if (!cameo.music) ending.current?.stop(); }, [cameo.music]);
  // a clock for the countdown
  useEffect(() => {
    const t = setInterval(() => {
      const at = Date.now();
      if (goIn.current != null) { setGoAt(at + goIn.current * 1000); goIn.current = null; }
      setNow(at);
    }, 100);
    return () => clearInterval(t);
  }, []);

  /** boxes fly up from the bottom of the screen (the phones) onto the shelf; at most 16 per update */
  function boxes(from: number, to: number, goal: number) {
    const box = fly.current;
    if (!box || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const n = Math.min(16, to - from);
    const filled = Math.max(1, Math.floor((Math.min(to, goal) / goal) * SLOTS));
    for (let k = 0; k < n; k++) {
      const slot = Math.min(SLOTS - 1, Math.max(0, filled - 1 - Math.floor(Math.random() * 3)));
      const el = document.querySelector<HTMLElement>(`[data-slot="${slot}"]`);
      if (!el) continue;
      const r = el.getBoundingClientRect(), W = window.innerWidth, H = window.innerHeight;
      const img = document.createElement("img");
      img.src = PRODUCTS[Math.floor(Math.random() * PRODUCTS.length)];
      img.alt = "";
      img.className = "live-fly";
      box.appendChild(img);
      const sx = W * (0.1 + Math.random() * 0.8), sy = H + 40, ex = r.left + r.width / 2 - 22, ey = r.top + r.height / 2 - 22;
      const mx = (sx + ex) / 2 + (Math.random() - 0.5) * 200, my = Math.min(sy, ey) - 60 - Math.random() * 120;
      const a = img.animate([
        { transform: `translate(${sx}px, ${sy}px) scale(0.7) rotate(-20deg)`, opacity: 0 },
        { transform: `translate(${mx}px, ${my}px) scale(1.1) rotate(8deg)`, opacity: 1, offset: 0.55 },
        { transform: `translate(${ex}px, ${ey}px) scale(0.5) rotate(0deg)`, opacity: 0.2 },
      ], { duration: 700 + Math.random() * 400, delay: k * 35, easing: "cubic-bezier(0.3, 0.6, 0.4, 1)", fill: "both" });
      a.onfinish = () => img.remove();
    }
  }

  async function act(path: string, body?: unknown) {
    setErr("");
    try {
      await mutate(await post<Game>(path, body), false);
    } catch (e) {
      setErr((e as Error).message);
    }
  }
  /** the browser lets sound play only after a click: make the audio on the click, play it when the shelves are full */
  function wake() {
    if (!audio.current) {
      try { audio.current = new AudioContext(); } catch { /* no audio */ }
    }
    audio.current?.resume().catch(() => {});
  }
  // the music is never cut off half-way: a new round or another try keeps it going to its end
  function celebrate() {
    wake();
    if (!ending.current?.playing()) ending.current = playEnding(audio.current, cameo);
    setShow((s) => s + 1);
  }
  function start() {
    wake();
    setShow(0);
    act("/game/start");
  }

  const url = playUrl(origin, data?.code);
  const state = data?.state ?? "off";
  const goal = data?.goal ?? 1;
  const got = data?.boxes ?? 0;
  const filled = Math.floor((got / goal) * SLOTS);
  const count = state === "play" && goAt > now ? Math.ceil((goAt - now) / 1000) : 0;
  const pct = Math.round((got / goal) * 100);
  const elves = (n = data?.players ?? 0) => `${n} ${n === 1 ? "elf" : "elves"}`;

  return (
    // any click on the big screen readies the sound, so the end music can play
    <div className="fixed inset-0 overflow-hidden text-white select-none" onPointerDown={wake}>
      <div className="absolute inset-0 finale-sky" />
      <div className="absolute inset-x-0 top-0 h-[60%] finale-aurora pointer-events-none" />
      <div className="absolute inset-0 live-snow pointer-events-none" />
      <div className="absolute inset-0 live-snow live-snow-2 pointer-events-none" />
      <div className={clsx("absolute inset-0 pointer-events-none transition-opacity duration-1000", state === "done" ? "opacity-100" : "opacity-0")}
        style={{ background: "radial-gradient(60% 50% at 60% 45%, rgb(255 215 140 / 0.16), transparent 70%)" }} />

      <div className="absolute top-4 right-4 z-40 flex items-center gap-2">
        <Link href="/" className="finale-btn"><ArrowLeft className="size-3.5" strokeWidth={2} />Back to the app</Link>
        {url && <button className="finale-btn" onClick={() => downloadQr(url, `restock-${data?.code}.png`)}><Download className="size-3.5" strokeWidth={2} />QR for slides</button>}
        <button className={clsx("finale-btn", panel && "!bg-white/25")} onClick={() => setPanel((o) => !o)} aria-expanded={panel}>
          <Sparkles className="size-3.5" strokeWidth={2} />Cameo
        </button>
        {state !== "off" && <button className="finale-btn" onClick={() => { setShow(0); act("/game/close"); }}><Lock className="size-3.5" strokeWidth={2} />Close</button>}
      </div>
      {panel && <CameoPanel api={cameoApi} onClose={() => setPanel(false)} onTest={() => { wake(); setPanel(false); celebrate(); }} />}

      <div className="relative h-full grid grid-cols-[minmax(260px,0.62fr)_minmax(0,1.6fr)] gap-[3.5vw] px-[3.5vw] pt-[7vh] pb-[3vh]">
        <aside className="flex flex-col min-h-0">
          <p className="finale-sub text-white/70">Everyone, one game</p>
          <h1 className="finale-serif finale-title mt-1"><span className="finale-ice">Restock the shelves</span></h1>
          <p className="mt-2 max-w-[30ch] text-white/75 text-[clamp(14px,1.1vw,17px)] text-pretty">
            Scan, then tap as fast as you can. Every tap sends a box to the store.
          </p>
          <div className="relative mt-[2.5vh] w-[min(20vw,34vh)] aspect-square">
            {url && <Qr url={url} className="size-full" dim={state === "off"} />}
            {state === "off" && (
              <button onClick={() => act("/game/open", { code: wanted ?? data?.code })}
                className="absolute inset-0 m-auto h-10 w-fit px-5 rounded-full bg-accent text-white text-14 font-medium inline-flex items-center gap-2">
                <Play className="size-4" strokeWidth={2} />Open the game
              </button>
            )}
          </div>
          {data?.code && (
            <p className="mt-3 text-[clamp(13px,1vw,16px)] text-white/85 tabular-nums">
              {origin.replace(/^https?:\/\//, "")}/play · code <b className="font-semibold tracking-[0.12em]">{data.code}</b>
            </p>
          )}
          <p className="mt-1 text-[clamp(18px,1.6vw,24px)] font-semibold tabular-nums">{data?.players ?? 0} <span className="text-white/60 font-normal text-[0.7em]">{data?.players === 1 ? "elf joined" : "elves joined"}</span></p>
          {state === "lobby" && data?.names && data.names.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5 max-h-[16vh] overflow-hidden">
              {data.names.slice(-12).map((n) => <span key={n} className="live-card h-7 px-2.5 rounded-full bg-white/10 ring-1 ring-inset ring-white/15 text-12 text-white/85 inline-flex items-center">{n}</span>)}
            </div>
          )}
          {err && <p className="mt-2 text-14 text-[#ffb4a8]">{err}</p>}
          {/* the cameo takes Rep's corner: he steps aside as it flies in */}
          <div className={clsx("mt-auto -ml-4", show > 0 && cameo.photo ? "opacity-0 [transition:opacity_0.6s_3.6s]" : "transition-opacity duration-300")}>
            <Rep mood={state === "done" ? "yay" : "idle"} look={null} shake={0} cheer={Math.floor(pct / 10)} size={120} />
          </div>
        </aside>

        <main className="relative min-h-0 flex flex-col justify-center gap-[2.2vh]">
          {state === "done" && (
            <p className="absolute inset-x-0 -top-[3vh] z-30 text-center finale-line finale-serif text-[clamp(26px,2.8vw,40px)] leading-tight pointer-events-none">
              <span className="finale-ice finale-ice-gold">Fully stocked{data?.took_s ? ` in ${data.took_s} seconds` : ""}!</span>
            </p>
          )}
          <Shelf filled={filled} className="w-full max-w-[min(100%,120vh)] mx-auto" />
          <div className="w-full max-w-[min(100%,120vh)] mx-auto">
            <div className="flex items-baseline justify-between gap-4 text-[clamp(14px,1.2vw,18px)]">
              <span className="font-semibold tabular-nums">{got.toLocaleString()} <span className="text-white/60 font-normal">of {goal.toLocaleString()} boxes</span></span>
              {data?.top && data.top.length > 0 && (
                <span className="text-white/75 text-[0.85em] truncate">Fastest elves: {data.top.map((t, i) => `${MEDAL[i]} ${t.name} (${t.boxes})`).join(" · ")}</span>
              )}
            </div>
            <div className="mt-2 h-3.5 rounded-full bg-white/10 ring-1 ring-inset ring-white/15 overflow-hidden">
              <div className="live-bar h-full rounded-full" style={{ width: `${Math.min(100, pct)}%` }} />
            </div>
          </div>
          {state === "done" && (
            <p className="finale-line finale-serif text-center text-[clamp(17px,1.5vw,22px)]" style={{ animationDelay: "0.6s" }}>
              Thank you, {elves()}. Merry Christmas from the stockroom.
            </p>
          )}
          <div className="h-12 flex justify-center">
            {(state === "lobby" || state === "done") && (
              <button onClick={start} className="relative z-40 finale-btn finale-btn-main !h-12 !px-7 !text-16">
                {state === "done" ? <><RotateCcw className="size-4" strokeWidth={2} />Play again</> : <><Play className="size-4" strokeWidth={2} />Start with {elves()}</>}
              </button>
            )}
          </div>
        </main>
      </div>

      <div ref={fly} className="absolute inset-0 pointer-events-none z-10" />
      {count > 0 && (
        <div key={count} className="absolute inset-0 z-30 grid place-items-center pointer-events-none">
          <span className="live-count finale-serif">{count}</span>
        </div>
      )}
      {state === "play" && count === 0 && got === 0 && (
        <div className="absolute inset-0 z-30 grid place-items-center pointer-events-none"><span className="live-count finale-serif">Tap!</span></div>
      )}
      {state === "done" && <div className="absolute inset-0 z-30 pointer-events-none"><Fireworks run={boom} /></div>}
      {show > 0 && <CameoShow key={show} photo={cameo.photo} words={cameo.say} />}
    </div>
  );
}
