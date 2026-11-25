"use client";

import Link from "next/link";
import { Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import useSWR from "swr";
import { Card, Pill, STOCK_COLOR, STOCK_LABEL, Spinner, Stat } from "@/components/ui";
import { fetcher, money } from "@/lib/api";

type Insights = {
  kpi: { auto: number; decided: number; auto_share: number | null; hours_saved: number | null; operator_minutes: number | null;
    manager_minutes: number | null; reply_hours: number | null; sales_at_risk: number | null; critical: number | null };
  by_run: { run: string; agent: number; operator: number; manager: number }[];
  health: Record<string, number>;
  top_risks: { label: string; value: number }[];
  suppliers: { supplier: string; po: string; status: string; supplier_status?: string; note?: string }[];
  positions: number;
};

const axis = { fontSize: 12, fill: "#66746c" };

export default function InsightsPage() {
  const { data } = useSWR<Insights>("/insights", fetcher);
  if (!data) return <Spinner />;
  const k = data.kpi;
  const health = ["CRITICAL", "REORDER", "OK", "OVERSTOCK", "NO DATA"].filter((s) => data.health[s])
    .map((s) => ({ key: s, name: STOCK_LABEL[s], value: data.health[s] }));

  return (
    <div className="h-screen overflow-y-auto no-scrollbar">
      <div className="max-w-[1120px] mx-auto px-8 py-7">
        <div className="text-[22px] font-semibold">Insights</div>
        <div className="text-[13px] text-mute mt-1">How the agent and the team worked, and where the stock stands now</div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mt-6">
          <Stat icon="box-open-check" label="Handled by the agent" value={k.auto_share == null ? "–" : `${Math.round(k.auto_share * 100)}%`}
            note={`${k.auto} of ${k.decided} messages`} tone="green" />
          <Stat icon="clock-and-home" label="Time saved" value={k.hours_saved == null ? "–" : `${k.hours_saved.toFixed(1)} h`} note="vs. drafting by hand (estimate)" />
          <Stat icon="hand-care" label="Median time to decide" value={k.operator_minutes == null ? "–" : `${Math.round(k.operator_minutes)} min`}
            note={k.manager_minutes == null ? "operator" : `operator · manager ${Math.round(k.manager_minutes)} min`} />
          <Stat icon="money" label="Sales at risk now" value={money(k.sales_at_risk)} note={`${k.critical ?? 0} positions run out first`} tone="red" />
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-5 gap-4 mt-4">
          <Card className="lg:col-span-3 p-5">
            <div className="font-semibold text-[14.5px]">Who handled each message</div>
            <div className="text-[12.5px] text-mute">Per run, messages that went out or were decided</div>
            <div className="h-[240px] mt-3">
              <ResponsiveContainer>
                <BarChart data={data.by_run} barSize={36}>
                  <CartesianGrid vertical={false} stroke="#eef1ed" />
                  <XAxis dataKey="run" tick={axis} axisLine={false} tickLine={false} />
                  <YAxis tick={axis} axisLine={false} tickLine={false} allowDecimals={false} width={28} />
                  <Tooltip cursor={{ fill: "#f6f8f5" }} />
                  <Legend iconType="square" iconSize={10} wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="agent" name="Agent" stackId="a" fill="#18a55a" />
                  <Bar dataKey="operator" name="Operator" stackId="a" fill="#a7eac4" />
                  <Bar dataKey="manager" name="Line manager" stackId="a" fill="#d9e2dc" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>

          <Card className="lg:col-span-2 p-5">
            <div className="font-semibold text-[14.5px]">Stock health</div>
            <div className="text-[12.5px] text-mute">{data.positions} item-store positions in the latest run</div>
            <div className="flex items-center gap-4 mt-3">
              <div className="size-[180px] shrink-0">
                <ResponsiveContainer>
                  <PieChart>
                    <Pie data={health} dataKey="value" nameKey="name" innerRadius={58} outerRadius={86} stroke="#fff" strokeWidth={3}>
                      {health.map((h) => <Cell key={h.key} fill={STOCK_COLOR[h.key]} />)}
                    </Pie>
                    <Tooltip />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <ul className="text-[13px] space-y-2 flex-1">
                {health.map((h) => (
                  <li key={h.key} className="flex items-center gap-2">
                    <span className="size-2.5 rounded-sm" style={{ background: STOCK_COLOR[h.key] }} />{h.name}
                    <b className="ml-auto">{h.value}</b>
                  </li>
                ))}
              </ul>
            </div>
          </Card>

          <Card className="lg:col-span-3 p-5">
            <div className="font-semibold text-[14.5px]">Biggest risks this run</div>
            <div className="text-[12.5px] text-mute">Sales at risk before new stock arrives</div>
            <div className="h-[220px] mt-3">
              <ResponsiveContainer>
                <BarChart data={data.top_risks} layout="vertical" barSize={18} margin={{ left: 20 }}>
                  <CartesianGrid horizontal={false} stroke="#eef1ed" />
                  <XAxis type="number" tick={axis} axisLine={false} tickLine={false} tickFormatter={(v) => `$${v}`} />
                  <YAxis type="category" dataKey="label" tick={axis} axisLine={false} tickLine={false} width={160} />
                  <Tooltip formatter={(v) => money(Number(v))} cursor={{ fill: "#f6f8f5" }} />
                  <Bar dataKey="value" name="Sales at risk" radius={[0, 4, 4, 0]}>
                    {data.top_risks.map((r, i) => <Cell key={r.label} fill={i === 0 ? "#e5484d" : "#f4a9ab"} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>

          <Card className="lg:col-span-2 p-5">
            <div className="font-semibold text-[14.5px]">Suppliers</div>
            <div className="text-[12.5px] text-mute">This run's orders and what suppliers said</div>
            <ul className="mt-3 text-[13.5px] divide-y divide-line">
              {data.suppliers.map((s) => (
                <li key={s.po} className="py-2.5">
                  <div className="flex items-center gap-2">
                    <span className="flex-1">{s.supplier}</span>
                    <Pill tone={s.supplier_status && s.supplier_status !== "awaiting reply" ? "amber" : s.status === "Sent" ? "green" : "gray"}>
                      {s.supplier_status ?? s.status}
                    </Pill>
                  </div>
                  {s.note && <div className="text-[12px] text-mute mt-0.5 line-clamp-2">{s.note}</div>}
                </li>
              ))}
            </ul>
            <Link href="/data?tab=suppliers" className="text-[12.5px] text-brand-700 mt-3 font-medium inline-block">Open suppliers →</Link>
          </Card>
        </div>
      </div>
    </div>
  );
}
