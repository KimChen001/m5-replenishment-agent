"use client";

import { ArrowRight } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import useSWR from "swr";
import { Button, Mark } from "@/components/ui";
import { fetcher, post, setToken, switchTo, type DemoAccount } from "@/lib/api";

const STEPS = [
  "Reads this week’s stock count from your Excel",
  "Forecasts demand with XGBoost M3, the team’s model",
  "Plans store moves first, then supplier orders",
  "Writes the emails and checks every number",
  "Waits for your approval before anything goes out",
];
const field = "mt-2 w-full h-10 rounded-ctl bg-surface px-3 text-14 outline-none ring-1 ring-inset ring-line-strong hover:ring-ink-4 focus:ring-ink transition-shadow";

export default function Login() {
  const router = useRouter();
  const [u, setU] = useState("");
  const [p, setP] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const { data: demo } = useSWR<DemoAccount[]>("/demo/accounts", fetcher);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      const r = await post<{ token: string }>("/login", { username: u, password: p });
      setToken(r.token);
      router.replace("/");
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-dvh grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] bg-page">
      <div className="hidden lg:flex flex-col justify-between bg-rail border-r border-line p-12">
        <div className="flex items-center gap-3"><Mark size={32} /><span className="text-16 font-semibold">Replenish</span></div>
        <div className="max-w-[520px]">
          <p className="text-14 text-ink-3">Replenishment agent</p>
          <h1 className="mt-2 text-40 font-semibold tracking-[-0.025em] text-balance">
            The routine runs itself. <span className="text-ink-3">You decide the exceptions.</span>
          </h1>
          <ol className="mt-8 border-t border-line">
            {STEPS.map((s, i) => (
              <li key={s} className="flex items-center gap-3 h-11 border-b border-line text-14 text-ink-2">
                <span className="w-4 text-12 font-semibold text-ink-3 tabular-nums">{i + 1}</span>{s}
              </li>
            ))}
          </ol>
        </div>
        <div className="text-12 text-ink-3">15.071 Project 2 · M5 Walmart data · XGBoost forecast</div>
      </div>
      <div className="flex items-center justify-center p-8 max-md:p-6">
        <form onSubmit={submit} className="w-full max-w-[360px]">
          <div className="lg:hidden flex items-center gap-3 mb-10"><Mark size={28} /><span className="text-16 font-semibold">Replenish</span></div>
          <h2 className="text-28 font-semibold tracking-[-0.022em]">Sign in</h2>
          <p className="mt-1 mb-8 text-14 text-ink-3">Use your email or username.</p>
          <label htmlFor="u" className="block text-12 font-medium text-ink-2">Email or username</label>
          <input id="u" value={u} onChange={(e) => setU(e.target.value)} autoComplete="username" className={field} />
          <label htmlFor="p" className="block mt-4 text-12 font-medium text-ink-2">Password</label>
          <input id="p" type="password" value={p} onChange={(e) => setP(e.target.value)} autoComplete="current-password" className={field} />
          {err && <p className="text-14 text-risk-ink mt-3">{err}</p>}
          <Button variant="primary" size="lg" className="w-full mt-6 h-10" loading={busy} type="submit">Sign in</Button>
          {!!demo?.length && (
            <div className="mt-10 pt-6 border-t border-line">
              <div className="text-12 font-medium text-ink-3 mb-3">Demo: sign in as</div>
              <div className="flex flex-col gap-2">
                {demo.map((a) => {
                  const [name, role] = a.display_name.replace(")", "").split(" (");
                  return (
                    <button key={a.username} type="button" onClick={() => switchTo(a.username).catch((x) => setErr((x as Error).message))}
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
