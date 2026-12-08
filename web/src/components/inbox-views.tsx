"use client";

import clsx from "clsx";
import {
  ArrowDownLeft, ArrowLeft, ArrowUpRight, Check, ChevronDown, ChevronRight, ChevronUp, CornerUpLeft, FileSpreadsheet, Flag,
  MessageSquare, Paperclip, Pencil, ShieldCheck, X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import useSWR from "swr";
import { agoText, api, approveMany, fetcher, post, type Card as CardT, type Explain, type Me, type Step as PlanStep } from "@/lib/api";
import { ApprovalChain, chainFor } from "./approval";
import { clicked, sendGift } from "./holiday";
import { FilesCard, type FileCard } from "./files";
import { usePeople } from "./shell";
import { Button, fmt, Modal, rich, Spinner, StateTag } from "./ui";
import { Why } from "./why";

// ---------- shapes ----------
export type InCard = {
  id: number; direction: "in"; received_at: string; source: string; from: string; supplier: string; po: string | null;
  po_message_id: number | null; intent: string; intent_label: string; summary: string; new_date?: string | null;
  status: "needs" | "handled" | "unmatched"; status_label: string; follow_ups: number; open: number;
};
type Gate = { why: string; who: string; next: string };
export type MessageDetail = CardT & {
  kind_label: string; to_name: string; to_addr: string; subject: string; opening: string; closing: string;
  table_html: string; attachment_name?: string | null; comment?: string | null; check_note?: string | null; llm_used: boolean;
  submitted_by?: string | null; approved_by?: string | null; sent_at?: string | null; explain: Explain; actions: string[]; needs_answer: boolean;
  po_message_id: number | null; files: FileCard[]; gate: Gate | null; audit: string;
};
type FollowUp = { id: number; kind: string; title: string; why: string; status: string; status_label: string; counterpart: string; by_agent: boolean; value: string;
  can_approve?: boolean; held?: boolean; hold_reason?: string | null; store?: string; units?: number; ordered_units?: number;
  new_date?: string; old_date?: string; lines?: { item_id: string; ordered: number; units: number; later?: number; later_date?: string }[] | null };
type ReplyDetail = InCard & {
  subject: string; body: string; method: string; changes: { item_id: string; units: number; rest_date?: string }[]; follow: FollowUp[];
  files: FileCard[]; po_value: string | null; po_supplier_status: string | null;
};
type Ev = { at: string; direction: "in" | "out"; label: string; id?: number; reply_id?: number; title: string; why?: string; body?: string;
  to: string; status: string; status_label: string; by_agent?: boolean; intent_label?: string; value?: string };
type TraceStep = { id: number; agent: string; step: string; detail: string; status: string; at: string; actor?: string };
type Thread = { po: string; supplier: string; value: string; delivery_by: string; supplier_status?: string; supplier_note?: string;
  status_label: string; events: Ev[]; files: FileCard[]; run_id: number; steps: TraceStep[] };
type Msg = { id: number; opening: string; subject: string; closing: string; status: string; actions: string[] };

const AGENT_NAME: Record<string, string> = { intake: "Intake", stock: "Stock", planner: "Planner", writer: "Writer", policy: "Rules",
  reply: "Reply reader", chat: "Chat" };
const SOURCE: Record<string, string> = { imap: "by email", pasted: "added by hand", simulated: "simulated" };
/** What came back that changes the plan (a delay, fewer units, can't supply) is a problem: amber words. */
export const PROBLEM_INTENTS = new Set(["delay", "quantity_change", "cannot_supply"]);
// the sentence ends at a period followed by a space or the end, not at the decimal point in "(3.4 vs 2.1 a day)"
export const FLAG_RE = /(Forecasts disagree on .+?\.(?=\s|$)(?: Check those quantities\.)?)/;
const LIMIT_RE = / ?(Over the \$[\d,]+ limit, so the line manager signs off\.|The line manager signs off \(it was over the limit in force when it was planned\)\.)/;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** "since 2026-12-01 00:12" in a backend sentence reads "since Tue Dec 1, 12:12 AM". */
export const when = (s: string) => s.replace(/(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(?::\d{2})?/g, (_, d: string, t: string) => `${fmt.day(d)}, ${fmt.time(`${d} ${t}`)}`);
const field = "w-full rounded-ctl bg-surface px-3 py-2 text-14 ring-1 ring-inset ring-line-strong outline-none focus:ring-ink placeholder:text-ink-3";

// ---------- the reader frame: the kicker with the pager, the scroll edge, the approval path ----------
export type Nav = { pos: number; total: number; go: (dir: number) => void };
/** How a view sits in the reader: the pager over the list, Back to the email it was opened from, Close on a sheet. */
export type Frame = { nav?: Nav | null; onBack?: (() => void) | null; onClose: () => void };

function IconBtn({ label, onClick, disabled, className, children }: { label: string; onClick: () => void; disabled?: boolean; className?: string; children: ReactNode }) {
  return (
    <button onClick={onClick} disabled={disabled} aria-label={label} title={label}
      className={clsx("size-7 rounded-ctl grid place-items-center text-ink-3 hover:bg-subtle hover:text-ink disabled:opacity-40 disabled:hover:bg-transparent [&_svg]:size-4", className)}>
      {children}
    </button>
  );
}
const Sep = () => <span className="text-ink-4 font-normal" aria-hidden="true">·</span>;
/** A workflow state in grey words; sent gets the small green check (done), a failed send is red. */
function Status({ status, label, className }: { status: string; label: string; className?: string }) {
  if (status === "sent") {
    return <span className={clsx("inline-flex items-center gap-1 text-12 text-ink-3 whitespace-nowrap", className)}><Check className="size-3.5 text-accent" strokeWidth={2.25} />{label}</span>;
  }
  return <StateTag label={label} className={clsx(status === "send_failed" && "text-risk-ink", className)} />;
}

function Kicker({ frame, children }: { frame: Frame; children: ReactNode }) {
  const { nav, onBack, onClose } = frame;
  return (
    <div className="flex items-center gap-2 min-h-7 text-12 font-medium text-ink-2">
      {/* phones: the reader is a page of its own, so the way back sits on the left */}
      <button onClick={onBack ?? onClose} className="md:hidden -ml-1.5 inline-flex items-center gap-1 h-7 px-1.5 rounded-ctl text-ink-2 hover:bg-subtle">
        <ArrowLeft className="size-4" strokeWidth={1.75} />{onBack ? "Back" : "Inbox"}
      </button>
      {onBack && (
        <button onClick={onBack} className="max-md:hidden -ml-1.5 inline-flex items-center gap-1 h-7 px-1.5 rounded-ctl text-ink-3 hover:bg-subtle hover:text-ink">
          <ArrowLeft className="size-3.5" strokeWidth={1.75} />Back
        </button>
      )}
      <span className={clsx("min-w-0 flex items-center gap-2 overflow-hidden whitespace-nowrap", "max-md:hidden")}>{children}</span>
      <span className="ml-auto flex items-center gap-1 text-ink-3 font-normal shrink-0">
        {nav && nav.pos > 0 && (
          <>
            <span className="mr-1 tabular-nums @max-[560px]:hidden">{nav.pos} of {nav.total}</span>
            <IconBtn label="Previous email" onClick={() => nav.go(-1)} disabled={nav.pos <= 1}><ChevronUp /></IconBtn>
            <IconBtn label="Next email" onClick={() => nav.go(1)} disabled={nav.pos >= nav.total}><ChevronDown /></IconBtn>
          </>
        )}
        <IconBtn label="Close" onClick={onClose} className="max-md:hidden wide:hidden"><X /></IconBtn>
      </span>
    </div>
  );
}

/** While more sits below, the scroll area's last 24px fade and the decision bar casts a hairline shadow (as on Home). */
function useEdge() {
  const scroll = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const edge = () => {
    const sc = scroll.current;
    if (!sc) return;
    const more = sc.scrollTop + sc.clientHeight < sc.scrollHeight - 2;
    sc.classList.toggle("fade-bottom", more);
    bar.current?.classList.toggle("shadow-lift", more);
  };
  useEffect(() => {
    edge();
    const ro = new ResizeObserver(() => edge());
    if (scroll.current) ro.observe(scroll.current);
    if (scroll.current?.firstElementChild) ro.observe(scroll.current.firstElementChild);
    return () => ro.disconnect();
  });
  return { scroll, bar, edge };
}

type PathStep = { who: string; why: string; state: "done" | "now" | "next"; tone?: "risk" };
function Point({ state }: { state: PathStep["state"] }) {
  if (state === "done") {
    return <span className="mt-0.5 size-4 rounded-full bg-accent grid place-items-center"><Check className="size-2.5 text-on-accent" strokeWidth={3.5} /></span>;
  }
  if (state === "now") {
    return <span className="mt-0.5 size-4 rounded-full bg-surface ring-[1.5px] ring-inset ring-ink grid place-items-center"><span className="size-1.5 rounded-full bg-ink" /></span>;
  }
  return <span className="mt-0.5 size-4 rounded-full bg-surface ring-[1.5px] ring-inset ring-line-strong" />;
}
/** A vertical path beside the email on wide readers; one row above it on narrow ones. */
function Path({ title, steps }: { title: string; steps: PathStep[] }) {
  return (
    <div>
      <div className="text-12 font-medium text-ink-3">{title}</div>
      <ol className="mt-3 @max-[820px]:mt-2 @max-[820px]:flex @max-[820px]:flex-wrap @max-[820px]:gap-x-8 @max-[820px]:gap-y-2">
        {steps.map((s, i) => (
          <li key={i} className="relative grid grid-cols-[16px_minmax(0,1fr)] gap-x-3 pb-4 last:pb-0 @max-[820px]:pb-0">
            {i < steps.length - 1 && <span aria-hidden="true" className="absolute left-[7.5px] top-5 bottom-0.5 w-px bg-line-strong @max-[820px]:hidden" />}
            <Point state={s.state} />
            <div className="min-w-0">
              <div className="text-14 font-medium">{s.who}</div>
              <div className={clsx("text-12", s.tone === "risk" ? "text-risk-ink" : "text-ink-3")}>{s.why}</div>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** The two-column body of a reader: the document, and the path in a side column (above it when narrow). */
function Body({ doc, side }: { doc: ReactNode; side?: ReactNode }) {
  if (!side) return <div className="px-8 pb-8 border-t border-line @max-[820px]:px-6 @max-[560px]:px-4"><div className="min-w-0">{doc}</div></div>;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_200px] gap-x-8 px-8 pb-8 border-t border-line @max-[820px]:grid-cols-1 @max-[820px]:px-6 @max-[560px]:px-4">
      <div className="min-w-0">{doc}</div>
      <aside className="sticky top-0 self-start pt-6 @max-[820px]:static @max-[820px]:order-first @max-[820px]:pt-4 @max-[820px]:pb-4 @max-[820px]:border-b @max-[820px]:border-line">
        {side}
      </aside>
    </div>
  );
}
const headPad = "px-8 pt-6 pb-6 @max-[820px]:px-6 @max-[560px]:px-4 @max-[560px]:pt-3 @max-[560px]:pb-4";

function Title({ children, value }: { children: ReactNode; value?: ReactNode }) {
  return (
    <div className="mt-3 flex items-baseline justify-between gap-6 @max-[560px]:flex-col @max-[560px]:gap-1">
      <h2 className="text-28 @max-[560px]:text-20 font-semibold tracking-[-0.022em] @max-[560px]:tracking-[-0.01em] text-balance">{children}</h2>
      {value && <span className="text-28 @max-[560px]:text-20 font-semibold tracking-[-0.022em] whitespace-nowrap [font-variant-numeric:proportional-nums]">{value}</span>}
    </div>
  );
}

function DocRow({ k, children, first }: { k: string; children: ReactNode; first?: boolean }) {
  return (
    <div className={clsx("grid grid-cols-[72px_minmax(0,1fr)] items-center min-h-10 py-2 text-14", !first && "border-t border-line")}>
      <span className="text-ink-3">{k}</span><div className="min-w-0">{children}</div>
    </div>
  );
}

// ISO dates and PO ids never break at their hyphens
const KEEP = /(\d{4}-\d{2}-\d{2}|PO-\d{8}-[A-Z0-9-]+)/;
function Paras({ text, className }: { text: string; className?: string }) {
  return (
    <div className={clsx("space-y-4", className)}>
      {text.split(/\n\n+/).map((p, i) => (
        <p key={i}>{p.split("\n").map((line, j) => (
          <span key={j}>{j > 0 && <br />}{line.split(KEEP).map((x, k) => (k % 2 ? <span key={k} className="whitespace-nowrap">{x}</span> : x))}</span>
        ))}</p>
      ))}
    </div>
  );
}

// ---------- the email's table: parsed from the HTML the agent sends, shown as a quiet table ----------
type Parsed = { head: string[]; rows: string[][]; totals: [string, string][] };
function parseTables(html: string): Parsed | null {
  if (!html || typeof DOMParser === "undefined") return null;
  const doc = new DOMParser().parseFromString(html, "text/html");
  const read = (t: Element) => [...t.querySelectorAll("tr")].map((tr) => [...tr.querySelectorAll("th, td")].map((c) => (c.textContent ?? "").trim()));
  const [first, ...rest] = [...doc.querySelectorAll("table")].map(read);
  if (!first?.length) return null;
  const totals: [string, string][] = [];
  rest.forEach((t) => { if (t[0]?.length === 2) t.slice(1).forEach(([k, v]) => totals.push([k, v ?? ""])); });
  return { head: first[0], rows: first.slice(1), totals };
}
const LEFT = new Set(["Ship to", "Item", "Send to", "Store", "From", "To"]);

function EmailTable({ html, steps }: { html: string; steps: PlanStep[] }) {
  const t = useMemo(() => parseTables(html), [html]);
  if (!t) return html ? <div className="email-table overflow-x-auto" dangerouslySetInnerHTML={{ __html: html }} /> : null;
  const iItem = t.head.indexOf("Item"), iShip = t.head.indexOf("Ship to");
  const flags = new Map(steps.filter((s) => s.disagree).map((s) => [`${s.item}|${s.store}`, s]));
  return (
    <>
      <div className="my-4 overflow-x-auto thin-scroll">
        <table className="w-full">
          <thead>
            <tr>
              {t.head.map((h, i) => (
                <th key={i} className={clsx("pb-2 pl-3 text-12 font-medium text-ink-3 whitespace-nowrap border-b border-line",
                  LEFT.has(h) ? "text-left" : "text-right", i === t.head.length - 1 && "pr-3")}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {t.rows.map((r, j) => {
              const step = iItem >= 0 && iShip >= 0 ? flags.get(`${r[iItem]}|${r[iShip]}`) : undefined;
              return (
                <tr key={j} className={clsx(step && "bg-warn-soft")}>
                  {r.map((v, i) => (
                    <td key={i} className={clsx("h-10 py-2 pl-3 text-14 whitespace-nowrap border-b border-line",
                      LEFT.has(t.head[i]) ? "text-left" : "text-right", i === r.length - 1 && "pr-3",
                      i === 0 && step && "shadow-[inset_2px_0_0_var(--color-warn)]")}>
                      {LEFT.has(t.head[i]) ? <span className="code">{v}</span> : v}
                      {step && i === iItem && (
                        <span title={`Forecasts disagree: ${step.per_day} vs ${step.others_day} a day`} className="inline-flex align-[-2px] ml-2 text-warn">
                          <Flag className="size-3.5" strokeWidth={2} aria-label="Forecasts disagree" />
                        </span>
                      )}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {!!t.totals.length && (
        <div className="ml-auto mt-2 w-[264px] max-w-full">
          {t.totals.map(([k, v]) => (
            <div key={k} className={clsx("flex justify-between gap-4 px-3 py-1 text-14",
              k === "Total" ? "mt-1 pt-2 border-t border-line text-ink font-semibold" : "text-ink-2")}>
              <span>{k}</span><span>{v}</span>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

// ---------- one drafted email ----------
type Draft = { subject: string; opening: string; closing: string };

export function MessageView({ id, frame, onChanged, openOrder }: { id: number; frame: Frame; onChanged: () => void; openOrder: (po: number) => void }) {
  const { data: me } = useSWR<Me>("/me", fetcher);
  const { data: d, mutate } = useSWR<MessageDetail>(`/messages/${id}`, fetcher);
  const people = usePeople();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [comment, setComment] = useState("");
  const [ask, setAsk] = useState<"reject" | "return" | "tell" | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [why, setWhy] = useState(false);
  const { scroll, bar, edge } = useEdge();

  if (!d) return <div className="flex-1"><Spinner /></div>;
  const role = me?.user.role;
  const isMgr = role === "line_manager";
  const canEdit = d.actions.includes("edit");
  const editing = canEdit && (draft !== null || d.needs_answer);
  const cur: Draft = draft ?? { subject: d.subject, opening: d.opening, closing: d.closing };
  const set = (k: keyof Draft, v: string) => setDraft({ ...cur, [k]: v });

  async function act(path: string, body: object) {
    const from = path === "approve" ? clicked() : null;     // the holiday scene's present flies from here
    setBusy(true);
    setMsg(null);
    try {
      const r = await post<{ label?: string; status: string }>(`/messages/${id}/${path}`, { ...body, expect: d?.status });
      sendGift(from);
      setMsg({ ok: true, text: r.label ?? (r.status === "rejected" ? "Rejected" : "Returned to the operator") });
      setAsk(null);
      setDraft(null);
      mutate();
      onChanged();
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }
  async function tell() {
    setBusy(true);
    setMsg(null);
    try {
      const r = await post<{ ok: boolean; note: string }>(`/messages/${id}/redraft`, { instruction: comment, expect: d?.status });
      setMsg({ ok: r.ok, text: r.note });
      if (r.ok) { setComment(""); setAsk(null); setDraft(null); mutate(); }
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  // the header: kind and code, the title with the amount, one reason line, the flag line if any
  const f = d.explain.facts as Record<string, unknown>;
  const po = typeof f.po_id === "string" ? f.po_id : null;
  // the amount and the delivery date belong to the order or the move itself, not to an answer about it
  const total = d.kind === "supplier_po" && typeof f.total === "number" ? fmt.usd(f.total, 2) : d.value;
  const dis = d.why.match(FLAG_RE);
  const rest = d.why.replace(dis ? dis[1] : "", "").replace(LIMIT_RE, "").trim();
  const by = d.kind === "supplier_po" ? (f.delivery_by as string | undefined) : d.kind === "transfer" ? (f.arrive_by as string | undefined) : undefined;
  const cc = Array.isArray(f.cc) ? (f.cc as string[]) : [];

  // the approval path: who approves, in order, and who gets the email
  const st = d.status;
  const limit = d.gate?.why.match(/over the (\$[\d,]+) limit/i);
  const mgWhy = limit ? `Over the ${limit[1]} limit` : d.kind === "transfer" ? "Store moves always need the line manager"
    : d.kind === "overstock_plan" ? "Overstock lists always need the line manager" : "Signs off after the operator";
  const chain = chainFor({
    status: st, needsManager: !!d.needs_manager, role, me: me?.user.username, operator: people.operator, manager: people.manager,
    to: d.to_name, byAgent: d.approved_by === "agent", submittedBy: d.submitted_by, approvedBy: d.approved_by, sentAt: d.sent_at, managerWhy: mgWhy,
  });

  const open = !!d.actions.length && !msg?.ok;
  const approveLabel = st === "pending_manager" || !d.needs_manager ? "Approve and send" : `Approve, send to ${cap(people.manager)}`;
  const word = st === "pending_manager" && isMgr && d.actions.includes("approve") ? "Waits for your sign-off" : d.status_label ?? st;

  const doc = (
    <>
      <div className="py-1 border-b border-line">
        <DocRow k="To" first>{d.to_name} <span className="text-ink-3">&lt;{d.to_addr || "no address"}&gt;</span></DocRow>
        {!!cc.length && <DocRow k="Cc"><span className="text-ink-2">{cc.join(", ")}</span></DocRow>}
        <DocRow k="Subject">
          {editing ? <input value={cur.subject} onChange={(e) => set("subject", e.target.value)} aria-label="Subject" className={clsx(field, "py-1.5")} />
            : <Paras text={d.subject} />}
        </DocRow>
        {d.attachment_name && (
          <DocRow k="Attached">
            <span className="inline-flex items-center gap-2 h-7 pl-2 pr-3 rounded-ctl ring-1 ring-inset ring-line-strong text-12 font-medium">
              <FileSpreadsheet className="size-3.5 text-ink-3" strokeWidth={1.75} />{d.attachment_name}
            </span>
          </DocRow>
        )}
      </div>
      <div className="pt-6 pb-2 text-14 leading-6">
        {editing ? <textarea value={cur.opening} onChange={(e) => set("opening", e.target.value)} rows={6} aria-label="Opening" className={clsx(field, "leading-6")} />
          : <Paras text={d.opening} />}
        <EmailTable html={d.table_html} steps={d.explain.steps} />
        {editing ? <textarea value={cur.closing} onChange={(e) => set("closing", e.target.value)} rows={3} aria-label="Closing" className={clsx(field, "mt-4 leading-6")} />
          : <Paras text={d.closing} className="mt-4" />}
      </div>
      <p className="mt-6 pt-3 border-t border-line flex items-center gap-2 text-12 text-ink-3">
        <ShieldCheck className="size-3.5 shrink-0 text-accent" strokeWidth={1.75} />
        {d.check_note ?? (d.llm_used ? "LLM wording" : "Template wording")}. The numbers come from the plan and are locked.
      </p>
      {!!d.explain.steps.length && (
        <div className="mt-6 border-y border-line">
          <button onClick={() => setWhy(!why)} aria-expanded={why}
            className="w-full flex items-center gap-2 h-12 text-left text-14 font-medium text-ink-2 hover:text-ink">
            <ChevronRight className={clsx("size-4 shrink-0 text-ink-3 transition-transform", why && "rotate-90")} strokeWidth={2} />
            {why ? "Hide the numbers behind this" : "Show the numbers behind this"}
            <span className="ml-auto text-12 font-normal text-ink-3">{fmt.n0(d.explain.steps.length + (d.explain.more ?? 0))} {d.explain.steps.length + (d.explain.more ?? 0) === 1 ? "line" : "lines"}</span>
          </button>
          {why && <div className="pb-4"><Why data={d.explain} /></div>}
        </div>
      )}
      {!!d.files.length && <div className="mt-8"><FilesCard files={d.files} poId={d.po_message_id} poRef={po} /></div>}
    </>
  );

  return (
    <>
      <div ref={scroll} onScroll={edge} className="relative flex-1 min-h-0 overflow-y-auto thin-scroll">
        <div>
          <header className={headPad}>
            <Kicker frame={frame}>
              <span>{d.kind_label}</span>
              {po && <><Sep /><span className="font-normal">{po}</span></>}
              {d.po_message_id && (
                <><Sep /><button onClick={() => openOrder(d.po_message_id!)} className="font-medium text-ink-2 underline decoration-line-strong underline-offset-[3px] hover:text-ink hover:decoration-ink-3">Whole order</button></>
              )}
            </Kicker>
            <Title value={total}>{rich(d.title)}</Title>
            {(rest || by) && (
              <p className="mt-1 text-14 text-ink-2 text-pretty">
                {rich(rest)}{rest && by && <span className="mx-2 text-ink-4" aria-hidden="true">·</span>}
                {by && <span className="whitespace-nowrap">{d.kind === "supplier_po" ? "delivery by" : "arrives by"} {fmt.day(by)}</span>}
              </p>
            )}
            {dis && (
              <p className="mt-3 flex gap-2 items-start text-14 text-warn-ink">
                <Flag className="size-4 mt-0.5 shrink-0 text-warn" strokeWidth={2} /><span>{rich(dis[1])}</span>
              </p>
            )}
            {st === "returned" && d.comment && (
              <p className="mt-3 flex gap-2 items-start text-14 text-ink-2">
                <CornerUpLeft className="size-4 mt-0.5 shrink-0 text-ink-3" strokeWidth={1.75} />
                <span><b className="font-medium text-ink">{cap(people.manager)} returned it:</b> {d.comment}</span>
              </p>
            )}
            {chain.length ? (
              <div className="mt-5 flex items-center gap-x-4 gap-y-2 rounded-panel bg-subtle px-3 py-2.5 @max-[820px]:flex-col @max-[820px]:items-start">
                <span className="shrink-0 pl-1 text-12 font-medium text-ink-3">Approval chain</span>
                <ApprovalChain steps={chain} />
              </div>
            ) : (d.audit || d.status_label) && <p className="mt-4 text-12 text-ink-3">{when(d.audit || d.status_label || "")}</p>}
          </header>
          <Body doc={doc} />
        </div>
      </div>

      {/* the decision bar */}
      <div ref={bar} className="shrink-0 relative z-[2] flex items-center gap-2 px-6 py-3 border-t border-line bg-surface transition-shadow @max-[700px]:flex-wrap @max-[560px]:px-4 @max-[700px]:pb-4">
        {open && ask ? (
          <div className="flex-1 flex flex-wrap items-center gap-2">
            {/* a rewrite the agent would not make (a new date or quantity) says why, right above the box */}
            {msg && !msg.ok && (
              <p role="status" className="basis-full flex items-start gap-1.5 rounded-ctl bg-warn-soft px-2.5 py-1.5 text-12 text-warn-ink text-pretty">
                <ShieldCheck className="size-3.5 mt-px shrink-0" strokeWidth={2} /><span>{msg.text}</span>
              </p>
            )}
            <input autoFocus value={comment} onChange={(e) => setComment(e.target.value)} aria-label={ask === "tell" ? "What should the agent change?" : "Note"}
              onKeyDown={(e) => {
                if (e.key === "Escape") { setAsk(null); setComment(""); }
                if (e.key === "Enter" && (comment.trim() || ask === "reject")) { if (ask === "tell") tell(); else act(ask, { comment }); }
              }}
              placeholder={ask === "tell" ? "e.g. Shorter, and mention the delivery is urgent" : ask === "return" ? `Note for ${cap(people.operator)}: they can reword it or reject it` : "Why are you rejecting it? (optional)"}
              className={clsx(field, "flex-1 min-w-0 h-8 py-0 @max-[560px]:basis-full")} />
            <Button variant="dark" loading={busy} disabled={ask !== "reject" && !comment.trim()} className="@max-[560px]:flex-1"
              onClick={() => (ask === "tell" ? tell() : act(ask, { comment }))}>{ask === "tell" ? "Rewrite" : ask === "return" ? "Return" : "Reject"}</Button>
            <Button variant="ghost" className="@max-[560px]:flex-1" onClick={() => { setAsk(null); setComment(""); }}>Cancel</Button>
          </div>
        ) : (
          <>
            <div className="flex-1 min-w-0 mr-2 @max-[700px]:basis-full @max-[700px]:mr-0 @max-[700px]:mb-1">
              {msg ? (
                <p className={clsx("flex items-center gap-1 text-12 font-medium", msg.ok ? "text-accent-ink" : "text-risk-ink")}>
                  {msg.ok && <Check className="size-3.5 shrink-0" strokeWidth={2.25} />}<span className="min-w-0">{msg.text}</span>
                </p>
              ) : editing ? (
                <p className="text-12 text-ink-3">Editing the wording. The numbers stay as planned.</p>
              ) : (
                <div className="flex items-center gap-2 min-w-0">
                  {/* once decided, the audit line says it all ("Approved by Max after Olivia"); before, the state */}
                  {!open && d.audit ? <Status status={st} label={when(d.audit)} className="min-w-0 truncate" /> : <Status status={st} label={word} />}
                </div>
              )}
            </div>
            {open && (
              <>
                {d.actions.includes("reject") && !editing && <Button variant="ghost" className="@max-[700px]:flex-auto" onClick={() => setAsk("reject")}>Reject</Button>}
                {d.actions.includes("return") && (
                  <Button className="@max-[700px]:flex-auto" onClick={() => setAsk("return")}><CornerUpLeft className="size-4" strokeWidth={1.75} />Return with a comment</Button>
                )}
                {canEdit && !d.needs_answer && !editing && !!me?.llm && (
                  <Button className="@max-[700px]:flex-auto" onClick={() => setAsk("tell")}><MessageSquare className="size-4" strokeWidth={1.75} />Tell the agent…</Button>
                )}
                {canEdit && !editing && (
                  <Button className="@max-[700px]:flex-auto" onClick={() => setDraft({ subject: d.subject, opening: d.opening, closing: d.closing })}>
                    <Pencil className="size-4" strokeWidth={1.75} />Edit
                  </Button>
                )}
                {editing && draft && <Button variant="ghost" className="@max-[700px]:flex-auto" onClick={() => setDraft(null)}>Discard changes</Button>}
                {d.actions.includes("approve") && (
                  <Button variant="primary" loading={busy} className="@max-[700px]:flex-auto @max-[560px]:basis-full" onClick={() => act("approve", editing ? cur : {})}>
                    {!busy && <Check className="size-4" strokeWidth={2.25} />}{approveLabel}
                  </Button>
                )}
              </>
            )}
          </>
        )}
      </div>
    </>
  );
}

// ---------- a reply from a supplier or a store ----------
/** The supplier asked something: the person writes one line, it goes into the drafted reply, and it is sent. */
function AnswerBox({ id, supplier, onDone }: { id: number; supplier: string; onDone: () => void }) {
  const { data: m, mutate } = useSWR<Msg>(`/messages/${id}`, fetcher);
  const [text, setText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  if (!m) return null;
  if (!m.actions.includes("approve") && !msg?.ok) return null;
  // the part a person writes: the [ANSWER] placeholder, or (once returned) the paragraph after the greeting and thanks
  const paras = m.opening.split("\n\n");
  const placeholder = /\[ANSWER[^\]]*\]/.test(m.opening);
  const at = placeholder ? -1 : Math.max(paras.length - 1, 0);
  const value = text ?? (placeholder ? "" : paras[at] ?? "");
  async function send() {
    if (!m) return;
    setBusy(true);
    setMsg(null);
    try {
      const opening = placeholder ? m.opening.replace(/\[ANSWER[^\]]*\]/, value.trim())
        : paras.map((p, i) => (i === at ? value.trim() : p)).join("\n\n");
      const r = await post<{ label?: string }>(`/messages/${id}/approve`, { subject: m.subject, opening, closing: m.closing, expect: m.status });
      setMsg({ ok: true, text: r.label ?? "Sent" });
      mutate();
      onDone();
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }
  async function noReply() {
    setBusy(true);
    setMsg(null);
    try {
      await post(`/messages/${id}/reject`, { comment: "No reply needed", expect: m?.status });
      setMsg({ ok: true, text: "No reply sent" });
      mutate();
      onDone();
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="mt-8">
      <h3 className="text-14 font-semibold">Your answer to {supplier}</h3>
      <p className="mt-1 text-12 text-ink-3">The agent doesn&apos;t answer for the company. Your words go into a reply to them.</p>
      {msg?.ok ? (
        <p className="mt-3 flex items-center gap-1 text-14 font-medium text-accent-ink"><Check className="size-4" strokeWidth={2.25} />{msg.text}</p>
      ) : (
        <>
          <textarea value={value} onChange={(e) => setText(e.target.value)} rows={3} aria-label={`Your answer to ${supplier}`}
            placeholder={/^(Store|Line manager|Merchandising)/.test(supplier) ? "e.g. Thanks. We'll check with the supplier and let you know."
              : "e.g. Yes, ship the 48 now and the rest on 5 April."}
            className={clsx(field, "mt-3 leading-6")} />
          {msg && <p className="mt-1 text-12 text-risk-ink">{msg.text}</p>}
          <div className="flex items-center gap-2 mt-3">
            <Button variant="primary" loading={busy} disabled={!value.trim()} onClick={send}>Send</Button>
            <Button disabled={busy} onClick={noReply}>No reply needed</Button>
          </div>
        </>
      )}
    </section>
  );
}

export function ReplyView({ id, frame, openMessage, openThread, onChanged }: {
  id: number; frame: Frame; openMessage: (id: number) => void; openThread: (po: number) => void; onChanged: () => void;
}) {
  const { data: d, mutate } = useSWR<ReplyDetail>(`/replies/${id}`, fetcher);
  const [busy, setBusy] = useState(false);
  const [sure, setSure] = useState(false);
  const [note, setNote] = useState("");
  const [sureSplit, setSureSplit] = useState(false);
  const { scroll, edge } = useEdge();
  if (!d) return <div className="flex-1"><Spinner /></div>;
  const answer = d.follow.find((f) => f.kind === "supplier_answer" && ["draft", "returned"].includes(f.status));
  const sent = d.follow.filter((f) => f.status === "sent").length;
  const others = d.follow.filter((f) => f !== answer);
  // store updates the agent held back (it guessed the split, or the reply also asked something): one check, one approval
  const heldUpdates = others.filter((f) => f.held && !!f.hold_reason && f.kind === "store_update" && f.can_approve)
    .sort((a, b) => String(a.store).localeCompare(String(b.store)));
  const reasons = [...new Set(heldUpdates.map((f) => f.hold_reason).filter(Boolean))];
  const ready = others.filter((f) => f.can_approve && f.kind !== "supplier_answer" && !heldUpdates.includes(f));
  const anyHeld = others.some((f) => f.held && !heldUpdates.includes(f));
  async function approveSplit() {
    if (!sureSplit) { setSureSplit(true); return; }
    const from = clicked();
    setBusy(true);
    setNote("");
    try {
      setNote((await approveMany(heldUpdates.map((f) => ({ id: f.id, status: f.status })))).text);
      sendGift(from, heldUpdates.length);
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setBusy(false);
      setSureSplit(false);
      mutate();
      onChanged();
    }
  }
  async function approveAll() {
    if (!sure) { setSure(true); return; }
    const from = clicked();
    setBusy(true);
    setNote("");
    try {
      setNote((await approveMany(ready.map((f) => ({ id: f.id, status: f.status })))).text);
      sendGift(from, ready.length);
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setBusy(false);
      setSure(false);
      mutate();
      onChanged();
    }
  }
  const store = d.intent === "store_reply";
  const problem = PROBLEM_INTENTS.has(d.intent);
  const readBy = d.method === "llm" ? "the language model, checked by code" : d.method === "-" ? "nobody: kept for a person to read"
    : d.method === "acknowledgement" ? "a rule: a short thank-you, nothing to answer" : d.method;
  const path: PathStep[] = [
    ...(d.po ? [{ who: "Order sent", why: d.po_value ?? d.po, state: "done" as const }] : []),
    { who: d.intent_label, why: `Received ${agoText(d.received_at)}`, state: "done" },
    ...(sent ? [{ who: `${sent} follow-up${sent > 1 ? "s" : ""} sent`, why: [...new Set(d.follow.filter((f) => f.status === "sent").map((f) => f.counterpart))].join(", "), state: "done" as const }] : []),
    answer ? { who: "Your answer", why: `${d.supplier} waits for it`, state: "now" }
      : d.status === "needs" ? { who: "Waits for approval", why: `${d.open || ready.length || heldUpdates.length} drafted`, state: "now" }
      : d.status === "unmatched" ? { who: "No order matched", why: "A person reads it", state: "now", tone: "risk" }
      : { who: "Handled", why: "Nothing waits", state: "done" },
  ];
  const primaryHeld = !answer;
  const primaryReady = !answer && !heldUpdates.length;

  const doc = (
    <>
      <div className="py-1 border-b border-line">
        <DocRow k="From" first>{d.from}</DocRow>
        {d.subject && <DocRow k="Subject"><Paras text={d.subject} /></DocRow>}
        <DocRow k="Read by"><span className="text-ink-2">{readBy}</span></DocRow>
      </div>
      <div className="pt-6 text-14 leading-6 whitespace-pre-wrap">{d.body || <span className="text-ink-3">(no text; see the attached file)</span>}</div>
      {(d.new_date || !!d.changes.length) && (
        <ul className="mt-4 border-t border-line">
          {d.new_date && <li className="flex justify-between gap-4 py-2 border-b border-line text-14"><span className="text-ink-2">{d.changes.some((c) => c.rest_date === d.new_date) ? "The rest comes on" : "New delivery date"}</span><span className="font-medium">{d.new_date}</span></li>}
          {d.changes.map((c) => (
            <li key={c.item_id} className="flex justify-between gap-4 py-2 border-b border-line text-14">
              <span className="code text-ink">{c.item_id}</span><span className="font-medium text-warn-ink">can ship {fmt.n0(c.units)}{c.rest_date ? `, the rest on ${c.rest_date}` : ""}</span>
            </li>
          ))}
        </ul>
      )}

      {!!heldUpdates.length && (
        <section className="mt-8">
          <h3 className="text-14 font-semibold">{heldUpdates.length === 1 ? "Check the store update, then send it" : `Check the ${heldUpdates.length} store updates once, then send them together`}</h3>
          {!!reasons.length && <p className="mt-1 text-12 text-warn-ink text-pretty">{reasons.map((x) => cap(x!)).join(" ")}</p>}
          <div className="mt-3 overflow-x-auto thin-scroll">
            <table className="w-full text-14">
              <thead>
                <tr className="border-b border-line text-12 font-medium text-ink-3">
                  <th className="py-2 text-left font-medium">Store</th><th className="py-2 pl-3 text-right font-medium">Units now</th>
                  <th className="py-2 pl-3 text-right font-medium">Ordered</th><th className="py-2 pl-4 text-left font-medium">Delivery</th>
                  <th className="py-2 pl-3 text-left font-medium">What changes</th>
                </tr>
              </thead>
              <tbody>
                {heldUpdates.map((f) => (
                  <tr key={f.id} onClick={() => openMessage(f.id)} className="border-b border-line cursor-pointer hover:bg-subtle">
                    <td className="py-2"><span className="code">{f.store}</span></td>
                    <td className={clsx("py-2 pl-3 text-right", f.units !== f.ordered_units && "text-warn-ink font-medium")}>{f.units}</td>
                    <td className="py-2 pl-3 text-right text-ink-3">{f.ordered_units}</td>
                    <td className="py-2 pl-4 whitespace-nowrap">{f.new_date}{f.old_date && f.new_date !== f.old_date ? <span className="text-ink-3"> (was {f.old_date})</span> : ""}</td>
                    <td className="py-2 pl-3 text-ink-3">{f.lines?.length ? f.lines.map((l) => l.later_date ? `${l.item_id}: ${l.units} now, ${l.later} on ${l.later_date}` : `${l.item_id}: ${l.units} of ${l.ordered}`).join("; ") : "date only"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center gap-3 mt-3">
            <Button variant={sureSplit ? "confirm" : primaryHeld ? "primary" : "secondary"} loading={busy} onClick={approveSplit}>
              {heldUpdates.length === 1 ? (sureSplit ? "Confirm: send the store update" : "Looks right: approve it")
                : sureSplit ? `Confirm: send ${heldUpdates.length} store updates` : `Looks right: approve all ${heldUpdates.length}`}
            </Button>
            <span className="text-12 text-ink-3">{heldUpdates.length === 1 ? "To change it, click the row." : "To change one store, click its row."}</span>
          </div>
        </section>
      )}

      <section className="mt-8">
        <div className="flex items-center gap-3 pb-2 border-b border-line">
          <h3 className="text-14 font-semibold flex-1">What the agent did</h3>
          {note && <span className="text-12 text-ink-3">{note}</span>}
          {ready.length > 1 && !anyHeld && (
            <Button size="sm" variant={sure ? "confirm" : primaryReady ? "primary" : "secondary"} loading={busy} onClick={approveAll}>
              {sure ? `Confirm: approve ${ready.length}` : `Approve all ${ready.length}`}
            </Button>
          )}
        </div>
        {!others.length && (
          <p className="py-3 text-14 text-ink-2 border-b border-line">
            {d.method === "acknowledgement" ? "They acknowledged our notice; nothing to answer."
              : store ? "Nothing changes on its own: their message waits for your answer."
              : "Updated the order’s status; nothing else was needed."}
          </p>
        )}
        <ul>
          {others.map((f) => (
            <li key={f.id} className="border-b border-line">
              <button onClick={() => openMessage(f.id)} className="w-full text-left grid grid-cols-[16px_minmax(0,1fr)_auto] gap-x-3 items-start py-3 px-1 hover:bg-subtle">
                {f.status === "sent" ? <Check className="size-4 mt-0.5 text-accent" strokeWidth={2.25} /> : <Point state="next" />}
                <span className="min-w-0">
                  <span className="block truncate text-14"><span className="font-medium">{rich(f.title)}</span> <span className="text-ink-3">· {f.counterpart}</span></span>
                  {f.held && f.why && !heldUpdates.includes(f) && <span className="block mt-0.5 text-12 text-warn-ink text-pretty">{f.why}</span>}
                </span>
                <Status status={f.status} label={f.status_label} className="mt-0.5" />
              </button>
            </li>
          ))}
        </ul>
      </section>

      {answer && <AnswerBox id={answer.id} supplier={d.supplier} onDone={() => { mutate(); onChanged(); }} />}
      {!!d.files.length && <div className="mt-8"><FilesCard files={d.files} poId={d.po_message_id} poRef={d.po} /></div>}
    </>
  );

  return (
    <div ref={scroll} onScroll={edge} className="relative flex-1 min-h-0 overflow-y-auto thin-scroll">
      <div>
        <header className={headPad}>
          <Kicker frame={frame}>
            <span>{store ? "Reply to our notice" : "Reply from a supplier"}</span>
            {d.po && <><Sep /><span className="font-normal">{d.po}</span></>}
            {d.po_message_id && (
              <><Sep /><button onClick={() => openThread(d.po_message_id!)} className="font-medium text-ink-2 underline decoration-line-strong underline-offset-[3px] hover:text-ink hover:decoration-ink-3">Whole order</button></>
            )}
          </Kicker>
          <Title>{d.supplier} · {d.intent_label}</Title>
          <p className="mt-1 text-14 text-ink-2 text-pretty">
            {!problem && <>{d.summary}<span className="mx-2 text-ink-4" aria-hidden="true">·</span></>}
            <span className="whitespace-nowrap">{cap(SOURCE[d.source] ?? d.source)}, {agoText(d.received_at)}</span>
          </p>
          {/* what changes the plan (a delay, fewer units, can't supply) is the one amber line, like a flagged order */}
          {problem && (
            <p className="mt-3 flex gap-2 items-start text-14 text-warn-ink">
              <Flag className="size-4 mt-0.5 shrink-0 text-warn" strokeWidth={2} /><span>{d.summary}</span>
            </p>
          )}
        </header>
        <Body doc={doc} side={<Path title={d.po ? "This order" : "This reply"} steps={path} />} />
      </div>
    </div>
  );
}

// ---------- the whole order: everything sent and received about one purchase order ----------
function Steps({ steps }: { steps: TraceStep[] }) {
  const [open, setOpen] = useState(false);
  if (!steps.length) return null;
  return (
    <div className="mt-8 border-y border-line">
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="w-full flex items-center gap-2 h-12 text-left text-14 font-medium text-ink-2 hover:text-ink">
        <ChevronRight className={clsx("size-4 shrink-0 text-ink-3 transition-transform", open && "rotate-90")} strokeWidth={2} />
        The agent&apos;s steps on this order<span className="ml-auto text-12 font-normal text-ink-3">{steps.length}</span>
      </button>
      {open && (
        <ol className="pb-4 space-y-2 text-14">
          {steps.map((e) => (
            <li key={e.id} className="grid grid-cols-[44px_96px_minmax(0,1fr)] gap-3">
              <span className="text-12 leading-5 text-ink-3 tabular-nums">{e.at.slice(11, 16)}</span>
              <span className={clsx("text-12 leading-5 font-medium", e.status === "warn" ? "text-warn-ink" : "text-ink-2")}>{AGENT_NAME[e.agent] ?? e.agent}</span>
              <span className="text-ink-2 min-w-0">{e.detail}{e.actor && e.actor !== "agent" ? <span className="text-ink-3"> · {e.actor}</span> : null}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

export function ThreadView({ id, frame, openMessage, openReply }: { id: number; frame: Frame; openMessage: (id: number) => void; openReply: (id: number) => void }) {
  const { data: t } = useSWR<Thread>(`/threads/${id}`, fetcher);
  const { scroll, edge } = useEdge();
  if (!t) return <div className="flex-1"><Spinner /></div>;
  const sup = t.supplier_note && (!t.supplier_status || t.supplier_status === "awaiting reply") ? t.supplier_note
    : t.supplier_status ? `supplier: ${t.supplier_status}` : "";
  return (
    <div ref={scroll} onScroll={edge} className="relative flex-1 min-h-0 overflow-y-auto thin-scroll">
      <div>
        <header className={headPad}>
          <Kicker frame={frame}><span>Whole order</span><Sep /><span className="font-normal">{t.po}</span></Kicker>
          <Title value={t.value}>{t.supplier}</Title>
          <p className="mt-1 text-14 text-ink-2 text-pretty">
            {t.delivery_by && <>Delivery by {fmt.day(t.delivery_by)}<span className="mx-2 text-ink-4" aria-hidden="true">·</span></>}
            {t.status_label}{sup && <><span className="mx-2 text-ink-4" aria-hidden="true">·</span>{sup}</>}
          </p>
        </header>
        <div className="px-8 pb-8 border-t border-line @max-[820px]:px-6 @max-[560px]:px-4">
          <ol className="relative pt-6">
            {t.events.map((e, i) => (
              <li key={i} className="relative grid grid-cols-[24px_minmax(0,1fr)] gap-x-4 pb-6 last:pb-0">
                {i < t.events.length - 1 && <span aria-hidden="true" className="absolute left-[11.5px] top-7 bottom-1 w-px bg-line" />}
                <span title={e.direction === "in" ? "Received" : "We send"} className="size-6 rounded-full bg-surface ring-1 ring-inset ring-line-strong grid place-items-center text-ink-3">
                  {e.direction === "in" ? <ArrowDownLeft className="size-3.5" strokeWidth={2} /> : <ArrowUpRight className="size-3.5" strokeWidth={2} />}
                </span>
                <button onClick={() => (e.direction === "in" ? e.reply_id && openReply(e.reply_id) : e.id && openMessage(e.id))}
                  className="min-w-0 text-left -mx-2 -my-1 px-2 py-1 rounded-ctl hover:bg-subtle">
                  <span className="flex items-center gap-2 text-12 text-ink-3">
                    <span className="font-medium text-ink-2">{e.label}</span><Sep />
                    <span className="truncate">{e.direction === "in" ? e.to : `to ${e.to}`}</span>
                    {e.by_agent && <><Sep /><span className="whitespace-nowrap">by the agent</span></>}
                    <span className="ml-auto shrink-0">
                      {e.direction === "out" ? <Status status={e.status} label={e.status_label} /> : e.intent_label ? <span className="text-12">{e.intent_label}</span> : null}
                    </span>
                  </span>
                  <span className="block mt-1 text-14 font-medium">{rich(e.title)}{e.value ? <span className="font-normal text-ink-3"> · {e.value}</span> : null}</span>
                  {e.direction === "in" && e.body && <span className="block mt-2 pl-3 border-l-2 border-line text-14 text-ink-2 line-clamp-3 whitespace-pre-line">{e.body}</span>}
                  {e.direction === "out" && e.why && <span className="block mt-0.5 text-12 text-ink-3 line-clamp-2">{e.why}</span>}
                </button>
              </li>
            ))}
          </ol>
          {!!t.files.length && <div className="mt-8"><FilesCard files={t.files} poId={id} poRef={t.po} /></div>}
          <Steps steps={t.steps} />
        </div>
      </div>
    </div>
  );
}

// ---------- adding a supplier message by hand ----------
export function AddSupplierMessage({ open, onClose, onDone, live }: { open: boolean; onClose: () => void; onDone: (replyId: number) => void; live: boolean }) {
  const { data: orders } = useSWR<{ ref: string; to_name: string; sent_at: string }[]>(open ? "/orders/sent" : null, fetcher);
  const [po, setPo] = useState("");
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const refs = [...new Set((orders ?? []).map((o) => o.ref))];
  async function send() {
    setBusy(true);
    setMsg("");
    try {
      const form = new FormData();
      form.append("po", po);
      form.append("text", text);
      if (file) form.append("file", file);
      const r = await api<{ reply_id: number }>("/replies", { method: "POST", body: form });
      setText("");
      setFile(null);
      onDone(r.reply_id);
      onClose();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open={open} onClose={onClose} title="Add a supplier message">
      <p className="text-14 text-ink-2 text-pretty">
        {live ? "Replies to the agent's mailbox arrive on their own. Use this for messages that came another way, like a phone call or another inbox."
          : "Email is in test mode, so supplier replies can't arrive by email yet. Paste what the supplier said and attach their file if there is one."}
      </p>
      <label className="block mt-5 text-14 font-medium" htmlFor="asm-po">Which order is it about?</label>
      <select id="asm-po" value={po} onChange={(e) => setPo(e.target.value)} className={clsx(field, "mt-2 h-9 py-0")}>
        <option value="" disabled>{orders && !refs.length ? "No order has been sent yet" : "Choose the order"}</option>
        {refs.map((r) => <option key={r} value={r}>{r}</option>)}
      </select>
      <label className="block mt-4 text-14 font-medium" htmlFor="asm-text">What did the supplier say?</label>
      <textarea id="asm-text" value={text} onChange={(e) => setText(e.target.value)} rows={4}
        placeholder="e.g. We can only ship 24 of the 48 FOODS_1_036; everything else arrives two days late, on 5 April."
        className={clsx(field, "mt-2 leading-6")} />
      <label className="mt-3 flex items-center gap-3 text-14 cursor-pointer w-fit">
        <span className="inline-flex items-center gap-2 h-8 px-3 rounded-ctl bg-surface shadow-ctl ring-1 ring-inset ring-line-strong font-medium hover:bg-subtle">
          <Paperclip className="size-4" strokeWidth={1.75} />{file ? "Change file" : "Attach their file"}
        </span>
        <span className="text-12 text-ink-3 truncate max-w-[260px]">{file ? file.name : "PDF, Excel, CSV or a photo; kept as the original"}</span>
        <input type="file" className="hidden" accept=".pdf,.xlsx,.xls,.csv,.txt,image/*" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      </label>
      {msg && <p className="mt-3 text-14 text-risk-ink">{msg}</p>}
      {busy && <p className="mt-3 text-12 text-ink-3">Reading it, checking it against the order and drafting the follow-ups. About 10 seconds.</p>}
      <div className="flex gap-2 mt-6">
        <Button variant="primary" loading={busy} disabled={(!text.trim() && !file) || !po} onClick={send}>{!busy && <Check className="size-4" strokeWidth={2.25} />}Read it</Button>
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
      </div>
    </Modal>
  );
}
