"use client";

import { Lightbulb } from "lucide-react";
import type { Explain, Step } from "@/lib/api";
import { money } from "@/lib/api";

const BASIS: Record<string, string> = { EOQ: "by EOQ", MOQ: "by min", gap: "by gap" };
const n = (x: unknown) => (x == null || x === "" ? "–" : String(x));

const TIP: Record<string, string> = {
  Gap: "Units short of the safety stock when the order arrives",
  EOQ: "Economic order quantity: the cheapest batch, balancing the order fee against the cost of holding stock",
  Min: "The supplier's minimum order",
  "Wks left": "Weeks of supply left when this order arrives",
  "Sells/wk": "Forecast units sold per week",
};

function Table({ head, rows, right = [] }: { head: string[]; rows: React.ReactNode[][]; right?: number[] }) {
  return (
    <div className="overflow-x-auto -mx-1">
      <table className="w-full text-[12.5px] tabular-nums">
        <thead>
          <tr className="text-mute text-left">
            {head.map((h, i) => <th key={h} title={TIP[h]} className={`font-normal px-1 pb-1.5 whitespace-nowrap ${right.includes(i) ? "text-right" : ""} ${TIP[h] ? "cursor-help underline decoration-dotted decoration-mute/50 underline-offset-2" : ""}`}>{h}</th>)}
          </tr>
        </thead>
        <tbody className="divide-y divide-brand-100">
          {rows.map((r, j) => (
            <tr key={j}>{r.map((c, i) => <td key={i} className={`px-1 py-1.5 whitespace-nowrap ${right.includes(i) ? "text-right" : ""}`}>{c}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const Who = ({ a, b, risk }: { a: unknown; b: unknown; risk?: unknown }) => (
  <div className="leading-4">
    <div className="font-medium text-ink">{String(a)}</div>
    <div className="text-[11.5px] text-mute">{String(b)}{Number(risk) > 0 && <span className="text-risk-700"> · {money(Number(risk))} at risk</span>}</div>
  </div>
);

// purchase order lines: weeks left at delivery vs safety stock, and which of EOQ / minimum / gap set the quantity
function PoTable({ steps }: { steps: Step[] }) {
  if (steps[0]?.weeks_at_delivery == null && steps[0]?.per_week == null) {       // plans made before the weeks-of-supply rules
    return <Table head={["Item", "Days left", "Lead time", "Order"]} right={[1, 2, 3]}
      rows={steps.map((s) => [<Who key="i" a={s.item} b={s.store} />, n(s.days_left), `${n(s.lead_time)} d`, <b key="o">{n(s.order)}</b>])} />;
  }
  return (
    <Table right={[1, 2, 3, 4, 5, 6]}
      head={["Item", "Sells/wk", "Wks left", "Gap", "EOQ", "Min", "Order"]}
      rows={steps.map((s) => [
        <Who key="i" a={s.item} b={s.store} risk={s.risk} />,
        s.disagree ? <div key="f" className="leading-4 text-warn-700"><div>{n(s.per_week)}</div>
          <div className="text-[11.5px]">others {n(s.others_week)}</div></div> : n(s.per_week),
        <span key="w" className={Number(s.weeks_at_delivery) < 1 ? "text-risk-700 font-medium" : ""}>{n(s.weeks_at_delivery)}</span>,
        n(s.gap), n(s.eoq), n(s.moq),
        <div key="o" className="leading-4"><b className="text-ink">{n(s.order)}</b>
          <div className="text-[11.5px] text-mute">{BASIS[String(s.basis)] ?? ""}{Number(s.transfer_in) ? ` +${s.transfer_in} moved` : ""}</div></div>,
      ])} />
  );
}

function TransferTable({ steps }: { steps: Step[] }) {
  const costs = steps.some((s) => s.buy_cost != null);
  return (
    <Table right={[1, 2, 3, 4, 5]}
      head={["Item", "From wks", "To wks", "Units", ...(costs ? ["Transport", "Buying"] : [])]}
      rows={steps.map((s) => [
        <Who key="i" a={s.item} b={`${s.from} → ${s.to}`} />, n(s.from_weeks),
        s.to_weeks != null ? n(s.to_weeks) : `${n(s.to_days)} d`, <b key="u" className="text-ink">{n(s.units)}</b>,
        ...(costs ? [money(Number(s.transport_cost)), <span key="b" className="text-mute line-through decoration-mute/40">{money(Number(s.buy_cost))}</span>] : []),
      ])} />
  );
}

function OverTable({ steps }: { steps: Step[] }) {
  return (
    <Table right={[1, 2, 3]} head={["Item", "Wks of supply", "Extra units", "At cost"]}
      rows={steps.map((s) => [<Who key="i" a={s.item} b={s.store} />, n(s.weeks), n(s.excess), money(Number(s.value))])} />
  );
}

export function Why({ data, title }: { data?: Explain; title?: string }) {
  if (!data?.steps.length) return null;
  const T = data.kind === "supplier_po" ? PoTable : data.kind === "transfer" ? TransferTable : OverTable;
  return (
    <div className="rounded-xl bg-canvas px-3.5 py-3">
      <div className="text-[12.5px] font-medium mb-1 flex items-center gap-1.5">
        <Lightbulb className="size-3.5 text-brand-600" />{title ?? "How I got these numbers"}
      </div>
      {data.rule && <div className="text-[12px] text-mute mb-2.5 leading-5">{data.rule}{data.kind === "supplier_po" ? " Wks left: weeks of supply when this order arrives." : ""}</div>}
      <T steps={data.steps} />
      {!!data.more && <div className="text-[12px] text-mute mt-2">and {data.more} more</div>}
    </div>
  );
}
