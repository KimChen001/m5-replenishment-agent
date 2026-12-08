"use client";

/* The class game: everyone restocks the shelves from their phone. Shared by the big screen (/live), the phones (/play)
   and the end of the finale (the invitation with the QR code). The API keeps only numbers (api/main.py, "the class game"). */
import clsx from "clsx";
import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import useSWR from "swr";
import { renderSVG } from "uqr";
import { fetcher, post } from "@/lib/api";

export type Game = {
  state: "off" | "lobby" | "play" | "done" | "unknown";
  goal: number; boxes: number; players: number; go_in: number | null; took_s: number | null;
  top: { name: string; boxes: number }[];
  code?: string | null; names?: string[];
  me?: { name: string; boxes: number; rank: number };
};

const ICON = (n: string) => `/xmas/${n}.webp`;
export const PRODUCTS = ["gift", "ornament", "candycane", "gingerbread", "star", "bell", "snowflake", "tree", "globe", "sack"].map(ICON);

const noop = () => () => {};
export const useOrigin = () => useSyncExternalStore(noop, () => window.location.origin, () => "");
export const playUrl = (origin: string, code?: string | null) => (code && origin ? `${origin}/play?c=${code}` : "");
export const qrSvg = (text: string, pixelSize?: number) =>
  renderSVG(text, { border: 1, ecc: "M", blackColor: "#0b2a1f", whiteColor: "#ffffff", ...(pixelSize ? { pixelSize } : {}) });

export function Qr({ url, className, dim }: { url: string; className?: string; dim?: boolean }) {
  const svg = useMemo(() => (url ? qrSvg(url) : ""), [url]);
  return (
    <div className={clsx("rounded-[18px] bg-white p-[6%] shadow-[0_20px_60px_rgb(0_0_0/0.45)]", className)}>
      {svg && <div className={clsx("size-full [&>svg]:size-full", dim && "opacity-15 blur-[2px]")} dangerouslySetInnerHTML={{ __html: svg }} />}
    </div>
  );
}

/** The QR code as a PNG, for a slide */
export async function downloadQr(url: string, name: string) {
  const img = new Image();
  img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(qrSvg(url, 24));
  await img.decode();
  const c = document.createElement("canvas");
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  c.getContext("2d")?.drawImage(img, 0, 0);
  const a = document.createElement("a");
  a.href = c.toDataURL("image/png");
  a.download = name;
  a.click();
}

/** fetch for the phones' endpoints: no sign-in, no redirect to the sign-in page */
export async function gameCall<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(`/api${path}`, body === undefined ? { cache: "no-store" } : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((d as { detail?: string }).detail ?? `Something went wrong (${r.status}).`);
  return d as T;
}

/** A present (CSS): drops in, and its lid flies off when open */
export function Gift({ open, busy, className }: { open: boolean; busy?: boolean; className?: string }) {
  return (
    <span aria-hidden className={clsx("live-gift", open && "is-open", busy && !open && "is-shaking", className)}>
      <span className="live-gift-box" />
      <span className="live-gift-lid" />
      <span className="live-gift-bow l" />
      <span className="live-gift-bow r" />
      <span className="live-gift-star">✦</span>
    </span>
  );
}

/** The store shelf: rows x cols facings that fill in order as the boxes come in; empty ones show a sold-out tag */
export const SHELF = { rows: 4, cols: 10 };
export function Shelf({ filled, className }: { filled: number; className?: string }) {
  const { rows, cols } = SHELF;
  return (
    <div className={clsx("live-shelf rounded-[18px] p-[1.4%] pt-[4.2%]", className)}>
      <div className="live-shelf-sign">Aisle 12 · Holiday treats</div>
      {Array.from({ length: rows }, (_, r) => {
        const rowFull = filled >= (r + 1) * cols;
        return (
          <div key={r} className="relative">
            <div className="grid gap-[1.2%] px-[1%]" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
              {Array.from({ length: cols }, (_, c) => {
                const i = r * cols + c, on = i < filled;
                return (
                  <div key={c} data-slot={i} className={clsx("live-slot relative aspect-square grid place-items-center", on && "is-on")}>
                    {on ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={PRODUCTS[(i * 7 + r) % PRODUCTS.length]} alt="" draggable={false} className="live-product w-[86%] h-[86%] object-contain" />
                    ) : <span className="live-empty" />}
                  </div>
                );
              })}
            </div>
            <div className={clsx("live-board", rowFull && "is-full")}>
              <span>{rowFull ? "In stock" : "Sold out"}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** Fireworks over the whole screen for a few seconds (nothing with reduced motion) */
export function Fireworks({ run }: { run: number }) {
  const cv = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = cv.current, ctx = c?.getContext("2d");
    if (!run || !c || !ctx || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const dpr = Math.min(2, devicePixelRatio || 1), W = c.clientWidth, H = c.clientHeight;
    c.width = W * dpr; c.height = H * dpr;
    const COLORS = ["#ffd774", "#ff8a7a", "#9be3c0", "#ffffff", "#b8a4ff", "#7fd4ff"];
    type P = { x: number; y: number; vx: number; vy: number; life: number; c: string; s: number };
    const ps: P[] = [];
    const burst = (x: number, y: number) => {
      const col = COLORS[Math.floor(Math.random() * COLORS.length)], n = 70;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2, v = 2.2 + Math.random() * 3.2;
        ps.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 1, c: Math.random() < 0.2 ? "#ffffff" : col, s: 1.4 + Math.random() * 1.8 });
      }
    };
    let raf = 0, last = performance.now(), next = 0;
    const t0 = last;
    const step = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (now - t0 < 7000 && now > next) {
        burst(W * (0.15 + Math.random() * 0.7), H * (0.12 + Math.random() * 0.35));
        next = now + 260 + Math.random() * 420;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalCompositeOperation = "destination-out";
      ctx.fillStyle = "rgba(0,0,0,0.22)";
      ctx.fillRect(0, 0, W, H);
      ctx.globalCompositeOperation = "lighter";
      for (let i = ps.length - 1; i >= 0; i--) {
        const p = ps[i];
        p.vy += 2.4 * dt; p.vx *= 0.985; p.vy *= 0.985;
        p.x += p.vx; p.y += p.vy; p.life -= dt * 0.55;
        if (p.life <= 0) { ps.splice(i, 1); continue; }
        ctx.globalAlpha = p.life;
        ctx.fillStyle = p.c;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.s, 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalAlpha = 1;
      if (now - t0 < 7000 || ps.length) raf = requestAnimationFrame(step);
      else ctx.clearRect(0, 0, W, H);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [run]);
  return <canvas ref={cv} aria-hidden className="absolute inset-0 w-full h-full pointer-events-none" />;
}

/** The end of the finale: the shelves are empty again, scan and restock them together (opens the game for phones) */
export function GameInvite({ className }: { className?: string }) {
  const origin = useOrigin();
  const [opened, setOpened] = useState(false);
  useEffect(() => { post("/game/open", {}).then(() => setOpened(true)).catch(() => {}); }, []);
  const { data } = useSWR<Game>(opened ? "/game" : null, fetcher, { refreshInterval: 1500 });
  const url = playUrl(origin, data?.code);
  return (
    <div className={clsx("w-[clamp(210px,17vw,270px)] rounded-[22px] bg-white/[0.1] ring-1 ring-inset ring-white/25 backdrop-blur-md p-4 text-center", className)}>
      <p className="finale-serif text-[clamp(17px,1.4vw,22px)] leading-snug text-white">One more thing: the shelves are empty again.</p>
      <p className="mt-1 text-12 text-white/70">Scan to restock them together.</p>
      <div className="mt-3 aspect-square">{url && <Qr url={url} className="size-full" />}</div>
      <p className="mt-2 text-12 text-white/70 tabular-nums">{data ? `${data.players} ${data.players === 1 ? "elf" : "elves"} joined` : " "}</p>
      <Link href="/live" className="finale-btn finale-btn-main mt-2 pointer-events-auto">Start the game<ArrowRight className="size-3.5" strokeWidth={2} /></Link>
    </div>
  );
}
