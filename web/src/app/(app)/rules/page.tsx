"use client";

import clsx from "clsx";
import { History, Lock, Mail } from "lucide-react";
import { BrandIcon } from "@/components/brand-icon";
import { useEffect, useState } from "react";
import useSWR from "swr";
import { Button, Card, Spinner } from "@/components/ui";
import { ago, agoText, fetcher, post, put } from "@/lib/api";

type Settings = {
  auto_store_notices: number; auto_internal: number; auto_po_limit: number; service_level: number; review_days: number;
  healthy_weeks: number; approval_threshold: number;
};
type Rules = { settings: Settings; summary: string; can_edit: boolean };
type Member = { username: string; display_name: string; role: string; email: string; active: number };
type Audit = { id: number; at: string; username: string; action: string; detail?: string };

const ROLE: Record<string, string> = { operator: "Operator · reviews drafts", line_manager: "Line manager · signs off", admin: "Admin · sets the rules" };

function Toggle({ on, disabled, onChange }: { on: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} disabled={disabled} onClick={() => onChange(!on)}
      className={clsx("w-10 h-6 rounded-full relative transition shrink-0 disabled:opacity-60", on ? "bg-brand-500" : "bg-line")}>
      <span className={clsx("absolute top-0.5 size-5 rounded-full bg-white shadow transition-all", on ? "right-0.5" : "left-0.5")} />
    </button>
  );
}

function Num({ value, onChange, disabled, suffix, prefix, step = 1 }: { value: number; onChange: (v: number) => void; disabled?: boolean; suffix?: string; prefix?: string; step?: number }) {
  return (
    <span className="inline-flex items-center px-2 py-0.5 rounded-md border border-line bg-canvas font-medium mx-1">
      {prefix}
      <input type="number" value={value} step={step} disabled={disabled} onChange={(e) => onChange(Number(e.target.value))}
        className="w-16 bg-transparent outline-none text-center" />
      {suffix}
    </span>
  );
}

type Mailbox = { mode: string; address: string | null; saved_address: string | null; test_inbox: string | null; checked_at: string | null; error: string | null };

function EmailCard({ admin }: { admin: boolean }) {
  const { data: mb, mutate } = useSWR<Mailbox>("/mailbox", fetcher);
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ address: "", app_password: "", test_inbox: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  if (!mb) return null;
  const live = mb.mode === "live";
  async function connect() {
    setBusy(true);
    setErr("");
    try {
      await mutate(await post<Mailbox>("/mailbox/connect", f), false);
      setOpen(false);
      setF({ address: "", app_password: "", test_inbox: "" });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const input = "mt-1 w-full rounded-lg border border-line px-3 py-2 text-[13.5px] outline-none focus:border-brand-500 bg-white";
  return (
    <Card className="p-5">
      <div className="flex items-center gap-3">
        <span className={clsx("size-9 rounded-xl grid place-items-center", live ? "bg-brand-50 text-brand-700" : "bg-canvas text-mute")}><Mail className="size-4.5" /></span>
        <div className="flex-1 min-w-0">
          <div className="text-[14.5px] font-medium">{live ? `Sending and reading as ${mb.address}` : "Test mode: emails stay on this computer"}</div>
          <div className="text-[12.5px] text-mute">
            {live ? <>Supplier replies are read every minute{mb.checked_at ? ` (last ${agoText(mb.checked_at)})` : ""}.
              {mb.test_inbox ? <> Every email goes to the test inbox <b className="font-medium text-ink">{mb.test_inbox}</b>, labelled with who it was for.</> : " Emails go to the real addresses in your workbook."}</>
              : "Approved emails are saved to the outbox folder. Connect the agent's Gmail to really send them and read replies."}
          </div>
        </div>
        {admin && (live
          ? <Button variant="ghost" onClick={async () => mutate(await post<Mailbox>("/mailbox/disconnect"), false)}>Disconnect</Button>
          : !open && <Button variant="primary" onClick={() => setOpen(true)}>Connect Gmail</Button>)}
      </div>
      {mb.error && live && <div className="mt-3 text-[12.5px] text-risk-700">Last check failed: {mb.error}</div>}
      {open && !live && (
        <div className="mt-4 pt-4 border-t border-line grid gap-3 text-[13px]">
          <label>Agent&apos;s Gmail address
            <input className={input} value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} placeholder="replenish.agent@gmail.com" autoComplete="off" /></label>
          <label>App password
            <input className={input} type="password" value={f.app_password} onChange={(e) => setF({ ...f, app_password: e.target.value })} placeholder="16 letters" autoComplete="new-password" />
            <span className="text-[12px] text-mute">Not the normal password. In that Google account: turn on 2-Step Verification, then{" "}
              <a className="text-brand-700 underline" href="https://myaccount.google.com/apppasswords" target="_blank" rel="noreferrer">create an app password</a>.</span></label>
          <label>Test inbox <span className="text-mute">(optional, for the demo)</span>
            <input className={input} value={f.test_inbox} onChange={(e) => setF({ ...f, test_inbox: e.target.value })} placeholder="your-own@gmail.com" autoComplete="off" />
            <span className="text-[12px] text-mute">Every email goes here instead of the workbook&apos;s addresses, so nothing reaches a real supplier. Reply from it to play the supplier.</span></label>
          {err && <div className="text-risk-700">{err}</div>}
          <div className="flex gap-2">
            <Button variant="primary" loading={busy} disabled={!f.address || !f.app_password} onClick={connect}>Test and connect</Button>
            <Button variant="ghost" onClick={() => { setOpen(false); setErr(""); }}>Cancel</Button>
          </div>
        </div>
      )}
    </Card>
  );
}

export default function RulesPage() {
  const { data, mutate } = useSWR<Rules>("/rules", fetcher);
  const { data: team } = useSWR<Member[]>("/team", fetcher);
  const { data: log } = useSWR<Audit[]>("/activity?limit=40", fetcher);
  const [s, setS] = useState<Settings | null>(null);
  const [saved, setSaved] = useState("");
  const [busy, setBusy] = useState(false);
  const [showLog, setShowLog] = useState(false);
  useEffect(() => { if (data) setS(data.settings); }, [data]);
  if (!data || !s) return <Spinner />;
  const ro = !data.can_edit;
  const dirty = JSON.stringify(s) !== JSON.stringify(data.settings);
  const set = (k: keyof Settings, v: number) => setS({ ...s, [k]: v });

  async function save() {
    setBusy(true);
    try {
      const r = await put<{ summary: string }>("/rules", s);
      setSaved(`Saved. ${r.summary}`);
      mutate();
    } catch (e) {
      setSaved((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const row = "flex items-center gap-4 px-5 py-4";
  return (
    <div className="h-screen overflow-y-auto no-scrollbar">
      <div className="max-w-[820px] mx-auto px-8 py-7 pb-24">
        <div className="text-[22px] font-semibold">Rules</div>
        <div className="text-[13.5px] text-mute mt-1">Tell Replenish what it may do on its own. Everything else waits for a person.{ro && " Only an admin can change these."}</div>

        <div className="text-[12px] font-semibold text-mute uppercase tracking-wider mt-8 mb-2.5">Do it without asking</div>
        <Card className="divide-y divide-line">
          <div className={row}><BrandIcon name="store-pin" size={30} />
            <div className="flex-1"><div className="text-[14.5px] font-medium">Tell stores about deliveries and date changes</div>
              <div className="text-[12.5px] text-mute">Sent as soon as the order behind it goes out</div></div>
            <Toggle on={!!s.auto_store_notices} disabled={ro} onChange={(v) => set("auto_store_notices", +v)} /></div>
          <div className={row}><BrandIcon name="truck" size={30} />
            <div className="flex-1"><div className="text-[14.5px] font-medium">Send purchase orders up to
              <Num value={s.auto_po_limit} prefix="$" step={50} disabled={ro} onChange={(v) => set("auto_po_limit", v)} /></div>
              <div className="text-[12.5px] text-mute">Larger orders come to you; above ${s.approval_threshold.toLocaleString()} the line manager signs off</div></div>
            <Toggle on={s.auto_po_limit > 0} disabled={ro} onChange={(v) => set("auto_po_limit", v ? 700 : 0)} /></div>
          <div className={row}><BrandIcon name="mail" size={30} />
            <div className="flex-1"><div className="text-[14.5px] font-medium">Keep the line manager posted on each run and on supplier problems</div>
              <div className="text-[12.5px] text-mute">Internal notes only</div></div>
            <Toggle on={!!s.auto_internal} disabled={ro} onChange={(v) => set("auto_internal", +v)} /></div>
          <div className={row}><BrandIcon name="box-transfer" size={30} tone="muted" />
            <div className="flex-1"><div className="text-[14.5px] font-medium">Move stock between stores</div>
              <div className="text-[12.5px] text-mute">I draft transfers, including ones that cover a supplier's shortfall, and always ask first</div></div>
            <Toggle on={false} disabled onChange={() => {}} /></div>
        </Card>

        <div className="text-[12px] font-semibold text-mute uppercase tracking-wider mt-8 mb-2.5">Always ask a person</div>
        <div className="flex flex-wrap gap-2 text-[13px]">
          {["Answers to suppliers", "Overstock plans", "Store transfers", `Orders over $${s.approval_threshold.toLocaleString()} (line manager)`].map((t) => (
            <span key={t} className="px-3 py-1.5 rounded-full bg-white border border-line flex items-center gap-1.5"><Lock className="size-3.5 text-mute" />{t}</span>
          ))}
        </div>

        <div className="text-[12px] font-semibold text-mute uppercase tracking-wider mt-8 mb-2.5">How to plan</div>
        <Card className="divide-y divide-line text-[14.5px]">
          <div className="px-5 py-4">Aim for a<Num value={Math.round(s.service_level * 100)} suffix="%" disabled={ro} onChange={(v) => set("service_level", v / 100)} />chance of not running out before the next delivery</div>
          <div className="px-5 py-4">Order once every<Num value={s.review_days} suffix=" days" disabled={ro} onChange={(v) => set("review_days", v)} /></div>
          <div className="px-5 py-4">Call it overstock above<Num value={s.healthy_weeks} suffix=" weeks" disabled={ro} onChange={(v) => set("healthy_weeks", v)} />of supply</div>
          <div className="px-5 py-4">Orders above<Num value={s.approval_threshold} prefix="$" step={100} disabled={ro} onChange={(v) => set("approval_threshold", v)} />need the line manager</div>
        </Card>
        {!ro && (
          <div className="flex items-center gap-3 mt-4">
            <Button variant="primary" disabled={!dirty} loading={busy} onClick={save}>Save rules</Button>
            {saved && <span className="text-[13px] text-brand-700">{saved}</span>}
          </div>
        )}

        <div className="text-[12px] font-semibold text-mute uppercase tracking-wider mt-8 mb-2.5">Email</div>
        <EmailCard admin={!ro} />

        <div className="text-[12px] font-semibold text-mute uppercase tracking-wider mt-8 mb-2.5">Team</div>
        <Card className="divide-y divide-line text-[14px]">
          {team?.map((m) => (
            <div key={m.username} className={clsx("flex items-center gap-3 px-5 py-3", !m.active && "opacity-50")}>
              <div className="size-8 rounded-full bg-brand-100 text-brand-700 grid place-items-center text-[13px] font-semibold">{m.display_name.slice(0, 1)}</div>
              <div className="flex-1 min-w-0"><div className="truncate">{m.display_name.split(" (")[0]}</div><div className="text-[12px] text-mute truncate">{m.email || m.username}</div></div>
              <span className="text-mute text-[13px]">{ROLE[m.role] ?? m.role}</span>
            </div>
          ))}
        </Card>

        <button onClick={() => setShowLog(!showLog)} className="text-[13px] text-brand-700 font-medium mt-6 flex items-center gap-1.5">
          <History className="size-4" />{showLog ? "Hide history" : "See everything the agent and the team did"}
        </button>
        {showLog && (
          <Card className="mt-3 divide-y divide-line text-[13px]">
            {log?.map((a) => (
              <div key={a.id} className="px-5 py-2.5 flex gap-3">
                <span className="text-mute w-14 shrink-0">{ago(a.at)}</span>
                <span className={clsx("font-medium w-24 shrink-0 truncate", a.username === "agent" && "text-brand-700")}>{a.username}</span>
                <span className="flex-1 min-w-0"><span>{a.action}</span>{a.detail && <span className="text-mute"> · {String(a.detail).slice(0, 110)}</span>}</span>
              </div>
            ))}
          </Card>
        )}
      </div>
    </div>
  );
}
