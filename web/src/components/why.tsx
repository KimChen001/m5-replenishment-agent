"use client";

import { Lightbulb } from "lucide-react";
import type { Explain, Step } from "@/lib/api";
import { money } from "@/lib/api";

const Chip = ({ children, strong }: { children: React.ReactNode; strong?: boolean }) => (
  <span className={strong ? "px-2 py-1 rounded-md bg-brand-50 border border-brand-200 text-brand-700"
    : "px-2 py-1 rounded-md bg-white border border-line"}>{children}</span>
);
const B = ({ children }: { children: React.ReactNode }) => <b className="text-ink font-medium">{children}</b>;

const BASIS: Record<string, string> = { EOQ: "EOQ", MOQ: "minimum order", gap: "gap to safety stock" };

function PoStep({ s }: { s: Step }) {
  if (s.weeks_at_delivery == null && s.per_week == null) {   // plans made before the weeks-of-supply rules
    return (
      <div className="flex flex-wrap items-center gap-1.5 text-mute">
        <span className="text-ink font-medium w-full sm:w-auto sm:min-w-[150px]">{s.item} · {s.store}</span>
        <Chip><B>{s.days_left ?? "–"}</B> days left</Chip><span>vs</span>
        <Chip><B>{s.lead_time}</B> days to deliver</Chip><span>→</span>
        <Chip strong>order {s.order}</Chip>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-mute">
      <span className="text-ink font-medium w-full sm:w-auto sm:min-w-[150px]">{s.item} · {s.store}</span>
      <Chip><B>{s.on_hand}</B> on hand{Number(s.on_order) ? <> + <B>{s.on_order}</B> on order</> : null}</Chip><span>÷</span>
      <Chip><B>{s.per_week}</B> sold / week</Chip><span>→</span>
      <Chip><B>{s.weeks_at_delivery ?? "–"}</B> weeks left when an order arrives in <B>{s.lead_time}</B> days</Chip><span>&lt;</span>
      <Chip><B>{s.safety_weeks}</B> weeks safety stock</Chip><span>→</span>
      <Chip strong>{Number(s.transfer_in) ? `move ${s.transfer_in} in + ` : ""}order {s.order}</Chip>
      <span className="text-[12px]">largest of EOQ {s.eoq}, minimum {s.moq}, gap {s.gap}{s.basis ? ` · set by ${BASIS[String(s.basis)] ?? s.basis}` : ""}</span>
      {Number(s.risk) > 0 && <span className="text-risk-700">{money(Number(s.risk))} at risk</span>}
      {s.note && <span className="text-warn-700">{s.note}</span>}
    </div>
  );
}

function TransferStep({ s }: { s: Step }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-mute">
      <span className="text-ink font-medium min-w-[110px]">{s.item}</span>
      <Chip>{s.from} holds <B>{s.from_weeks ?? "–"}</B> weeks</Chip><span>·</span>
      {s.to_weeks != null ? <Chip>{s.to} has <B>{s.to_weeks}</B> weeks at delivery</Chip>
        : <Chip>{s.to} has <B>{s.to_days ?? "–"}</B> days left</Chip>}<span>→</span>
      <Chip strong>move {s.units}</Chip>
      {s.buy_cost != null && <span className="text-[12px]">transport {money(Number(s.transport_cost))} vs buying {money(Number(s.buy_cost))}</span>}
    </div>
  );
}

function OverStep({ s }: { s: Step }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-mute">
      <span className="text-ink font-medium min-w-[150px]">{s.item} · {s.store}</span>
      <Chip><B>{s.weeks}</B> weeks of supply</Chip><span>→</span>
      <Chip strong>{s.excess} extra units · {money(Number(s.value))}</Chip>
    </div>
  );
}

export function Why({ data, title }: { data?: Explain; title?: string }) {
  if (!data) return null;
  if (!data.steps.length) return null;
  const Row = data.kind === "supplier_po" ? PoStep : data.kind === "transfer" ? TransferStep : OverStep;
  return (
    <div className="rounded-xl bg-canvas px-3.5 py-3 text-[12.5px]">
      <div className="font-medium mb-2.5 flex items-center gap-1.5">
        <Lightbulb className="size-3.5 text-brand-600" />{title ?? "How I got these numbers"}
      </div>
      <div className="space-y-2">{data.steps.map((s, i) => <Row key={i} s={s} />)}</div>
    </div>
  );
}
