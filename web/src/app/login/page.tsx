"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import useSWR from "swr";
import { BrandIcon } from "@/components/brand-icon";
import { Button } from "@/components/ui";
import { fetcher, post, setToken, switchTo, type DemoAccount } from "@/lib/api";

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
    <div className="min-h-screen grid lg:grid-cols-2">
      <div className="hidden lg:flex flex-col justify-between bg-white border-r border-line p-12">
        <div className="flex items-center gap-2.5"><div className="size-9 rounded-xl bg-brand-600 grid place-items-center"><BrandIcon name="truck" size={26} tone="white" /></div><span className="font-semibold text-[15px]">Replenish</span></div>
        <div>
          <div className="flex gap-2.5 mb-8">
            {["truck", "store-pin", "box-transfer", "mail", "box-open-check"].map((n) => (
              <div key={n} className="size-14 rounded-2xl bg-brand-50 grid place-items-center"><BrandIcon name={n} size={36} /></div>
            ))}
          </div>
          <div className="text-[40px] leading-[1.1] font-semibold tracking-tight max-w-md">
            The routine runs itself. <span className="text-brand-600">You decide the exceptions.</span>
          </div>
          <p className="text-mute mt-4 max-w-md text-[15px] leading-7">
            Replenish reads the stock count, plans orders and store transfers, sends the routine emails within your
            rules, and asks you about the rest, with the numbers behind every suggestion.
          </p>
        </div>
        <div className="text-[12px] text-mute">15.071 Project 2 · M5 Walmart data · XGBoost forecast</div>
      </div>
      <div className="flex items-center justify-center p-8">
        <form onSubmit={submit} className="w-full max-w-sm">
          <div className="text-[22px] font-semibold">Sign in</div>
          <div className="text-[13.5px] text-mute mt-1 mb-6">Use your email or username.</div>
          <label htmlFor="u" className="text-[13px] font-medium">Email or username</label>
          <input id="u" value={u} onChange={(e) => setU(e.target.value)} autoComplete="username"
            className="mt-1.5 mb-4 w-full rounded-lg border border-line bg-white px-3 py-2.5 text-[14px] outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100" />
          <label htmlFor="p" className="text-[13px] font-medium">Password</label>
          <input id="p" type="password" value={p} onChange={(e) => setP(e.target.value)} autoComplete="current-password"
            className="mt-1.5 w-full rounded-lg border border-line bg-white px-3 py-2.5 text-[14px] outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100" />
          {err && <div className="text-[13px] text-risk-700 mt-3">{err}</div>}
          <Button variant="primary" className="w-full mt-6 py-2.5" loading={busy} type="submit">Sign in</Button>
          {!!demo?.length && (
            <div className="mt-8 pt-5 border-t border-line">
              <div className="text-[12.5px] text-mute mb-2">Demo: sign in as</div>
              <div className="flex flex-wrap gap-2">
                {demo.map((a) => (
                  <Button key={a.username} type="button" onClick={() => switchTo(a.username).catch((x) => setErr((x as Error).message))}>
                    {a.display_name}
                  </Button>
                ))}
              </div>
            </div>
          )}
        </form>
      </div>
    </div>
  );
}
