"use client";

import clsx from "clsx";
import { Check, ChevronDown, ChevronRight, ChevronUp, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import useSWR from "swr";
import { approveOne, fetcher, type Message, type Me, type StockAlert, type StockStatus } from "@/lib/api";
import { ApprovalChain, chainFor } from "./approval";
import { Button, Dot, fmt, rich, sepNum, StateTag, type DotTone } from "./ui";

// The team's format (board, 2026-11-30): one sentence for the alarm, one for the action, the details on a click.
type Forecast = { used: string; about: string; why: string; demand: { date: string; sold?: number; forecast?: number }[]; daily: number; days: number;
  scores: { model: string; wape: number | null; weeks: number; kind: string; used: boolean }[]; others: { model: string; daily: number }[] };
export type Detail = { item: string; store: string; status: string; snapshot: string; keep_days: number; on_hand: number; on_order: number;
  avg_daily: number; forecast: Forecast; safety_days: number; overstock_days: number; over_units: number; stock_at_delivery: number;
  gap: number; moved_out: number; excess_left: number;
  dos: number | null; safety_units: number; lead_time: number; runs_out: string | null; exact: boolean;
  below_safety: string | null; short_before_delivery: number; transfer_in: number;
  chart: { date: string; forecast: number; stock: number; with_plan: number }[];
  stores: { store: string; dos: number | null; on_hand: number; can_give: number; daily: number; cost: number | null; moved: number }[];
  supplier: { name: string; units: number; basis: string; eoq: number; moq: number; case_pack: number; gap: number; unit_cost: number;
    order_fee_share: number; holding_cost: number; yearly: number;
    freight: number; total: number; lead_time: number; arrives: string; serves: boolean };
  why: string };

/** "Tue Dec 1" (kept for the pages that still import it). */
export const fmtDay = (iso?: string | null) => fmt.day(iso);

// ---------- the list: urgency sections instead of tabs ----------
export const SECS: { st: StockStatus; label: string; tone: DotTone }[] = [
  { st: "CRITICAL", label: "Will run out", tone: "risk" },
  { st: "REORDER", label: "Below safety stock", tone: "warn" },
  { st: "OVERSTOCK", label: "Overstocked", tone: "over" },
];
export const secOf = (st: StockStatus) => SECS.find((s) => s.st === st) ?? SECS[0];
/** Every section previews five rows, then "Show all N". */
export const LIMIT = 5;
export const keyOf = (a: StockAlert) => `${a.item}@${a.store}`;

/** Soonest run-out first, then fewest days, so the big number climbs; overstock: the most days first. */
export function groupAlerts(list: StockAlert[]): Record<StockStatus, StockAlert[]> {
  const g = { CRITICAL: [], REORDER: [], OVERSTOCK: [] } as Record<StockStatus, StockAlert[]>;
  list.forEach((a) => g[a.status]?.push(a));
  const soon = (p: StockAlert, q: StockAlert) => (p.runs_out ?? "9999").localeCompare(q.runs_out ?? "9999") || (p.dos ?? 0) - (q.dos ?? 0);
  g.CRITICAL.sort(soon);
  g.REORDER.sort(soon);
  g.OVERSTOCK.sort((p, q) => (q.dos ?? 0) - (p.dos ?? 0));
  return g;
}

// A row keeps the team's alarm + action format, cut to one line each; the details panel has the full sentences.
// Cuts only (nothing reworded): the overstock line's second clause, per-store breakdowns "(45)", the merchandising
// note "(discount, promotion or other stores)" and an order's "; arrives …".
const briefAlarm = (a: StockAlert) => (a.status === "OVERSTOCK" ? a.alarm.replace(/, above the [^.]*\.$/, ".") : a.alarm);
const briefAction = (t: string) => t.replace(/ \(\d[\d,]*\)/g, "").replace(/ \([^)]*,[^)]*\)/g, "").replace(/; [^;]*$/, ".");

export function AlertList({ groups, sel, onSelect, isOpen, onToggle, showAll, onShowAll, hideSel }: {
  groups: Record<StockStatus, StockAlert[]>; sel: string | null; onSelect: (a: StockAlert) => void;
  isOpen: (st: StockStatus) => boolean; onToggle: (st: StockStatus) => void;
  showAll: (st: StockStatus) => boolean; onShowAll: (st: StockStatus) => void; hideSel?: boolean;
}) {
  return (
    <div className="min-w-0 border-b border-line">
      {SECS.map((s) => {
        const rows = groups[s.st], open = isOpen(s.st);
        const shown = showAll(s.st) ? rows : rows.slice(0, LIMIT);
        const dates = rows.map((a) => a.runs_out).filter(Boolean).sort() as string[];
        const range = s.st === "CRITICAL" && dates.length
          ? <span className="text-ink-3 font-normal"> · {fmt.day(dates[0])}{dates.length > 1 && dates[dates.length - 1] !== dates[0] ? ` – ${fmt.day(dates[dates.length - 1])}` : ""}</span> : null;
        return (
          <section key={s.st}>
            <button onClick={() => onToggle(s.st)} aria-expanded={open} disabled={!rows.length}
              className="sticky top-0 z-[2] w-full flex items-center gap-3 h-12 px-4 max-md:pl-3 max-md:pr-1 bg-page border-t border-line text-14 font-medium text-left hover:bg-subtle disabled:hover:bg-page disabled:cursor-default">
              <Dot tone={s.tone} />
              <span className="min-w-0 truncate">{s.label}{range}</span>
              <span className="ml-auto text-ink-3 font-normal tabular-nums">{rows.length}</span>
              <ChevronRight className={clsx("size-3.5 text-ink-3 transition-transform", open && rows.length && "rotate-90", !rows.length && "invisible")} strokeWidth={2} />
            </button>
            {open && rows.length > 0 && (
              <div>
                {shown.map((a) => <AlertRow key={keyOf(a)} a={a} tone={s.tone} sel={!hideSel && sel === keyOf(a)} onClick={() => onSelect(a)} />)}
                {rows.length > shown.length && (
                  <button onClick={() => onShowAll(s.st)}
                    className="block w-full text-left py-3 pl-[34px] max-md:pl-[30px] pr-4 border-t border-line text-14 font-medium text-ink-2 hover:bg-subtle hover:text-ink">
                    Show all {rows.length}
                  </button>
                )}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}

function AlertRow({ a, tone, sel, onClick }: { a: StockAlert; tone: DotTone; sel: boolean; onClick: () => void }) {
  const st = a.actions[0]?.status;
  const extra = a.actions.length - 1;
  const title = `${sepNum(a.alarm)} ${a.actions.map((x) => sepNum(x.text)).join(" ")}`;
  return (
    <button onClick={onClick} title={title} data-key={keyOf(a)} aria-current={sel || undefined}
      className={clsx("relative w-full grid grid-cols-[6px_minmax(0,1fr)_116px] max-md:grid-cols-[6px_minmax(0,1fr)_56px] gap-x-3 items-start p-4 max-md:pl-3 max-md:pr-1 border-t border-line text-left transition-colors",
        sel ? "bg-selected before:absolute before:left-0 before:-top-px before:bottom-0 before:w-0.5 before:bg-ink" : "hover:bg-subtle")}>
      <Dot tone={tone} className="mt-[9px]" />
      <span className="min-w-0">
        <span className="block h-6 max-md:h-auto text-16 font-medium truncate max-md:whitespace-normal">{rich(briefAlarm(a), { code: true })}</span>
        <span className="block h-5 max-md:h-auto mt-1 text-14 text-ink-2 truncate max-md:whitespace-normal">
          {a.actions[0] ? rich(briefAction(a.actions[0].text), { code: true, nums: true, b: "font-medium" }) : null}
          {extra > 0 && <span className="ml-2 text-ink-3">+{extra} more</span>}
        </span>
        {st && <StateTag label={st.label} className="md:hidden mt-2" />}
      </span>
      <span className="flex flex-col items-end gap-1 text-right">
        <span className="text-20 max-md:text-16 leading-6 font-semibold tracking-[-0.01em] whitespace-nowrap">
          {fmt.days(a.dos)}<small className="ml-1 max-md:ml-0 max-md:block text-12 leading-4 font-normal text-ink-3 tracking-normal">days</small>
        </span>
        {st && <StateTag label={st.label} className="max-md:hidden" />}
      </span>
    </button>
  );
}

// ---------- the details of one alert ----------
const givers = (d: Detail) => d.stores.filter((x) => x.can_give > 0 && x.cost != null);
// the plan buys when nothing moves in and the supplier line has units
const isOrder = (d: Detail) => !(d.transfer_in > 0) && d.supplier && d.supplier.units > 0;
const BASIS: Record<string, string> = { EOQ: "EOQ", MOQ: "minimum order", gap: "the gap" };
const needs = (st: string) => st === "CRITICAL" || st === "REORDER";

type Cell = { k: string; v: string; unit: string; u: string; tone?: "red" | "amber" };
function chainCells(a: StockAlert, d: Detail): Cell[] {
  const f = d.forecast, s = d.supplier, buy = s.unit_cost + s.freight, g = givers(d);
  const cheapMove = g.length ? Math.min(...g.map((x) => x.cost ?? 0)) : null;
  const first: Cell[] = [
    { k: "Forecast", v: fmt.n2(f.daily), unit: "/day", u: f.used },
    { k: "Days of stock", v: fmt.days(d.dos), unit: "days", tone: a.status === "CRITICAL" ? "red" : a.status === "REORDER" ? "amber" : undefined,
      u: a.status === "OVERSTOCK" ? `overstock line ${fmt.n0(d.overstock_days)} days` : `runs out ${d.exact ? "" : "around "}${fmt.day(d.runs_out)}` },
  ];
  if (a.status === "OVERSTOCK") {
    const above = Math.max(0, d.on_hand + d.on_order - d.over_units);
    return [...first,
      { k: "Above the line", v: fmt.n0(above), unit: "units", u: `over ${fmt.n0(d.overstock_days)} days of stock` },
      d.moved_out > 0
        ? { k: "Plan", v: fmt.n0(d.moved_out), unit: "units", u: "go to stores that are short" }
        : { k: "Plan", v: fmt.n0(d.excess_left), unit: "units", u: "to merchandising" }];
  }
  return [...first,
    { k: "Gap", v: fmt.n0(d.gap), unit: "units", u: "short of safety stock" },
    d.transfer_in > 0
      ? { k: "Cheaper fix", v: fmt.usd(cheapMove, 2), unit: "/unit", u: `to move, vs ${fmt.usd(buy, 2)} to buy` }
      : isOrder(d)
        ? { k: "Order size", v: fmt.n0(s.units), unit: "units", u: `${BASIS[s.basis] ?? s.basis}, in cases of ${s.case_pack}` }
        : { k: "Fix", v: "No order", unit: "", u: d.on_order ? `${fmt.n0(d.on_order)} already on order` : s.serves ? "nothing to add" : "no supplier route" }];
}

export function AlertDetail({ a, pos, total, onNav, onClose, me, people, onApproved }: {
  a: StockAlert; pos: number; total: number; onNav: (dir: number) => void; onClose: () => void;
  me?: Me; people: { operator: string; manager: string }; onApproved: () => void;
}) {
  const { data: d, error } = useSWR<Detail>(`/alerts/detail?item=${encodeURIComponent(a.item)}&at=${encodeURIComponent(a.store)}`, fetcher);
  const [working, setWorking] = useState(false);
  const [on, setOn] = useState(0);
  const scroll = useRef<HTMLDivElement>(null);
  const chain = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const sec = secOf(a.status);

  // while more of the working sits below, the panel's bottom edge fades and the decision bar casts a hairline shadow
  function edge() {
    const sc = scroll.current;
    if (!sc) return;
    const more = sc.scrollTop + sc.clientHeight < sc.scrollHeight - 2;
    sc.classList.toggle("fade-bottom", more);
    bar.current?.classList.toggle("shadow-lift", more);
    const ch = chain.current;
    if (ch) ch.classList.toggle("shadow-stuck", sc.scrollTop > 0 && ch.offsetTop - sc.scrollTop <= 0);
  }
  function spy() {
    edge();
    const sc = scroll.current, ch = chain.current;
    if (!sc || !ch || !working) return;
    const lim = ch.getBoundingClientRect().bottom + 48;
    let k = 0;
    sc.querySelectorAll("[data-step]").forEach((s, i) => { if (s.getBoundingClientRect().top < lim) k = i; });
    if (sc.scrollTop > 0 && sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 4) k = 3;
    setOn(k);
  }
  useEffect(() => {
    edge();
    const ro = new ResizeObserver(() => edge());
    if (scroll.current) ro.observe(scroll.current);
    if (scroll.current?.firstElementChild) ro.observe(scroll.current.firstElementChild);
    return () => ro.disconnect();
  });
  // each cell jumps to its step (no animated scrolling)
  function go(i: number) {
    setOn(i);
    if (!working) setWorking(true);
    requestAnimationFrame(() => {
      const sc = scroll.current, ch = chain.current, t = sc?.querySelector(`[data-step="${i}"]`) as HTMLElement | null;
      if (sc && ch && t) sc.scrollTop = t.offsetTop - ch.offsetHeight + 1;
    });
  }

  const cells = d ? chainCells(a, d) : null;
  return (
    <>
      <div ref={scroll} onScroll={spy} className="relative flex-[0_1_auto] min-h-0 overflow-y-auto thin-scroll">
        <div>
          <div className="px-6 @max-[460px]:px-4 pt-4 pb-4">
            <div className="flex items-center gap-2 text-12 font-medium text-ink-2">
              <Dot tone={sec.tone} />{sec.label}<span className="text-ink-4" aria-hidden="true">·</span>
              <span className="font-normal tabular-nums">{fmt.days(a.dos)} days of stock</span>
              <span className="ml-auto flex items-center gap-1 text-ink-3 font-normal">
                <span className="mr-1 tabular-nums">{pos} of {total}</span>
                <IconBtn label="Previous alert" onClick={() => onNav(-1)} disabled={pos <= 1}><ChevronUp className="size-4" /></IconBtn>
                <IconBtn label="Next alert" onClick={() => onNav(1)} disabled={pos >= total}><ChevronDown className="size-4" /></IconBtn>
                <IconBtn label="Close" onClick={onClose} className="wide:hidden"><X className="size-4" /></IconBtn>
              </span>
            </div>
            <h2 className="mt-3 text-20 font-semibold tracking-[-0.01em] text-pretty">{rich(a.alarm)}</h2>
            {a.actions.map((x, i) => <p key={i} className="mt-1 text-16 text-ink-2 text-pretty">{rich(x.text, { nums: true })}</p>)}
          </div>

          {error ? <p className="mx-6 mb-6 text-14 text-risk-ink">{(error as Error).message}</p>
            : !d || !cells ? <div className="mx-6 mb-6 h-[106px] rounded-panel bg-subtle" aria-label="Loading the working" />
            : (
              <>
                <div ref={chain} className="sticky top-0 z-[3] bg-surface">
                  <div className="grid grid-cols-4 @max-[460px]:grid-cols-2 border-y border-line">
                    {cells.map((c, i) => (
                      <button key={c.k} onClick={() => go(i)}
                        className={clsx("relative flex flex-col text-left min-w-0 pt-3 pb-4 pr-3 transition-colors hover:bg-subtle",
                          i === 0 ? "pl-6 @max-[460px]:pl-4" : "pl-4 @max-[560px]:pl-3 border-l border-line",
                          i === 2 && "@max-[460px]:border-l-0 @max-[460px]:pl-4", i >= 2 && "@max-[460px]:border-t @max-[460px]:border-line",
                          working && on === i && "after:absolute after:inset-x-0 after:-bottom-px after:h-0.5 after:bg-ink")}>
                        <span className="text-12 font-medium text-ink-3 whitespace-nowrap"><b className="text-ink font-semibold mr-1">{i + 1}</b>{c.k}</span>
                        <span className={clsx("mt-2 text-20 font-semibold tracking-[-0.01em] whitespace-nowrap",
                          c.tone === "red" ? "text-risk-ink" : c.tone === "amber" ? "text-warn-ink" : "text-ink")}>
                          {c.v}{c.unit && <small className="ml-1 text-14 font-medium tracking-normal text-ink-2">{c.unit}</small>}
                        </span>
                        <span className="mt-1 text-12 text-ink-3 text-pretty">{c.u}</span>
                        {i < 3 && <Hop className={clsx("-right-[9px]", i === 1 && "@max-[460px]:hidden")} />}
                      </button>
                    ))}
                  </div>
                </div>
                <button onClick={() => setWorking(!working)} aria-expanded={working}
                  className="w-full flex items-center gap-2 h-12 px-6 @max-[460px]:px-4 text-left text-14 font-medium text-ink-2 hover:bg-subtle hover:text-ink border-b border-line">
                  <ChevronRight className={clsx("size-4 shrink-0 text-ink-3 transition-transform", working && "rotate-90")} strokeWidth={2} />
                  <span className="whitespace-nowrap">{working ? "Hide the working" : "Show the working"}</span>
                  <span className="ml-auto min-w-0 truncate text-12 font-normal text-ink-3 @max-[460px]:hidden">{needs(a.status) ? "forecast, stock day by day, the options" : "forecast and stock"}</span>
                </button>
                {working && <Working a={a} d={d} />}
              </>
            )}
        </div>
      </div>
      <DecisionBar key={keyOf(a)} a={a} me={me} people={people} onApproved={onApproved} barRef={bar} />
    </>
  );
}

function IconBtn({ label, onClick, disabled, className, children }: { label: string; onClick: () => void; disabled?: boolean; className?: string; children: ReactNode }) {
  return (
    <button onClick={onClick} disabled={disabled} aria-label={label} title={label}
      className={clsx("size-7 rounded-ctl grid place-items-center text-ink-3 hover:bg-subtle hover:text-ink disabled:opacity-40 disabled:hover:bg-transparent", className)}>
      {children}
    </button>
  );
}

/** The small chevron on a divider: the flow from one step to the next. */
export function Hop({ className }: { className?: string }) {
  return (
    <span aria-hidden="true" className={clsx("absolute top-1/2 -translate-y-1/2 z-[2] size-[17px] rounded-full bg-surface ring-1 ring-line grid place-items-center text-ink-3", className)}>
      <ChevronRight className="size-3" strokeWidth={2} />
    </span>
  );
}

// ---------- the working: the four steps as labelled equations ----------
function Term({ v, l, res, tone, sm }: { v: string; l: string; res?: boolean; tone?: "red" | "amber"; sm?: boolean }) {
  return (
    <div className="flex flex-col min-w-0">
      <div className={clsx("self-start font-semibold [font-variant-numeric:proportional-nums]",
        sm ? "text-20 tracking-[-0.01em]" : "text-28 tracking-[-0.022em]",
        res && (tone === "red" ? "text-risk-ink shadow-[inset_0_-2px_0_var(--color-risk-ink)]" : tone === "amber" ? "text-warn-ink shadow-[inset_0_-2px_0_var(--color-warn-ink)]" : "shadow-[inset_0_-2px_0_var(--color-ink)]"))}>{v}</div>
      <div className="mt-1 text-12 text-ink-3 max-w-[200px]">{l}</div>
    </div>
  );
}
const Op = ({ s, sm }: { s: string; sm?: boolean }) => (
  <div aria-hidden="true" className={clsx("text-ink-3", sm ? "px-3 text-16 leading-7" : "px-4 text-20 leading-9")}>{s}</div>
);
function Step({ n, title, aside, children }: { n: number; title: string; aside?: string; children: ReactNode }) {
  return (
    <section data-step={n - 1} className="p-6 @max-[460px]:px-4 border-t border-line first:border-t-0">
      <h3 className="flex items-center gap-3 @max-[460px]:flex-wrap text-16 font-semibold">
        <span className="size-5 rounded-full ring-1 ring-inset ring-line-strong grid place-items-center text-12 font-semibold shrink-0">{n}</span>
        {title}
        {aside && <span className="ml-auto @max-[460px]:ml-8 @max-[460px]:basis-full text-12 font-normal text-ink-3">{aside}</span>}
      </h3>
      {children}
    </section>
  );
}
const Say = ({ children }: { children: ReactNode }) => <p className="mt-2 text-14 text-ink-2 text-pretty [&_b]:text-ink [&_b]:font-semibold">{children}</p>;
const Fine = ({ children, title }: { children: ReactNode; title?: string }) => (
  <p title={title} className="mt-3 text-12 text-ink-3 text-pretty [&_b]:text-ink-2 [&_b]:font-medium">{children}</p>
);
const Eq = ({ children, sm }: { children: ReactNode; sm?: boolean }) => (
  <div className={clsx("flex items-start flex-wrap gap-y-2", sm ? "mt-2" : "mt-4")}>{children}</div>
);
function Fig({ title, legend, children }: { title: string; legend?: ReactNode; children: ReactNode }) {
  return (
    <div className="mt-3">
      <div className="flex items-baseline justify-between gap-3 flex-wrap mb-2">
        <span className="text-12 font-medium text-ink-2">{title}</span>
        {legend && <span className="flex flex-wrap gap-x-4 gap-y-1 text-12 text-ink-3">{legend}</span>}
      </div>
      {children}
    </div>
  );
}
const Key = ({ sw, children }: { sw: ReactNode; children: ReactNode }) => <span className="inline-flex items-center gap-2 whitespace-nowrap">{sw}{children}</span>;

function Working({ a, d }: { a: StockAlert; d: Detail }) {
  const f = d.forecast, s = d.supplier, buy = s.unit_cost + s.freight;
  const tone = a.status === "CRITICAL" ? "red" : a.status === "REORDER" ? "amber" : undefined;
  const ranked = [...f.scores].filter((x) => x.wape != null).sort((p, q) => (p.wape ?? 9) - (q.wape ?? 9));
  const maxW = Math.max(...ranked.map((r) => r.wape ?? 0), 1e-9);
  const daily = (m: string) => (m === f.used ? f.daily : f.others.find((o) => o.model === m)?.daily);
  const who = f.about.split(": ")[0];
  const trained = (f.about.match(/trained on .*$/) ?? [""])[0].replace(/(\d{4})-(\d{4})/, "$1–$2");
  return (
    <div>
      <Step n={1} title="Forecast the demand">
        <Say><b>{f.used}</b> expects <b className="whitespace-nowrap">{fmt.n2(d.avg_daily)} units a day</b> at {d.store}, on average over the next {fmt.n0(f.days)} days.</Say>
        <Fig title={`Sales a day, then the forecast for the next ${fmt.n0(f.days)} days`}
          legend={<><Key sw={<i className="inline-block w-2 h-3 rounded-t-[2px] bg-chart-sold" />}>Sold</Key>
            <Key sw={<i className="inline-block w-4 border-t-2 border-dashed border-chart-fc" />}>{f.used} forecast</Key></>}>
          <SalesChart d={d} />
        </Fig>
        {ranked.length > 0 && (
          <table className="mt-4 w-full table-fixed">
            <caption className="caption-top text-left pb-2 text-12 font-medium text-ink-2">Why {f.used}: the lowest error over the last {fmt.n0(ranked[0].weeks)} weeks of real sales</caption>
            <colgroup><col /><col className="w-[168px] @max-[460px]:w-[112px]" /><col className="w-24 @max-[460px]:w-[72px]" /></colgroup>
            <thead><tr className="text-12 font-medium text-ink-3"><th className="pb-2 text-left font-medium">Model</th><th className="pb-2 text-right font-medium">WAPE, lower is better</th><th className="pb-2 text-right font-medium">This item</th></tr></thead>
            <tbody>
              {ranked.map((r) => (
                <tr key={r.model} className={clsx("text-14 border-t border-line", r.used ? "text-ink font-medium" : "text-ink-2")}>
                  <td className="py-1 h-7 truncate">{r.model}{r.used && <span className="ml-2 text-12 font-medium text-ink-3">used</span>}</td>
                  <td className="py-1 text-right whitespace-nowrap">
                    <span className={clsx("inline-block align-middle h-1.5 rounded-full mr-3 @max-[460px]:hidden", r.used ? "bg-ink" : "bg-line-strong")} style={{ width: Math.round(((r.wape ?? 0) / maxW) * 80) }} />
                    {fmt.pct(r.wape)}
                  </td>
                  <td className="py-1 text-right whitespace-nowrap">{daily(r.model) != null ? `${fmt.n2(daily(r.model) ?? 0)}/day` : "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <Fine title={`${f.used} is ${f.about}`}>{f.used} is {trained ? `${who}, ${trained}` : f.about}.</Fine>
      </Step>

      <Step n={2} title="Days of stock">
        <Eq><Term v={fmt.n0(d.on_hand)} l="on hand" /><Op s="÷" /><Term v={fmt.n2(d.avg_daily)} l="sells a day" /><Op s="=" /><Term v={fmt.days(d.dos)} l="days of stock" res tone={tone} /></Eq>
        {needs(a.status)
          ? <Say>So it runs out {d.exact ? "on" : "around"} <b>{fmt.day(d.runs_out)}</b>. {d.on_order ? `${fmt.n0(d.on_order)} more are already on order.` : "Nothing is on order."}</Say>
          : <Say>{(d.dos ?? 0) > d.overstock_days || !d.on_order ? "That is" : `With the ${fmt.n0(d.on_order)} units on order, it is`} above the <b>{fmt.n0(d.overstock_days)}-day</b> overstock line.</Say>}
        <Fine>The run-out date comes from the day-by-day forecast, so it can differ from the average.</Fine>
      </Step>

      {needs(a.status) ? <GapStep d={d} /> : (
        <Step n={3} title="How much is too much">
          <Eq><Term v={fmt.n0(d.on_hand + d.on_order)} l="on hand and on order" /><Op s={fmt.minus} />
            <Term v={fmt.n0(d.over_units)} l={`overstock line, ${fmt.n0(d.overstock_days)} days`} /><Op s="=" />
            <Term v={fmt.n0(Math.max(0, d.on_hand + d.on_order - d.over_units))} l="units above the line" res /></Eq>
          <Say>Overstock line = {fmt.n0(d.overstock_days)} days × {fmt.n2(d.avg_daily)} a day = {fmt.n0(d.over_units)} units.</Say>
        </Step>
      )}

      {needs(a.status) ? <OptionsStep d={d} buy={buy} /> : (
        <Step n={4} title="What happens to it">
          <Say>{d.moved_out ? <><b>{fmt.n0(d.moved_out)} units</b> go to stores that are short. </> : null}
            {d.excess_left >= 1 ? <><b>{fmt.n0(d.excess_left)} units</b> go to merchandising in the overstock plan (discount, promotion or other stores).</> : "Nothing is left above the line."}</Say>
        </Step>
      )}
    </div>
  );
}

function GapStep({ d }: { d: Detail }) {
  const s = d.supplier;
  const safety = Math.round(d.safety_units), gap = Math.round(d.gap);
  let shelf = Math.round(d.stock_at_delivery);
  if (safety - gap !== shelf && Math.abs(safety - gap - d.stock_at_delivery) < 1) shelf = safety - gap;   // whole units, so the line adds up
  const anyStock = d.chart.some((r) => r.stock > 0);
  return (
    <Step n={3} title="Gap to safety stock">
      <Eq><Term v={fmt.n0(safety)} l={`safety stock, ${fmt.n0(d.safety_days)} days`} /><Op s={fmt.minus} />
        <Term v={fmt.n0(shelf)} l={`on the shelf ${fmt.day(s.arrives)}`} /><Op s="=" /><Term v={fmt.n0(gap)} l="units short" res /></Eq>
      <Say>Safety stock = {fmt.n0(d.safety_days)} days × {fmt.n2(d.avg_daily)} a day = {fmt.n0(safety)} units.</Say>
      <Say>An order placed today arrives <b>{fmt.day(s.arrives)}</b>
        {d.short_before_delivery > 0 ? <>; by then <b>{fmt.n0(d.short_before_delivery)} units</b> of sales are lost</> : `, ${fmt.n0(d.lead_time)} days from now`}.</Say>
      <Fig title="Projected stock, day by day"
        legend={<><Key sw={<i className="inline-block w-4 border-t-2 border-accent" />}>With the plan</Key>
          {anyStock ? <Key sw={<i className="inline-block w-4 border-t-2 border-dashed border-chart-none" />}>If nothing is done</Key>
            : <Key sw={<i className="inline-block w-4 h-2.5 bg-risk-soft border-b-2 border-risk" />}>If nothing is done</Key>}</>}>
        <StockChart d={d} />
      </Fig>
    </Step>
  );
}

function OptionsStep({ d, buy }: { d: Detail; buy: number }) {
  const s = d.supplier;
  const g = givers(d).sort((p, q) => q.moved - p.moved || (p.cost ?? 0) - (q.cost ?? 0));
  const far = d.stores.filter((x) => x.can_give > 0 && x.cost == null).map((x) => x.store);
  const pick = (n: number) => <span className="inline-flex items-center gap-1 text-accent-ink font-medium"><Check className="size-3.5" strokeWidth={2.25} />{fmt.n0(n)} units</span>;
  type Row = { key: string; chosen: boolean; cells: ReactNode[] };
  const rows: Row[] = [
    ...g.map((x) => ({ key: x.store, chosen: x.moved > 0, cells: [<>Move from <span className="code">{x.store}</span></>, fmt.days(x.dos), fmt.n0(x.can_give), fmt.usd(x.cost, 2), x.moved > 0 ? pick(x.moved) : "–"] })),
    ...(s.serves ? [{ key: "sup", chosen: s.units > 0, cells: [<>Buy from {s.name}<span className="block mt-1 text-12 text-ink-3">{fmt.usd(s.unit_cost, 2)} + {fmt.usd(s.freight, 2)} freight</span></>,
      "–", "–", fmt.usd(buy, 2), s.units > 0 ? pick(s.units) : "No order needed"] }] : []),
  ].sort((p, q) => Number(q.chosen) - Number(p.chosen));
  const g0 = g[0];
  const cases = s.units > 0 ? Math.round(s.units / Math.max(1, s.case_pack)) : 0;
  return (
    <Step n={4} title="Close the gap the cheaper way" aside="other stores first, then the supplier">
      <div className="min-w-0 overflow-x-auto thin-scroll">
        <table className="mt-4 w-full">
          <thead>
            <tr className="text-12 font-medium text-ink-3 border-b border-line">
              {["Option", "Days of stock", "Can give", "Cost a unit", "This plan"].map((h, i) => (
                <th key={h} className={clsx("py-2 font-medium whitespace-nowrap", i === 0 ? "text-left" : "text-right pl-3 @max-[460px]:pl-2", i === 1 && "@max-[460px]:hidden")}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} className={clsx("border-b border-line text-14", r.chosen ? "bg-accent-soft" : "")}>
                {r.cells.map((c, i) => (
                  <td key={i} className={clsx("py-3 align-top whitespace-nowrap",
                    i === 0 ? clsx("text-left text-ink whitespace-normal min-w-[120px]", r.chosen && "pl-3 shadow-[inset_2px_0_0_var(--color-accent)]") : "text-right text-ink-2 pl-3 @max-[460px]:pl-2",
                    i === 1 && "@max-[460px]:hidden", i === 4 && clsx("text-ink font-medium", r.chosen && "pr-3"))}>{c}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {s.units > 0 && (
        <>
          <div className="mt-6 text-12 font-medium text-ink-2">Order size: the largest of three, rounded up to whole cases</div>
          <Eq sm><Term sm v={fmt.n0(s.eoq)} l="EOQ" /><Op sm s="·" /><Term sm v={fmt.n0(s.moq)} l="min order" /><Op sm s="·" />
            <Term sm v={fmt.n0(s.gap)} l="gap" /><Op sm s="→" /><Term sm v={fmt.n0(s.units)} l={`${cases} cases of ${s.case_pack}`} res /></Eq>
        </>
      )}
      {d.why && (
        <p className="mt-4 flex gap-2 items-start text-14 font-medium">
          <Check className="size-4 mt-0.5 shrink-0 text-accent" strokeWidth={2.25} />
          <span><span className="text-ink-3">Why this plan:</span> {rich(d.why, { nums: true })}</span>
        </p>
      )}
      <Fine>
        {g0 && <><b>Can give</b> = (days of stock {fmt.minus} {fmt.n0(d.keep_days)}) × daily sales, so {g0.store} gives ({fmt.days(g0.dos)} {fmt.minus} {fmt.n0(d.keep_days)}) × {g0.daily} = {fmt.n0(g0.can_give)}. </>}
        {s.units > 0 && s.yearly > 0 && s.holding_cost > 0 && <><b>EOQ</b> = √(2 × {fmt.n0(s.yearly)} a year × {fmt.usd(s.order_fee_share, 2)} order fee share ÷ {fmt.usd(s.holding_cost, 3)} to hold one a year) = {fmt.n0(s.eoq)}. </>}
        {far.length > 0 && <span title={far.join(", ")}>{far.length === 1 ? `${far[0]} has` : `${far.length} other stores have`} spare stock but no transport route to {d.store} in the file.</span>}
      </Fine>
    </Step>
  );
}

// ---------- charts: plain SVG, a hairline grid, 12px tabular ticks, every colour a token ----------
function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.floor(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}
function niceMax(v: number) {
  const p = Math.pow(10, Math.floor(Math.log10(Math.max(v, 1e-9))));
  for (const m of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v - 1e-9) return m * p;
  return 10 * p;
}
const tick = (v: number) => (v >= 1000 ? Math.round(v).toLocaleString("en-US") : Number.isInteger(v) ? String(v) : v.toFixed(1));
function YGrid({ W, l, r, y, yMax }: { W: number; l: number; r: number; y: (v: number) => number; yMax: number }) {
  return <>{[0, yMax / 2, yMax].map((v) => (
    <g key={v}>
      <line x1={l} x2={W - r} y1={y(v)} y2={y(v)} stroke={v === 0 ? "var(--color-line-strong)" : "var(--color-grid)"} />
      <text className="ax" x={l - 8} y={y(v) + 4} textAnchor="end">{tick(v)}</text>
    </g>
  ))}</>;
}
// a column with a rounded data-end (at most 4px) and a square foot on the baseline
const barPath = (x: number, y0: number, w: number, h: number) => {
  const r = Math.min(4, w / 2, h);
  return `M${x},${y0}v${-(h - r)}q0,${-r} ${r},${-r}h${w - 2 * r}q${r},0 ${r},${r}v${h - r}z`;
};

function SalesChart({ d }: { d: Detail }) {
  const [ref, W] = useWidth<HTMLDivElement>();
  return <div ref={ref} className="chart relative w-full h-[120px]">{W > 0 && <SalesSvg d={d} W={W} />}</div>;
}
function SalesSvg({ d, W }: { d: Detail; W: number }) {
  const H = 120, P = { l: 32, r: 4, t: 20, b: 24 };
  const rows = d.forecast.demand, n = rows.length;
  if (!n) return null;
  const yMax = niceMax(Math.max(...rows.map((r) => r.sold ?? r.forecast ?? 0), 1) * 1.08);
  const iw = W - P.l - P.r, ih = H - P.t - P.b, step = iw / n;
  const x = (i: number) => P.l + step * (i + 0.5), y = (v: number) => P.t + ih * (1 - v / yMax);
  let cut = rows.findIndex((r) => r.forecast != null);
  if (cut < 0) cut = n;
  const tx = P.l + step * cut;
  const bw = Math.min(6, step * 0.56);
  const pts = rows.map((r, i) => (r.forecast != null ? `${x(i).toFixed(1)},${y(r.forecast).toFixed(1)}` : null)).filter(Boolean).join(" ");
  const ticks = ([[0, "start"], [14, "middle"], [cut, "middle"], [cut + 14, "middle"], [n - 1, "end"]] as [number, "start" | "middle" | "end"][])
    .filter(([i], k, all) => i >= 0 && i < n && all.findIndex(([j]) => j === i) === k)
    .filter(([i, a]) => a !== "middle" || (x(i) - P.l > 40 && W - P.r - x(i) > 40));
  return (
    <svg width={W} height={H} role="img" aria-label={`Sales a day for the last 4 weeks, then the ${d.forecast.used} forecast`} className="block overflow-visible">
      {cut < n && <rect x={tx} y={P.t} width={W - P.r - tx} height={ih} fill="var(--color-subtle)" />}
      <YGrid W={W} l={P.l} r={P.r} y={y} yMax={yMax} />
      {rows.map((r, i) => (r.sold == null || r.sold <= 0 ? null : (
        <path key={i} d={barPath(x(i) - bw / 2, y(0), bw, Math.max(1.5, y(0) - y(r.sold)))} fill="var(--color-chart-sold)">
          <title>{`${fmt.day(r.date)}: ${r.sold} sold`}</title>
        </path>
      )))}
      {cut < n && <>
        <line x1={tx} x2={tx} y1={P.t - 16} y2={y(0)} stroke="var(--color-line-strong)" />
        <text className="lbl" x={tx + 8} y={P.t - 6}>Today</text>
        <polyline points={pts} fill="none" stroke="var(--color-chart-fc)" strokeWidth={2} strokeDasharray="4 4" strokeLinecap="round" strokeLinejoin="round" />
      </>}
      {ticks.map(([i, a]) => (
        <text key={i} className="ax" x={a === "start" ? x(i) - step / 2 : a === "end" ? x(i) + step / 2 : x(i)} y={H - 4} textAnchor={a}>{fmt.short(rows[i].date)}</text>
      ))}
    </svg>
  );
}

function StockChart({ d }: { d: Detail }) {
  const [ref, W] = useWidth<HTMLDivElement>();
  return <div ref={ref} className="chart relative w-full h-[160px] touch-pan-y" title="Drag across the chart to read a day">{W > 0 && <StockSvg d={d} W={W} />}</div>;
}
/** Projected stock with and without the plan, the safety-stock line, and the days the shelf would be empty.
 *  When "if nothing is done" sits on zero, the empty-shelf band is what makes it visible. Hover, drag or use the arrow keys. */
function StockSvg({ d, W }: { d: Detail; W: number }) {
  const H = 160, P = { l: 40, r: 4, t: 32, b: 24 };
  const rows = d.chart, n = rows.length;
  const rest = Math.max(0, rows.findIndex((r) => r.date === d.supplier?.arrives));
  const [cur, setCur] = useState<number | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  if (n < 2) return null;
  const yMax = niceMax(Math.max(d.safety_units, ...rows.map((r) => Math.max(r.with_plan, r.stock)), 1) * 1.1);
  const iw = W - P.l - P.r, ih = H - P.t - P.b;
  const x = (i: number) => P.l + (iw * i) / (n - 1), y = (v: number) => P.t + ih * (1 - v / yMax);
  const wp = rows.map((r, i) => `${x(i).toFixed(1)},${y(r.with_plan).toFixed(1)}`).join(" ");
  const e0 = rows.findIndex((r) => r.stock <= 0);
  const last = e0 < 0 ? n - 1 : e0;
  const sy = y(d.safety_units);
  const i = Math.min(n - 1, cur ?? rest), r = rows[i], px = x(i);
  const readout = `${fmt.day(r.date)} · with the plan ${fmt.n0(r.with_plan)} · without ${fmt.n0(r.stock)}`;
  const half = (readout.length * 6.3 + 16) / 2;
  const idx = (e: React.PointerEvent) => {
    const b = svg.current!.getBoundingClientRect(), vx = ((e.clientX - b.left) / b.width) * W;
    let best = 0, bd = Infinity;
    for (let k = 0; k < n; k++) { const dd = Math.abs(x(k) - vx); if (dd < bd) { bd = dd; best = k; } }
    return best;
  };
  const band = e0 >= 0 ? { x: x(e0), w: W - P.r - x(e0), label: `Shelf empty from ${fmt.day(rows[e0].date)}` } : null;
  return (
    <>
      <svg ref={svg} width={W} height={H} role="img" tabIndex={0} className="block overflow-visible cursor-ew-resize focus-visible:outline-none"
        aria-label="Projected stock day by day, with and without the plan. Drag, hover or use the arrow keys to read a day."
        onPointerMove={(e) => setCur(idx(e))} onPointerDown={(e) => { svg.current?.setPointerCapture(e.pointerId); setCur(idx(e)); }}
        onPointerLeave={() => setCur(null)}
        onKeyDown={(e) => {
          if (e.key === "ArrowRight") { e.preventDefault(); setCur(Math.min(n - 1, i + 1)); }
          if (e.key === "ArrowLeft") { e.preventDefault(); setCur(Math.max(0, i - 1)); }
        }}>
        <YGrid W={W} l={P.l} r={P.r} y={y} yMax={yMax} />
        <polygon points={`${x(0)},${y(0)} ${wp} ${x(n - 1)},${y(0)}`} fill="var(--color-accent-wash)" />
        {band && <>
          <rect x={band.x} y={y(0) - 20} width={band.w} height={20} fill="var(--color-risk-soft)" />
          <line x1={band.x} x2={W - P.r} y1={y(0) - 1} y2={y(0) - 1} stroke="var(--color-risk)" strokeWidth={2} />
          {band.w > band.label.length * 6.4 + 16 && <text className="lbl" x={W - P.r - 8} y={y(0) - 7} textAnchor="end">{band.label}</text>}
        </>}
        {d.safety_units > 0 && <>
          <line x1={P.l} x2={W - P.r} y1={sy} y2={sy} stroke="var(--color-warn)" strokeWidth={1.5} strokeDasharray="6 4" />
          <text className="lbl" x={W - P.r} y={sy - 8} textAnchor="end">Safety stock {fmt.n0(d.safety_units)}</text>
        </>}
        {last > 0 && <polyline points={rows.slice(0, last + 1).map((q, k) => `${x(k).toFixed(1)},${y(q.stock).toFixed(1)}`).join(" ")}
          fill="none" stroke="var(--color-chart-none)" strokeWidth={2} strokeDasharray="4 4" strokeLinecap="round" strokeLinejoin="round" />}
        <polyline points={wp} fill="none" stroke="var(--color-accent)" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
        {[0, 7, 14, 21, n - 1].filter((k, j, all) => k < n && all.indexOf(k) === j && (k === 0 || k === n - 1 || (x(k) > P.l + 40 && x(k) < W - P.r - 40))).map((k) => (
          <text key={k} className="ax" x={x(k)} y={H - 4} textAnchor={k === 0 ? "start" : k === n - 1 ? "end" : "middle"}>{fmt.short(rows[k].date)}</text>
        ))}
        <g>
          <line x1={px} x2={px} y1={P.t - 4} y2={y(0)} stroke="var(--color-ink)" strokeWidth={1} />
          <circle cx={px} cy={y(r.stock) - (r.stock <= 0 ? 1 : 0)} r={4} fill={r.stock <= 0 ? "var(--color-risk)" : "var(--color-chart-none)"} stroke="var(--color-surface)" strokeWidth={2} />
          <circle cx={px} cy={y(r.with_plan)} r={4} fill="var(--color-accent)" stroke="var(--color-surface)" strokeWidth={2} />
        </g>
      </svg>
      <div aria-live="polite" className="absolute top-0 -translate-x-1/2 px-2 py-1 rounded-ctl bg-ink text-on-ink text-12 whitespace-nowrap pointer-events-none"
        style={{ left: Math.min(Math.max(px, half), W - half) }}>
        {fmt.day(r.date)} · with the plan <b className="font-semibold">{fmt.n0(r.with_plan)}</b> · without <b className="font-semibold">{fmt.n0(r.stock)}</b>
      </div>
    </>
  );
}

// ---------- the decision bar: the whole email this action goes out in, and Approve ----------
function DecisionBar({ a, me, people, onApproved, barRef }: {
  a: StockAlert; me?: Me; people: { operator: string; manager: string }; onApproved: () => void; barRef: React.RefObject<HTMLDivElement | null>;
}) {
  const act = a.actions.find((x) => x.status) ?? null;
  const em = act?.status ?? null;
  const { data: msg, mutate } = useSWR<Message>(em ? `/messages/${em.id}` : null, fetcher);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const role = me?.user.role;
  const wrap = "shrink-0 relative z-[2] flex flex-wrap items-center gap-2 px-6 py-3 @max-[460px]:px-4 @max-[460px]:pb-4 border-t border-line bg-surface transition-shadow";

  if (!em) {
    return (
      <div ref={barRef} className={wrap}>
        <div className="flex-1 min-w-0">
          <div className="text-12 font-medium text-ink-3">Nothing to approve</div>
          <p className="mt-1 text-14 text-ink-2">{a.actions[0]?.text ?? "No action is planned for this one."}</p>
        </div>
      </div>
    );
  }
  const status = msg?.status ?? em.status;
  const canApprove = !!msg && msg.actions.includes("approve") && !done;
  const others = (em.lines ?? 1) - 1;
  const scope = `Goes out in one email${others > 0 ? ` with ${fmt.n0(others)} other ${em.kind === "overstock_plan" ? (others === 1 ? "position" : "positions") : (others === 1 ? "line" : "lines")}` : ""}`;
  const isMgr = role === "line_manager";
  // who approves, in order, and who gets it: the same chain as on the email
  const chain = chainFor({ status, needsManager: !!(msg?.needs_manager ?? em.needs_manager), role, me: me?.user.username,
    operator: people.operator, manager: people.manager, to: msg?.to_name ?? (em.kind === "supplier_po" ? "Supplier" : "Stores") });
  const where = status === "sent" ? em.label
    : status === "pending_manager" ? (isMgr ? "Waits for you" : `With ${people.manager}`)
    : status === "draft" || status === "returned" ? (isMgr ? `With ${people.operator}` : em.label)
    : status === "approved_waiting" ? "Goes out with its order" : em.label;

  async function approve() {
    if (!confirm) {
      setConfirm(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setConfirm(false), 4000);
      return;
    }
    if (timer.current) clearTimeout(timer.current);
    setBusy(true);
    setErr("");
    try {
      const r = await approveOne(em!.id, status);
      setDone(r.status === "pending_manager" ? `It goes to ${people.manager} now and is sent once ${people.manager} approves.`
        : r.status === "sent" ? "Sent." : r.status === "approved_waiting" ? "It goes out with its order." : (r.label ?? "Done."));
      onApproved();
      mutate();
    } catch (e) {
      setErr((e as Error).message);
      setConfirm(false);
      onApproved();
      mutate();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div ref={barRef} className={wrap}>
      <div className="flex-1 min-w-0 mr-2 @max-[460px]:mr-0 @max-[460px]:basis-full @max-[460px]:mb-1">
        {done ? (
          <>
            <div className="flex items-center gap-1 text-12 font-medium text-accent-ink"><Check className="size-3.5" strokeWidth={2.25} />Approved by you</div>
            <p className="mt-1 text-14 text-ink-2">{done}</p>
          </>
        ) : (
          <>
            <div className="text-12 font-medium text-ink-3">{scope}</div>
            <p className="mt-1 text-14 text-ink-2 text-pretty">
              <b className="font-medium text-ink">{rich(em.title ?? "")}</b>{em.value ? `, ${em.value}` : ""}.
            </p>
            {err && <p className="mt-1 text-12 text-risk-ink">{err}</p>}
          </>
        )}
      </div>
      {msg && !canApprove && !done && <StateTag label={where} className="mr-1 @max-[460px]:basis-full @max-[460px]:mb-1" />}
      {!confirm && <Link href={`/inbox#${em.id}`}
        className="inline-flex items-center justify-center h-8 px-3 rounded-ctl text-14 font-medium whitespace-nowrap bg-surface text-ink shadow-ctl ring-1 ring-inset ring-line-strong hover:bg-subtle @max-[460px]:flex-1">
        Open email
      </Link>}
      {canApprove && (
        <Button variant={confirm ? "confirm" : "strong"} loading={busy} onClick={approve} className="@max-[460px]:flex-1">
          {!busy && <Check className="size-4" strokeWidth={2.25} />}{confirm ? "Confirm: approve this email" : "Approve"}
        </Button>
      )}
      {/* who approves, in order, on its own row under the decision */}
      <ApprovalChain steps={chain} compact className="basis-full -ml-1" />
    </div>
  );
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
