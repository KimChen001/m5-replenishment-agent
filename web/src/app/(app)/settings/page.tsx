"use client";

import clsx from "clsx";
import { Archive, ArrowRight, Bot, Calculator, ChevronRight, History, Lock, Mail, Send, Snowflake, UserCheck, Users, Zap, type LucideIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import useSWR from "swr";
import { HolidayBand, useHoliday } from "@/components/holiday";
import { Button, Spinner } from "@/components/ui";
import { ago, agoText, fetcher, money, post, put } from "@/lib/api";

type Settings = {
  auto_enabled: number; auto_store_notices: number; auto_internal: number; auto_po_limit: number; safety_days: number; overstock_days: number; transfer_keep_days?: number;
  holding_rate: number; forecast_model: string; approval_threshold: number; keep_months: number; read_attachments: number; ask_for_document: number;
  ask_document_over: number; demo_switch?: number;
};
type Rules = { settings: Settings; summary: string; can_edit: boolean; preview: { po_totals: number[]; runs: number } };
type Member = { key: string; username?: string; display_name: string; role: string; email?: string | null; active: number };
type Audit = { id: number; at: string; username: string; action: string; detail?: string };
type Mailbox = { mode: string; address: string | null; test_inbox: string | null; checked_at: string | null; error: string | null };

const ROLE: Record<string, string> = { operator: "Operator · reviews drafts", line_manager: "Line manager · signs off", admin: "Admin · sets the rules" };
const field = "w-full rounded-ctl bg-surface px-3 h-9 text-14 ring-1 ring-inset ring-line-strong outline-none focus:ring-ink placeholder:text-ink-3";
// icon tiles, in the colours the other pages use: green = on its own, violet = approvals, blue = planning, amber = mail
const TONE = {
  green: "bg-[#dcefe4] text-[#1f6e4c]", violet: "bg-[#e7e1fb] text-[#5136c4]", blue: "bg-[#dfe8fa] text-[#2d5aa8]",
  amber: "bg-[#fbecd0] text-[#8a5a12]", grey: "bg-[#e9eae5] text-ink-2",
};
type Tone = keyof typeof TONE;
const link = "font-medium text-ink-2 underline decoration-line-strong underline-offset-[3px] hover:text-ink hover:decoration-ink-3";

function Toggle({ on, disabled, onChange, label }: { on: boolean; disabled?: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)}
      className={clsx("relative w-9 h-5 rounded-full shrink-0 transition-colors disabled:opacity-50 disabled:cursor-not-allowed", on ? "bg-accent" : "bg-line-strong")}>
      <span className={clsx("absolute top-0.5 size-4 rounded-full bg-surface shadow-ctl transition-[left]", on ? "left-[18px]" : "left-0.5")} />
    </button>
  );
}

function Num({ value, onChange, disabled, suffix, prefix, step = 1, label }: {
  value: number; onChange: (v: number) => void; disabled?: boolean; suffix?: string; prefix?: string; step?: number; label: string;
}) {
  return (
    <span className="inline-flex items-center h-7 mx-1 px-2 gap-1 rounded-ctl bg-surface ring-1 ring-inset ring-line-strong focus-within:ring-ink align-middle">
      {prefix && <span className="text-ink-3">{prefix}</span>}
      <input type="number" value={value} step={step} disabled={disabled} aria-label={label} onChange={(e) => onChange(Number(e.target.value))}
        className="w-16 bg-transparent outline-none text-right text-14 font-medium tabular-nums disabled:text-ink-2 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none" />
      {suffix && <span className="text-ink-3 whitespace-nowrap">{suffix}</span>}
    </span>
  );
}

/** A settings section: a card with a coloured icon tile, its title and one line of help, then hairline-separated rows. */
function Section({ title, help, icon: Icon, tone, children, id }: { title: string; help?: ReactNode; icon: LucideIcon; tone: Tone; children: ReactNode; id?: string }) {
  return (
    <section id={id} className="scroll-mt-4 rounded-panel bg-surface ring-1 ring-inset ring-line shadow-ctl px-6 max-md:px-4 pt-5 pb-1">
      <div className="flex items-start gap-3 pb-4">
        <span className={clsx("size-9 rounded-[10px] grid place-items-center shrink-0", TONE[tone])}><Icon className="size-[18px]" strokeWidth={2} /></span>
        <div className="min-w-0">
          <h2 className="text-16 font-semibold leading-6">{title}</h2>
          {help && <p className="text-14 text-ink-3 text-pretty">{help}</p>}
        </div>
      </div>
      <div className="min-w-0 border-t border-line divide-y divide-line">{children}</div>
    </section>
  );
}

/** Who approves, as a chip: the agent on its own (green), one person (grey), or a person and then the line manager (violet). */
function Who({ who, agent }: { who: string; agent: boolean }) {
  const chip = "inline-flex items-center gap-1.5 h-7 pl-1 pr-2.5 rounded-full text-12 font-medium whitespace-nowrap";
  const face = (c: string, cls = "bg-surface text-ink-2") => <span className={clsx("size-5 rounded-full grid place-items-center text-[10px] font-semibold", cls)}>{c}</span>;
  if (agent) return (
    <span className={clsx(chip, "bg-[#e6f3eb] text-[#1f6e4c]")}>
      <span className="size-5 rounded-full grid place-items-center bg-surface"><Bot className="size-3" strokeWidth={2} /></span>The agent, on its own
    </span>
  );
  if (/then line manager/.test(who)) return (
    <span className="inline-flex items-center gap-1 flex-wrap">
      <span className={clsx(chip, "bg-subtle text-ink-2")}>{face("O")}Operator</span>
      <ArrowRight className="size-3.5 text-ink-4" strokeWidth={2} />
      <span className={clsx(chip, "bg-[#efebfc] text-[#5136c4]")}>{face("M", "bg-surface text-[#5136c4]")}Line manager</span>
    </span>
  );
  return <span className={clsx(chip, "bg-subtle text-ink-2")}>{face("O")}{who}</span>;
}

/** One figure at a glance at the top; a click goes to its section. */
function Glance({ icon: Icon, tone, label, big, sub, href }: { icon: LucideIcon; tone: Tone; label: string; big: string; sub: string; href: string }) {
  return (
    <a href={href} className="group rounded-panel bg-surface ring-1 ring-inset ring-line shadow-ctl p-4 hover:ring-line-strong transition-shadow">
      <span className="flex items-center gap-2 text-12 font-medium text-ink-3">
        <span className={clsx("size-6 rounded-[8px] grid place-items-center", TONE[tone])}><Icon className="size-3.5" strokeWidth={2} /></span>{label}
        <ArrowRight className="ml-auto size-3.5 text-ink-4 opacity-0 group-hover:opacity-100 transition-opacity" strokeWidth={2} />
      </span>
      <span className="block mt-3 text-28 max-md:text-20 font-semibold tracking-[-0.022em] tabular-nums">{big}</span>
      <span className="block mt-0.5 text-12 text-ink-3 text-pretty">{sub}</span>
    </a>
  );
}
function Row({ title, help, control, muted }: { title: ReactNode; help?: ReactNode; control?: ReactNode; muted?: boolean }) {
  return (
    <div className={clsx("group flex items-start gap-6 py-4", muted && "opacity-50")}>
      <div className="flex-1 min-w-0">
        <div className="text-14 leading-5 has-[input,select]:leading-7">{title}</div>
        {help && <div className="mt-0.5 text-12 text-ink-3 text-pretty">{help}</div>}
      </div>
      {control && <div className="shrink-0 group-has-[input,select]:pt-1">{control}</div>}
    </div>
  );
}

function EmailRows({ admin }: { admin: boolean }) {
  const { data: mb, mutate } = useSWR<Mailbox>("/mailbox", fetcher);
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ address: "", app_password: "", test_inbox: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [ti, setTi] = useState<string | null>(null);     // test inbox being edited (null = not editing)
  if (!mb) return <div className="py-4"><Spinner /></div>;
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
  return (
    <>
      <Row
        title={<span className="inline-flex items-center gap-2">
          <span className={clsx("size-1.5 rounded-full shrink-0", live ? (mb.error ? "bg-risk" : "bg-accent") : "ring-1 ring-inset ring-line-strong")} />
          {live ? <>Sending and reading as <b className="font-medium">{mb.address}</b></> : "Test mode: emails stay on this computer"}
        </span>}
        help={live ? <>Supplier replies are read every minute{mb.checked_at ? ` (last ${agoText(mb.checked_at)})` : ""}
            {mb.test_inbox ? <>; every email goes to the test inbox <b className="font-medium text-ink-2">{mb.test_inbox}</b></> : "; emails go to the real addresses in your workbook"}.</>
          : "Connect the agent's Gmail to really send emails and read supplier replies."}
        control={admin && (live
          ? <Button onClick={async () => mutate(await post<Mailbox>("/mailbox/disconnect"), false)}>Disconnect</Button>
          : !open && <Button variant="primary" onClick={() => setOpen(true)}>Connect Gmail</Button>)}
      />
      {mb.error && live && <p className="py-3 text-14 text-risk-ink">Last check failed: {mb.error}</p>}
      {admin && live && (ti === null ? (
        <Row title="Test inbox" help={mb.test_inbox ?? "None: emails go to the workbook's addresses."}
          control={<button className={clsx("text-14", link)} onClick={() => { setTi(mb.test_inbox ?? ""); setErr(""); }}>{mb.test_inbox ? "Change" : "Set one"}</button>} />
      ) : (
        <div className="py-4">
          <label className="block text-14 font-medium" htmlFor="ti">Test inbox</label>
          <div className="mt-2 flex flex-wrap gap-2 items-center">
            <input id="ti" className={clsx(field, "w-80 max-w-full")} value={ti} onChange={(e) => setTi(e.target.value)} placeholder="your-own@gmail.com" autoComplete="off" />
            <Button variant="primary" loading={busy} onClick={saveTestInbox}>Save</Button>
            <Button variant="ghost" onClick={() => { setTi(null); setErr(""); }}>Cancel</Button>
          </div>
          <p className="mt-2 text-12 text-ink-3">Every email goes here instead of the workbook&apos;s addresses; reply from it to play the supplier. Leave it empty to send to the real addresses.</p>
          {err && <p className="mt-2 text-14 text-risk-ink">{err}</p>}
        </div>
      ))}
      {open && !live && (
        <div className="py-4 grid gap-4 max-w-[480px]">
          <label className="block text-14 font-medium">Agent&apos;s Gmail address
            <input className={clsx(field, "mt-2 font-normal")} value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} placeholder="replenish.agent@gmail.com" autoComplete="off" />
          </label>
          <label className="block text-14 font-medium">App password
            <input className={clsx(field, "mt-2 font-normal")} type="password" value={f.app_password} onChange={(e) => setF({ ...f, app_password: e.target.value })} placeholder="16 letters" autoComplete="new-password" />
            <span className="block mt-1 text-12 font-normal text-ink-3">Not the normal password. In that Google account, turn on 2-Step Verification, then{" "}
              <a className={link} href="https://myaccount.google.com/apppasswords" target="_blank" rel="noreferrer">create an app password</a>.</span>
          </label>
          <label className="block text-14 font-medium">Test inbox <span className="font-normal text-ink-3">(optional, for the demo)</span>
            <input className={clsx(field, "mt-2 font-normal")} value={f.test_inbox} onChange={(e) => setF({ ...f, test_inbox: e.target.value })} placeholder="your-own@gmail.com" autoComplete="off" />
            <span className="block mt-1 text-12 font-normal text-ink-3">Every email goes here instead of the workbook&apos;s addresses, so nothing reaches a real supplier. Reply from it to play the supplier.</span>
          </label>
          {err && <p className="text-14 text-risk-ink">{err}</p>}
          <div className="flex gap-2">
            <Button variant="primary" loading={busy} disabled={!f.address || !f.app_password} onClick={connect}>Test and connect</Button>
            <Button variant="ghost" onClick={() => { setOpen(false); setErr(""); }}>Cancel</Button>
          </div>
        </div>
      )}
    </>
  );
}

export default function SettingsPage() {
  const { data, mutate } = useSWR<Rules>("/rules", fetcher);
  const { data: team } = useSWR<Member[]>("/team", fetcher);
  const { data: fc } = useSWR<{ used?: string; models: { model: string; wape: number | null }[] }>("/data/forecast", fetcher);
  const { data: mb } = useSWR<Mailbox>("/mailbox", fetcher);
  const [holiday, toggleHoliday] = useHoliday();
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
  const people = team?.filter((m) => m.active) ?? [];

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

  const approvals: [ReactNode, string, boolean?][] = [
    ...(lim > 0 ? [[`Purchase order up to ${money(lim)}`, "Nobody: the agent sends it", true] as [string, string, boolean]] : []),
    [<>Purchase order {lim > 0 ? `${money(lim)} – ` : "up to "}<Num value={s.approval_threshold} prefix="$" step={100} disabled={ro} label="Approval limit" onChange={(v) => set("approval_threshold", v)} /></>, "Operator"],
    [`Purchase order over ${money(s.approval_threshold)}`, "Operator, then line manager"],
    ["Store transfer, overstock plan", "Operator, then line manager"],
    ["Answer to a supplier", "Operator writes it"],
    ["Store notices, notes to the line manager", s.auto_store_notices && s.auto_internal ? "Nobody: the agent sends them" : "Operator", !!(s.auto_store_notices && s.auto_internal)],
  ];

  return (
    <div className="h-full overflow-y-auto thin-scroll">
      <div className="max-w-[1440px] mx-auto px-8 max-md:px-4 pt-6 max-md:pt-4 pb-12">
        {holiday ? (
          // the holiday scene: snow, ornaments, a bell to ring and a tree (the snowflake turns it off)
          <header className="@container holiday-band relative overflow-hidden rounded-panel text-white flex items-end px-6 max-md:px-4 pt-9 pb-5 min-h-[116px]">
            <HolidayBand kind="settings" onOff={toggleHoliday} />
            <div data-holiday-title className="relative z-[2] min-w-0 @[720px]:max-w-[calc(100%-260px)]">
              <h1 className="text-28 max-md:text-20 font-semibold tracking-[-0.022em] [text-shadow:0_1px_12px_rgb(0_0_0/0.35)]">Settings</h1>
              <p className="mt-1 text-14 text-white/75 text-pretty">What the agent may do on its own, and who approves the rest.{ro && " Only an admin can change these."}</p>
            </div>
          </header>
        ) : (
          <header className="flex items-start gap-4">
            <div className="min-w-0">
              <h1 className="text-28 max-md:text-20 font-semibold tracking-[-0.022em]">Settings</h1>
              <p className="mt-1 text-14 text-ink-3 text-pretty">What the agent may do on its own, and who approves the rest.{ro && " Only an admin can change these."}</p>
            </div>
            <Button variant="ghost" size="sm" className="ml-auto max-md:hidden px-2" onClick={toggleHoliday} title="Turn on the holiday scene" aria-label="Turn on the holiday scene">
              <Snowflake className="size-4" strokeWidth={1.75} />
            </Button>
          </header>
        )}

        <div className="mt-4 grid grid-cols-4 max-lg:grid-cols-2 max-sm:grid-cols-1 gap-3">
          <Glance href="#auto" icon={Zap} tone="green" label="Goes out on its own"
            big={off ? "Off" : lim > 0 ? `Up to ${money(lim)}` : "Notices only"}
            sub={off ? "Every email waits for a person." : lim > 0 ? "Purchase orders up to this need no person." : "Every purchase order waits for a person."} />
          <Glance href="#approve" icon={UserCheck} tone="violet" label="Line manager signs off" big={`Over ${money(s.approval_threshold)}`}
            sub="And every store transfer and overstock plan." />
          <Glance href="#plan" icon={Calculator} tone="blue" label="Safety stock" big={`${s.safety_days} days`}
            sub={`Reorder below this; overstock above ${s.overstock_days} days.`} />
          <Glance href="#mail" icon={Mail} tone="amber" label="Mailbox" big={!mb ? "…" : mb.mode === "live" ? "Live" : "Test mode"}
            sub={mb?.mode === "live" ? (mb.test_inbox ? "Real Gmail; every email goes to the test inbox." : "Sends from the agent’s Gmail and reads replies.") : "Emails stay on this computer."} />
        </div>

        <div className="@container mt-4 flex flex-col gap-4">
        <div className="grid @[1040px]:grid-cols-2 gap-4 items-start">
        <div className="flex flex-col gap-4 min-w-0">
          <Section id="auto" icon={Zap} tone="green" title="Automatic sending" help="One switch over everything the agent sends on its own.">
            <Row title={off ? "The agent sends nothing on its own" : "The agent may send on its own, within the rules below"}
              help={off ? "Everything it drafts waits for a person. Turn this on when you trust the rules." : "Turn this off and every email waits for a person, whatever the rules say."}
              control={<Toggle label="Automatic sending" on={!off} disabled={ro} onChange={(v) => set("auto_enabled", +v)} />} />
          </Section>

          <Section icon={Send} tone="green" title="What it sends on its own" help="What goes out with no person in between.">
            <Row muted={off} title="Tell stores about deliveries and date changes"
              control={<Toggle label="Tell stores about deliveries" on={!!s.auto_store_notices} disabled={ro} onChange={(v) => set("auto_store_notices", +v)} />} />
            <Row muted={off}
              title={<>Send purchase orders up to<Num value={s.auto_po_limit} prefix="$" step={50} disabled={ro} label="Automatic order limit" onChange={(v) => set("auto_po_limit", v)} /></>}
              help={<>
                {!!tot.length && <>On the latest stock count{data.preview.runs > 1 ? "s" : ""}, this sends {auto.length} of {tot.length} orders on its own{auto.length ? ` (${money(auto.reduce((a, b) => a + b, 0))})` : ""}; the rest wait for a person.</>}
                {s.auto_po_limit > s.approval_threshold && <> Orders over the {money(s.approval_threshold)} approval limit still go to the line manager, so this works as {money(lim)}.</>}
              </>}
              control={<Toggle label="Send purchase orders on their own" on={s.auto_po_limit > 0} disabled={ro} onChange={(v) => set("auto_po_limit", v ? 700 : 0)} />} />
            <Row muted={off} title="Keep the line manager posted"
              control={<Toggle label="Keep the line manager posted" on={!!s.auto_internal} disabled={ro} onChange={(v) => set("auto_internal", +v)} />} />
          </Section>

          <Section id="approve" icon={UserCheck} tone="violet" title="Who approves what" help={<>Always need a person, whatever the settings: answers to suppliers, store transfers, overstock plans and orders over {money(s.approval_threshold)}.</>}>
            <div className="grid grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] gap-x-6 py-2 text-12 font-medium text-ink-3"><span>When</span><span>Who approves</span></div>
            {approvals.map(([when, who, byAgent], i) => (
              <div key={i} className="grid grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] gap-x-6 items-center min-h-12 py-2 text-14">
                <span>{when}</span>
                <span><Who who={off && byAgent ? "Operator (automatic sending is off)" : who} agent={!!byAgent && !off} /></span>
              </div>
            ))}
          </Section>

        </div>
        <div className="flex flex-col gap-4 min-w-0">
          <Section id="mail" icon={Mail} tone="amber" title="Email" help="The agent's mailbox: where orders go out from and replies come in.">
            <EmailRows admin={!ro} />
          </Section>

          <Section icon={Archive} tone="grey" title="Original files" help="Every email and file, sent and received, kept as it was.">
            <Row title={`Keep the original of every email and file for ${s.keep_months} months`}
              help="Filed under the order number. Each file gets a fingerprint, so you can show it wasn't changed."
              control={<span className="inline-flex items-center gap-1 text-12 text-ink-3"><Lock className="size-3.5" strokeWidth={1.75} />Always on</span>} />
            <Row title="Read attached Excel, CSV and PDF files"
              help="The agent compares them with the order. Scanned PDFs and photos are kept for a person to look at (no OCR)."
              control={<Toggle label="Read attached files" on={!!s.read_attachments} disabled={ro} onChange={(v) => set("read_attachments", +v)} />} />
            <Row title={<>If a supplier confirms without a document, ask for one on orders over<Num value={s.ask_document_over} prefix="$" step={100} disabled={ro} label="Ask for a document over" onChange={(v) => set("ask_document_over", v)} /></>}
              help="The order shows “confirmed, no document” until it arrives."
              control={<Toggle label="Ask for a document" on={!!s.ask_for_document} disabled={ro} onChange={(v) => set("ask_for_document", +v)} />} />
          </Section>

          <Section id="plan" icon={Calculator} tone="blue" title="Planning" help="How the agent sizes orders and moves.">
            {!planning ? (
              <Row title={<span className="text-ink-2">Safety stock {s.safety_days} days · overstock above {s.overstock_days} days · stores give stock above {s.transfer_keep_days ?? 10} days · order size by EOQ ·
                forecast: {s.forecast_model && s.forecast_model !== "auto" ? s.forecast_model : `best in backtest${fc?.used ? ` (${fc.used})` : ""}`}</span>}
                control={<Button onClick={() => setPlanning(true)}>{ro ? "Details" : "Change"}</Button>} />
            ) : (
              <>
                <Row title={<>Reorder when stock at delivery falls below<Num value={s.safety_days} suffix="days" disabled={ro} label="Safety stock in days" onChange={(v) => set("safety_days", v)} />of stock</>}
                  help="Days of stock = units ÷ average daily forecast over the next 28 days, the same unit as every lead time. Stock on order counts. The order is the largest of EOQ (the cheapest order size given the order fee and holding cost), the minimum order and the amount short of safety stock, in whole cases." />
                <Row title={<>Call it overstock above<Num value={s.overstock_days} suffix="days" disabled={ro} label="Overstock line in days" onChange={(v) => set("overstock_days", v)} />of stock</>}
                  help="Overstock goes to merchandising in the overstock plan (discount, promotion or other stores)." />
                <Row title={<>A store can give another store its stock above<Num value={s.transfer_keep_days ?? 10} suffix="days" disabled={ro} label="Days a store keeps" onChange={(v) => set("transfer_keep_days", v)} />of stock</>}
                  help="When a store is short, the agent looks at the other stores first, then the supplier. Days of stock = units on the shelf ÷ average daily forecast over the next 28 days; a store gives (days of stock − this line) × daily forecast, and only when moving costs less than buying. The line is fixed, so stores never feed each other in a loop: a store does not give and receive in the same plan, and one that gives is reordered on the next stock count if it needs to be." />
                <Row title={<>Plan with
                  <select value={s.forecast_model || "auto"} disabled={ro} onChange={(e) => set("forecast_model", e.target.value)} aria-label="Forecast the plan uses"
                    className="mx-1 h-7 px-2 rounded-ctl bg-surface ring-1 ring-inset ring-line-strong text-14 font-medium outline-none focus:ring-ink align-middle max-w-full">
                    <option value="auto">the forecast with the lowest backtest error{fc?.used && (!s.forecast_model || s.forecast_model === "auto") ? ` (now ${fc.used})` : ""}</option>
                    {(fc?.models ?? []).map((m) => <option key={m.model} value={m.model}>{m.model}{m.wape != null ? ` · WAPE ${Math.round(m.wape * 100)}%` : ""}</option>)}
                  </select></>}
                  help="Takes effect on the next run. The scores are on Data, Forecast." />
                <div className="py-3"><button onClick={() => setPlanning(false)} className={clsx("text-14", link)}>Show less</button></div>
              </>
            )}
          </Section>

          <Section icon={Users} tone="grey" title="Team" help="Who reviews, who signs off and who sets the rules.">
            <Row
              title={<span className="inline-flex items-center gap-3">
                <span className="flex -space-x-1.5">
                  {people.slice(0, 5).map((m) => (
                    <span key={m.key} className="size-7 rounded-full bg-avatar text-ink grid place-items-center text-12 font-semibold ring-2 ring-surface">{m.display_name.slice(0, 1)}</span>
                  ))}
                </span>
                <span className="text-ink-2">{people.length} people · operator, line manager, admin</span>
              </span>}
              control={<button onClick={() => setShowTeam(!showTeam)} className={clsx("text-14", link)}>{showTeam ? "Hide" : "Show"}</button>} />
            {showTeam && (
              <>
                {team?.map((m) => (
                  <div key={m.key} className={clsx("flex items-center gap-4 py-3 text-14", !m.active && "opacity-50")}>
                    <span className="size-7 rounded-full bg-avatar text-ink grid place-items-center text-12 font-semibold shrink-0">{m.display_name.slice(0, 1)}</span>
                    <div className="flex-1 min-w-0"><div className="truncate font-medium">{m.display_name.split(" (")[0]}</div>{(m.email || m.username) && <div className="text-12 text-ink-3 truncate">{m.email || m.username}</div>}</div>
                    <span className="text-ink-3 text-14 text-right">{ROLE[m.role] ?? m.role}</span>
                  </div>
                ))}
                <p className="py-3 text-12 text-ink-3">The admin adds people and resets passwords on the server: <span className="font-medium text-ink-2">python seed_users.py</span> and <span className="font-medium text-ink-2">python reset_password.py &lt;name&gt;</span>.</p>
              </>
            )}
            <Row title="Demo: switch between Olivia, Max and Ada in one click"
              help="No password on the sign-in page or in the account menu. Turn it off on a shared server."
              control={<Toggle label="Demo account switch" on={!!s.demo_switch} disabled={ro} onChange={(v) => set("demo_switch", +v)} />} />
          </Section>

        </div>
        </div>
          <Section icon={History} tone="grey" title="History" help="Everything the agent and the team did, newest first.">
            <div className="py-3">
              <button onClick={() => setShowLog(!showLog)} aria-expanded={showLog} className="inline-flex items-center gap-2 text-14 font-medium text-ink-2 hover:text-ink">
                <ChevronRight className={clsx("size-4 text-ink-3 transition-transform", showLog && "rotate-90")} strokeWidth={2} />
                {showLog ? "Hide the history" : "Show the history"}
              </button>
            </div>
            {showLog && (log ? log.map((a) => (
              <div key={a.id} className="grid grid-cols-[56px_112px_minmax(0,1fr)] max-md:grid-cols-[48px_minmax(0,1fr)] gap-x-3 py-2.5 text-14">
                <span className="text-12 leading-5 text-ink-3 tabular-nums" title={a.at}>{ago(a.at)}</span>
                <span className="truncate font-medium max-md:hidden">{a.username === "agent" ? "the agent" : a.username}</span>
                <span className="min-w-0 text-ink-2"><span className="md:hidden font-medium text-ink">{a.username === "agent" ? "the agent" : a.username} </span>{a.action}{a.detail && <span className="text-ink-3"> · {String(a.detail).slice(0, 110)}</span>}</span>
              </div>
            )) : <div className="py-3"><Spinner /></div>)}
          </Section>
        </div>
      </div>

      {!ro && (dirty || saved) && (
        <div className="sticky bottom-0 z-10 bg-page border-t border-line">
          <div className="max-w-[1440px] mx-auto px-8 max-md:px-4 py-3 flex flex-wrap items-center gap-3">
            {dirty && <Button variant="primary" loading={busy} onClick={save}>Save changes</Button>}
            {dirty && <Button variant="ghost" onClick={() => { setEdits({}); setSaved(""); }}>Undo</Button>}
            {saved && <span className="text-14 text-ink-2">{saved}</span>}
          </div>
        </div>
      )}
    </div>
  );
}

