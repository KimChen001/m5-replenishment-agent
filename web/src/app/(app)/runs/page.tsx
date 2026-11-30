"use client";

import clsx from "clsx";
import { ArrowRight, CornerUpLeft, Lock, ShieldCheck, User } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import useSWR from "swr";
import { BrandIcon } from "@/components/brand-icon";
import { Card, Pill, Spinner } from "@/components/ui";
import { fetcher, type PipeNode, type Pipeline } from "@/lib/api";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

type Trace = Pipeline & {
  run: { id: number; snapshot: string; source: string; by: string; at: string } | null;
  events: { id: number; agent: string; step: string; detail: string; status: string; ms: number | ""; at: string; actor: string }[];
};

const ICON: Record<string, string> = { intake: "search", stock: "clock-and-home", planner: "box-transfer", writer: "mail", policy: "box-check", reply: "chat", chat: "hand-care" };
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

function Node({ n, on, onClick, rule }: { n: PipeNode; on: boolean; onClick: () => void; rule?: boolean }) {
  return (
    <button onClick={onClick}
      className={clsx("text-left rounded-xl p-3.5 transition border flex-1 min-w-0",
        rule ? "bg-brand-50 border-brand-200" : "bg-white border-line hover:border-brand-200",
        on && "ring-2 ring-brand-500 border-transparent")}>
      <div className="flex items-center gap-2">
        {rule ? <ShieldCheck className="size-5 text-brand-700" /> : <BrandIcon name={ICON[n.key]} size={26} />}
        <div className="text-[13.5px] font-semibold">{n.name}</div>
      </div>
      <div className={clsx("text-[12px] mt-1.5 leading-snug line-clamp-4", rule ? "text-brand-700" : "text-mute")}>{n.headline || n.about}</div>
      <div className="flex items-center justify-between mt-2.5 text-[11px]">
        <span className={clsx("px-1.5 py-0.5 rounded", n.status === "warn" ? "bg-warn-50 text-warn-700" : n.status === "idle" ? "bg-canvas text-mute" : "bg-brand-50 text-brand-700")}>
          {n.status === "idle" ? "waiting" : n.status === "warn" ? "done · check" : "done"} · {n.steps} step{n.steps === 1 ? "" : "s"}
        </span>
        {n.ms > 0 && <span className="text-mute">{secs(n.ms)}</span>}
      </div>
    </button>
  );
}

export default function RunsPage() {
  const { data } = useSWR<Trace>("/runs/latest/trace", fetcher, { refreshInterval: 15000 });
  const [sel, setSel] = useState("writer");
  if (!data) return <Spinner />;
  if (!data.run) return <div className="p-10 text-mute">No run yet. Upload a stock count on the Agent page.</div>;

  const all = [...data.nodes, data.reply, data.chat];
  const node = all.find((n) => n.key === sel) ?? data.nodes[0];
  const ev = data.events.filter((e) => e.agent === node.key);
  const cp = data.checkpoints;
  const totalMs = data.nodes.reduce((a, n) => a + n.ms, 0);

  return (
    <div className="h-full overflow-y-auto no-scrollbar">
      <div className="max-w-[1240px] mx-auto px-8 py-7">
        <div className="flex items-end justify-between gap-4">
          <div>
            <div className="text-[22px] font-semibold">How run {data.run.id} ran</div>
            <div className="text-[13px] text-mute mt-1">Stock count of {data.run.snapshot} · {data.run.source} · started by {data.run.by} · {secs(totalMs)} of agent work · {plural(cp.operator + cp.manager, "decision")} waiting</div>
          </div>
          <div className="flex items-center gap-3 text-[12px] text-mute">
            <span className="flex items-center gap-1.5"><span className="size-3 rounded bg-white border border-line" />Agent</span>
            <span className="flex items-center gap-1.5"><span className="size-3 rounded bg-brand-50 border border-brand-200" />Rule</span>
            <span className="flex items-center gap-1.5"><span className="size-3 rounded bg-warn-50 border border-warn-700/30" />Person</span>
          </div>
        </div>

        <Card className="mt-6 p-6">
          <div className="flex items-stretch gap-2">
            {data.nodes.map((n, i) => (
              <div key={n.key} className={clsx("flex items-stretch gap-2", n.key === "policy" ? "w-[170px] shrink-0" : "flex-1 min-w-0")}>
                <Node n={n} on={sel === n.key} onClick={() => setSel(n.key)} rule={n.key === "policy"} />
                {i < data.nodes.length - 1 && <ArrowRight className="self-center size-4 text-mute shrink-0" />}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-6 mt-5">
            <div className="rounded-xl bg-canvas p-4">
              <div className="text-[12px] font-semibold text-mute uppercase tracking-wide mb-2.5">Sent automatically</div>
              <div className="flex items-center gap-3 text-[13.5px]"><BrandIcon name="truck" size={26} />{plural(cp.auto_sent, "message")} went out under your rules{cp.auto_waiting ? `; ${cp.auto_waiting} go out when their order is approved` : ""}
                <Link href="/settings" className="ml-auto text-[12px] text-brand-700 font-medium">Settings</Link></div>
            </div>
            <div className="rounded-xl bg-warn-50/60 border border-warn-700/20 p-4">
              <div className="text-[12px] font-semibold text-warn-700 uppercase tracking-wide mb-2.5">Human checkpoints</div>
              <div className="flex flex-wrap items-center gap-2 text-[13px]">
                <Link href="/inbox" className="flex items-center gap-2 rounded-lg bg-white border border-warn-700/20 px-3 py-2"><User className="size-4 text-warn-700" />Operator reviews <b>{cp.operator}</b></Link>
                <ArrowRight className="size-4 text-mute" />
                <Link href="/inbox" className="flex items-center gap-2 rounded-lg bg-white border border-warn-700/20 px-3 py-2"><User className="size-4 text-info-700" />Line manager signs off <b>{cp.manager}</b></Link>
                <ArrowRight className="size-4 text-mute" />
                <span className="rounded-lg bg-white border border-line px-3 py-2">then the agent sends</span>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4 mt-5">
            {[data.reply, data.chat].map((n) => (
              <button key={n.key} onClick={() => setSel(n.key)}
                className={clsx("text-left rounded-xl border border-dashed border-line p-4 flex items-center gap-3.5", sel === n.key && "ring-2 ring-brand-500 border-transparent")}>
                <BrandIcon name={ICON[n.key]} size={30} />
                <div className="flex-1 min-w-0">
                  <div className="text-[13.5px] font-semibold flex items-center gap-2">{n.name}
                    <Pill tone={n.key === "reply" ? "blue" : "green"}>{n.key === "reply" ? (n.live === false ? "email test mode" : "watching the inbox") : "on request"}</Pill></div>
                  <div className="text-[12.5px] text-mute leading-snug">{n.headline}</div>
                </div>
                {n.key === "reply" && <span className="text-[12px] text-brand-700 font-medium flex items-center gap-1 shrink-0"><CornerUpLeft className="size-3.5" />back to Planner</span>}
              </button>
            ))}
          </div>
        </Card>

        <div className="grid grid-cols-5 gap-4 mt-4">
          <Card className="col-span-3 p-5">
            <div className="flex items-center justify-between"><div className="font-semibold text-[14.5px]">{node.name} · what it did</div>
              <span className="text-[12px] text-mute">{plural(ev.length, "step")}{node.ms ? ` · ${secs(node.ms)}` : ""}</span></div>
            <div className="text-[12.5px] text-mute mt-0.5">{node.about}</div>
            <ol className="mt-3 text-[12.5px] space-y-1.5 max-h-[340px] overflow-y-auto no-scrollbar">
              {!ev.length && <li className="text-mute">Nothing yet.</li>}
              {ev.map((e) => (
                <li key={e.id} className="flex gap-3">
                  <span className="text-mute w-[62px] shrink-0 font-mono">{e.at.slice(11, 19)}</span>
                  <span className={clsx("font-mono shrink-0 w-[150px] truncate", e.status === "warn" ? "text-warn-700" : e.status === "hold" ? "text-info-700" : "text-brand-700")}>{e.step}</span>
                  <span className="text-ink/80 flex-1 min-w-0">{e.detail}{e.actor && e.actor !== "agent" ? <span className="text-mute"> · {e.actor}</span> : null}</span>
                  {e.ms !== "" && Number(e.ms) > 0 && <span className="text-mute shrink-0">{secs(Number(e.ms))}</span>}
                </li>
              ))}
            </ol>
          </Card>
          <Card className="col-span-2 p-5 text-[13px]">
            <div className="font-semibold text-[14.5px]">Guardrails on this agent</div>
            <ul className="mt-3 space-y-2.5">
              {(GUARD[node.key] ?? []).map((g) => <li key={g} className="flex gap-2"><Lock className="size-4 text-brand-600 mt-0.5 shrink-0" />{g}</li>)}
              <li className="flex gap-2"><User className="size-4 text-warn-700 mt-0.5 shrink-0" />A person approves anything your rules don&apos;t allow</li>
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}
