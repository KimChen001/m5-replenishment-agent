"use client";

import clsx from "clsx";
import { ArrowRight, Check, ChevronDown, Search, Snowflake, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import useSWR from "swr";
import { HolidayBand, useHoliday } from "@/components/holiday";
import { Button, Dot, fmt, Spinner, StateTag, STOCK_LABEL, Tabs, type DotTone } from "@/components/ui";
import { fetcher, money } from "@/lib/api";

type StoreRow = { store: string; status: string; on_hand: number; days: number | null; sold_per_day?: number | null; forecast_per_day?: number; spark?: number[] };
type Sku = {
  item_id: string; dept: string | null; supplier: string; supplier_id: string; unit_cost: number; price: number | null; lead_time: number;
  moq: number; case_pack: number; sold_per_day: number | null; forecast_per_day: number; on_hand: number; worst: string;
  stores: StoreRow[]; spark: number[];
};
type SkuDetail = {
  item_id: string; dept: string | null; weekly: Record<string, string | number>[]; recent: Record<string, string | number>[];
  forecast?: Record<string, string | number>[]; price: number | null; stores?: string[]; forecast_name?: string | null;
  snapshot?: string | null; has_sales: boolean;
  item?: Record<string, number | string>; supplier?: Record<string, string | number>;
  positions?: Record<string, string | number | null>[];
  transfers?: { from_store: string; to_store: string; units: number; transport_cost: number; buy_cost: number }[];
};
type StoreT = {
  store: string; state: string; positions: number; counts: Record<string, number>; stock_value: number; sold_28d: number | null; revenue_28d: number | null;
  forecast_28d: number; sales_at_risk: number; excess_value: number; incoming_units: number; transfers_in: number;
  transfers_out: number; critical_items: string[];
};
type SupplierT = {
  supplier_id: string; name: string; email: string; contact?: string; order_cost: number; freight_per_unit: number;
  items: string[]; lead_time: number | null; moq: [number, number] | null;
  order: { po: string; units: number; total: number; delivery: string; status: string; status_label?: string; supplier_status?: string; note?: string } | null;
};
type ModelScore = { model: string; kind: string; rows: number | null; weeks: number | null; mae: number | null; wape: number | null;
  r2: number | null; used: boolean; covers?: number; of?: number };
type ForecastView = {
  used?: string; why?: string; source?: string; setting: string; snapshot?: string; models: ModelScore[];
  disagree: { item_id: string; store_id: string; status: string; plan_daily: number; others_daily: number }[];
};
type TabKey = "skus" | "stores" | "suppliers" | "forecast";

const HEALTH = ["CRITICAL", "REORDER", "OK", "OVERSTOCK"] as const;
const STATUS_ORDER = ["CRITICAL", "REORDER", "OK", "OVERSTOCK", "NO DATA"];
const TONE: Record<string, DotTone> = { CRITICAL: "risk", REORDER: "warn", OK: "ok", OVERSTOCK: "over" };
const FILL: Record<string, string> = { CRITICAL: "bg-risk", REORDER: "bg-warn", OK: "bg-ok-fill", OVERSTOCK: "bg-over" };
const MODEL = "XGBoost";
const pct = (x: number | null) => (x == null ? "–" : `${Math.round(x * 1000) / 10}%`);
const th = "h-10 px-3 bg-subtle border-y border-line text-12 font-medium text-ink-3 whitespace-nowrap";
const td = "h-11 px-3 border-b border-line text-14 whitespace-nowrap";

// ---------- small marks ----------
/** One segmented bar: will run out, below safety stock, healthy, overstocked. */
function Bar({ counts, only, className, label }: { counts: Record<string, number>; only?: string; className?: string; label: string }) {
  const ks = HEALTH.filter((k) => counts[k]);
  return (
    <div role="img" aria-label={label} className={clsx("flex gap-0.5 grow-x", className)}>
      {ks.map((k, i) => (
        <i key={k} title={`${STOCK_LABEL[k]}: ${counts[k]}`} style={{ flex: counts[k] }}
          className={clsx("block h-full transition-opacity", FILL[k], i === 0 && "rounded-l-full", i === ks.length - 1 && "rounded-r-full", only && only !== k && "opacity-25")} />
      ))}
    </div>
  );
}

function Spark({ v, w = 88, h = 24, color }: { v: number[]; w?: number; h?: number; color?: string }) {
  if (v.length < 2) return null;
  const max = Math.max(...v), min = Math.min(...v);
  const pts = v.map((x, i) => [(i / (v.length - 1)) * (w - 6) + 3, h - 4 - ((x - min) / Math.max(max - min, 1)) * (h - 8)]);
  const [lx, ly] = pts[pts.length - 1];
  return (
    <svg width={w} height={h} aria-hidden="true" className="inline-block align-middle">
      <polyline points={pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ")} fill="none" stroke={color ?? "var(--color-ink-3)"} strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={lx} cy={ly} r={2.5} fill={color ?? "var(--color-ink-2)"} />
    </svg>
  );
}

/** Short chip words, the same as Home's store tiles ("3 run out", "4 getting low"). */
const CHIP: Record<string, { word: string; cls: string }> = {
  CRITICAL: { word: "run out", cls: "bg-risk-soft text-risk-ink" },
  REORDER: { word: "getting low", cls: "bg-warn-soft text-warn-ink" },
  // too much is not urgent: an outline with the blue dot, so the filled red and amber chips lead
  OVERSTOCK: { word: "overstocked", cls: "bg-surface ring-1 ring-inset ring-line text-ink-2" },
};
/** A SKU across its stores, as counts in words: "1 run out", "4 getting low", "2 overstocked"; the stores are in the tooltip and the panel. */
function StoreChips({ stores, only }: { stores: StoreRow[]; only: string }) {
  const by = (k: string) => stores.filter((s) => s.status === k).map((s) => s.store);
  const shown = (["CRITICAL", "REORDER", "OVERSTOCK"] as const).map((k) => [k, by(k)] as const).filter(([, ss]) => ss.length);
  if (!shown.length) {
    const ok = by("OK").length;
    return <span className="inline-flex items-center gap-1.5 text-12 font-medium text-ok-ink"><Dot tone="ok" />{ok === stores.length ? `All ${ok} healthy` : `${ok} of ${stores.length} healthy`}</span>;
  }
  return (
    <span className="inline-flex flex-wrap gap-1.5 align-middle">
      {shown.map(([k, ss]) => (
        <span key={k} title={`${STOCK_LABEL[k]}: ${ss.join(", ")}`}
          className={clsx("inline-flex items-center gap-1.5 h-6 px-2 rounded-full text-12 font-medium whitespace-nowrap transition-opacity", CHIP[k].cls, only && only !== k && "opacity-30")}>
          <Dot tone={TONE[k]} />{ss.length} {CHIP[k].word}
        </span>
      ))}
    </span>
  );
}
/** Most urgent first: more stores running out, then more getting low; ties keep the file's order. */
const urgency = (s: Sku) => s.stores.reduce((a, x) => a + (x.status === "CRITICAL" ? 100 : x.status === "REORDER" ? 1 : 0), 0);

function Select({ value, onChange, label, children }: { value: string; onChange: (v: string) => void; label: string; children: ReactNode }) {
  return (
    <span className="relative inline-flex">
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}
        className="appearance-none h-8 pl-3 pr-8 rounded-ctl bg-surface shadow-ctl ring-1 ring-inset ring-line-strong text-14 font-medium text-ink outline-none hover:bg-subtle focus-visible:ring-ink">
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 size-3.5 text-ink-3" strokeWidth={2} />
    </span>
  );
}

// ---------- charts: plain SVG like Home's, a hairline grid, 12px tabular ticks, every colour a token ----------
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
const barPath = (x: number, y0: number, w: number, h: number) => {
  const r = Math.min(4, w / 2, h);
  return `M${x},${y0}v${-(h - r)}q0,${-r} ${r},${-r}h${w - 2 * r}q${r},0 ${r},${r}v${h - r}z`;
};
function Readout({ x, W, children }: { x: number; W: number; children: ReactNode }) {
  const half = 110;
  return (
    <div aria-live="polite" className="absolute top-0 -translate-x-1/2 px-2 py-1 rounded-ctl bg-ink text-on-ink text-12 whitespace-nowrap pointer-events-none"
      style={{ left: Math.min(Math.max(x, half), W - half) }}>{children}</div>
  );
}

type DayRow = { date: string; sold?: number; forecast?: number };
/** Daily sales as green columns, then the forecast as a violet dashed line over a soft band; hover lifts one day. */
function DemandChart({ rows, model }: { rows: DayRow[]; model: string }) {
  const [ref, W] = useWidth<HTMLDivElement>();
  const [cur, setCur] = useState<number | null>(null);
  const H = 184, P = { l: 36, r: 4, t: 28, b: 24 };
  const n = rows.length;
  const body = () => {
    if (!n || W <= 0) return null;
    const yMax = niceMax(Math.max(...rows.map((r) => r.sold ?? r.forecast ?? 0), 1) * 1.08);
    const iw = W - P.l - P.r, ih = H - P.t - P.b, step = iw / n;
    const x = (i: number) => P.l + step * (i + 0.5), y = (v: number) => P.t + ih * (1 - v / yMax);
    let cut = rows.findIndex((r) => r.forecast != null);
    if (cut < 0) cut = n;
    const tx = P.l + step * cut;
    const bw = Math.min(6, step * 0.56);
    const fc = rows.flatMap((r, i) => (r.forecast != null ? [[x(i), y(r.forecast)] as const] : []));
    const pts = fc.map(([a, b]) => `${a.toFixed(1)},${b.toFixed(1)}`).join(" ");
    const area = fc.length > 1
      ? `M${fc[0][0].toFixed(1)},${y(0)} ${fc.map(([a, b]) => `L${a.toFixed(1)},${b.toFixed(1)}`).join(" ")} L${fc[fc.length - 1][0].toFixed(1)},${y(0)} Z` : "";
    const ticks = ([[0, "start"], [cut, "middle"], [n - 1, "end"]] as [number, "start" | "middle" | "end"][])
      .filter(([i], k, all) => i >= 0 && i < n && all.findIndex(([j]) => j === i) === k)
      .filter(([i, a]) => a !== "middle" || (x(i) - P.l > 48 && W - P.r - x(i) > 48));
    const idx = (e: React.PointerEvent<SVGSVGElement>) => {
      const b = e.currentTarget.getBoundingClientRect();
      return Math.max(0, Math.min(n - 1, Math.floor((e.clientX - b.left - P.l) / step)));
    };
    const r = cur != null ? rows[cur] : null;
    return (
      <>
        <svg width={W} height={H} role="img" aria-label={`Units sold a day, then the ${model} forecast`} className="block overflow-visible"
          onPointerMove={(e) => setCur(idx(e))} onPointerLeave={() => setCur(null)}>
          {area && <path d={area} fill="var(--color-chart-fc-soft)" />}
          <YGrid W={W} l={P.l} r={P.r} y={y} yMax={yMax} />
          {rows.map((q, i) => (q.sold == null || q.sold <= 0 ? null
            : <path key={i} d={barPath(x(i) - bw / 2, y(0), bw, Math.max(1.5, y(0) - y(q.sold)))} fill="var(--color-chart-sold)"
                opacity={cur == null || cur === i ? 1 : 0.4} className="transition-opacity duration-100" />))}
          {cut < n && <>
            <line x1={tx} x2={tx} y1={P.t - 16} y2={y(0)} stroke="var(--color-line-strong)" />
            <text className="lbl" x={tx + 8} y={P.t - 6}>Today</text>
            <polyline points={pts} fill="none" stroke="var(--color-chart-fc)" strokeWidth={2} strokeDasharray="4 4" strokeLinecap="round" strokeLinejoin="round" />
          </>}
          {ticks.map(([i, a]) => (
            <text key={i} className="ax" x={a === "start" ? x(i) - step / 2 : a === "end" ? x(i) + step / 2 : x(i)} y={H - 4} textAnchor={a}>{fmt.short(rows[i].date)}</text>
          ))}
          {r && cur != null && <>
            <line x1={x(cur)} x2={x(cur)} y1={P.t} y2={y(0)} stroke="var(--color-ink)" strokeOpacity={0.5} />
            {r.forecast != null && <circle cx={x(cur)} cy={y(r.forecast)} r={4.5} fill="var(--color-chart-fc)" stroke="var(--color-surface)" strokeWidth={2} />}
          </>}
        </svg>
        {r && cur != null && (
          <Readout x={x(cur)} W={W}>
            <span className="inline-flex items-center gap-1.5">
              <i className={clsx("inline-block size-2 rounded-[2px]", r.sold != null ? "bg-chart-sold" : "bg-chart-fc")} />
              {fmt.day(r.date)} · {r.sold != null ? <>sold <b className="font-semibold">{fmt.n0(r.sold)}</b></> : <>forecast <b className="font-semibold">{fmt.n1(r.forecast ?? 0)}</b></>}
            </span>
          </Readout>
        )}
      </>
    );
  };
  return <div ref={ref} className="chart relative w-full" style={{ height: H }}>{body()}</div>;
}

/** Weekly sales as a green line over a soft area; hover reads a week. */
function WeeklyChart({ rows, label }: { rows: { week: string; v: number }[]; label: string }) {
  const [ref, W] = useWidth<HTMLDivElement>();
  const [cur, setCur] = useState<number | null>(null);
  const H = 136, P = { l: 36, r: 4, t: 28, b: 24 };
  const n = rows.length;
  const body = () => {
    if (n < 2 || W <= 0) return null;
    const yMax = niceMax(Math.max(...rows.map((r) => r.v), 1) * 1.1);
    const iw = W - P.l - P.r, ih = H - P.t - P.b;
    const x = (i: number) => P.l + (iw * i) / (n - 1), y = (v: number) => P.t + ih * (1 - v / yMax);
    const pts = rows.map((r, i) => `${x(i).toFixed(1)},${y(r.v).toFixed(1)}`).join(" ");
    const area = `M${x(0)},${y(0)} ${rows.map((r, i) => `L${x(i).toFixed(1)},${y(r.v).toFixed(1)}`).join(" ")} L${x(n - 1)},${y(0)} Z`;
    const idx = (e: React.PointerEvent<SVGSVGElement>) => {
      const b = e.currentTarget.getBoundingClientRect();
      return Math.max(0, Math.min(n - 1, Math.round(((e.clientX - b.left - P.l) / iw) * (n - 1))));
    };
    return (
      <>
        <svg width={W} height={H} role="img" aria-label={`Weekly units sold, ${label}`} className="block overflow-visible"
          onPointerMove={(e) => setCur(idx(e))} onPointerLeave={() => setCur(null)}>
          <path d={area} fill="var(--color-chart-sold-soft)" />
          <YGrid W={W} l={P.l} r={P.r} y={y} yMax={yMax} />
          <polyline points={pts} fill="none" stroke="var(--color-chart-sold)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          {[0, n - 1].map((i) => (
            <text key={i} className="ax" x={x(i)} y={H - 4} textAnchor={i === 0 ? "start" : "end"}>Week of {fmt.short(rows[i].week)}</text>
          ))}
          {cur != null && <>
            <line x1={x(cur)} x2={x(cur)} y1={P.t} y2={y(0)} stroke="var(--color-ink)" strokeOpacity={0.5} />
            <circle cx={x(cur)} cy={y(rows[cur].v)} r={4.5} fill="var(--color-chart-sold)" stroke="var(--color-surface)" strokeWidth={2} />
          </>}
        </svg>
        {cur != null && <Readout x={x(cur)} W={W}>Week of {fmt.day(rows[cur].week)} · <b className="font-semibold">{fmt.n0(rows[cur].v)}</b> sold</Readout>}
      </>
    );
  };
  return <div ref={ref} className="chart relative w-full" style={{ height: H }}>{body()}</div>;
}

/** Status words in the store table: soft coloured pills, healthy in green. */
const PILL: Record<string, string> = {
  CRITICAL: "bg-risk-soft text-risk-ink", REORDER: "bg-warn-soft text-warn-ink", OK: "bg-ok-soft text-ok-ink", OVERSTOCK: "bg-over-soft text-over-ink",
};
const DAYS_FILL: Record<string, string> = { CRITICAL: "bg-risk", REORDER: "bg-warn", OK: "bg-ok", OVERSTOCK: "bg-over" };
const SPARK: Record<string, string> = { CRITICAL: "var(--color-risk)", REORDER: "var(--color-warn)", OVERSTOCK: "var(--color-over)" };

// ---------- one SKU, opened from the table ----------
function SkuPanel({ id, row, onClose }: { id: string; row?: Sku; onClose: () => void }) {
  const { data: d } = useSWR<SkuDetail>(`/data/skus/${id}`, fetcher);
  const [pick, setPick] = useState<string | null>(null);     // one store in the charts, or all of them
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  const stores = d?.stores ?? (d?.weekly.length ? Object.keys(d.weekly[0]).filter((k) => k !== "week") : []);
  const shown = pick && stores.includes(pick) ? [pick] : stores;
  const sum = (r: Record<string, string | number>) => shown.reduce((a, s) => a + Number(r[s] ?? 0), 0);
  const daily: DayRow[] = d ? [
    ...d.recent.map((r) => ({ date: String(r.date), sold: sum(r) })),
    ...(d.forecast ?? []).map((r) => ({ date: String(r.date), forecast: Math.round(sum(r) * 10) / 10 })),
  ] : [];
  const weekly = d ? d.weekly.map((r) => ({ week: String(r.week), v: sum(r) })) : [];
  const sold28 = daily.filter((r) => r.sold != null).slice(-28).reduce((a, r) => a + (r.sold ?? 0), 0);
  const fc28 = daily.reduce((a, r) => a + (r.forecast ?? 0), 0);
  const spark = new Map((row?.stores ?? []).map((s) => [s.store, s.spark ?? []]));
  const statusOf = new Map((d?.positions ?? []).map((p) => [String(p.store_id), String(p.status)]));
  const model = d?.forecast_name ?? "uploaded";
  const where = pick ? `at ${pick}` : "all stores";
  const cost = Number(d?.item?.unit_cost), margin = d?.price && cost ? (d.price - cost) / d.price : null;
  const facts: [string, string, string?][] = d ? [
    ["Unit cost", money(cost, 2)], ["Shelf price", d.price == null ? "–" : money(d.price, 2), margin != null ? `${Math.round(margin * 100)}% margin` : undefined],
    ["Lead time", `${d.item?.lead_time_days ?? "–"} days`], ["Minimum · case", `${d.item?.moq ?? "–"} · ${d.item?.case_pack ?? "–"}`],
  ] : [];
  return (
    <div className="fixed inset-0 z-40 bg-ink/25 flex justify-end animate-fade-in" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={id} onClick={(e) => e.stopPropagation()}
        className="@container w-[760px] max-w-full h-full bg-surface overflow-y-auto thin-scroll shadow-pop">
        <div className="sticky top-0 z-10 bg-surface border-b border-line px-6 max-md:px-4 py-4 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="text-12 font-medium text-ink-2">SKU{d?.dept ? <> · {d.dept}</> : null}{row ? <> · {row.supplier}</> : null}</div>
            <h2 className="mt-1 text-20 font-semibold tracking-[-0.01em]">{id}</h2>
            {row && <div className="mt-2"><StoreChips stores={row.stores} only="" /></div>}
          </div>
          <button onClick={onClose} aria-label="Close" className="size-8 rounded-ctl grid place-items-center text-ink-3 hover:bg-subtle hover:text-ink"><X className="size-4" /></button>
        </div>
        {!d ? <Spinner /> : (
          <div className="px-6 max-md:px-4 pt-6 pb-10 space-y-10">
            <dl className="grid grid-cols-4 @max-[560px]:grid-cols-2 gap-2">
              {facts.map(([l, v, sub]) => (
                <div key={l} className="rounded-[10px] bg-subtle px-4 py-3">
                  <dt className="text-12 text-ink-3">{l}</dt>
                  <dd className="mt-1 text-16 font-medium">{v}{sub && <span className="ml-2 text-12 font-medium text-accent-ink">{sub}</span>}</dd>
                </div>
              ))}
            </dl>

            <section>
              {/* one store or all of them: the charts follow; a row in the table picks a store too */}
              {stores.length > 1 && (
                <div role="radiogroup" aria-label="Stores in the charts" className="-mt-2 mb-5 flex flex-wrap gap-1.5">
                  {[null, ...stores].map((s) => {
                    const on = pick === s, st = s ? statusOf.get(s) : undefined;
                    return (
                      <button key={s ?? "all"} type="button" role="radio" aria-checked={on} onClick={() => setPick(s)}
                        className={clsx("inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full text-12 font-medium transition-colors",
                          on ? "bg-ink text-on-ink" : "text-ink-2 ring-1 ring-inset ring-line-strong hover:bg-subtle hover:text-ink")}>
                        {st && TONE[st] ? <Dot tone={TONE[st]} /> : null}
                        {s ? <span className="font-mono">{s}</span> : "All stores"}
                      </button>
                    );
                  })}
                </div>
              )}
              <h3 className="text-14 font-semibold">{d.has_sales ? "Last 8 weeks and the next 28 days" : "The next 28 days"}, {where}</h3>
              <p className="mt-1 text-12 text-ink-3 text-pretty">
                Units a day · {d.has_sales ? "actual sales from your file, then " : ""}the {model} forecast the plan uses, from the stock count of {fmt.day(d.snapshot)}
              </p>
              <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-12 text-ink-3">
                {d.has_sales && <span className="inline-flex items-center gap-2"><i className="inline-block w-2 h-3 rounded-t-[2px] bg-chart-sold" />Sold<span className="text-ink-2">· last 28 days <b className="font-semibold text-ink">{fmt.n0(sold28)}</b></span></span>}
                <span className="inline-flex items-center gap-2"><i className="inline-block w-4 border-t-2 border-dashed border-chart-fc" />{model} forecast<span className="text-ink-2">· next 28 days <b className="font-semibold text-ink">{fmt.n0(fc28)}</b></span></span>
              </div>
              <div className="mt-2"><DemandChart rows={daily} model={model} /></div>
            </section>

            {weekly.length > 1 && (
              <section>
                <h3 className="text-14 font-semibold">Weekly sales, {where}</h3>
                <p className="mt-1 text-12 text-ink-3">Pick a store above or in the table to see its own weeks.</p>
                <div className="mt-3"><WeeklyChart rows={weekly} label={where} /></div>
              </section>
            )}

            <section>
              <h3 className="text-14 font-semibold">Stock and plan by store</h3>
              <div className="mt-3 overflow-x-auto thin-scroll">
                <table className="w-full">
                  <thead>
                    <tr className="text-12 font-medium text-ink-3 border-b border-line">
                      {["Store", "Status", "On hand", "On order", "Sells a day", "Days left", "Order", "Moved in", "12 weeks"].map((h, i) => (
                        <th key={h} className={clsx("py-2 pl-3 first:pl-2 font-medium whitespace-nowrap", i < 2 ? "text-left" : "text-right")}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {d.positions?.map((p) => {
                      const st = String(p.status), s = String(p.store_id), on = pick === s;
                      const days = p.days_of_supply == null ? null : Number(p.days_of_supply);
                      return (
                        <tr key={s} onClick={() => setPick(on ? null : s)} aria-selected={on}
                          className={clsx("border-b border-line text-14 cursor-pointer transition-colors", on ? "bg-accent-soft" : "hover:bg-subtle")}>
                          <td className={clsx("py-2 pl-2 border-l-2", on ? "border-accent" : "border-transparent")}><span className="code">{s}</span></td>
                          <td className="py-2 pl-3 whitespace-nowrap">
                            {PILL[st] ? (
                              <span className={clsx("inline-flex items-center gap-1.5 h-6 px-2 rounded-full text-12 font-medium", PILL[st])}><Dot tone={TONE[st]} />{STOCK_LABEL[st] ?? st}</span>
                            ) : <span className="inline-flex items-center gap-2 px-2 text-12 text-ink-3"><Dot tone="ok" />{STOCK_LABEL[st] ?? st}</span>}
                          </td>
                          <td className="py-2 pl-3 text-right tabular-nums">{fmt.n0(Number(p.on_hand))}</td>
                          <td className="py-2 pl-3 text-right tabular-nums">{Number(p.on_order) ? fmt.n0(Number(p.on_order)) : "–"}</td>
                          <td className="py-2 pl-3 text-right tabular-nums">{p.avg_daily_forecast == null ? "–" : fmt.n1(Number(p.avg_daily_forecast))}</td>
                          <td className="py-2 pl-3 text-right">
                            <span className="inline-flex items-center justify-end gap-2">
                              {days != null && (
                                <span aria-hidden="true" className="w-12 h-1.5 rounded-full bg-line overflow-hidden">
                                  <i className={clsx("block h-full rounded-full", DAYS_FILL[st] ?? "bg-ink-4")} style={{ width: `${Math.max(4, Math.min(100, (days / 90) * 100))}%` }} />
                                </span>
                              )}
                              <span className={clsx("tabular-nums min-w-[2.5em]", st === "CRITICAL" && "text-risk-ink font-semibold")}>{fmt.days(days)}</span>
                            </span>
                          </td>
                          <td className="py-2 pl-3 text-right tabular-nums">{Number(p.order_units) ? fmt.n0(Number(p.order_units)) : "–"}</td>
                          <td className="py-2 pl-3 text-right tabular-nums">{Number(p.transfer_in) ? <span className="text-accent-ink font-medium">+{fmt.n0(Number(p.transfer_in))}</span> : "–"}</td>
                          <td className="py-2 pl-3 text-right"><Spark v={spark.get(s) ?? []} w={72} h={20} color={SPARK[st]} /></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <p className="mt-2 text-12 text-ink-3">Days left: the bar is full at 90 days of stock. Click a store to see it in the charts.</p>
            </section>

            {!!d.transfers?.length && (
              <section>
                <h3 className="text-14 font-semibold">Store moves in this plan</h3>
                <ul className="mt-3 space-y-2">
                  {d.transfers.map((t, i) => {
                    const save = t.buy_cost - t.transport_cost;
                    return (
                      <li key={i} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-[10px] bg-subtle px-4 py-2.5 text-14">
                        <span className="inline-flex items-center gap-2">
                          <span className="code">{t.from_store}</span>
                          <ArrowRight className="size-3.5 text-accent" strokeWidth={2} />
                          <span className="code">{t.to_store}</span>
                          <span className="ml-2 font-medium">{fmt.n0(t.units)} units</span>
                        </span>
                        <span className="inline-flex items-center gap-2 text-12 text-ink-3 whitespace-nowrap">
                          {money(t.transport_cost)} to move, vs {money(t.buy_cost)} to buy
                          {save > 0 && <span className="h-6 px-2 inline-flex items-center rounded-full bg-accent-soft text-accent-ink font-medium">saves {money(save)}</span>}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}

            {d.supplier && (
              <section>
                <h3 className="text-14 font-semibold">Supplier</h3>
                <p className="mt-2 text-14">{String(d.supplier.supplier_name)}</p>
                <p className="text-12 text-ink-3">{String(d.supplier.contact_name ?? "")} · {String(d.supplier.supplier_email)} · order fee {money(Number(d.supplier.order_cost))}</p>
              </section>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** A number that counts up to its value when it first shows (straight to it with reduced motion). */
function CountUp({ v }: { v: number }) {
  const [n, setN] = useState(0);
  const at = useRef(0);
  useEffect(() => {
    const from = at.current, t0 = performance.now(), ms = 700;
    const fast = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let raf = 0;
    const step = (now: number) => {
      const u = fast ? 1 : Math.min(1, (now - t0) / ms), e = 1 - (1 - u) ** 3;
      at.current = Math.round(from + (v - from) * e);
      setN(at.current);
      if (u < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [v]);
  return <>{fmt.n0(n)}</>;
}

// ---------- SKUs ----------
function Health({ counts, store, only, onOnly, snapshot }: {
  counts: Record<string, number>; store: string; only: string; onOnly: (k: string) => void; snapshot: string;
}) {
  const total = HEALTH.reduce((a, k) => a + (counts[k] ?? 0), 0) || 1;
  return (
    <section aria-label="Stock health" className="mt-6 rounded-panel border border-line p-6 max-md:p-4">
      <div className="flex items-baseline justify-between gap-4 max-md:flex-col max-md:gap-1">
        <h2 className="text-16 font-semibold">Stock health{store ? <> at {store}</> : null}</h2>
        <span className="text-14 text-ink-3">{fmt.n0(total)} item-store positions<span className="mx-2 text-ink-4" aria-hidden="true">·</span>stock count of {fmt.day(snapshot)}</span>
      </div>
      <Bar counts={counts} only={only} className="h-3 mt-4" label={HEALTH.map((k) => `${STOCK_LABEL[k]} ${counts[k] ?? 0}`).join(", ")} />
      <div className="mt-4 grid grid-cols-4 max-md:grid-cols-2 gap-4">
        {HEALTH.map((k) => (
          <button key={k} onClick={() => onOnly(only === k ? "" : k)} aria-pressed={only === k}
            title={only === k ? "Show every status again" : `Show only SKUs that are “${STOCK_LABEL[k]}”${store ? ` at ${store}` : " in some store"}`}
            className={clsx("text-left -m-2 p-2 rounded-ctl transition-colors", only === k ? "bg-selected" : "hover:bg-subtle")}>
            <span className="flex items-center gap-2 text-12 font-medium text-ink-3"><Dot tone={TONE[k]} />{STOCK_LABEL[k]}</span>
            <span className="block mt-1 text-20 font-semibold tracking-[-0.01em] tabular-nums"><CountUp v={counts[k] ?? 0} />
              <span className="ml-2 text-14 font-normal tracking-normal text-ink-3">{Math.round(((counts[k] ?? 0) / total) * 100)}%</span></span>
          </button>
        ))}
      </div>
    </section>
  );
}

function Skus({ initStore = "" }: { initStore?: string }) {
  const { data } = useSWR<{ items: Sku[]; snapshot: string; has_sales: boolean }>("/data/skus", fetcher);
  const { data: fc } = useSWR<ForecastView>("/data/forecast", fetcher);
  const [open, setOpen] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [store, setStore] = useState(initStore);     // "" = all stores
  const [only, setOnly] = useState("");       // "" = any status
  if (!data) return <Spinner />;
  const storeIds = [...new Set(data.items.flatMap((s) => s.stores.map((x) => x.store)))].sort();
  const scope = (s: Sku) => (store ? s.stores.filter((x) => x.store === store) : s.stores);
  const found = data.items.filter((s) => !q || `${s.item_id} ${s.supplier} ${s.dept}`.toLowerCase().includes(q.toLowerCase()));
  const counts: Record<string, number> = {};
  found.forEach((s) => scope(s).forEach((x) => { counts[x.status] = (counts[x.status] ?? 0) + 1; }));
  let rows = found.filter((s) => !only || scope(s).some((x) => x.status === only));
  if (store) {
    const rank = (s: Sku) => STATUS_ORDER.indexOf(scope(s)[0]?.status ?? "NO DATA");
    rows = [...rows].sort((a, b) => rank(a) - rank(b) || (scope(b)[0]?.forecast_per_day ?? 0) - (scope(a)[0]?.forecast_per_day ?? 0));
  } else {
    rows = [...rows].sort((a, b) => urgency(b) - urgency(a));
  }
  const view = (s: Sku) => {
    const x = store ? scope(s)[0] : undefined;
    return x ? { on_hand: x.on_hand, sold: x.sold_per_day, forecast: x.forecast_per_day, spark: x.spark ?? [] }
      : { on_hand: s.on_hand, sold: s.sold_per_day, forecast: s.forecast_per_day, spark: s.spark };
  };
  const model = fc?.used ?? MODEL;
  return (
    <>
      <Health counts={counts} store={store} only={only} onOnly={setOnly} snapshot={data.snapshot} />
      <div className="mt-8 flex items-center justify-between gap-4 max-md:flex-col max-md:items-stretch max-md:gap-3">
        <p className="text-14 text-ink-3 text-pretty">
          {fmt.n0(rows.length)} SKUs{store ? `, numbers for ${store} only` : ", totals across all stores, most urgent first"}
          <span className="mx-2 text-ink-4" aria-hidden="true">·</span>
          {data.has_sales ? "sales up to the stock count" : "your file has no past sales (actual_units)"}
          <span className="mx-2 text-ink-4" aria-hidden="true">·</span>forecast {model}
        </p>
        <div className="flex items-center gap-2 shrink-0">
          {(store || only || q) && (
            <button onClick={() => { setStore(""); setOnly(""); setQ(""); }} className="mr-1 text-14 font-medium text-ink-2 underline decoration-line-strong underline-offset-[3px] hover:text-ink">Clear</button>
          )}
          <label className="h-8 w-64 max-md:w-auto max-md:flex-1 flex items-center gap-2 px-3 rounded-ctl bg-surface ring-1 ring-inset ring-line-strong text-ink-3 focus-within:ring-ink">
            <Search className="size-3.5 shrink-0" strokeWidth={2} />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search SKUs or suppliers" aria-label="Search SKUs or suppliers"
              className="flex-1 min-w-0 bg-transparent outline-none text-14 text-ink placeholder:text-ink-3" />
          </label>
          <Select value={store} onChange={setStore} label="Store">
            <option value="">All {storeIds.length} stores</option>
            {storeIds.map((id) => <option key={id} value={id}>{id}</option>)}
          </Select>
        </div>
      </div>
      <div className="mt-3 overflow-x-auto thin-scroll">
        <table className="w-full">
          <thead>
            <tr>
              <th className={clsx(th, "text-left")}>SKU</th>
              <th className={clsx(th, "text-left max-md:hidden")}>Supplier</th>
              <th className={clsx(th, "text-left")}>{store ? `Status at ${store}` : `Across the ${storeIds.length} stores`}</th>
              <th className={clsx(th, "text-right")}>On hand</th>
              <th className={clsx(th, "text-right")}>Sold a day</th>
              <th className={clsx(th, "text-right")} title={`The ${model} forecast the plan uses`}>Forecast a day</th>
              <th className={clsx(th, "text-right max-md:hidden")}>12 weeks</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((s) => {
              const v = view(s);
              const x = store ? scope(s)[0] : undefined;
              return (
                <tr key={s.item_id} onClick={() => setOpen(s.item_id)} className="cursor-pointer hover:bg-subtle transition-colors">
                  <td className={td}><button className="code text-ink hover:underline underline-offset-2" onClick={(e) => { e.stopPropagation(); setOpen(s.item_id); }}>{s.item_id}</button></td>
                  <td className={clsx(td, "text-ink-2 max-md:hidden")}>{s.supplier}</td>
                  <td className={td}>
                    {store ? (x ? (
                      <span className="inline-flex items-center gap-2">
                        {TONE[x.status] && <Dot tone={TONE[x.status]} />}
                        <span className={x.status === "OK" ? "text-ok-ink" : "text-ink-2"}>{STOCK_LABEL[x.status] ?? x.status}</span>
                        {x.days != null && <span className="text-12 text-ink-3">{fmt.days(x.days)} days</span>}
                      </span>
                    ) : <span className="text-ink-3">not stocked</span>) : <StoreChips stores={s.stores} only={only} />}
                  </td>
                  <td className={clsx(td, "text-right")}>{fmt.n0(v.on_hand)}</td>
                  <td className={clsx(td, "text-right")}>{v.sold == null ? "–" : fmt.n1(v.sold)}</td>
                  <td className={clsx(td, "text-right")}>{v.forecast == null ? "–" : fmt.n1(v.forecast)}</td>
                  <td className={clsx(td, "text-right py-0 max-md:hidden")}><Spark v={v.spark} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!rows.length && <p className="py-6 text-14 text-ink-3">No SKU matches. Clear the filters to see all of them.</p>}
      </div>
      {open && <SkuPanel id={open} row={data.items.find((s) => s.item_id === open)} onClose={() => setOpen(null)} />}
    </>
  );
}

// ---------- Stores ----------
type StoreSort = "need" | "store" | "risk" | "sales" | "forecast" | "stock" | "excess";
const needOf = (s: StoreT) => (s.counts.CRITICAL ?? 0) + (s.counts.REORDER ?? 0);
const STORE_SORT: Record<StoreSort, (s: StoreT) => number | string> = {
  // most running out first, then most getting low
  need: (s) => (s.counts.CRITICAL ?? 0) * 1000 + (s.counts.REORDER ?? 0), store: (s) => s.store, risk: (s) => s.sales_at_risk,
  sales: (s) => s.revenue_28d ?? -1, forecast: (s) => s.forecast_28d, stock: (s) => s.stock_value, excess: (s) => s.excess_value,
};

/** All stores in one table so they compare at a glance; a row opens that store's SKUs. */
function Stores({ onOpen }: { onOpen: (store: string) => void }) {
  const { data } = useSWR<{ stores: StoreT[]; overstock_days: number; price_basis: string }>("/data/stores", fetcher);
  const [sort, setSort] = useState<{ k: StoreSort; up: boolean }>({ k: "need", up: false });
  if (!data) return <Spinner />;
  const key = STORE_SORT[sort.k];
  const rows = [...data.stores].sort((a, b) => {
    const x = key(a), y = key(b);
    const c = typeof x === "string" ? x.localeCompare(String(y)) : x - (y as number);
    return (sort.up ? c : -c) || a.store.localeCompare(b.store);
  });
  const total = (f: (s: StoreT) => number | null) => data.stores.reduce((a, s) => a + (f(s) ?? 0), 0);
  const all: Record<string, number> = {};
  data.stores.forEach((s) => HEALTH.forEach((k) => { all[k] = (all[k] ?? 0) + (s.counts[k] ?? 0); }));
  const sortTh = (k: StoreSort, children: ReactNode, className?: string) => (
    <th key={k} className={clsx(th, className)} aria-sort={sort.k === k ? (sort.up ? "ascending" : "descending") : undefined}>
      <button onClick={() => setSort(sort.k === k ? { k, up: !sort.up } : { k, up: k === "store" })}
        className={clsx("inline-flex items-center gap-1 hover:text-ink", sort.k === k && "text-ink")}>
        {children}{sort.k === k && <ChevronDown className={clsx("size-3", sort.up && "rotate-180")} strokeWidth={2.25} />}
      </button>
    </th>
  );
  const sales = data.price_basis === "cost" ? "Sales at cost" : "Sales";
  // when store moves cover every run-out, a column of dashes says nothing: the line above says it once
  const anyRisk = data.stores.some((s) => s.sales_at_risk > 0);
  return (
    <>
      <p className="mt-6 text-14 text-ink-3 text-pretty">
        {data.stores.length} stores, most in need first{!anyRisk && <><span className="mx-2 text-ink-4" aria-hidden="true">·</span>no sales at risk after store moves</>}
        <span className="mx-2 text-ink-4" aria-hidden="true">·</span>stock at cost
        <span className="mx-2 text-ink-4" aria-hidden="true">·</span>click a store to see its SKUs
      </p>
      <div className="mt-3 overflow-x-auto thin-scroll">
        <table className="w-full">
          <thead>
            <tr>
              {sortTh("store", "Store", "text-left")}
              {sortTh("need", "Stock health", "text-left w-[34%]")}
              {anyRisk && sortTh("risk", "Sales at risk", "text-right")}
              {sortTh("sales", `${sales}, last 28 days`, "text-right")}
              {sortTh("forecast", "Forecast, next 28 days", "text-right max-lg:hidden")}
              {sortTh("stock", "Stock", "text-right")}
              {sortTh("excess", `Above ${fmt.n0(data.overstock_days)} days`, "text-right max-lg:hidden")}
              <th className={clsx(th, "text-right max-lg:hidden")}>Moves in · out</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((s) => {
              const need = needOf(s);
              return (
                <tr key={s.store} onClick={() => onOpen(s.store)} title={`Show the SKUs at ${s.store}`} className="cursor-pointer hover:bg-subtle transition-colors align-top">
                  <td className={clsx(td, "h-auto py-3")}>
                    <div className="code text-ink font-medium">{s.store}</div>
                    <div className="text-12 text-ink-3">{s.state} · {s.positions} SKUs</div>
                  </td>
                  <td className={clsx(td, "h-auto py-3 whitespace-normal")}>
                    <Bar counts={s.counts} className="h-2 mt-1.5 max-w-[360px]" label={HEALTH.map((k) => `${STOCK_LABEL[k]} ${s.counts[k] ?? 0}`).join(", ")} />
                    <div className="mt-2 flex flex-wrap gap-x-3 gap-y-0.5 text-12 text-ink-3">
                      {need ? (["CRITICAL", "REORDER", "OVERSTOCK"] as const).map((k) => s.counts[k] ? (
                        <span key={k} className="inline-flex items-center gap-1.5 whitespace-nowrap"><Dot tone={TONE[k]} />{s.counts[k]} {CHIP[k].word}</span>
                      ) : null) : <span>All fine{s.counts.OVERSTOCK ? `, ${s.counts.OVERSTOCK} overstocked` : ""}</span>}
                    </div>
                  </td>
                  {anyRisk && <td className={clsx(td, "h-auto py-3 text-right")}>
                    {s.sales_at_risk > 0 ? (
                      <>
                        <div className="font-medium text-risk-ink">{money(s.sales_at_risk)}</div>
                        {!!s.critical_items.length && <div className="text-12 text-ink-3" title={`Still short after store moves: ${s.critical_items.join(", ")}`}>
                          {s.critical_items.length} still short after moves</div>}
                      </>
                    ) : <span className="text-ink-3">–</span>}
                  </td>}
                  <td className={clsx(td, "h-auto py-3 text-right")}>
                    <div>{s.revenue_28d == null ? "–" : money(s.revenue_28d)}</div>
                    {s.sold_28d != null && <div className="text-12 text-ink-3">{fmt.n0(s.sold_28d)} units</div>}
                  </td>
                  <td className={clsx(td, "h-auto py-3 text-right max-lg:hidden")}>{fmt.n0(s.forecast_28d)} <span className="text-ink-3">units</span></td>
                  <td className={clsx(td, "h-auto py-3 text-right")}>
                    <div>{money(s.stock_value)}</div>
                    {s.incoming_units > 0 && <div className="text-12 text-ink-3">+{fmt.n0(s.incoming_units)} units ordered</div>}
                  </td>
                  <td className={clsx(td, "h-auto py-3 text-right max-lg:hidden", s.excess_value > 0 ? "text-ink" : "text-ink-3")}>{s.excess_value > 0 ? money(s.excess_value) : "–"}</td>
                  <td className={clsx(td, "h-auto py-3 text-right max-lg:hidden text-ink-2")}>{fmt.n0(s.transfers_in)} · {fmt.n0(s.transfers_out)}</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="font-medium">
              <td className={clsx(td, "h-auto py-3 border-b-0")}>All stores</td>
              <td className={clsx(td, "h-auto py-3 border-b-0")}>
                <Bar counts={all} className="h-2 max-w-[360px]" label={HEALTH.map((k) => `${STOCK_LABEL[k]} ${all[k] ?? 0}`).join(", ")} />
              </td>
              {anyRisk && <td className={clsx(td, "h-auto py-3 border-b-0 text-right text-risk-ink")}>{money(total((s) => s.sales_at_risk))}</td>}
              <td className={clsx(td, "h-auto py-3 border-b-0 text-right")}>{money(total((s) => s.revenue_28d))}</td>
              <td className={clsx(td, "h-auto py-3 border-b-0 text-right max-lg:hidden")}>{fmt.n0(total((s) => s.forecast_28d))} <span className="text-ink-3 font-normal">units</span></td>
              <td className={clsx(td, "h-auto py-3 border-b-0 text-right")}>{money(total((s) => s.stock_value))}</td>
              <td className={clsx(td, "h-auto py-3 border-b-0 text-right max-lg:hidden")}>{money(total((s) => s.excess_value))}</td>
              <td className={clsx(td, "h-auto py-3 border-b-0 text-right max-lg:hidden")}>{fmt.n0(total((s) => s.transfers_in))} units</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </>
  );
}

// ---------- Suppliers ----------
const PROBLEM = /delay|late|short|cannot|partial|fewer/i;
function Suppliers() {
  const { data } = useSWR<{ suppliers: SupplierT[] }>("/data/suppliers", fetcher);
  if (!data) return <Spinner />;
  return (
    <div className="mt-6 overflow-x-auto thin-scroll">
      <table className="w-full">
        <thead>
          <tr>
            <th className={clsx(th, "text-left")}>Supplier</th>
            <th className={clsx(th, "text-right")}>Lead time</th>
            <th className={clsx(th, "text-right")}>Minimum order</th>
            <th className={clsx(th, "text-right")}>Order fee</th>
            <th className={clsx(th, "text-right")}>Freight a unit</th>
            <th className={clsx(th, "text-right")}>SKUs</th>
            <th className={clsx(th, "text-left pl-8")}>Order in this plan</th>
          </tr>
        </thead>
        <tbody>
          {data.suppliers.map((s) => (
            <tr key={s.supplier_id} className="align-top">
              <td className={clsx(td, "py-3 h-auto")}>
                <div className="font-medium">{s.name}</div>
                <div className="text-12 text-ink-3">{s.contact ? `${s.contact} · ` : ""}{s.email}</div>
              </td>
              <td className={clsx(td, "py-3 h-auto text-right")}>{s.lead_time == null ? "–" : `${s.lead_time} days`}</td>
              <td className={clsx(td, "py-3 h-auto text-right")}>{s.moq ? `${s.moq[0]}–${s.moq[1]} units` : "–"}</td>
              <td className={clsx(td, "py-3 h-auto text-right")}>{money(s.order_cost)}</td>
              <td className={clsx(td, "py-3 h-auto text-right")}>{money(s.freight_per_unit, 2)}</td>
              <td className={clsx(td, "py-3 h-auto text-right")}>{s.items.length}</td>
              <td className={clsx(td, "py-3 h-auto pl-8")}>
                {s.order ? (
                  <>
                    <div className="flex items-center gap-3"><span className="code">{s.order.po}</span>{s.order.status === "sent"
                      ? <span className="inline-flex items-center gap-1 text-12 text-ink-3"><Check className="size-3.5 text-accent" strokeWidth={2.25} />{s.order.status_label ?? "Sent"}</span>
                      : <StateTag label={s.order.status_label ?? s.order.status.replace("_", " ")} />}</div>
                    <div className="text-12 text-ink-3">{fmt.n0(s.order.units)} units · {money(s.order.total)} · delivery by {fmt.day(s.order.delivery)}</div>
                    {s.order.supplier_status && <div className={clsx("text-12", PROBLEM.test(s.order.supplier_status) ? "text-warn-ink font-medium" : "text-ink-2")}>Supplier: {s.order.supplier_status}</div>}
                    {s.order.note && <div className="text-12 text-ink-3 whitespace-normal max-w-[320px]">{s.order.note}</div>}
                  </>
                ) : <span className="text-ink-3">No order in this plan</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------- Forecast ----------
function Forecast() {
  const { data } = useSWR<ForecastView>("/data/forecast", fetcher);
  if (!data) return <Spinner />;
  const ms = [...data.models].sort((a, b) => (a.wape ?? 9) - (b.wape ?? 9));
  const weeks = ms.find((m) => m.weeks != null)?.weeks;
  const maxW = Math.max(...ms.map((m) => m.wape ?? 0), 1e-9);
  return (
    <>
      <section className="mt-8">
        <h2 className="text-20 font-semibold tracking-[-0.01em]">The plan uses {data.used ?? "the forecast in the file"}</h2>
        {data.why && (
          <p className="mt-1 text-14 text-ink-2 text-pretty">
            {data.why[0].toUpperCase() + data.why.slice(1)}.{" "}
            <Link href="/settings" className="font-medium text-ink-2 underline decoration-line-strong underline-offset-[3px] hover:text-ink">Change it in Settings, Planning</Link>.
          </p>
        )}
        {data.source && data.source !== "the workbook" && <p className="mt-1 text-12 text-ink-3">From {data.source}</p>}
        {ms.length ? (
          <div className="mt-6 overflow-x-auto thin-scroll">
            <table className="w-full">
              <thead>
                <tr>
                  <th className={clsx(th, "text-left")}>Forecast</th>
                  <th className={clsx(th, "text-left")}>Source</th>
                  <th className={clsx(th, "text-right")}>WAPE, lower is better</th>
                  <th className={clsx(th, "text-right")}>MAE</th>
                  <th className={clsx(th, "text-right")}>R²</th>
                </tr>
              </thead>
              <tbody>
                {ms.map((m) => (
                  <tr key={m.model} className={m.used ? "text-ink" : "text-ink-2"}>
                    <td className={clsx(td, m.used && "font-medium")}>{m.model}{m.used && <span className="ml-2 inline-flex items-center h-5 px-2 rounded-full bg-accent-soft text-12 font-medium text-accent-ink">The plan uses this</span>}</td>
                    <td className={clsx(td, "text-ink-3")}>{m.kind === "baseline" ? "Baseline, from actual sales" : "From the file"}</td>
                    <td className={clsx(td, "text-right")}>
                      {m.wape == null ? <span className="text-ink-3">not backtested</span> : (
                        <>
                          <span className={clsx("inline-block align-middle h-1.5 rounded-full mr-3 max-md:hidden", m.used ? "bg-ink" : "bg-line-strong")} style={{ width: Math.round((m.wape / maxW) * 160) }} />
                          {pct(m.wape)}
                        </>
                      )}
                    </td>
                    <td className={clsx(td, "text-right")}>{m.mae == null ? "–" : m.mae.toFixed(2)}</td>
                    <td className={clsx(td, "text-right")}>{m.r2 == null ? "–" : m.r2.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="mt-4 text-14 text-ink-3">The file has no past sales, so there is nothing to compare. Add past rows with actual_units to see how each model did.</p>}
        {!!ms.length && (
          <details className="group mt-3">
            <summary className="inline-flex items-center gap-1.5 h-8 text-14 font-medium text-ink-2 cursor-pointer list-none hover:text-ink [&::-webkit-details-marker]:hidden">
              <ChevronDown className="size-4 text-ink-3 -rotate-90 group-open:rotate-0 transition-transform" strokeWidth={2} />How is this scored?
            </summary>
          <p className="mt-1 ml-5.5 max-w-[880px] text-12 text-ink-3 text-pretty">
            Backtest: the {weeks} weeks before the stock count of {fmt.day(data.snapshot)}, the same item-store days for every forecast. WAPE is the total error as a share of what sold, MAE the average error in units per item, store and day: lower is better. R² is the share of day-to-day ups and downs the forecast explains: higher is better.
            Baselines come from the actual sales in the file: the sale on the same weekday 4 weeks earlier, and the average of the 28 days before each forecast.
            To add a model, such as the team&apos;s V6 ensemble, add its rows to the forecast sheet under its own name.
          </p>
          </details>
        )}
      </section>
      {!!data.disagree.length && (
        <section className="mt-12">
          <h2 className="text-16 font-semibold">Where the forecasts disagree</h2>
          <p className="mt-1 text-14 text-ink-3 text-pretty">The plan&apos;s forecast is more than 50% (and 1 unit a day) away from the other forecasts. Worth a look before approving.</p>
          <div className="mt-4 overflow-x-auto thin-scroll">
            <table className="w-full">
              <thead>
                <tr>
                  <th className={clsx(th, "text-left")}>Item</th>
                  <th className={clsx(th, "text-left")}>Store</th>
                  <th className={clsx(th, "text-left")}>Status</th>
                  <th className={clsx(th, "text-right")}>Plan uses, a day</th>
                  <th className={clsx(th, "text-right")}>Other forecasts, a day</th>
                </tr>
              </thead>
              <tbody>
                {data.disagree.map((d) => (
                  <tr key={`${d.item_id}-${d.store_id}`}>
                    <td className={td}><span className="code">{d.item_id}</span></td>
                    <td className={td}><span className="code">{d.store_id}</span></td>
                    <td className={td}><span className="inline-flex items-center gap-2">{TONE[d.status] && <Dot tone={TONE[d.status]} />}<span className="text-ink-2">{STOCK_LABEL[d.status] ?? d.status}</span></span></td>
                    <td className={clsx(td, "text-right font-medium text-warn-ink")}>{fmt.n2(d.plan_daily)}</td>
                    <td className={clsx(td, "text-right")}>{fmt.n2(d.others_daily)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}

// ---------- the page ----------
const subSearch = (f: () => void) => { window.addEventListener("popstate", f); return () => window.removeEventListener("popstate", f); };
const asTab = (s: string | null): TabKey | null => (s === "skus" || s === "stores" || s === "suppliers" || s === "forecast" ? s : null);

export default function DataPage() {
  // ?tab= is read through the store (empty on the server), so a link to a tab renders it without a hydration mismatch
  const search = useSyncExternalStore(subSearch, () => window.location.search, () => "");
  const [picked, setPicked] = useState<TabKey | null>(null);
  const [atStore, setAtStore] = useState("");
  const tab = picked ?? asTab(new URLSearchParams(search).get("tab")) ?? "skus";
  const { data: skus } = useSWR<{ items: Sku[] }>("/data/skus", fetcher);
  const { data: stores } = useSWR<{ stores: StoreT[] }>("/data/stores", fetcher);
  const { data: sups } = useSWR<{ suppliers: SupplierT[] }>("/data/suppliers", fetcher);
  const [holiday, toggleHoliday] = useHoliday();
  function pick(k: TabKey, store = "") {
    setPicked(k);
    setAtStore(store);
    window.history.replaceState(null, "", k === "skus" ? "/data" : `/data?tab=${k}`);
  }
  return (
    <div className="h-full overflow-y-auto thin-scroll">
      <div className="max-w-[1440px] mx-auto px-8 max-md:px-4 pt-6 max-md:pt-4 pb-12">
        {holiday ? (
          // the holiday scene: snow, ornaments, a tree and a snow globe to shake (the snowflake turns it off)
          <header className="@container holiday-band relative overflow-hidden rounded-panel text-white flex items-end px-6 max-md:px-4 pt-9 pb-5 min-h-[116px]">
            <HolidayBand kind="data" onOff={toggleHoliday} />
            <div data-holiday-title className="relative z-[2] min-w-0 @[720px]:max-w-[calc(100%-200px)]">
              <h1 className="text-28 max-md:text-20 font-semibold tracking-[-0.022em] [text-shadow:0_1px_12px_rgb(0_0_0/0.35)]">Data</h1>
              <p className="mt-1 text-14 text-white/75 text-pretty">What the agent plans with, from your file: sales, prices, the forecast, stock and suppliers.</p>
            </div>
          </header>
        ) : (
          <header className="flex items-start gap-4">
            <div className="min-w-0">
              <h1 className="text-28 max-md:text-20 font-semibold tracking-[-0.022em]">Data</h1>
              <p className="mt-1 text-14 text-ink-3 text-pretty">What the agent plans with, from your file: sales, prices, the forecast, stock and suppliers.</p>
            </div>
            <Button variant="ghost" size="sm" className="ml-auto max-md:hidden px-2" onClick={toggleHoliday} title="Turn on the holiday scene" aria-label="Turn on the holiday scene">
              <Snowflake className="size-4" strokeWidth={1.75} />
            </Button>
          </header>
        )}
        <Tabs label="Data" className="mt-4" on={tab} onChange={(k) => pick(k)} tabs={[
          { key: "skus", label: "SKUs", n: skus?.items.length ?? null },
          { key: "stores", label: "Stores", n: stores?.stores.length ?? null },
          { key: "suppliers", label: "Suppliers", n: sups?.suppliers.length ?? null },
          { key: "forecast", label: "Forecast" },
        ]} />
        {tab === "skus" ? <Skus key={atStore} initStore={atStore} /> : tab === "stores" ? <Stores onOpen={(st) => pick("skus", st)} /> : tab === "suppliers" ? <Suppliers /> : <Forecast />}
      </div>
    </div>
  );
}
