"use client";

import clsx from "clsx";
import { Check, ChevronRight, CircleAlert, Lock, User } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import useSWR from "swr";
import { fmt, plural, sepNum, Spinner } from "@/components/ui";
import { fetcher, type PipeNode, type Pipeline } from "@/lib/api";

type Trace = Pipeline & {
  run: { id: number; snapshot: string; source: string; by: string; at: string } | null;
  events: { id: number; agent: string; step: string; detail: string; status: string; ms: number | ""; at: string; actor: string }[];
};

const GUARD: Record<string, string[]> = {
  intake: ["Columns matched under 80% confidence wait for a person", "Names or emails with instructions or links block the run", "A layout a person confirmed is remembered for next time"],
  stock: ["Plain code, no LLM: stock projected day by day", "Safety stock = z × forecast error × √lead time"],
  planner: ["Spare stock moves between stores before anything is ordered", "Orders rounded to case pack and the supplier's minimum", "Orders over the approval limit need the line manager"],
  writer: ["Code writes every table and number; the LLM only words the email", "Any number not in the plan sends the draft back to the template", "Never answers a supplier's question for the company"],
  policy: ["Only what the admin's rules allow goes out without a person", "Transfers, overstock plans and answers to suppliers always need a person"],
  reply: ["Instructions inside a reply are read as text, not followed", "A reply changes the order's status and drafts follow-ups; it never acts"],
  chat: ["Reads with tools; anything that changes data is a proposal a person confirms", "Every tool call is recorded here"],
};

const secs = (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${ms} ms`);
const link = "font-medium text-ink-2 underline decoration-line-strong underline-offset-[3px] hover:text-ink hover:decoration-ink-3";

function Mark({ status }: { status: string }) {
  if (status === "warn") return <CircleAlert className="size-4 text-warn" strokeWidth={2} aria-label="Done, worth a check" />;
  if (status === "idle") return <span className="size-3.5 rounded-full ring-[1.5px] ring-inset ring-line-strong" aria-label="Waiting" />;
  return <Check className="size-4 text-accent" strokeWidth={2.25} aria-label="Done" />;
}
/** The small chevron on a divider: the flow from one step to the next (as on Home). */
function Hop({ className }: { className?: string }) {
  return (
    <span aria-hidden="true" className={clsx("absolute top-1/2 -translate-y-1/2 z-[2] size-[17px] rounded-full bg-surface ring-1 ring-line grid place-items-center text-ink-3", className)}>
      <ChevronRight className="size-3" strokeWidth={2} />
    </span>
  );
}

function Node({ n, on, onClick, first, note }: { n: PipeNode; on: boolean; onClick: () => void; first?: boolean; note?: string }) {
  return (
    <button onClick={onClick} aria-pressed={on}
      className={clsx("relative flex gap-2 items-start min-w-0 text-left p-4 max-[1279px]:px-3 max-lg:px-4 transition-colors",
        !first && "border-l border-line max-lg:border-l-0 max-lg:border-t",
        on ? "bg-selected after:absolute after:inset-x-0 after:-bottom-px after:h-0.5 after:bg-ink max-lg:after:inset-x-auto max-lg:after:left-0 max-lg:after:inset-y-0 max-lg:after:w-0.5 max-lg:after:h-auto" : "hover:bg-subtle")}>
      {!first && <Hop className="-left-[9px] max-lg:hidden" />}
      <span className="w-4 h-5 grid place-items-center shrink-0"><Mark status={n.status} /></span>
      <span className="min-w-0 flex-1">
        <span className="block text-14 font-medium">{n.name}</span>
        <span title={n.headline || n.about} className="mt-1 text-12 text-ink-3 text-pretty line-clamp-3">{sepNum(n.headline || n.about)}</span>
        <span className="block mt-2 text-12 text-ink-3 tabular-nums">
          {note ?? (n.status === "idle" ? "waiting" : n.status === "warn" ? "done, worth a check" : "done")} · {plural(n.steps, "step")}{n.ms > 0 ? ` · ${secs(n.ms)}` : ""}
        </span>
      </span>
    </button>
  );
}

export default function RunsPage() {
  const { data } = useSWR<Trace>("/runs/latest/trace", fetcher, { refreshInterval: 15000 });
  const [sel, setSel] = useState("writer");
  if (!data) return <Spinner />;
  const shell = (body: React.ReactNode) => (
    <div className="h-full overflow-y-auto thin-scroll">
      <div className="max-w-[1440px] mx-auto px-8 max-md:px-4 pt-6 max-md:pt-4 pb-12">
        <h1 className="text-28 max-md:text-20 font-semibold tracking-[-0.022em]">How it ran</h1>
        {body}
      </div>
    </div>
  );
  if (!data.run) return shell(<p className="mt-2 text-14 text-ink-3">No run yet. Upload a stock count on Home.</p>);

  const all = [...data.nodes, data.reply, data.chat];
  const node = all.find((n) => n.key === sel) ?? data.nodes[0];
  const ev = data.events.filter((e) => e.agent === node.key);
  const cp = data.checkpoints;
  const totalMs = data.nodes.reduce((a, n) => a + n.ms, 0);
  const dot = <span className="mx-2 text-ink-4" aria-hidden="true">·</span>;

  return shell(
    <>
      <p className="mt-1 text-14 text-ink-3 text-pretty">
        Run {data.run.id}{dot}stock count of {fmt.day(data.run.snapshot)}{dot}{data.run.source}{dot}started by {data.run.by}{dot}
        {secs(totalMs)} of agent work{dot}{plural(cp.operator + cp.manager, "decision")} waiting
      </p>

      <section aria-label="The agents, in order" className="mt-6 rounded-panel border border-line bg-surface overflow-hidden">
        <div className="grid grid-cols-5 max-lg:grid-cols-1">
          {data.nodes.map((n, i) => <Node key={n.key} n={n} first={i === 0} on={sel === n.key} onClick={() => setSel(n.key)} />)}
        </div>
      </section>

      <div className="mt-8 grid grid-cols-2 max-md:grid-cols-1 gap-x-12 gap-y-8">
        <section>
          <h2 className="pb-2 border-b border-line text-14 font-semibold">After the run</h2>
          <div className="py-3 px-2 border-b border-line flex items-start gap-3">
            <Check className="size-4 mt-0.5 shrink-0 text-accent" strokeWidth={2.25} />
            <p className="flex-1 text-14 text-ink-2 text-pretty">
              {plural(cp.auto_sent, "message")} went out under your rules{cp.auto_waiting ? `; ${fmt.n0(cp.auto_waiting)} go out when their order is approved` : ""}.
            </p>
            <Link href="/settings" className={clsx("text-14 shrink-0", link)}>Rules</Link>
          </div>
          <div className="py-3 px-2 border-b border-line flex items-start gap-3">
            <User className="size-4 mt-0.5 shrink-0 text-ink-3" strokeWidth={1.75} />
            <p className="flex-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-14 text-ink-2">
              <Link href="/inbox" className="hover:text-ink">Operator reviews <b className="font-semibold text-ink">{fmt.n0(cp.operator)}</b></Link>
              <ChevronRight className="size-3.5 text-ink-4" strokeWidth={2} />
              <Link href="/inbox" className="hover:text-ink">line manager signs off <b className="font-semibold text-ink">{fmt.n0(cp.manager)}</b></Link>
              <ChevronRight className="size-3.5 text-ink-4" strokeWidth={2} />
              <span>then the agent sends</span>
            </p>
          </div>
        </section>
        <section>
          <h2 className="pb-2 border-b border-line text-14 font-semibold">Also running</h2>
          {[data.reply, data.chat].map((n) => (
            <button key={n.key} onClick={() => setSel(n.key)} aria-pressed={sel === n.key}
              className={clsx("relative w-full text-left py-3 px-2 border-b border-line flex items-start gap-3 transition-colors",
                sel === n.key ? "bg-selected before:absolute before:left-0 before:inset-y-0 before:w-0.5 before:bg-ink" : "hover:bg-subtle")}>
              <span className="w-4 h-5 grid place-items-center shrink-0"><Mark status={n.status} /></span>
              <span className="flex-1 min-w-0">
                <span className="flex items-baseline gap-2">
                  <span className="text-14 font-medium">{n.name}</span>
                  <span className="text-12 text-ink-3">{n.key === "reply" ? (n.live === false ? "email test mode" : "watching the inbox") : "on request"}</span>
                </span>
                <span className="block mt-0.5 text-12 text-ink-3 text-pretty">{n.headline}</span>
              </span>
              {n.key === "reply" && <span className="text-12 text-ink-3 shrink-0 max-md:hidden">feeds back to the Planner</span>}
            </button>
          ))}
        </section>
      </div>

      <div className="mt-10 grid grid-cols-[minmax(0,3fr)_minmax(0,2fr)] max-lg:grid-cols-1 gap-x-12 gap-y-8">
        <section>
          <div className="flex items-baseline justify-between gap-4 pb-2 border-b border-line">
            <h2 className="text-14 font-semibold">{node.name} · what it did</h2>
            <span className="text-12 text-ink-3 tabular-nums">{plural(ev.length, "step")}{node.ms ? ` · ${secs(node.ms)}` : ""}</span>
          </div>
          <p className="mt-2 text-14 text-ink-2 text-pretty">{node.about}</p>
          <ol className="mt-3 max-h-[420px] overflow-y-auto thin-scroll border-t border-line">
            {!ev.length && <li className="py-3 text-14 text-ink-3">Nothing yet.</li>}
            {ev.map((e) => (
              <li key={e.id} className="grid grid-cols-[64px_160px_minmax(0,1fr)_auto] max-md:grid-cols-[56px_minmax(0,1fr)] gap-x-3 py-2 border-b border-line text-14">
                <span className="text-12 leading-5 text-ink-3 tabular-nums">{e.at.slice(11, 19)}</span>
                <span className={clsx("text-12 leading-5 font-medium truncate max-md:hidden", e.status === "warn" ? "text-warn-ink" : "text-ink-2")} title={e.step}>{e.step}</span>
                <span className="min-w-0 text-ink-2">
                  <span className={clsx("md:hidden text-12 font-medium mr-2", e.status === "warn" ? "text-warn-ink" : "text-ink-3")}>{e.step}</span>
                  {e.detail}{e.actor && e.actor !== "agent" ? <span className="text-ink-3"> · {e.actor}</span> : null}
                </span>
                <span className="text-12 leading-5 text-ink-3 tabular-nums max-md:hidden">{e.ms !== "" && Number(e.ms) > 0 ? secs(Number(e.ms)) : ""}</span>
              </li>
            ))}
          </ol>
        </section>
        <section>
          <h2 className="pb-2 border-b border-line text-14 font-semibold">Guardrails on this agent</h2>
          <ul className="text-14 text-ink-2">
            {(GUARD[node.key] ?? []).map((g) => (
              <li key={g} className="flex gap-3 py-2.5 border-b border-line"><Lock className="size-4 mt-0.5 shrink-0 text-ink-3" strokeWidth={1.75} />{g}</li>
            ))}
            <li className="flex gap-3 py-2.5 border-b border-line"><User className="size-4 mt-0.5 shrink-0 text-ink-3" strokeWidth={1.75} />A person approves anything your rules don&apos;t allow</li>
          </ul>
        </section>
      </div>
    </>,
  );
}
