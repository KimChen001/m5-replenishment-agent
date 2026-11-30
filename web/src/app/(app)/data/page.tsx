"use client";

import clsx from "clsx";
import { X } from "lucide-react";
import { useEffect, useState } from "react";
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import useSWR from "swr";
import { BrandIcon } from "@/components/brand-icon";
import { Card, IconTile, Pill, STATUS_TONE, STOCK_COLOR, STOCK_LABEL, Spinner } from "@/components/ui";
import { fetcher, money } from "@/lib/api";

type Sku = {
  item_id: string; dept: string | null; supplier: string; supplier_id: string; unit_cost: number; price: number | null; lead_time: number;
  moq: number; case_pack: number; sold_per_day: number | null; forecast_per_day: number; on_hand: number; worst: string;
  stores: { store: string; status: string; on_hand: number; days: number | null; sold_per_day?: number | null;
    forecast_per_day?: number; spark?: number[] }[]; spark: number[];
};
type SkuDetail = {
  item_id: string; dept: string | null; weekly: Record<string, string | number>[]; recent: Record<string, string | number>[];
  forecast?: Record<string, string | number>[]; price: number | null; stores?: string[]; forecast_name?: string | null;
  snapshot?: string | null; has_sales: boolean;
  item?: Record<string, number | string>; supplier?: Record<string, string | number>;
  positions?: Record<string, string | number | null>[];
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

const TABS = [["skus", "SKUs", "basket"], ["stores", "Stores", "store-pin"], ["suppliers", "Suppliers", "fast-truck"],
  ["forecast", "Forecast", "search"]] as const;
const LINE = ["#12894a", "#7c9cf0", "#f5a524"];
const axis = { fontSize: 11, fill: "#66746c" };

function Spark({ v }: { v: number[] }) {
  if (!v.length) return null;
  const max = Math.max(...v, 1);
  const pts = v.map((x, i) => `${(i / Math.max(v.length - 1, 1)) * 80},${22 - (x / max) * 20}`).join(" ");
  return <svg width="80" height="24" className="text-brand-600"><polyline points={pts} fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>;
}

const STATUS_ORDER = ["CRITICAL", "REORDER", "OK", "OVERSTOCK", "NO DATA"];

function StatusDots({ stores, only }: { stores: Sku["stores"]; only: string }) {
  return (
    <div className="flex gap-1">
      {stores.map((s) => (
        <span key={s.store} title={`${s.store}: ${STOCK_LABEL[s.status]}, ${s.on_hand} on hand${s.days != null ? `, ${s.days} days` : ""}`}
          className={clsx("text-[10.5px] px-1.5 py-0.5 rounded text-white transition-opacity", only && s.status !== only && "opacity-20")}
          style={{ background: STOCK_COLOR[s.status] }}>{s.store.replace("_", "")}</span>
      ))}
    </div>
  );
}

function SkuPanel({ id, onClose }: { id: string; onClose: () => void }) {
  const { data: d } = useSWR<SkuDetail>(`/data/skus/${id}`, fetcher);
  const stores = d?.stores ?? (d?.weekly.length ? Object.keys(d.weekly[0]).filter((k) => k !== "week") : []);
  const daily = d ? [
    ...d.recent.map((r) => ({ date: String(r.date).slice(5), sold: stores.reduce((a, s) => a + Number(r[s] ?? 0), 0) })),
    ...(d.forecast ?? []).map((r) => ({ date: String(r.date).slice(5), forecast: Math.round(stores.reduce((a, s) => a + Number(r[s] ?? 0), 0) * 10) / 10 })),
  ] : [];
  return (
    <div className="fixed inset-0 z-40 bg-ink/20 flex justify-end" onClick={onClose}>
      <div className="w-[760px] max-w-full h-full bg-white overflow-y-auto no-scrollbar shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="sticky top-0 bg-white/90 backdrop-blur border-b border-line px-6 py-4 flex items-center justify-between">
          <div><div className="text-[18px] font-semibold">{id}</div><div className="text-[12.5px] text-mute">{d?.dept ? `${d.dept} · ` : ""}{stores.length} {stores.length === 1 ? "store" : "stores"}</div></div>
          <button onClick={onClose} aria-label="Close" className="text-mute hover:text-ink"><X className="size-5" /></button>
        </div>
        {!d ? <Spinner /> : (
          <div className="p-6 space-y-5">
            <div className="grid grid-cols-4 gap-2">
              {[["Unit cost", money(Number(d.item?.unit_cost), 2)], ["Shelf price", d.price == null ? "–" : money(d.price, 2)],
                ["Lead time", `${d.item?.lead_time_days} days`], ["MOQ · case", `${d.item?.moq} · ${d.item?.case_pack}`]].map(([l, v]) => (
                <Card key={l} className="px-3 py-2.5"><div className="text-[11.5px] text-mute">{l}</div><div className="font-semibold">{v}</div></Card>
              ))}
            </div>
            <div>
              <div className="font-semibold text-[14px]">{d.has_sales ? "Last 8 weeks and the next 28 days" : "The next 28 days"}</div>
              <div className="text-[12px] text-mute">Daily units, all stores · {d.has_sales ? "actual sales from your file, then " : ""}the {d.forecast_name ?? "uploaded"} forecast the plan uses, from the stock count of {d.snapshot ?? "–"}</div>
              <div className="h-[220px] mt-2">
                <ResponsiveContainer>
                  <LineChart data={daily}>
                    <CartesianGrid vertical={false} stroke="#eef1ed" />
                    <XAxis dataKey="date" tick={axis} interval={13} axisLine={false} tickLine={false} />
                    <YAxis tick={axis} axisLine={false} tickLine={false} width={32} />
                    <Tooltip />
                    <Line dataKey="sold" name="Sold" stroke="#14201a" dot={false} strokeWidth={1.6} />
                    <Line dataKey="forecast" name="Forecast" stroke="#18a55a" dot={false} strokeWidth={2} strokeDasharray="5 4" />
                    <Legend iconSize={10} wrapperStyle={{ fontSize: 12 }} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
            {!!d.weekly.length && <div>
              <div className="font-semibold text-[14px]">Weekly sales by store</div>
              <div className="h-[200px] mt-2">
                <ResponsiveContainer>
                  <LineChart data={d.weekly}>
                    <CartesianGrid vertical={false} stroke="#eef1ed" />
                    <XAxis dataKey="week" tick={axis} interval={8} axisLine={false} tickLine={false} tickFormatter={(w) => String(w).slice(0, 7)} />
                    <YAxis tick={axis} axisLine={false} tickLine={false} width={36} />
                    <Tooltip />
                    {stores.map((s, i) => <Line key={s} dataKey={s} stroke={LINE[i % 3]} dot={false} strokeWidth={1.6} />)}
                    <Legend iconSize={10} wrapperStyle={{ fontSize: 12 }} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>}
            <div>
              <div className="font-semibold text-[14px] mb-2">Stock and plan by store</div>
              <table className="w-full text-[13px]">
                <thead className="text-mute text-left"><tr className="border-b border-line">
                  {["Store", "Status", "On hand", "On order", "Sells / day", "Days left", "Order", "Moved in"].map((h) => <th key={h} className="py-1.5 font-medium">{h}</th>)}
                </tr></thead>
                <tbody>
                  {d.positions?.map((p) => (
                    <tr key={String(p.store_id)} className="border-b border-line">
                      <td className="py-2">{p.store_id}</td>
                      <td><Pill tone={STATUS_TONE[String(p.status)]}>{STOCK_LABEL[String(p.status)]}</Pill></td>
                      <td>{p.on_hand}</td><td>{p.on_order}</td><td>{p.avg_daily_forecast}</td>
                      <td>{p.days_of_supply ?? "–"}</td><td>{p.order_units || "–"}</td><td>{p.transfer_in || "–"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {d.supplier && (
              <Card className="px-4 py-3 text-[13px]">
                <div className="font-semibold">{String(d.supplier.supplier_name)}</div>
                <div className="text-mute">{String(d.supplier.contact_name ?? "")} · {String(d.supplier.supplier_email)} · order fee {money(Number(d.supplier.order_cost))}</div>
              </Card>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

const HEALTH = ["CRITICAL", "REORDER", "OK", "OVERSTOCK"];

// One panel for the state of every item and store: a segmented bar with the share of each status (a status filters
// the table), and one small bar per store (a store picks it). Pattern from the ERP file's distribution panel.
function Health({ counts, perStore, store, only, onStore, onOnly, snapshot }: {
  counts: Record<string, number>; perStore: [string, Record<string, number>][]; store: string; only: string;
  onStore: (s: string) => void; onOnly: (k: string) => void; snapshot: string }) {
  const total = HEALTH.reduce((a, k) => a + (counts[k] ?? 0), 0) || 1;
  return (
    <Card className="px-5 py-4 mb-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="text-[15px] font-semibold">Stock health{store ? ` at ${store}` : ""}</div>
        <div className="text-[12.5px] text-mute">{total} item-store positions · stock count of {snapshot}</div>
      </div>
      <div className="flex gap-[2px] h-3 mt-3">
        {HEALTH.map((k) => counts[k] ? (
          <div key={k} title={`${STOCK_LABEL[k]}: ${counts[k]}`} className={clsx("first:rounded-l-full last:rounded-r-full transition-opacity", only && only !== k && "opacity-25")}
            style={{ width: `${(counts[k] / total) * 100}%`, background: STOCK_COLOR[k] }} />
        ) : null)}
      </div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mt-3">
        {HEALTH.map((k) => (
          <button key={k} onClick={() => onOnly(only === k ? "" : k)} aria-pressed={only === k}
            title={only === k ? "Show every status again" : `Show only SKUs that are “${STOCK_LABEL[k]}”${store ? ` at ${store}` : " in some store"}`}
            className={clsx("text-left rounded-xl px-3 py-2 border transition", only === k ? "border-ink/25 bg-canvas" : "border-transparent hover:bg-canvas")}>
            <div className="flex items-center gap-1.5 text-[12.5px] text-mute"><span className="size-2 rounded-full" style={{ background: STOCK_COLOR[k] }} />{STOCK_LABEL[k]}</div>
            <div className="text-[18px] font-semibold leading-tight mt-0.5 tabular-nums">{counts[k] ?? 0}
              <span className="text-[12px] font-normal text-mute ml-1.5">{Math.round(((counts[k] ?? 0) / total) * 100)}%</span></div>
          </button>
        ))}
      </div>
      {perStore.length > 1 && (
        <>
          <div className="text-[12.5px] text-mute mt-4 mb-1.5">By store · click one to see only that store</div>
          <div className="grid sm:grid-cols-2 gap-x-6 gap-y-1">
            {perStore.map(([id, c]) => {
              const n = HEALTH.reduce((a, k) => a + (c[k] ?? 0), 0) || 1;
              const short = (c.CRITICAL ?? 0) + (c.REORDER ?? 0);
              return (
                <button key={id} onClick={() => onStore(store === id ? "" : id)}
                  className={clsx("flex items-center gap-3 rounded-lg px-2 py-1.5 text-[12.5px] hover:bg-canvas", store === id && "bg-canvas font-medium")}>
                  <span className="w-11 text-left">{id}</span>
                  <span className="flex-1 flex gap-[2px] h-2">
                    {HEALTH.map((k) => c[k] ? <span key={k} className="first:rounded-l-full last:rounded-r-full" title={`${STOCK_LABEL[k]}: ${c[k]}`}
                      style={{ width: `${(c[k] / n) * 100}%`, background: STOCK_COLOR[k] }} /> : null)}
                  </span>
                  <span className="w-20 text-right text-mute tabular-nums">{short ? `${short} short` : "all fine"}</span>
                </button>
              );
            })}
          </div>
        </>
      )}
    </Card>
  );
}

function Skus() {
  const { data } = useSWR<{ items: Sku[]; snapshot: string; has_sales: boolean }>("/data/skus", fetcher);
  const [open, setOpen] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [store, setStore] = useState("");     // "" = all stores
  const [only, setOnly] = useState("");       // "" = any status
  if (!data) return <Spinner />;
  const storeIds = [...new Set(data.items.flatMap((s) => s.stores.map((x) => x.store)))].sort();
  const scope = (s: Sku) => (store ? s.stores.filter((x) => x.store === store) : s.stores);
  const found = data.items.filter((s) => !q || `${s.item_id} ${s.supplier} ${s.dept}`.toLowerCase().includes(q.toLowerCase()));
  const counts: Record<string, number> = {};
  found.forEach((s) => scope(s).forEach((x) => { counts[x.status] = (counts[x.status] ?? 0) + 1; }));
  const perStore: [string, Record<string, number>][] = storeIds.map((id) => {
    const c: Record<string, number> = {};
    found.forEach((s) => s.stores.forEach((x) => { if (x.store === id) c[x.status] = (c[x.status] ?? 0) + 1; }));
    return [id, c];
  });
  let rows = found.filter((s) => !only || scope(s).some((x) => x.status === only));
  if (store) {
    const rank = (s: Sku) => STATUS_ORDER.indexOf(scope(s)[0]?.status ?? "NO DATA");
    rows = [...rows].sort((a, b) => rank(a) - rank(b) || (scope(b)[0]?.forecast_per_day ?? 0) - (scope(a)[0]?.forecast_per_day ?? 0));
  }
  const view = (s: Sku) => {
    const x = store ? scope(s)[0] : undefined;
    return x ? { on_hand: x.on_hand, sold: x.sold_per_day, forecast: x.forecast_per_day, spark: x.spark ?? [] }
      : { on_hand: s.on_hand, sold: s.sold_per_day, forecast: s.forecast_per_day, spark: s.spark };
  };
  return (
    <>
      <Health counts={counts} perStore={perStore} store={store} only={only} onStore={setStore} onOnly={setOnly} snapshot={data.snapshot} />
      <div className="flex flex-wrap items-center gap-2 mb-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search SKUs, suppliers, departments"
          className="w-72 rounded-lg border border-line bg-white px-3 py-2 text-[13.5px] outline-none focus:border-brand-500" />
        <select value={store} onChange={(e) => setStore(e.target.value)} aria-label="Store"
          className="rounded-lg border border-line bg-white px-2.5 py-2 text-[13.5px] outline-none focus:border-brand-500">
          <option value="">All {storeIds.length} stores</option>
          {storeIds.map((id) => <option key={id} value={id}>{id}</option>)}
        </select>
        {(store || only) && <button onClick={() => { setStore(""); setOnly(""); }} className="text-[12.5px] text-brand-700 hover:underline">Clear</button>}
      </div>
      <div className="text-[12.5px] text-mute mb-3">
        {rows.length} SKUs{store ? `, numbers for ${store} only` : ", numbers add up all stores"} · {data.has_sales ? `sales from your file up to the stock count of ${data.snapshot}` : "your file has no past sales (actual_units)"}
      </div>
      <Card className="overflow-hidden">
        <table className="w-full text-[13px]">
          <thead className="text-mute text-left bg-canvas/60"><tr>
            {["SKU", "Department", "Supplier", store ? `Status at ${store}` : "Stores", "On hand", "Sold / day", "Forecast / day", "12 weeks"].map((h) => <th key={h} className="px-4 py-2.5 font-medium">{h}</th>)}
          </tr></thead>
          <tbody>
            {rows.map((s) => {
              const v = view(s);
              const x = store ? scope(s)[0] : undefined;
              return (
                <tr key={s.item_id} onClick={() => setOpen(s.item_id)} className="border-t border-line hover:bg-canvas cursor-pointer">
                  <td className="px-4 py-2.5 font-medium">{s.item_id}</td>
                  <td className="px-4 text-mute">{s.dept ?? "–"}</td>
                  <td className="px-4 whitespace-nowrap">{s.supplier}</td>
                  <td className="px-4">
                    {store ? (x ? <Pill tone={STATUS_TONE[x.status]}>{STOCK_LABEL[x.status]}{x.days != null ? ` · ${x.days} days` : ""}</Pill> : <span className="text-mute">not stocked</span>)
                      : <StatusDots stores={s.stores} only={only} />}
                  </td>
                  <td className="px-4 tabular-nums">{v.on_hand}</td>
                  <td className="px-4 tabular-nums">{v.sold ?? "–"}</td>
                  <td className="px-4 tabular-nums">{v.forecast ?? "–"}</td>
                  <td className="px-4"><Spark v={v.spark} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!rows.length && <div className="px-4 py-6 text-[13px] text-mute">No SKU matches. Clear the filters to see all of them.</div>}
      </Card>
      {open && <SkuPanel id={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function Stores() {
  const { data } = useSWR<{ stores: StoreT[]; overstock_weeks: number; price_basis: string }>("/data/stores", fetcher);
  if (!data) return <Spinner />;
  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
      {data.stores.map((s) => (
        <Card key={s.store} className="p-5">
          <div className="flex items-center gap-3">
            <IconTile name="store-pin" size={44} />
            <div className="text-[18px] font-semibold flex-1">{s.store}</div>
            <Pill tone={s.sales_at_risk > 100 ? "red" : s.sales_at_risk > 0 ? "amber" : "green"}>{money(s.sales_at_risk)} at risk</Pill>
          </div>
          <div className="text-[12.5px] text-mute">{s.state} · {s.positions} SKUs</div>
          <div className="flex h-2 rounded-full overflow-hidden mt-4">
            {["CRITICAL", "REORDER", "OK", "OVERSTOCK"].map((k) => s.counts[k] ? (
              <div key={k} title={`${STOCK_LABEL[k]}: ${s.counts[k]}`} style={{ width: `${(s.counts[k] / s.positions) * 100}%`, background: STOCK_COLOR[k] }} />
            ) : null)}
          </div>
          <div className="flex flex-wrap gap-x-3 gap-y-1 mt-2 text-[11.5px] text-mute">
            {["CRITICAL", "REORDER", "OK", "OVERSTOCK"].map((k) => s.counts[k] ? <span key={k}>{STOCK_LABEL[k]} {s.counts[k]}</span> : null)}
          </div>
          <div className="grid grid-cols-2 gap-3 mt-4 text-[13px]">
            {[[data.price_basis === "cost" ? "Sales at cost, last 28 days" : "Sales, last 28 days", s.revenue_28d == null ? "–" : money(s.revenue_28d)],
              ["Units sold", s.sold_28d == null ? "–" : s.sold_28d.toLocaleString()],
              ["Forecast, next 28 days", `${s.forecast_28d.toLocaleString()} units`], ["Stock at cost", money(s.stock_value)],
              ["Incoming from orders", `${s.incoming_units} units`], ["Transfers in · out", `${s.transfers_in} · ${s.transfers_out}`],
              [`Above ${data.overstock_weeks} weeks`, money(s.excess_value)]].map(([l, v]) => (
              <div key={l}><div className="text-mute text-[12px]">{l}</div><div className="font-medium">{v}</div></div>
            ))}
          </div>
          {!!s.critical_items.length && <div className="mt-4 text-[12.5px]"><span className="text-mute">Still short after transfers: </span>{s.critical_items.join(", ")}</div>}
        </Card>
      ))}
    </div>
  );
}

function Suppliers() {
  const { data } = useSWR<{ suppliers: SupplierT[] }>("/data/suppliers", fetcher);
  if (!data) return <Spinner />;
  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
      {data.suppliers.map((s) => (
        <Card key={s.supplier_id} className="p-5 flex flex-col">
          <div className="flex items-center gap-3">
            <IconTile name="fast-truck" size={44} />
            <div className="min-w-0"><div className="text-[16px] font-semibold">{s.name}</div>
              <div className="text-[12.5px] text-mute truncate">{s.contact} · {s.email}</div></div>
          </div>
          <div className="grid grid-cols-2 gap-3 mt-4 text-[13px]">
            {[["Lead time", `${s.lead_time} days`], ["Minimum order", s.moq ? `${s.moq[0]}–${s.moq[1]} units` : "–"],
              ["Order fee", money(s.order_cost)], ["Freight", `${money(s.freight_per_unit, 2)} / unit`], ["SKUs", s.items.length]].map(([l, v]) => (
              <div key={String(l)}><div className="text-mute text-[12px]">{l}</div><div className="font-medium">{v}</div></div>
            ))}
          </div>
          {s.order ? (
            <div className="mt-4 rounded-xl bg-canvas px-3.5 py-3 text-[13px]">
              <div className="flex items-center gap-2"><span className="font-medium flex-1">{s.order.po}</span>
                <Pill tone={STATUS_TONE[s.order.status] ?? "gray"}>{s.order.status_label ?? s.order.status.replace("_", " ")}</Pill></div>
              <div className="text-mute mt-0.5">{s.order.units} units · {money(s.order.total)} · due {s.order.delivery}</div>
              {s.order.supplier_status && <div className="mt-1"><Pill tone="amber">{s.order.supplier_status}</Pill></div>}
              {s.order.note && <div className="text-[12px] text-mute mt-1">{s.order.note}</div>}
            </div>
          ) : <div className="mt-4 text-[13px] text-mute">No order in this run.</div>}
        </Card>
      ))}
    </div>
  );
}

type ModelScore = { model: string; kind: string; rows: number | null; weeks: number | null; mae: number | null; wape: number | null;
  r2: number | null; used: boolean; covers?: number; of?: number };
type ForecastView = {
  used?: string; why?: string; source?: string; setting: string; snapshot?: string; models: ModelScore[];
  disagree: { item_id: string; store_id: string; status: string; plan_weekly: number; others_weekly: number }[];
};
const pct = (x: number | null) => (x == null ? "–" : `${Math.round(x * 1000) / 10}%`);

function Forecast() {
  const { data } = useSWR<ForecastView>("/data/forecast", fetcher);
  if (!data) return <Spinner />;
  const ms = [...data.models].sort((a, b) => (a.wape ?? 9) - (b.wape ?? 9));
  const weeks = ms.find((m) => m.weeks != null)?.weeks;
  return (
    <div className="space-y-4">
      <Card className="p-5">
        <div className="text-[15px] font-semibold">The plan uses {data.used ?? "the forecast in the file"}</div>
        {data.source && data.source !== "the workbook" && <div className="text-[12.5px] text-brand-700 mt-0.5">From {data.source}</div>}
        {data.why && <div className="text-[13px] text-mute mt-0.5">{data.why[0].toUpperCase() + data.why.slice(1)}. Change it in Settings, Planning.</div>}
        {ms.length ? (
          <table className="w-full text-[13px] mt-4 tabular-nums">
            <thead><tr className="text-mute text-left border-b border-line">
              <th className="font-normal py-2">Forecast</th><th className="font-normal">Source</th>
              <th className="font-normal text-right">WAPE</th><th className="font-normal text-right">MAE</th><th className="font-normal text-right">R²</th>
            </tr></thead>
            <tbody className="divide-y divide-line">
              {ms.map((m) => (
                <tr key={m.model} className={m.used ? "bg-brand-50/60" : ""}>
                  <td className="py-2.5 font-medium">{m.model}{m.used && <span className="ml-2"><Pill tone="green">used</Pill></span>}</td>
                  <td className="text-mute">{m.kind === "baseline" ? "baseline, from actual sales" : "from the file"}</td>
                  <td className="text-right">{m.wape == null ? <span className="text-mute">not backtested</span> : pct(m.wape)}</td>
                  <td className="text-right">{m.mae == null ? "–" : m.mae.toFixed(2)}</td>
                  <td className="text-right">{m.r2 == null ? "–" : m.r2.toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <div className="text-[13px] text-mute mt-3">The file has no past sales, so there is nothing to compare. Add past rows with actual_units to see how each model did.</div>}
        {!!ms.length && (
          <div className="text-[12px] text-mute mt-3 leading-5">
            Backtest: the {weeks} weeks before the stock count of {data.snapshot}, the same item-store days for every forecast. WAPE is the total error as a share of what sold, MAE the average error in units per item, store and day: lower is better. R² is the share of day-to-day ups and downs the forecast explains: higher is better.
            Baselines come from the actual sales in the file: the sale on the same weekday 4 weeks earlier, and the average of the 28 days before each forecast.
            To add a model, such as the team&apos;s V6 ensemble, add its rows to the forecast sheet under its own name.
          </div>
        )}
      </Card>
      {!!data.disagree.length && (
        <Card className="p-5">
          <div className="text-[15px] font-semibold">Where the forecasts disagree</div>
          <div className="text-[13px] text-mute mt-0.5">The plan&apos;s forecast is more than 50% (and 7 units a week) away from the other forecasts. Worth a look before approving.</div>
          <table className="w-full text-[13px] mt-3 tabular-nums">
            <thead><tr className="text-mute text-left border-b border-line"><th className="font-normal py-2">Item · store</th><th className="font-normal">Status</th>
              <th className="font-normal text-right">Plan uses, units/wk</th><th className="font-normal text-right">Other forecasts, units/wk</th></tr></thead>
            <tbody className="divide-y divide-line">
              {data.disagree.map((d) => (
                <tr key={`${d.item_id}-${d.store_id}`}><td className="py-2 font-medium">{d.item_id} · {d.store_id}</td>
                  <td>{STOCK_LABEL[d.status] ?? d.status}</td><td className="text-right">{d.plan_weekly}</td><td className="text-right">{d.others_weekly}</td></tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}

export default function DataPage() {
  const [tab, setTab] = useState<(typeof TABS)[number][0]>("skus");
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("tab");
    if (t === "stores" || t === "suppliers" || t === "forecast") setTab(t);
  }, []);
  return (
    <div className="h-full overflow-y-auto no-scrollbar">
      <div className="max-w-[1180px] mx-auto px-8 py-7">
        <div className="text-[22px] font-semibold">Data</div>
        <div className="text-[13px] text-mute mt-1">What the agent plans with, from your file: sales, prices, the forecast, stock, suppliers</div>
        <div className="flex gap-1 mt-5 mb-5 text-[13px] font-medium">
          {TABS.map(([k, l, ic]) => (
            <button key={k} onClick={() => setTab(k)} className={clsx("pl-2 pr-3.5 py-1.5 rounded-lg flex items-center gap-1.5 border",
              tab === k ? "bg-white border-brand-200 text-brand-700 shadow-sm" : "border-transparent text-mute hover:bg-white")}>
              <BrandIcon name={ic} size={22} tone={tab === k ? "green" : "muted"} />{l}
            </button>
          ))}
        </div>
        {tab === "skus" ? <Skus /> : tab === "stores" ? <Stores /> : tab === "suppliers" ? <Suppliers /> : <Forecast />}
      </div>
    </div>
  );
}
