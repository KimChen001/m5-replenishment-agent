"use client";

import clsx from "clsx";
import { Archive, FileQuestion, FileSearch, History, Lock, Mail, Power } from "lucide-react";
import { useState } from "react";
import useSWR from "swr";
import { BrandIcon } from "@/components/brand-icon";
import { Button, Card, Spinner } from "@/components/ui";
import { ago, agoText, fetcher, money, post, put } from "@/lib/api";

type Settings = {
  auto_enabled: number; auto_store_notices: number; auto_internal: number; auto_po_limit: number; safety_weeks: number; overstock_weeks: number; transfer_keep_days?: number;
  holding_rate: number; forecast_model: string; approval_threshold: number; keep_months: number; read_attachments: number; ask_for_document: number;
  ask_document_over: number; demo_switch?: number;
};
type Rules = { settings: Settings; summary: string; can_edit: boolean; preview: { po_totals: number[]; runs: number } };
type Member = { key: string; username?: string; display_name: string; role: string; email?: string | null; active: number };
type Audit = { id: number; at: string; username: string; action: string; detail?: string };
type Mailbox = { mode: string; address: string | null; test_inbox: string | null; checked_at: string | null; error: string | null };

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

const H = ({ children, tag }: { children: React.ReactNode; tag?: string }) => (
  <div className="flex items-center gap-2 mt-8 mb-2.5">
    <div className="text-[12px] font-semibold text-mute uppercase tracking-wider">{children}</div>
    {tag && <span className="text-[11px] px-2 py-0.5 rounded-full bg-warn-50 text-warn-700">{tag}</span>}
  </div>
);

function EmailCard({ admin }: { admin: boolean }) {
  const { data: mb, mutate } = useSWR<Mailbox>("/mailbox", fetcher);
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ address: "", app_password: "", test_inbox: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [ti, setTi] = useState<string | null>(null);     // test inbox being edited (null = not editing)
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
  async function saveTestInbox() {
    setBusy(true);
    setErr("");
    try {
      await mutate(await put<Mailbox>("/mailbox/test-inbox", { test_inbox: ti ?? "" }), false);
      setTi(null);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const input = "mt-1 w-full rounded-lg border border-line px-3 py-2 text-[13.5px] outline-none focus:border-brand-500 bg-white";
  return (
    <Card className="px-5 py-4">
      <div className="flex items-center gap-3">
        <span className={clsx("size-9 rounded-xl grid place-items-center shrink-0", live ? "bg-brand-50 text-brand-700" : "bg-canvas text-mute")}><Mail className="size-4" /></span>
        <div className="flex-1 min-w-0">
          <div className="text-[14.5px] font-medium">{live ? `Sending and reading as ${mb.address}` : "Test mode: emails stay on this computer"}</div>
          <div className="text-[12.5px] text-mute">
            {live ? <>Supplier replies read every minute{mb.checked_at ? ` (last ${agoText(mb.checked_at)})` : ""}
              {mb.test_inbox ? <> · every email goes to the test inbox <b className="font-medium text-ink">{mb.test_inbox}</b></> : " · emails go to the real addresses in your workbook"}</>
              : "Connect the agent's Gmail to really send emails and read supplier replies."}
          </div>
        </div>
        {admin && (live
          ? <Button variant="secondary" onClick={async () => mutate(await post<Mailbox>("/mailbox/disconnect"), false)}>Disconnect</Button>
          : !open && <Button variant="primary" onClick={() => setOpen(true)}>Connect Gmail</Button>)}
      </div>
      {mb.error && live && <div className="mt-3 text-[12.5px] text-risk-700">Last check failed: {mb.error}</div>}
      {admin && live && (ti === null
        ? <button className="mt-2 ml-12 text-[12.5px] text-brand-700 hover:underline" onClick={() => { setTi(mb.test_inbox ?? ""); setErr(""); }}>
            {mb.test_inbox ? "Change the test inbox" : "Set a test inbox"}</button>
        : (
          <div className="mt-3 ml-12 text-[13px]">
            <div className="flex gap-2 items-center">
              <input className="w-80 rounded-lg border border-line px-3 py-2 text-[13.5px] outline-none focus:border-brand-500 bg-white"
                value={ti} onChange={(e) => setTi(e.target.value)} placeholder="your-own@gmail.com" autoComplete="off" />
              <Button variant="primary" loading={busy} onClick={saveTestInbox}>Save</Button>
              <Button variant="ghost" onClick={() => { setTi(null); setErr(""); }}>Cancel</Button>
            </div>
            <div className="text-[12px] text-mute mt-1">Every email goes here instead of the workbook&apos;s addresses; reply from it to play the supplier. Leave it empty to send to the real addresses.</div>
            {err && <div className="text-risk-700 mt-1">{err}</div>}
          </div>
        ))}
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

export default function SettingsPage() {
  const { data, mutate } = useSWR<Rules>("/rules", fetcher);
  const { data: team } = useSWR<Member[]>("/team", fetcher);
  const { data: fc } = useSWR<{ used?: string; models: { model: string; wape: number | null }[] }>("/data/forecast", fetcher);
  const [edits, setEdits] = useState<Partial<Settings>>({});
  const [saved, setSaved] = useState("");
  const [busy, setBusy] = useState(false);
  const [planning, setPlanning] = useState(false);
  const [showTeam, setShowTeam] = useState(false);
  const [showLog, setShowLog] = useState(false);
  const { data: log } = useSWR<Audit[]>(showLog ? "/activity?limit=60" : null, fetcher);
  if (!data) return <Spinner />;
  const s: Settings = { ...data.settings, ...edits };
  const ro = !data.can_edit;
  const dirty = (Object.keys(edits) as (keyof Settings)[]).some((k) => edits[k] !== data.settings[k]);
  const set = (k: keyof Settings, v: number | string) => { setEdits({ ...edits, [k]: v }); setSaved(""); };
  const lim = Math.min(s.auto_po_limit, s.approval_threshold);
  // what the automatic-order limit would have done on the latest stock counts
  const tot = data.preview.po_totals;
  const auto = s.auto_enabled && lim > 0 ? tot.filter((t) => t <= lim) : [];
  const off = !s.auto_enabled;

  async function save() {
    setBusy(true);
    try {
      const r = await put<{ summary: string }>("/rules", s);
      setSaved(`Saved. ${r.summary}`);
      await mutate();
      setEdits({});
    } catch (e) {
      setSaved((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const row = "flex items-center gap-4 px-5 py-4";
  const approvals: [React.ReactNode, string, boolean?][] = [
    ...(lim > 0 ? [[`Purchase order up to ${money(lim)}`, "Nobody: the agent sends it", true] as [string, string, boolean]] : []),
    [<>Purchase order {lim > 0 ? `${money(lim)} – ` : "up to "}<Num value={s.approval_threshold} prefix="$" step={100} disabled={ro} onChange={(v) => set("approval_threshold", v)} /></>, "Operator"],
    [`Purchase order over ${money(s.approval_threshold)}`, "Operator, then line manager"],
    ["Store transfer, overstock plan", "Operator, then line manager"],
    ["Answer to a supplier", "Operator writes it"],
    ["Store notices, notes to the line manager", s.auto_store_notices && s.auto_internal ? "Nobody: the agent sends them" : "Operator", !!(s.auto_store_notices && s.auto_internal)],
  ];

  return (
    <div className="h-full overflow-y-auto no-scrollbar">
      <div className="max-w-[820px] mx-auto px-8 py-9 pb-28">
        <div className="text-[26px] font-semibold">Settings</div>
        <div className="text-[13.5px] text-mute mt-1">What the agent may do on its own, and who approves the rest.{ro && " Only an admin can change these."}</div>

        <Card className={clsx("mt-6 px-5 py-4 flex items-center gap-4", off ? "border-warn-700/30 bg-warn-50/50" : "")}>
          <span className={clsx("size-9 rounded-xl grid place-items-center shrink-0", off ? "bg-warn-50 text-warn-700" : "bg-brand-50 text-brand-700")}><Power className="size-4" /></span>
          <div className="flex-1">
            <div className="text-[14.5px] font-medium">{off ? "The agent sends nothing on its own" : "The agent may send on its own, within the rules below"}</div>
            <div className="text-[12.5px] text-mute">{off ? "Everything it drafts waits for a person. Turn this on when you trust the rules." : "Turn this off and every email waits for a person, whatever the rules say."}</div>
          </div>
          <Toggle on={!off} disabled={ro} onChange={(v) => set("auto_enabled", +v)} />
        </Card>

        <H>Do it without asking</H>
        <Card className={clsx("divide-y divide-line", off && "opacity-50")}>
          <div className={row}><BrandIcon name="store-pin" size={28} />
            <div className="flex-1 text-[14.5px]">Tell stores about deliveries and date changes</div>
            <Toggle on={!!s.auto_store_notices} disabled={ro} onChange={(v) => set("auto_store_notices", +v)} /></div>
          <div className={row}><BrandIcon name="truck" size={28} />
            <div className="flex-1"><div className="text-[14.5px]">Send purchase orders up to<Num value={s.auto_po_limit} prefix="$" step={50} disabled={ro} onChange={(v) => set("auto_po_limit", v)} /></div>
              {!!tot.length && <div className="text-[12.5px] text-mute">On the latest stock count{data.preview.runs > 1 ? "s" : ""}, this sends {auto.length} of {tot.length} orders on its own
                {auto.length ? ` (${money(auto.reduce((a, b) => a + b, 0))})` : ""}; the rest wait for a person.</div>}
              {s.auto_po_limit > s.approval_threshold && <div className="text-[12.5px] text-mute">
                Orders over the {money(s.approval_threshold)} approval limit still go to the line manager, so this works as {money(lim)}.</div>}</div>
            <Toggle on={s.auto_po_limit > 0} disabled={ro} onChange={(v) => set("auto_po_limit", v ? 700 : 0)} /></div>
          <div className={row}><BrandIcon name="mail" size={28} />
            <div className="flex-1 text-[14.5px]">Keep the line manager posted</div>
            <Toggle on={!!s.auto_internal} disabled={ro} onChange={(v) => set("auto_internal", +v)} /></div>
        </Card>

        <H>Who approves what</H>
        <Card className="overflow-hidden text-[13.5px]">
          <div className="grid grid-cols-[1.4fr_1fr] px-5 py-2.5 bg-canvas text-[12px] text-mute font-medium"><span>When</span><span>Who approves</span></div>
          {approvals.map(([when, who, byAgent], i) => (
            <div key={i} className="grid grid-cols-[1.4fr_1fr] items-center px-5 py-3 border-t border-line">
              <span>{when}</span><span className={clsx(byAgent && !off && "text-brand-700")}>{off && byAgent ? "Operator (automatic sending is off)" : who}</span>
            </div>
          ))}
        </Card>
        <div className="mt-2 text-[12.5px] text-mute flex items-start gap-1.5"><Lock className="size-3.5 mt-0.5 shrink-0" />
          Always need a person, whatever the settings: answers to suppliers, store transfers, overstock plans and orders over {money(s.approval_threshold)}.</div>

        <H>Email</H>
        <EmailCard admin={!ro} />

        <H>Original files</H>
        <Card className="divide-y divide-line">
          <div className={row}><span className="size-9 rounded-xl bg-canvas text-mute grid place-items-center shrink-0"><Archive className="size-4" /></span>
            <div className="flex-1"><div className="text-[14.5px]">Keep the original of every email and file, sent and received, for {s.keep_months} months</div>
              <div className="text-[12.5px] text-mute">Filed under the order number. Each file gets a fingerprint, so you can show it wasn&apos;t changed.</div></div>
            <span className="flex items-center gap-1 text-[12px] text-mute shrink-0"><Lock className="size-3" />always on</span></div>
          <div className={row}><span className="size-9 rounded-xl bg-brand-50 text-brand-700 grid place-items-center shrink-0"><FileSearch className="size-4" /></span>
            <div className="flex-1"><div className="text-[14.5px]">Read attached Excel, CSV and PDF files</div>
              <div className="text-[12.5px] text-mute">I compare them with our order. Scanned PDFs and photos are kept for a person to look at (no OCR).</div></div>
            <Toggle on={!!s.read_attachments} disabled={ro} onChange={(v) => set("read_attachments", +v)} /></div>
          <div className={row}><span className="size-9 rounded-xl bg-brand-50 text-brand-700 grid place-items-center shrink-0"><FileQuestion className="size-4" /></span>
            <div className="flex-1"><div className="text-[14.5px]">If a supplier confirms without a document, ask for one on orders over<Num value={s.ask_document_over} prefix="$" step={100} disabled={ro} onChange={(v) => set("ask_document_over", v)} /></div>
              <div className="text-[12.5px] text-mute">The order shows “confirmed, no document” until it arrives.</div></div>
            <Toggle on={!!s.ask_for_document} disabled={ro} onChange={(v) => set("ask_for_document", +v)} /></div>
        </Card>

        <H>Planning</H>
        <Card className="text-[14px]">
          {!planning ? (
            <div className="px-5 py-4 text-mute">Safety stock {s.safety_weeks} weeks · overstock above {s.overstock_weeks} weeks · stores give stock above {s.transfer_keep_days ?? 10} days · order size by EOQ
              · forecast: {s.forecast_model && s.forecast_model !== "auto" ? s.forecast_model : `best in backtest${fc?.used ? ` (${fc.used})` : ""}`}
              <button onClick={() => setPlanning(true)} className="text-brand-700 font-medium ml-3">{ro ? "Details" : "Change"}</button></div>
          ) : (
            <div className="divide-y divide-line">
              <div className="px-5 py-3.5">Reorder when stock at delivery falls below<Num value={s.safety_weeks} suffix=" weeks" disabled={ro} onChange={(v) => set("safety_weeks", v)} />of supply
                <div className="text-[12.5px] text-mute mt-1">Weeks of supply = units ÷ average weekly forecast over the next 4 weeks. Stock on order counts.
                  The order is the largest of EOQ (the cheapest order size given the order fee and holding cost), the minimum order and the amount short of safety stock, in whole cases.</div></div>
              <div className="px-5 py-3.5">Call it overstock above<Num value={s.overstock_weeks} suffix=" weeks" disabled={ro} onChange={(v) => set("overstock_weeks", v)} />of supply
                <div className="text-[12.5px] text-mute mt-1">Overstock goes to merchandising in the overstock plan (discount, promotion or other stores).</div></div>
              <div className="px-5 py-3.5">A store can give another store its stock above<Num value={s.transfer_keep_days ?? 10} suffix=" days" disabled={ro} onChange={(v) => set("transfer_keep_days", v)} />of stock
                <div className="text-[12.5px] text-mute mt-1">When a store is short, the agent looks at the other stores first, then the supplier. Days of stock = units on the shelf ÷ average daily forecast
                  over the next 4 weeks; a store gives (days of stock − this line) × daily forecast, and only when moving costs less than buying.
                  The line is fixed, so stores never feed each other in a loop: a store does not give and receive in the same plan, and one that gives is reordered on the next stock count if it needs to be.</div></div>
              <div className="px-5 py-3.5">Plan with
                <select value={s.forecast_model || "auto"} disabled={ro} onChange={(e) => set("forecast_model", e.target.value)}
                  className="mx-1.5 px-2 py-1 rounded-md border border-line bg-canvas font-medium">
                  <option value="auto">the forecast with the lowest backtest error{fc?.used && (!s.forecast_model || s.forecast_model === "auto") ? ` (now ${fc.used})` : ""}</option>
                  {(fc?.models ?? []).map((m) => <option key={m.model} value={m.model}>{m.model}{m.wape != null ? ` · WAPE ${Math.round(m.wape * 100)}%` : ""}</option>)}
                </select>
                <div className="text-[12.5px] text-mute mt-1">Takes effect on the next run. The scores are on Data, Forecast.</div></div>

            </div>
          )}
        </Card>

        <H>Team</H>
        <Card className="text-[14px]">
          <div className="px-5 py-3.5 flex items-center gap-3">
            <div className="flex -space-x-2">
              {team?.filter((m) => m.active).slice(0, 5).map((m) => (
                <span key={m.key} className="size-8 rounded-full bg-brand-100 text-brand-700 grid place-items-center text-[13px] font-semibold ring-2 ring-white">{m.display_name.slice(0, 1)}</span>
              ))}
            </div>
            <span className="flex-1 text-mute">{team?.filter((m) => m.active).length ?? 0} people · operator, line manager, admin</span>
            <button onClick={() => setShowTeam(!showTeam)} className="text-brand-700 font-medium text-[13px]">{showTeam ? "Hide" : "Show"}</button>
          </div>
          <div className="px-5 py-3.5 flex items-center gap-3 border-t border-line">
            <div className="flex-1"><div>Demo: switch between Olivia, Max and Ada in one click</div>
              <div className="text-[12.5px] text-mute">No password on the sign-in page or in the sidebar. Turn it off on a shared server.</div></div>
            <Toggle on={!!s.demo_switch} disabled={ro} onChange={(v) => set("demo_switch", +v)} />
          </div>
          {showTeam && (
            <div className="divide-y divide-line border-t border-line">
              {team?.map((m) => (
                <div key={m.key} className={clsx("flex items-center gap-3 px-5 py-3", !m.active && "opacity-50")}>
                  <div className="flex-1 min-w-0"><div className="truncate">{m.display_name.split(" (")[0]}</div>{(m.email || m.username) && <div className="text-[12px] text-mute truncate">{m.email || m.username}</div>}</div>
                  <span className="text-mute text-[13px]">{ROLE[m.role] ?? m.role}</span>
                </div>
              ))}
              <div className="px-5 py-3 text-[12.5px] text-mute">The admin adds people and resets passwords on the server: <code>python seed_users.py</code>, <code>python reset_password.py &lt;name&gt;</code>.</div>
            </div>
          )}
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

      {!ro && (dirty || saved) && (
        <div className="fixed bottom-0 left-[232px] right-0 bg-white/90 backdrop-blur border-t border-line">
          <div className="max-w-[820px] mx-auto px-8 py-3 flex items-center gap-3">
            {dirty && <Button variant="primary" loading={busy} onClick={save}>Save changes</Button>}
            {dirty && <Button variant="ghost" onClick={() => { setEdits({}); setSaved(""); }}>Undo</Button>}
            {saved && <span className="text-[13px] text-brand-700">{saved}</span>}
          </div>
        </div>
      )}
    </div>
  );
}
