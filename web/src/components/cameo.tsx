"use client";

/* A cameo for the end of the class game: when the shelves are full a face pops onto the big screen with a comic
   speech bubble, and soft music plays. The photo, the words and the music switch are set once and kept on the server
   (api/main.py, "the cameo": data/cameo/, not in the code; signed-in users only), so every big screen has them. A song
   file, if the presenter picks one, stays in that browser (IndexedDB). With no song file the music box plays
   "Jingle Bells". */
import clsx from "clsx";
import { ImagePlus, Music, Play, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, getToken, put } from "@/lib/api";
import { jingleSeconds, playChime, playJingleBox } from "./musicbox";

const DB = "replenish-cameo", STORE = "files", SETTINGS = "replenish.cameo.song";

function open(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function idb<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await open();
  return new Promise((res, rej) => {
    const r = run(db.transaction(STORE, mode).objectStore(STORE));
    r.onsuccess = () => { res(r.result as T); db.close(); };
    r.onerror = () => { rej(r.error); db.close(); };
  });
}
const getFile = (k: string) => idb<Blob | undefined>("readonly", (s) => s.get(k));
const putFile = (k: string, b: Blob) => idb<IDBValidKey>("readwrite", (s) => s.put(b, k));
const delFile = (k: string) => idb<undefined>("readwrite", (s) => s.delete(k));

type Settings = { say: string; music: boolean; songName: string; songStart: number };
const DEFAULTS: Settings = { say: "Amazing!", music: true, songName: "", songStart: 0 };
type Server = { say: string; music: boolean; photo: number | null };

async function serverPhoto(): Promise<Blob | null> {
  const r = await fetch("/api/game/cameo/photo", { headers: { Authorization: `Bearer ${getToken() ?? ""}` } });
  return r.ok ? r.blob() : null;
}

/** The photo as a 360 px square JPEG (the middle of the picture), so it stays small */
async function square(file: File): Promise<Blob> {
  const img = await createImageBitmap(file);
  const side = Math.min(img.width, img.height), n = 360;
  const c = document.createElement("canvas");
  c.width = c.height = n;
  c.getContext("2d")!.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, n, n);
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("Could not read the photo."))), "image/jpeg", 0.88));
}

export type Cameo = Settings & { photo: string | null; song: string | null };

export function useCameo() {
  const [s, setS] = useState<Settings>(DEFAULTS);
  const [photo, setPhoto] = useState<string | null>(null);
  const [song, setSong] = useState<string | null>(null);
  const urls = useRef<string[]>([]);
  const url = (b: Blob) => { const u = URL.createObjectURL(b); urls.current.push(u); return u; };

  useEffect(() => {
    let dead = false;
    (async () => {
      let saved: Partial<Settings> = {};
      try { saved = JSON.parse(localStorage.getItem(SETTINGS) || "{}"); } catch { /* start fresh */ }
      const [srv, m] = await Promise.all([api<Server>("/game/cameo").catch(() => null), getFile("song").catch(() => undefined)]);
      const p = srv?.photo ? await serverPhoto().catch(() => null) : null;
      if (dead) return;
      setS({ ...DEFAULTS, songName: saved.songName ?? "", songStart: saved.songStart ?? 0, ...(srv ? { say: srv.say, music: srv.music } : {}) });
      if (p) setPhoto(url(p));
      if (m) setSong(url(m));
    })();
    const list = urls.current;
    return () => { dead = true; list.forEach((u) => URL.revokeObjectURL(u)); };
  }, []);

  // the words and the music switch go to the server; the song file's name and start stay here
  const save = (next: Partial<Settings>) => {
    setS((old) => {
      const v = { ...old, ...next };
      localStorage.setItem(SETTINGS, JSON.stringify({ songName: v.songName, songStart: v.songStart }));
      return v;
    });
    if (next.say !== undefined || next.music !== undefined) put("/game/cameo", { say: next.say, music: next.music }).catch(() => {});
  };
  return {
    cameo: { ...s, photo, song } as Cameo,
    save,
    async setPhotoFile(f: File) {
      const b = await square(f);
      const form = new FormData();
      form.append("file", b, "photo.jpg");
      await api("/game/cameo/photo", { method: "POST", body: form });
      setPhoto(url(b));
    },
    async clearPhoto() { await api("/game/cameo/photo", { method: "DELETE" }); setPhoto(null); },
    async setSongFile(f: File) { await putFile("song", f); setSong(url(f)); save({ songName: f.name }); },
    async clearSong() { await delFile("song"); setSong(null); save({ songName: "", songStart: 0 }); },
  };
}

export type Ending = { stop: () => void; playing: () => boolean };

/** The sound: a soft chime as the face pops in, then the song (or the music box), played to its end.
    stop() fades it out; playing() says whether it is still going. */
export function playEnding(ctx: AudioContext | null, c: Cameo): Ending {
  const timers: ReturnType<typeof setTimeout>[] = [];
  const stops: (() => void)[] = [];
  if (!c.music) return { stop: () => {}, playing: () => false };
  let until = Date.now() + 1400 + jingleSeconds() * 1000;   // the music box; a song file says when it ends
  let stopped = false;
  if (ctx) timers.push(setTimeout(() => stops.push(playChime(ctx)), 300));
  timers.push(setTimeout(() => {
    if (c.song) {
      const a = new Audio(c.song);
      a.volume = 0;
      until = Infinity;
      a.addEventListener("loadedmetadata", () => { a.currentTime = Math.min(c.songStart, Math.max(0, a.duration - 5)); }, { once: true });
      a.addEventListener("ended", () => { until = 0; }, { once: true });
      a.play().catch(() => { until = 0; });
      let v = 0;
      const up = setInterval(() => { v = Math.min(1, v + 0.05); a.volume = v; if (v >= 1) clearInterval(up); }, 50);
      const fade = () => {
        clearInterval(up);
        const down = setInterval(() => { a.volume = Math.max(0, a.volume - 0.05); if (a.volume <= 0) { clearInterval(down); a.pause(); } }, 50);
      };
      stops.push(fade);
    } else if (ctx) {
      stops.push(playJingleBox(ctx));
    }
  }, 1400));
  return {
    stop: () => { stopped = true; timers.forEach(clearTimeout); stops.forEach((s) => s()); },
    playing: () => !stopped && Date.now() < until,
  };
}

/** The face and the speech bubble: big in the middle, then off to the corner, bobbing to the beat */
export function CameoShow({ photo, words }: { photo: string | null; words: string }) {
  const bubble = (
    <span className="cameo-bubble">
      <span className="cameo-burst" />
      <span className="relative">{words.trim() || "Amazing!"}</span>
    </span>
  );
  if (!photo) return <div className="pointer-events-none absolute inset-0 z-[35] grid place-items-center"><div className="cameo-solo">{bubble}</div></div>;
  return (
    <div className="pointer-events-none absolute inset-0 z-[35]">
      <div className="cameo-move">
        <div className="cameo-bob">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={photo} alt="" className="cameo-face" draggable={false} />
          {[0, 1, 2].map((i) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={i} src="/xmas/star.webp" alt="" className={`cameo-star cameo-star-${i}`} draggable={false} />
          ))}
          {bubble}
        </div>
      </div>
    </div>
  );
}

/** The presenter's panel on the big screen: photo, words and song, kept only in this browser */
export function CameoPanel({ api, onTest, onClose }: { api: ReturnType<typeof useCameo>; onTest: () => void; onClose: () => void }) {
  const { cameo, save } = api;
  const pickPhoto = useRef<HTMLInputElement>(null);
  const pickSong = useRef<HTMLInputElement>(null);
  const [err, setErr] = useState("");
  const run = (p: Promise<unknown>) => { setErr(""); p.catch((e) => setErr((e as Error).message || "That did not work.")); };

  return (
    <div className="absolute top-16 right-4 z-50 w-[360px] rounded-[18px] bg-[#0c1d2a]/95 backdrop-blur ring-1 ring-inset ring-white/15 p-4 text-white shadow-[0_24px_60px_rgb(0_0_0/0.5)]">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-15 font-semibold">The cameo</p>
          <p className="text-12 text-white/60 text-pretty">Pops up when the shelves are full, on every big screen. Kept on this site for signed-in people only; a song file stays in this browser.</p>
        </div>
        <button onClick={onClose} aria-label="Close the cameo panel" className="size-7 shrink-0 grid place-items-center rounded-full hover:bg-white/10"><X className="size-4" /></button>
      </div>

      <div className="mt-4 flex items-center gap-3">
        <div className="size-16 shrink-0 rounded-full overflow-hidden ring-2 ring-white/70 bg-white/10 grid place-items-center">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {cameo.photo ? <img src={cameo.photo} alt="The cameo photo" className="size-full object-cover" /> : <ImagePlus className="size-6 text-white/50" />}
        </div>
        <div className="flex flex-wrap gap-2">
          <button className="finale-btn" onClick={() => pickPhoto.current?.click()}><ImagePlus className="size-3.5" />{cameo.photo ? "Change photo" : "Choose photo"}</button>
          {cameo.photo && <button className="finale-btn" onClick={() => run(api.clearPhoto())}><Trash2 className="size-3.5" />Remove</button>}
        </div>
        <input ref={pickPhoto} type="file" accept="image/*" className="hidden"
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) run(api.setPhotoFile(f)); }} />
      </div>

      <label className="mt-4 block text-12 text-white/70">In the speech bubble
        <input value={cameo.say} maxLength={40} onChange={(e) => save({ say: e.target.value })}
          className="mt-1 w-full h-9 rounded-[10px] bg-white/10 ring-1 ring-inset ring-white/15 px-3 text-14 text-white outline-none focus:ring-white/40" />
      </label>

      <div className="mt-4">
        <div className="flex items-center justify-between gap-3">
          <p className="text-12 text-white/70">Music at the end</p>
          <button role="switch" aria-checked={cameo.music} aria-label="Music at the end" onClick={() => save({ music: !cameo.music })}
            className={clsx("relative h-5 w-9 shrink-0 rounded-full transition-colors", cameo.music ? "bg-[#7fd1a8]" : "bg-white/20")}>
            <span className={clsx("absolute top-0.5 size-4 rounded-full bg-white shadow transition-[left]", cameo.music ? "left-[18px]" : "left-0.5")} />
          </button>
        </div>
        {cameo.music ? (<>
        <div className="mt-1 flex items-center gap-2">
          <Music className="size-4 shrink-0 text-white/60" />
          <span className={clsx("min-w-0 truncate text-14", !cameo.song && "text-white/60")}>{cameo.song ? cameo.songName || "Your song" : "Built-in: Jingle Bells on a music box"}</span>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button className="finale-btn" onClick={() => pickSong.current?.click()}><Music className="size-3.5" />{cameo.song ? "Change song" : "Choose a song file"}</button>
          {cameo.song && (
            <>
              <label className="inline-flex items-center gap-1.5 text-12 text-white/70">Start at
                <input type="number" min={0} max={600} value={cameo.songStart} onChange={(e) => save({ songStart: Math.max(0, Math.min(600, +e.target.value || 0)) })}
                  className="w-16 h-8 rounded-[8px] bg-white/10 ring-1 ring-inset ring-white/15 px-2 text-14 text-white tabular-nums outline-none" />s
              </label>
              <button className="finale-btn" onClick={() => run(api.clearSong())}><Trash2 className="size-3.5" />Remove</button>
            </>
          )}
        </div>
        </>) : <p className="mt-1 text-12 text-white/50">No sound: just the pictures.</p>}
        <input ref={pickSong} type="file" accept="audio/*" className="hidden"
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) run(api.setSongFile(f)); }} />
      </div>

      {err && <p className="mt-3 text-12 text-[#ffb4a8]">{err}</p>}
      <div className="mt-4 flex justify-end">
        <button className="finale-btn finale-btn-main" onClick={onTest}><Play className="size-3.5" />Try it</button>
      </div>
    </div>
  );
}
