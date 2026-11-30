"use client";

import clsx from "clsx";
import { ChevronDown } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import useSWR from "swr";
import { fetcher } from "@/lib/api";
import { Card, Pill, Spinner } from "./ui";

// The team's format (board, 2026-11-30): one sentence for the alarm, one for the action, the details on a click.
type ActionStatus = { id: number; status: string; label: string } | null;
type Action = { kind: "transfer" | "order" | "overstock" | "none"; text: string; po?: string | null; status: ActionStatus };
type Alert = { item: string; store: string; status: "CRITICAL" | "REORDER" | "OVERSTOCK"; alarm: string; actions: Action[];
  dos: number | null; runs_out: string | null; exact: boolean; risk: number };
type Alerts = { run: number | null; snapshot?: string; keep_days?: number; safety_days?: number;
  counts: { run_out?: number; below_safety?: number; healthy?: number; overstock?: number; no_data?: number }; alerts: Alert[] };
type Forecast = { used: string; about: string; why: string; demand: { date: string; sold?: number; forecast?: number }[]; weekly: number; weeks_ahead: number[]; sold_weeks: number[];
  scores: { model: string; wape: number | null; weeks: number; kind: string; used: boolean }[]; others: { model: string; weekly: number }[] };
type Detail = { item: string; store: string; status: string; snapshot: string; keep_days: number; on_hand: number; on_order: number; avg_daily: number;
  forecast: Forecast; safety_weeks: number; overstock_weeks: number; over_units: number; stock_at_delivery: number; gap: number;
  moved_out: number; excess_left: number;
  dos: number | null; safety_days: number; safety_units: number; lead_time: number; runs_out: string | null; exact: boolean;
  below_safety: string | null; short_before_delivery: number; transfer_in: number;
  chart: { date: string; forecast: number; stock: number; with_plan: number }[];
  stores: { store: string; dos: number | null; on_hand: number; can_give: number; daily: number; cost: number | null; moved: number }[];
  supplier: { name: string; units: number; basis: string; eoq: number; moq: number; case_pack: number; gap: number; unit_cost: number;
    order_fee_share: number; holding_cost: number; yearly: number;
    freight: number; total: number; lead_time: number; arrives: string; serves: boolean };
  why: string };

export const fmtDay = (iso?: string | null) =>
  iso ? new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }) : "—";
const short = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });
const n0 = (x: number) => Math.round(x).toLocaleString("en-US");
const usd = (x: number, d = 0) => `$${x.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`;

const DOT: Record<string, string> = { CRITICAL: "bg-risk-500", REORDER: "bg-[#f5a524]", OVERSTOCK: "bg-[#7c9cf0]" };
const TONE: Record<string, "amber" | "blue" | "green" | "red" | "gray"> = {
  draft: "amber", returned: "amber", pending_manager: "blue", approved_waiting: "blue", sending: "blue", sent: "green",
  superseded: "green", send_failed: "red", rejected: "gray", cancelled: "gray",
};

type Filter = "need" | "CRITICAL" | "REORDER" | "OVERSTOCK";

function Tile({ n, label, note, tone, on, onClick }: { n?: number; label: string; note: string; tone: string; on?: boolean; onClick?: () => void }) {
  const body = (
    <>
      <div className="flex items-center gap-2 text-[12.5px] text-mute"><span className={clsx("size-2 rounded-full", tone)} />{label}</div>
      <div className="text-[24px] font-semibold leading-tight mt-0.5">{n ?? 0}</div>
      <div className="text-[11.5px] text-mute leading-4">{note}</div>
    </>
  );
  return onClick ? (
    <button onClick={onClick} className={clsx("text-left rounded-2xl bg-white border px-4 py-3 transition hover:border-brand-200",
      on ? "border-brand-500 ring-2 ring-brand-100" : "border-line")}>{body}</button>
  ) : <div className="rounded-2xl bg-white border border-line px-4 py-3">{body}</div>;
}

function StatusPill({ s }: { s: ActionStatus }) {
  if (!s) return null;
  return (
    <Link href={`/inbox#${s.id}`} onClick={(e) => e.stopPropagation()} className="hover:opacity-80">
      <Pill tone={TONE[s.status] ?? "gray"}>{s.label}</Pill>
    </Link>
  );
}

export function StockAlerts() {
  const { data, isLoading } = useSWR<Alerts>("/alerts", fetcher);
  const [f, setF] = useState<Filter>("need");
  const [open, setOpen] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  if (isLoading) return <Spinner />;
  if (!data?.run) return null;
  const c = data.counts;
  const pick = (x: Filter) => { setF(f === x ? "need" : x); setAll(false); setOpen(null); };
  const list = data.alerts.filter((a) => (f === "need" ? a.status !== "OVERSTOCK" : a.status === f));
  const shown = all ? list : list.slice(0, 8);
  const title = f === "CRITICAL" ? "Will run out" : f === "REORDER" ? "Below safety stock" : f === "OVERSTOCK" ? "Overstocked" : "Stock alerts";
  return (
    <section className="mt-7">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Tile n={c.run_out} label="Will run out" note="before a new order can arrive" tone="bg-risk-500" on={f === "CRITICAL"} onClick={() => pick("CRITICAL")} />
        <Tile n={c.below_safety} label="Below safety stock" note={`under ${data.safety_days ?? 42} days when an order arrives`} tone="bg-[#f5a524]" on={f === "REORDER"} onClick={() => pick("REORDER")} />
        <Tile n={c.overstock} label="Overstocked" note="more stock than 26 weeks of sales" tone="bg-[#7c9cf0]" on={f === "OVERSTOCK"} onClick={() => pick("OVERSTOCK")} />
        <Tile n={c.healthy} label="Healthy" note="no action needed" tone="bg-brand-500" />
      </div>
      <div className="mt-6 flex items-baseline justify-between gap-3">
        <div className="text-[16px] font-semibold">{title} <span className="text-mute font-normal">· {list.length}</span>
          {f !== "need" && <button onClick={() => pick(f)} className="ml-2 text-[12.5px] font-normal text-brand-700">Show all alerts</button>}</div>
        <div className="text-[12.5px] text-mute max-sm:hidden">Click an alert for the details</div>
      </div>
      {list.length ? (
        <Card className="mt-3 divide-y divide-line overflow-hidden">
          {shown.map((a) => {
            const key = `${a.item}|${a.store}`;
            return <AlertRow key={key} a={a} open={open === key} onToggle={() => setOpen(open === key ? null : key)} />;
          })}
          {list.length > 8 && (
            <button onClick={() => setAll(!all)} className="block w-full text-left px-5 py-3 text-[13px] text-brand-700 font-medium hover:bg-canvas">
              {all ? "Show fewer" : `Show all ${list.length}`}
            </button>
          )}
        </Card>
      ) : <Card className="mt-3 px-5 py-6 text-[14px] text-mute">No alerts: every item and store has enough stock until its next order arrives.</Card>}
    </section>
  );
}

function AlertRow({ a, open, onToggle }: { a: Alert; open: boolean; onToggle: () => void }) {
  return (
    <div>
      <div role="button" tabIndex={0} onClick={onToggle} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onToggle(); } }}
        className={clsx("px-5 py-3.5 flex gap-3 items-start cursor-pointer hover:bg-canvas/70", open && "bg-canvas/70")}>
        <span className={clsx("mt-[7px] size-2 rounded-full shrink-0", DOT[a.status])} />
        <div className="flex-1 min-w-0">
          <div className="text-[14.5px] font-medium">{a.alarm}</div>
          {a.actions.map((x, i) => (
            <div key={i} className="text-[13.5px] text-ink/80 mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
              <span><span className="text-mute mr-1.5">→</span>{x.text}</span><StatusPill s={x.status} />
            </div>
          ))}
        </div>
        <div className="shrink-0 flex items-center gap-2 pt-0.5">
          {a.dos != null && a.status !== "OVERSTOCK" && <span className="text-[12px] text-mute whitespace-nowrap max-sm:hidden">{a.dos} days of stock</span>}
          <ChevronDown className={clsx("size-4 text-mute transition", open && "rotate-180")} />
        </div>
      </div>
      {open && <AlertDetail item={a.item} at={a.store} />}
    </div>
  );
}

const pct = (x: number | null) => (x == null ? "—" : `${Math.round(x * 100)}%`);

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <div className="flex gap-3">
      <div className="size-6 shrink-0 rounded-full bg-brand-50 text-brand-700 text-[12px] font-semibold grid place-items-center mt-0.5">{n}</div>
      <div className="flex-1 min-w-0 text-[13px] leading-[1.6]">
        <div className="font-semibold text-[13.5px]">{title}</div>
        {children}
      </div>
    </div>
  );
}

// The calculation behind one alert, step by step, with this item's own numbers.
function Steps({ d }: { d: Detail }) {
  const f = d.forecast, s = d.supplier;
  const needs = d.status === "CRITICAL" || d.status === "REORDER";
  const ranked = [...f.scores].filter((x) => x.wape != null).sort((a, b) => (a.wape ?? 9) - (b.wape ?? 9));
  const weeks = f.scores[0]?.weeks;
  const givers = d.stores.filter((x) => x.can_give > 0 && x.cost != null)
    .sort((a, b) => b.moved - a.moved || (a.cost ?? 0) - (b.cost ?? 0)).slice(0, 2);
  const rawEoq = s.holding_cost > 0 ? Math.sqrt((2 * s.yearly * s.order_fee_share) / s.holding_cost) : 0;
  const need = Math.max(s.eoq, s.moq, s.gap);
  const muted = "text-mute";
  return (
    <div className="rounded-xl bg-white border border-line px-4 py-3.5 space-y-3.5">
      <div className="text-[12.5px] font-medium">How this was worked out</div>
      <Step n={1} title="Forecast the demand">
        <div><b>{f.used}</b> expects <b>{f.weekly} units a week</b> at {d.store} for the next 4 weeks ({d.avg_daily.toFixed(1)} a day;
          week by week {f.weeks_ahead.map(n0).join(", ")}).{f.sold_weeks.length ? ` The store sold ${f.sold_weeks.map(n0).join(", ")} in the last 4 weeks.` : ""}</div>
        <div className={muted}>{f.used} is {f.about}. The plan uses it because it was the most accurate on the last {weeks ?? 20} weeks of real
          sales: {ranked.map((x) => `${x.model} ${pct(x.wape)}`).join(" · ")} (WAPE = total error ÷ total sales, lower is better).
          {f.others.length ? ` For this item the others say ${f.others.map((x) => `${x.model} ${n0(x.weekly)}`).join(", ")} a week.` : ""}</div>
      </Step>
      <Step n={2} title="Days of stock">
        <div>{n0(d.on_hand)} on hand ÷ {d.avg_daily.toFixed(1)} a day = <b>{d.dos ?? "—"} days</b>
          {needs && d.runs_out ? <>, so it runs out {d.exact ? "on" : "around"} <b>{fmtDay(d.runs_out)}</b></> : null}.
          {d.on_order ? ` ${n0(d.on_order)} more are already on order.` : ""}</div>
      </Step>
      {needs ? (
        <Step n={3} title="How much is missing">
          <div>Safety stock = {d.safety_weeks} weeks × {f.weekly} a week = <b>{n0(d.safety_units)} units</b>{d.below_safety ? ` (it falls below that on ${fmtDay(d.below_safety)})` : ""}. An order placed today arrives {fmtDay(s.arrives)} ({d.lead_time} days);
            by then the shelf holds {n0(d.stock_at_delivery)}{d.short_before_delivery > 0 ? ` and ${n0(d.short_before_delivery)} units of sales are lost` : ""}.
            Gap = {n0(d.safety_units)} − {n0(d.stock_at_delivery)} = <b>{n0(d.gap)} units</b>.</div>
        </Step>
      ) : (
        <Step n={3} title="How much is too much">
          <div>Overstock line = {d.overstock_weeks} weeks × {f.weekly} a week = {n0(d.over_units)} units. It holds {n0(d.on_hand + d.on_order)}, so
            <b> {n0(Math.max(0, d.on_hand + d.on_order - d.over_units))} units</b> are above the line.</div>
        </Step>
      )}
      {needs ? (
        <Step n={4} title="Close the gap the cheaper way: other stores first, then the supplier">
          <div>Other stores: {givers.length ? givers.map((x, i) => (
            <span key={x.store}>{i > 0 && "; "}{x.store} has {x.dos} days, so it can give ({x.dos} − {d.keep_days}) × {x.daily} = {n0(x.can_give)} units
              at {usd(x.cost ?? 0, 2)} a unit</span>)) : `no store with a transport route to ${d.store} has more than ${d.keep_days} days of stock`}.</div>
          {s.serves && (s.units > 0
            ? <div>{s.name}: order the largest of EOQ {n0(s.eoq)}, minimum order {n0(s.moq)} and the gap {n0(s.gap)} = {n0(need)}, in cases of {s.case_pack} → <b>{n0(s.units)} units</b>,
                at {usd(s.unit_cost, 2)} + {usd(s.freight, 2)} freight = {usd(s.unit_cost + s.freight, 2)} a unit.</div>
            : <div>{s.name}: {usd(s.unit_cost, 2)} + {usd(s.freight, 2)} freight = {usd(s.unit_cost + s.freight, 2)} a unit to buy; no order is needed because the stores cover the gap.</div>)}
          {s.units > 0 && rawEoq > 0 && <div className={muted}>EOQ = √(2 × {n0(s.yearly)} a year × {usd(s.order_fee_share, 2)} order fee ÷ {usd(s.holding_cost, 2)} to hold a unit for a year)
            = {n0(rawEoq)}{s.eoq < rawEoq - 0.5 ? `, capped at ${n0(s.eoq)} so the store stays under ${d.overstock_weeks} weeks` : ""}.</div>}
          {d.why && <div className="font-medium text-brand-700">{d.why}</div>}
        </Step>
      ) : (
        <Step n={4} title="What happens to it">
          <div>{d.moved_out ? `${n0(d.moved_out)} units go to stores that are short. ` : ""}
            {d.excess_left >= 1 ? `${n0(d.excess_left)} units go to merchandising in the overstock plan (discount, promotion or other stores).` : "Nothing is left above the line."}</div>
        </Step>
      )}
    </div>
  );
}

function AlertDetail({ item, at }: { item: string; at: string }) {
  const { data: d, error } = useSWR<Detail>(`/alerts/detail?item=${encodeURIComponent(item)}&at=${encodeURIComponent(at)}`, fetcher);
  if (error) return <div className="px-5 pb-4 text-[13px] text-risk-700">{(error as Error).message}</div>;
  if (!d) return <Spinner />;
  const needs = d.status === "CRITICAL" || d.status === "REORDER";
  const s = d.supplier;
  // stores that can reach this one, the chosen ones and the cheapest first; the others in one line
  const givers = d.stores.filter((x) => x.can_give > 0 && x.cost != null)
    .sort((a, b) => b.moved - a.moved || (a.cost ?? 0) - (b.cost ?? 0) || (b.dos ?? 0) - (a.dos ?? 0));
  const far = d.stores.filter((x) => x.can_give > 0 && x.cost == null).map((x) => x.store);
  const rest = d.stores.filter((x) => x.can_give <= 0).length;
  return (
    <div className="px-5 pb-5 pt-1 bg-canvas/70 space-y-3">
      <Steps d={d} />

      <div className="grid md:grid-cols-2 gap-2.5">
        <div className="rounded-xl bg-white border border-line px-3 pt-3 pb-1">
          <div className="text-[12.5px] font-medium px-1">Sales a day: last 4 weeks, then the forecast</div>
          <div className="h-[160px] mt-1">
            <ResponsiveContainer>
              <LineChart data={d.forecast.demand} margin={{ top: 8, right: 12, left: -18, bottom: 0 }}>
                <CartesianGrid stroke="#eef1ed" vertical={false} />
                <XAxis dataKey="date" tickFormatter={short} tick={{ fontSize: 11, fill: "#66746c" }} minTickGap={28} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: "#66746c" }} axisLine={false} tickLine={false} width={40} />
                <Tooltip labelFormatter={(v) => fmtDay(String(v))} formatter={(v, name) => [`${Number(v).toFixed(1)} units`, name]} />
                <Legend iconType="plainline" wrapperStyle={{ fontSize: 12 }} />
                <ReferenceLine x={d.snapshot} stroke="#c9d1cc" label={{ value: "today", position: "insideTopLeft", fontSize: 11, fill: "#66746c" }} />
                <Line dataKey="sold" name="Sold" stroke="#14201a" strokeWidth={1.6} dot={false} connectNulls={false} />
                <Line dataKey="forecast" name={`Forecast (${d.forecast.used})`} stroke="#18a55a" strokeWidth={2} dot={false} strokeDasharray="5 4" connectNulls={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
        <div className="rounded-xl bg-white border border-line px-3 pt-3 pb-1">
          <div className="text-[12.5px] font-medium px-1">Projected stock, day by day</div>
          <div className="h-[160px] mt-1">
            <ResponsiveContainer>
              <LineChart data={d.chart} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                <CartesianGrid stroke="#eef1ed" vertical={false} />
                <XAxis dataKey="date" tickFormatter={short} tick={{ fontSize: 11, fill: "#66746c" }} minTickGap={28} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: "#66746c" }} axisLine={false} tickLine={false} width={44} />
                <Tooltip labelFormatter={(v) => fmtDay(String(v))} formatter={(v, name) => [`${n0(Number(v))} units`, name]} />
                <Legend iconType="plainline" wrapperStyle={{ fontSize: 12 }} />
                {d.safety_units > 0 && <ReferenceLine y={d.safety_units} stroke="#f5a524" strokeDasharray="4 4" ifOverflow="extendDomain"
                  label={{ value: "Safety stock", position: "insideTopRight", fontSize: 11, fill: "#9a5200" }} />}
                <Line dataKey="stock" name="If nothing is done" stroke="#9aa59f" strokeWidth={2} dot={false} strokeDasharray="5 4" />
                {needs && <Line dataKey="with_plan" name="With this plan" stroke="#18a55a" strokeWidth={2} dot={false} />}
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {needs && (
        <div className="grid md:grid-cols-2 gap-2.5">
          <div className="rounded-xl bg-white border border-line px-4 py-3">
            <div className="flex items-center gap-2"><div className="text-[13px] font-semibold">Option 1 · Balance from other stores</div>
              {d.transfer_in > 0 && <Pill tone="green">Chosen</Pill>}</div>
            <div className="text-[12px] text-mute mt-0.5">A store can give its stock above {d.keep_days} days: (days of stock − {d.keep_days}) × daily forecast.</div>
            {givers.length ? (
              <table className="w-full text-[12.5px] mt-2">
                <thead><tr className="text-mute text-left"><th className="font-normal py-1">Store</th><th className="font-normal">Days of stock</th>
                  <th className="font-normal text-right">Can give</th><th className="font-normal text-right">Transport</th></tr></thead>
                <tbody className="divide-y divide-line">
                  {givers.slice(0, 6).map((x) => (
                    <tr key={x.store} className={clsx(x.moved > 0 && "font-medium text-brand-700")}>
                      <td className="py-1">{x.store}</td><td>{x.dos ?? "—"}</td>
                      <td className="text-right">{n0(x.can_give)}{x.moved > 0 && <span className="block text-[11px]">moves {n0(x.moved)}</span>}</td>
                      <td className="text-right">{usd(x.cost ?? 0, 2)}/unit</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : <div className="text-[12.5px] mt-2">{far.length ? `No store with a transport route to ${d.store} has more than ${d.keep_days} days of ${d.item}.`
                : `No other store has more than ${d.keep_days} days of ${d.item}.`}</div>}
            <div className="text-[11.5px] text-mute mt-1.5 leading-4">
              {givers.length > 6 ? `${givers.length - 6} more can give. ` : ""}
              {far.length ? `${far.join(", ")} ${far.length === 1 ? "has" : "have"} stock to spare but no transport route to ${d.store} in the file. ` : ""}
              {rest > 0 ? `${rest} store${rest === 1 ? " is" : "s are"} at or below ${d.keep_days} days.` : ""}</div>
          </div>
          <div className="rounded-xl bg-white border border-line px-4 py-3">
            <div className="flex items-center gap-2"><div className="text-[13px] font-semibold">Option 2 · Reorder from the supplier</div>
              {s.units > 0 && <Pill tone="green">Chosen</Pill>}</div>
            <div className="text-[12px] text-mute mt-0.5">{s.name}</div>
            {!s.serves ? <div className="text-[12.5px] mt-2">{s.name} has no route to {d.store} in the transport sheet.</div> : (
              <div className="text-[12.5px] mt-2 space-y-1 leading-5">
                {s.units > 0
                  ? <div>Order <b>{n0(s.units)} units today</b>: the largest of EOQ {n0(s.eoq)}, minimum order {n0(s.moq)} and the gap {n0(s.gap)}, in whole cases of {s.case_pack}.</div>
                  : <div>No order needed now: the transfer covers the gap.</div>}
                <div>Price {usd(s.unit_cost, 2)} a unit <span className="text-mute">(supplier price, fixed)</span> + {usd(s.freight, 2)} freight</div>
                <div>{s.units > 0 ? <>About <b>{usd(s.total)}</b>, arrives {fmtDay(s.arrives)}</> : <>Would arrive {fmtDay(s.arrives)} ({s.lead_time} days)</>}</div>
              </div>
            )}
          </div>
        </div>
      )}
      {d.why && <div className="text-[12.5px] text-ink/80"><span className="font-medium">Why this plan: </span>{d.why}</div>}
    </div>
  );
}
