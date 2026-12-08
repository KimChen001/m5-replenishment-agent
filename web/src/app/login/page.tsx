"use client";

import { ArrowRight } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import useSWR from "swr";
import { LoginScene, type SceneEvent } from "@/components/holiday";
import { Lights, Rep, type RepMood } from "@/components/rep";
import { Button, Mark } from "@/components/ui";
import { fetcher, post, setToken, switchTo, type DemoAccount } from "@/lib/api";

const STEPS = [
  "Reads this week’s stock count from your Excel",
  "Forecasts demand with XGBoost, the team’s model",
  "Plans store moves first, then supplier orders",
  "Writes the emails and checks every number",
  "Waits for your approval before anything goes out",
];
// what Rep says when clicked, in turn
const LINES = [
  "Happy holidays from the stockroom!",
  "Tip: moving stock between stores can beat a new order.",
  "I never send anything without your OK.",
  "Every number in my emails is checked against the plan.",
];
// what Rep says about the scene on the left
const SCENE: Record<SceneEvent, string> = {
  truck: "That truck is full of restocks for the stores.",
  house: "The store’s lights are on. Shelves full for the holidays!",
  sleigh: "Santa’s sleigh! The fastest restock there is.",
  delivered: "Restocked by sleigh, down the chimney. Ho ho ho!",
};
const field = "mt-2 w-full h-10 rounded-ctl bg-surface px-3 text-14 outline-none ring-1 ring-inset ring-line-strong hover:ring-ink-4 focus:ring-ink transition-shadow";

// a moment for Rep's jump before the page changes (none with reduced motion)
const pause = (ms: number) =>
  new Promise((r) => setTimeout(r, window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : ms));
// where the typed username ends, so Rep reads along
function caret(el: HTMLInputElement) {
  const r = el.getBoundingClientRect();
  return { x: r.left + Math.min(r.width - 12, 12 + el.value.length * 7.3), y: r.top + r.height / 2 };
}

export default function Login() {
  const router = useRouter();
  const [u, setU] = useState("");
  const [p, setP] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const { data: demo } = useSWR<DemoAccount[]>("/demo/accounts", fetcher);
  const [focus, setFocus] = useState<"u" | "p" | null>(null);
  const [look, setLook] = useState<{ x: number; y: number } | null>(null);
  const [fails, setFails] = useState(0);     // failed sign-ins: Rep shakes his head at each
  const [sorry, setSorry] = useState(false); // the last try failed and nothing was typed since
  const [done, setDone] = useState(false);
  const [line, setLine] = useState(-1);
  const [scene, setScene] = useState<SceneEvent | null>(null);

  function fail(x: unknown) {
    setErr((x as Error).message);
    setFails((n) => n + 1);
    setSorry(true);
    setDone(false);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr("");
    setSorry(false);
    try {
      const r = await post<{ token: string }>("/login", { username: u, password: p });
      setToken(r.token);
      setDone(true);
      await pause(650);
      router.replace("/");
    } catch (x) {
      fail(x);
    } finally {
      setBusy(false);
    }
  }

  async function demoAs(username: string) {
    setErr("");
    setSorry(false);
    setDone(true);
    await pause(450);
    switchTo(username).catch(fail);
  }

  const mood: RepMood = done ? "yay" : busy ? "think" : focus === "p" ? "shy" : focus === "u" ? "watch" : "idle";
  const who = u.split("@")[0].trim().slice(0, 16);
  const say = done ? "Let’s go!"
    : busy ? "Checking…"
    : sorry ? "Hmm, that didn’t work. Try again?"
    : focus === "p" ? "I’m not looking!"
    : focus === "u" ? (who ? `Hi, ${who}!` : "Who’s signing in today?")
    : scene ? SCENE[scene]
    : line >= 0 ? LINES[line % LINES.length]
    : "Hi, I’m Rep. Ready to restock for the holidays?";

  return (
    <div className="min-h-dvh grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] bg-page">
      <div className="holiday-panel relative overflow-hidden hidden lg:flex flex-col p-12 text-white">
        {/* a 3D store and truck in the snow; click the truck, the store or the sky (components/holiday.tsx) */}
        <LoginScene onScene={setScene} />
        <Lights />
        <div className="relative flex items-center gap-3"><Mark size={32} className="ring-1 ring-white/25" /><span className="text-16 font-semibold">Replenish</span></div>
        <div className="relative mt-14 [@media(max-height:820px)]:mt-8 max-w-[520px] pointer-events-none">
          <p className="text-14 text-white/65">Replenishment agent</p>
          <h1 className="mt-2 text-40 font-semibold tracking-[-0.025em] text-balance">
            The routine runs itself. <span className="text-white/60">You decide the exceptions.</span>
          </h1>
          <ol className="mt-8 border-t border-white/15 [@media(max-height:780px)]:hidden">
            {STEPS.map((s, i) => (
              <li key={s} className="flex items-center gap-3 h-11 border-b border-white/15 text-14 text-white/85">
                <span className="w-4 text-12 font-semibold text-white/55 tabular-nums">{i + 1}</span>{s}
              </li>
            ))}
          </ol>
        </div>
        <div className="absolute left-12 bottom-3 rounded-full bg-white/70 px-2.5 py-0.5 text-12 font-medium text-[#1f4434] pointer-events-none">15.071 Project 2 · M5 Walmart data · XGBoost forecast</div>
      </div>
      <div className="flex items-center justify-center p-8 max-md:p-6">
        <form onSubmit={submit} className="w-full max-w-[360px]">
          <div className="lg:hidden flex items-center gap-3 mb-8"><Mark size={28} /><span className="text-16 font-semibold">Replenish</span></div>
          <div className="flex items-center gap-4 mb-6">
            <Rep mood={mood} look={look} shake={fails} onPoke={() => { setSorry(false); setScene(null); setLine((i) => i + 1); }} size={140} />
            <p key={say} aria-hidden="true"
              className="relative animate-fade-in rounded-2xl bg-surface px-3.5 py-2.5 text-14 text-ink-2 ring-1 ring-inset ring-line shadow-ctl">
              <span className="absolute -left-[5px] top-1/2 -translate-y-1/2 size-2.5 rotate-45 bg-surface border-l border-b border-line" />
              {say}
            </p>
          </div>
          <h2 className="text-28 font-semibold tracking-[-0.022em]">Sign in</h2>
          <p className="mt-1 mb-8 text-14 text-ink-3">Use your email or username.</p>
          <label htmlFor="u" className="block text-12 font-medium text-ink-2">Email or username</label>
          <input id="u" value={u} autoComplete="username" className={field}
            onChange={(e) => { setU(e.target.value); setSorry(false); setLook(caret(e.target)); }}
            onFocus={(e) => { setFocus("u"); setScene(null); setLook(caret(e.target)); }}
            onBlur={() => { setFocus(null); setLook(null); }} />
          <label htmlFor="p" className="block mt-4 text-12 font-medium text-ink-2">Password</label>
          <input id="p" type="password" value={p} autoComplete="current-password" className={field}
            onChange={(e) => { setP(e.target.value); setSorry(false); }}
            onFocus={() => setFocus("p")} onBlur={() => setFocus(null)} />
          {err && <p className="text-14 text-risk-ink mt-3">{err}</p>}
          <Button variant="primary" size="lg" className="w-full mt-6 h-10" loading={busy} type="submit">Sign in</Button>
          {!!demo?.length && (
            <div className="mt-10 pt-6 border-t border-line">
              <div className="text-12 font-medium text-ink-3 mb-3">Demo: sign in as</div>
              <div className="flex flex-col gap-2">
                {demo.map((a) => {
                  const [name, role] = a.display_name.replace(")", "").split(" (");
                  return (
                    <button key={a.username} type="button" onClick={() => demoAs(a.username)}
                      className="flex items-center gap-3 h-11 px-3 rounded-ctl bg-surface ring-1 ring-inset ring-line hover:bg-subtle hover:ring-line-strong text-left group">
                      <span className="size-7 rounded-full bg-avatar grid place-items-center text-12 font-semibold">{name.slice(0, 1)}</span>
                      <span className="text-14 font-medium">{name}</span>
                      <span className="text-12 text-ink-3">{role ? role.charAt(0).toUpperCase() + role.slice(1) : ""}</span>
                      <ArrowRight className="ml-auto size-4 text-ink-4" aria-hidden="true" />
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </form>
      </div>
    </div>
  );
}
