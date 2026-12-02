"use client";

import clsx from "clsx";
import { ArrowLeft, ArrowRight, Check, ChevronRight, Loader2, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { post, type ChatReply, type Proposal, type ToolStep, type ToolTable } from "@/lib/api";
import { Button, Mark, rich } from "./ui";

export type Turn = { role: "user" | "assistant"; content: string; reply?: ChatReply; pending?: boolean };
export const SUGGEST = ["What if Supplier C is 3 days late?", "Where is the most sales at risk?"];

const TOOL_LABEL: Record<string, string> = {
  plan_overview: "Read the plan", find_positions: "Looked up positions", what_if: "Re-ran the plan (what-if)",
  find_spare_stock: "Checked spare stock", sales_history: "Read M5 sales history", waiting_for_people: "Checked what waits for people",
  supplier_status: "Checked supplier orders", propose_transfer: "Prepared a transfer proposal", propose_approval: "Prepared an approval",
};

/** The tools the agent used, folded into one line until opened. */
export function ToolSteps({ steps }: { steps: ToolStep[] }) {
  const [open, setOpen] = useState(false);
  if (!steps.length) return null;
  const ms = steps.reduce((t, s) => t + s.ms, 0);
  return (
    <div className="text-12">
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="inline-flex items-center gap-1 h-6 text-ink-3 hover:text-ink font-medium">
        <ChevronRight className={clsx("size-3.5 transition-transform", open && "rotate-90")} strokeWidth={2} />
        Used {steps.length} tool{steps.length > 1 ? "s" : ""}<span className="font-normal"> · {ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`}</span>
      </button>
      {open && (
        <ul className="mt-1 mb-2 border-l border-line ml-[7px] pl-4 space-y-2">
          {steps.map((s, i) => (
            <li key={i} className="flex gap-2">
              <Check className="size-3.5 text-accent mt-0.5 shrink-0" strokeWidth={2.25} />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-2 flex-wrap">
                  <span className="font-medium text-ink">{TOOL_LABEL[s.tool] ?? s.tool}</span>
                  <code className="code text-ink-3 break-all whitespace-normal">
                    {s.tool}({Object.entries(s.args).map(([k, v]) => `${k}=${typeof v === "string" ? v : JSON.stringify(v)}`).join(", ")})
                  </code>
                  <span className="ml-auto text-ink-3 tabular-nums">{s.ms < 1000 ? `${s.ms} ms` : `${(s.ms / 1000).toFixed(1)} s`}</span>
                </div>
                <div className="text-ink-3 mt-0.5">{s.summary}</div>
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
    <div className="min-w-0">
      <div className="text-12 font-medium text-ink-2 mb-2">{t.title}</div>
      <div className="overflow-x-auto thin-scroll">
        <table className="w-full text-14">
          <thead>
            <tr className="border-b border-line">
              {t.columns.map((c, j) => <th key={c} className={clsx("py-2 pr-3 text-12 font-medium text-ink-3 whitespace-nowrap", j ? "text-right" : "text-left")}>{c}</th>)}
            </tr>
          </thead>
          <tbody>
            {t.rows.slice(0, 10).map((r, i) => (
              <tr key={i} className="border-b border-line">
                {r.map((v, j) => (
                  <td key={j} className={clsx("py-2 pr-3 whitespace-nowrap", j ? "text-right text-ink-2" : "text-left text-ink")}>
                    {v == null ? "–" : typeof v === "string" ? rich(v, { code: true }) : v}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Something the agent offers to do; nothing happens until the person confirms. */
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
    <div className="rounded-panel border border-line bg-surface p-4">
      <div className="text-12 font-medium text-ink-3">Replenish can do this · needs your OK</div>
      <div className="flex items-baseline justify-between gap-3 mt-1">
        <div className="text-16 font-semibold">{rich(p.title)}</div>
        {p.value && <div className="text-16 font-semibold whitespace-nowrap">{p.value}</div>}
      </div>
      <div className="text-14 text-ink-2 mt-1 text-pretty">{rich(p.detail, { nums: true })}</div>
      {p.warning && <div className="mt-2 text-14 text-warn-ink flex items-center gap-2"><TriangleAlert className="size-4 text-warn" />Takes the sending store below its healthy stock level.</div>}
      {state === "done" ? (
        <div className="mt-3 text-14 text-accent-ink flex items-center gap-2"><Check className="size-4" strokeWidth={2.25} />{msg}</div>
      ) : state === "no" ? (
        <div className="mt-3 text-14 text-ink-3">Dismissed. Nothing was changed.</div>
      ) : (
        <div className="flex flex-wrap items-center gap-2 mt-3">
          <Button variant="strong" loading={state === "busy"} onClick={confirm}>{p.confirm}</Button>
          <Button variant="ghost" onClick={() => setState("no")}>No thanks</Button>
          {msg && <span className="text-12 text-risk-ink">{msg}</span>}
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
    if (list.length) out.push(<ul key={`l${out.length}`} className="list-disc pl-5 space-y-1 my-2 marker:text-ink-4">{list.map((x, i) => <li key={i}>{rich(x, { nums: true })}</li>)}</ul>);
    list = [];
  };
  lines.forEach((l) => {
    if (/^\s*[-•*]\s+/.test(l)) list.push(l.replace(/^\s*[-•*]\s+/, ""));
    else { flush(); if (l.trim()) out.push(<p key={`p${out.length}`} className="my-2 first:mt-0">{rich(l, { nums: true })}</p>); }
  });
  flush();
  return <div>{out}</div>;
}

/** The chat input pinned to the bottom of the alert list, with two suggestions until the first question. */
export function AskBar({ onAsk, busy, chips, suggest = SUGGEST }: { onAsk: (q: string) => void; busy?: boolean; chips?: boolean; suggest?: string[] }) {
  const [q, setQ] = useState("");
  const send = (t: string) => { if (!t.trim() || busy) return; onAsk(t.trim()); setQ(""); };
  return (
    <form role="search" onSubmit={(e) => { e.preventDefault(); send(q); }}
      className="sticky bottom-0 z-[4] pt-4 pb-4 max-md:pt-2 max-md:pb-2"
      style={{ background: "linear-gradient(to bottom, transparent, var(--color-page) 16px)" }}>
      {chips && (
        <div className="flex flex-wrap max-md:flex-nowrap max-md:overflow-x-auto no-scrollbar items-center gap-2 mb-2">
          {suggest.map((t) => (
            <button type="button" key={t} onClick={() => send(t)} disabled={busy}
              className="h-7 px-3 rounded-full text-12 font-medium text-ink-2 bg-surface ring-1 ring-inset ring-line-strong hover:bg-subtle hover:text-ink whitespace-nowrap disabled:opacity-50">
              {t}
            </button>
          ))}
        </div>
      )}
      <label className="flex items-center gap-2 h-10 pl-3 pr-1 rounded-ctl bg-surface ring-1 ring-inset ring-line-strong hover:ring-ink-4 focus-within:ring-ink cursor-text transition-shadow">
        <Mark size={20} className="!rounded-[4px]" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ask Replenish about this week…"
          aria-label="Ask the agent about this week" autoComplete="off"
          className="flex-1 min-w-0 h-full bg-transparent outline-none text-14 placeholder:text-ink-3" />
        <button type="submit" aria-label="Ask" disabled={!q.trim() || busy}
          className="size-8 rounded-ctl grid place-items-center text-ink hover:bg-subtle disabled:text-ink-4 disabled:hover:bg-transparent">
          {busy ? <Loader2 className="size-4 animate-spin" /> : <ArrowRight className="size-4" strokeWidth={2} />}
        </button>
      </label>
    </form>
  );
}

/** The conversation, in the right panel. A narrow screen shows it as a sheet with its own input. */
export function ChatPanel({ turns, back, onBack, onAsk, busy, withInput, onProposalDone }: {
  turns: Turn[]; back: string | null; onBack: () => void; onAsk: (q: string) => void; busy: boolean; withInput: boolean;
  onProposalDone: () => void;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  // a new question scrolls to the top of that question, so its answer reads from the start
  useEffect(() => {
    const el = scroll.current;
    const q = el?.querySelectorAll("[data-turn=user]");
    const last = q?.[q.length - 1] as HTMLElement | undefined;
    if (el && last) el.scrollTop = last.offsetTop - 24;
  }, [turns.length]);
  return (
    <>
      <div className="shrink-0 flex items-center gap-2 h-12 px-4 border-b border-line">
        <button onClick={onBack} className="inline-flex items-center gap-2 h-8 px-2 -ml-1 rounded-ctl text-14 font-medium text-ink-2 hover:bg-subtle hover:text-ink min-w-0">
          <ArrowLeft className="size-4 shrink-0" strokeWidth={2} />
          <span className="truncate">{back ? <>Back to {rich(back, { code: true })}</> : "Back"}</span>
        </button>
        <span className="ml-auto text-12 font-medium text-ink-3 whitespace-nowrap">Ask Replenish</span>
      </div>
      <div ref={scroll} className="relative flex-1 min-h-0 overflow-y-auto thin-scroll px-6 @max-[460px]:px-4 py-6 space-y-6">
        {turns.map((t, i) => t.role === "user" ? (
          <div key={i} data-turn="user" className="flex justify-end">
            <div className="max-w-[85%] rounded-panel bg-subtle ring-1 ring-inset ring-line px-3 py-2 text-14">{t.content}</div>
          </div>
        ) : (
          <div key={i} className="flex gap-3">
            <Mark size={24} className="mt-0.5" />
            <div className="flex-1 min-w-0 space-y-3">
              {t.pending ? (
                <div className="text-14 text-ink-3 flex items-center gap-2 h-6"><Loader2 className="size-4 animate-spin" />Looking through the plan…</div>
              ) : (
                <>
                  {t.reply && <ToolSteps steps={t.reply.steps} />}
                  <div className="text-14 leading-[22px] text-ink [&_b]:font-semibold"><RichText text={t.content} /></div>
                  {t.reply?.tables.map((tb, j) => <ToolTableView key={j} t={tb} />)}
                  {t.reply?.proposals.map((pp, j) => <ProposalCard key={j} p={pp} onDone={onProposalDone} />)}
                </>
              )}
            </div>
          </div>
        ))}
      </div>
      {withInput && <div className="shrink-0 px-4 border-t border-line"><AskBar onAsk={onAsk} busy={busy} /></div>}
    </>
  );
}
