"use client";

import clsx from "clsx";
import type { ReactNode } from "react";
import type { Explain, Step } from "@/lib/api";
import { money } from "@/lib/api";

const BASIS: Record<string, string> = { EOQ: "by EOQ", MOQ: "by min", gap: "by gap" };
const n = (x: unknown) => (x == null || x === "" ? "–" : String(x));
// steps use days of stock; a step written with the older weeks fields reads in days too (a week is 7 days)
const days = (s: Step, d: string, w: string) => (s[d] != null ? s[d] : s[w] != null ? Math.round(Number(s[w]) * 70) / 10 : null);

const TIP: Record<string, string> = {
  Gap: "Units short of the safety stock when the order arrives",
  EOQ: "Economic order quantity: the cheapest batch, balancing the order fee against the cost of holding stock",
  Min: "The supplier's minimum order",
  "Days left": "Days of stock left when this order arrives: units ÷ average daily forecast",
  "Sells/day": "Forecast units sold per day, on average over the next 28 days",
};

function Table({ head, rows, right = [] }: { head: string[]; rows: ReactNode[][]; right?: number[] }) {
  return (
    <div className="overflow-x-auto thin-scroll">
      <table className="w-full text-14 tabular-nums">
        <thead>
          <tr className="border-b border-line">
            {head.map((h, i) => (
              <th key={h} title={TIP[h]}
                className={clsx("py-2 pl-3 first:pl-0 text-12 font-medium text-ink-3 whitespace-nowrap", right.includes(i) ? "text-right" : "text-left",
                  TIP[h] && "cursor-help underline decoration-dotted decoration-ink-4 underline-offset-2")}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, j) => (
            <tr key={j} className="border-b border-line">
              {r.map((c, i) => <td key={i} className={clsx("py-2 pl-3 first:pl-0 whitespace-nowrap align-top text-ink-2", right.includes(i) && "text-right")}>{c}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const Who = ({ a, b, risk }: { a: unknown; b: unknown; risk?: unknown }) => (
  <div>
    <div className="code text-ink">{String(a)}</div>
    <div className="text-12 text-ink-3">{String(b)}{Number(risk) > 0 && <span className="text-risk-ink"> · {money(Number(risk))} at risk</span>}</div>
  </div>
);
const Sub = ({ children }: { children: ReactNode }) => <div className="text-12 text-ink-3">{children}</div>;

// purchase order lines: days of stock left at delivery vs safety stock, and which of EOQ / minimum / gap set the quantity
function PoTable({ steps }: { steps: Step[] }) {
  if (days(steps[0] ?? {}, "days_at_delivery", "weeks_at_delivery") == null) {       // plans made before the safety-stock rules
    return <Table head={["Item", "Days now", "Lead time", "Order"]} right={[1, 2, 3]}
      rows={steps.map((s) => [<Who key="i" a={s.item} b={s.store} />, n(s.days_left), `${n(s.lead_time)} d`, <b key="o" className="font-semibold text-ink">{n(s.order)}</b>])} />;
  }
  return (
    <Table right={[1, 2, 3, 4, 5, 6]}
      head={["Item", "Sells/day", "Days left", "Gap", "EOQ", "Min", "Order"]}
      rows={steps.map((s) => {
        const left = days(s, "days_at_delivery", "weeks_at_delivery");
        return [
        <Who key="i" a={s.item} b={s.store} risk={s.risk} />,
        s.disagree ? <div key="f" className="text-warn-ink"><div>{n(s.per_day)}</div><div className="text-12">others {n(s.others_day)}</div></div> : n(s.per_day),
        <span key="w" className={left != null && Number(left) < 7 ? "text-risk-ink font-medium" : ""}>{n(left)}</span>,
        n(s.gap), n(s.eoq), n(s.moq),
        <div key="o"><b className="font-semibold text-ink">{n(s.order)}</b>
          <Sub>{BASIS[String(s.basis)] ?? ""}{Number(s.transfer_in) ? ` +${s.transfer_in} moved` : ""}</Sub></div>,
        ];
      })} />
  );
}

function TransferTable({ steps }: { steps: Step[] }) {
  const costs = steps.some((s) => s.buy_cost != null);
  return (
    <Table right={[1, 2, 3, 4, 5]}
      head={["Item", "From, days", "To, days", "Units", ...(costs ? ["Transport", "Buying"] : [])]}
      rows={steps.map((s) => [
        <Who key="i" a={s.item} b={`${s.from} → ${s.to}`} />, n(days(s, "from_days", "from_weeks")),
        n(days(s, "to_days", "to_weeks")), <b key="u" className="font-semibold text-ink">{n(s.units)}</b>,
        ...(costs ? [money(Number(s.transport_cost)), <span key="b" className="text-ink-3 line-through decoration-ink-4">{money(Number(s.buy_cost))}</span>] : []),
      ])} />
  );
}

function OverTable({ steps }: { steps: Step[] }) {
  return (
    <Table right={[1, 2, 3]} head={["Item", "Days of stock", "Extra units", "At cost"]}
      rows={steps.map((s) => [<Who key="i" a={s.item} b={s.store} />, n(days(s, "days", "weeks")), n(s.excess), money(Number(s.value))])} />
  );
}

/** The numbers behind a draft: the rule in one sentence, then one line per item. */
export function Why({ data }: { data?: Explain; title?: string }) {
  if (!data?.steps.length) return null;
  const T = data.kind === "supplier_po" ? PoTable : data.kind === "transfer" ? TransferTable : OverTable;
  return (
    <div>
      {data.rule && <p className="text-14 text-ink-2 text-pretty mb-3">{data.rule}{data.kind === "supplier_po" ? " Days left: days of stock when this order arrives." : ""}</p>}
      <T steps={data.steps} />
      {!!data.more && <p className="text-12 text-ink-3 mt-2">and {data.more} more</p>}
    </div>
  );
}
