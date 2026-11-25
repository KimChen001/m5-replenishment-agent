"use client";

import clsx from "clsx";
import { Check, ChevronDown, ChevronRight, ShieldAlert, Wrench } from "lucide-react";
import { useState } from "react";
import { post, type Proposal, type ToolStep, type ToolTable } from "@/lib/api";
import { Button } from "./ui";

const TOOL_LABEL: Record<string, string> = {
  plan_overview: "Read the plan", find_positions: "Looked up positions", what_if: "Re-ran the plan (what-if)",
  find_spare_stock: "Checked spare stock", sales_history: "Read M5 sales history", waiting_for_people: "Checked what waits for people",
  supplier_status: "Checked supplier orders", propose_transfer: "Prepared a transfer proposal", propose_approval: "Prepared an approval",
};

export function ToolSteps({ steps }: { steps: ToolStep[] }) {
  const [open, setOpen] = useState(true);
  if (!steps.length) return null;
  return (
    <div className="rounded-xl border border-line bg-white text-[12.5px]">
      <button onClick={() => setOpen(!open)} className="w-full flex items-center gap-2 px-3 py-2 text-mute">
        <Wrench className="size-3.5" />Used {steps.length} tool{steps.length > 1 ? "s" : ""}
        <span className="ml-auto">{open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}</span>
      </button>
      {open && (
        <ul className="border-t border-line divide-y divide-line">
          {steps.map((s, i) => (
            <li key={i} className="px-3 py-2 flex gap-2.5">
              <Check className="size-3.5 text-brand-600 mt-0.5 shrink-0" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-medium">{TOOL_LABEL[s.tool] ?? s.tool}</span>
                  <code className="text-[11px] bg-canvas px-1.5 py-0.5 rounded text-mute">
                    {s.tool}({Object.entries(s.args).map(([k, v]) => `${k}=${typeof v === "string" ? v : JSON.stringify(v)}`).join(", ")})
                  </code>
                  <span className="ml-auto text-mute">{s.ms < 1000 ? `${s.ms} ms` : `${(s.ms / 1000).toFixed(1)} s`}</span>
                </div>
                <div className="text-mute mt-0.5 leading-snug">{s.summary}</div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function ToolTableView({ t }: { t: ToolTable }) {
  return (
    <div className="rounded-xl border border-line bg-white overflow-hidden">
      <div className="px-3 py-2 text-[12.5px] font-medium border-b border-line">{t.title}</div>
      <div className="overflow-x-auto">
        <table className="w-full text-[12.5px]">
          <thead className="text-mute text-left bg-canvas/60"><tr>{t.columns.map((c) => <th key={c} className="px-3 py-1.5 font-medium whitespace-nowrap">{c}</th>)}</tr></thead>
          <tbody>
            {t.rows.slice(0, 10).map((r, i) => (
              <tr key={i} className="border-t border-line">{r.map((v, j) => <td key={j} className="px-3 py-1.5 whitespace-nowrap">{v ?? "–"}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function ProposalCard({ p, onDone }: { p: Proposal; onDone: () => void }) {
  const [state, setState] = useState<"idle" | "busy" | "done" | "no">("idle");
  const [msg, setMsg] = useState("");
  async function confirm() {
    setState("busy");
    try {
      const r = await post<{ text: string }>("/agent/act", { action: p.action, args: p.args });
      setMsg(r.text);
      setState("done");
      onDone();
    } catch (e) {
      setMsg((e as Error).message);
      setState("idle");
    }
  }
  return (
    <div className={clsx("rounded-2xl border-2 border-dashed p-4", state === "done" ? "border-brand-200 bg-white" : "border-brand-200 bg-brand-50/50")}>
      <div className="text-[11.5px] font-medium text-brand-700 uppercase tracking-wide">I can do this for you · needs your OK</div>
      <div className="flex items-baseline justify-between gap-3 mt-0.5">
        <div className="font-semibold text-[15px]">{p.title}</div>
        {p.value && <div className="font-semibold whitespace-nowrap">{p.value}</div>}
      </div>
      <div className="text-[13px] text-mute mt-1 leading-relaxed">{p.detail}</div>
      {p.warning && <div className="mt-2 text-[12.5px] text-warn-700 flex items-center gap-1.5"><ShieldAlert className="size-3.5" />Takes the sending store below its healthy stock level.</div>}
      {state === "done" ? (
        <div className="mt-3 text-[13px] text-brand-700 flex items-center gap-1.5"><Check className="size-4" />{msg}</div>
      ) : state === "no" ? (
        <div className="mt-3 text-[13px] text-mute">Dismissed. Nothing was changed.</div>
      ) : (
        <div className="flex gap-2 mt-3">
          <Button variant="primary" loading={state === "busy"} onClick={confirm}>{p.confirm}</Button>
          <Button variant="ghost" onClick={() => setState("no")}>No thanks</Button>
          {msg && <span className="text-[12.5px] text-risk-700 self-center">{msg}</span>}
        </div>
      )}
    </div>
  );
}

// plain text with "- " bullets; strips any **bold** the model adds
export function RichText({ text }: { text: string }) {
  const lines = text.replace(/\*\*/g, "").split("\n");
  const out: React.ReactNode[] = [];
  let list: string[] = [];
  const flush = () => {
    if (list.length) out.push(<ul key={`l${out.length}`} className="list-disc pl-5 space-y-1 my-1">{list.map((x, i) => <li key={i}>{x}</li>)}</ul>);
    list = [];
  };
  lines.forEach((l) => {
    if (/^\s*[-•*]\s+/.test(l)) list.push(l.replace(/^\s*[-•*]\s+/, ""));
    else { flush(); if (l.trim()) out.push(<p key={`p${out.length}`} className="my-1">{l}</p>); }
  });
  flush();
  return <div>{out}</div>;
}
