"use client";

import clsx from "clsx";
import { ArrowUp, Loader2, Upload } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import { fmtDay, StockAlerts } from "@/components/alerts";
import { ProposalCard, RichText, ToolSteps, ToolTableView } from "@/components/chat";
import { doneNote, UploadModal, type RunResult } from "@/components/upload";
import { AgentAvatar, Button, Card, Spinner } from "@/components/ui";
import { agoText, fetcher, post, type Card as CardT, type ChatReply, type Me } from "@/lib/api";

type Need = CardT & { reply_id?: number | null; type?: string; supplier?: string; po?: string; intent_label?: string;
  summary?: string; ask?: string };
type Agent = {
  run: { id: number; snapshot: string; source: string; at: string } | null;
  summary?: { positions: number; critical: number; risk: number; risk_after?: number; covered?: number; pos: number; po_total: number;
    transfers: number; auto: number };
  decide?: Need[];
  events?: { at: string; text: string; intent: string }[];
  plan?: { orders: number; order_value: string; transfers: number; transfer_saving?: string | null; notices: number; overstock: number;
    already_sent?: number };
  notes?: string[];
  outcome?: { auto: number; approved: number; needs: number; waiting: number; failed: number };
  forecast?: { used: string; why: string; models: number; disagree: number } | null;
  dates?: { moved: number; file: string | null };
  auto_enabled?: boolean;
};
type Turn = { role: "user" | "assistant"; content: string; reply?: ChatReply; pending?: boolean };

const SUGGEST = ["What if Supplier C is 3 days late?", "Where is the most sales at risk?"];
function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;


export default function HomePage() {
  const { data, mutate, isLoading } = useSWR<Agent>("/agent", fetcher);
  const { data: me } = useSWR<Me>("/me", fetcher);
  const { mutate: refresh } = useSWRConfig();
  const [upload, setUpload] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [q, setQ] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);

  async function runSample() {
    setBusy(true);
    try {
      const r = await post<RunResult>("/runs", { demo: "sample" });
      setNote(doneNote(r));
      reload();
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => { if (turns.length) end.current?.scrollIntoView({ behavior: "smooth" }); }, [turns]);
  const reload = () => { mutate(); refresh("/me"); refresh((k) => typeof k === "string" && k.startsWith("/inbox")); };

  async function ask(text: string) {
    if (!text.trim()) return;
    setQ("");
    const history = [...turns.filter((t) => !t.pending).map(({ role, content }) => ({ role, content })), { role: "user", content: text }];
    setTurns((t) => [...t, { role: "user", content: text }, { role: "assistant", content: "", pending: true }]);
    try {
      const r = await post<ChatReply>("/agent/chat", { messages: history });
      setTurns((t) => [...t.slice(0, -1), { role: "assistant", content: r.answer, reply: r }]);
    } catch (e) {
      setTurns((t) => [...t.slice(0, -1), { role: "assistant", content: (e as Error).message }]);
    }
  }

  const name = me?.user.display_name.split(" (")[0].split(" ")[0] ?? "";
  const canRun = !!me && me.user.role !== "line_manager";      // a line manager signs off; uploading is the operator's
  const hello = me ? `${greeting()}${name ? `, ${name}` : ""}` : " ";   // only in the browser: the time of day isn't known at build time
  const s = data?.summary;
  const p = data?.plan;
  const o = data?.outcome;
  const decide = data?.decide ?? [];

  // fold several of the same kind into one row; orders and questions stay one per row
  const waiting = decide.filter((c) => c.type !== "reply" && c.kind !== "supplier_answer").length;   // emails stay in the Inbox

  return (
    <div className="h-full flex flex-col">
      <div className="flex-1 overflow-y-auto no-scrollbar">
        <div className="max-w-[880px] mx-auto px-8 pt-9 pb-44">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="text-[26px] font-semibold">{hello}</div>
              {data?.run && (
                <div className="text-[13px] text-mute mt-1 flex items-center gap-2 flex-wrap">
                  <span className={clsx("size-1.5 rounded-full", data.auto_enabled ? "bg-brand-500" : "bg-warn-700")} />
                  {data.auto_enabled ? "Agent on" : <Link href="/settings" className="text-warn-700 font-medium">Automatic sending is off: everything waits for you</Link>}
                  <span><span className="max-sm:hidden">· </span>last run {agoText(data.run.at)} · stock count of {fmtDay(data.run.snapshot)}
                    {data.dates?.moved ? <span title={`The file's stock count is dated ${data.dates.file}; every date was moved forward so the plan starts today.`}> (file dated {data.dates.file}, moved to today)</span> : null}</span>
                </div>
              )}
            </div>
            {canRun && <Button variant="primary" className="shrink-0 whitespace-nowrap" onClick={() => setUpload(true)}><Upload className="size-4" />Upload this week&apos;s Excel</Button>}
          </div>

          {isLoading && <Spinner />}
          {note && <div className="mt-5 rounded-xl bg-brand-50 border border-brand-100 px-4 py-3 text-[13.5px] text-brand-700">{note}</div>}

          {data && !data.run && (
            <div className="mt-7 flex gap-3.5">
              <AgentAvatar />
              <Card className="flex-1 px-5 py-4">
                <div className="text-[15px] leading-7">
                  Upload this week&apos;s stock count. I&apos;ll check every item and store, plan orders and transfers,
                  send the routine emails your settings allow, and bring you the rest.
                </div>
                {canRun && <div className="flex flex-wrap items-center gap-2 mt-3">
                  <Button variant="primary" loading={busy} onClick={runSample}>Try it with the sample data</Button>
                  <Button onClick={() => setUpload(true)}>Upload my file</Button>
                  <span className="text-[12.5px] text-mute">Sample: 30 items, 10 stores in 3 states, 5 suppliers</span>
                </div>}
              </Card>
            </div>
          )}

          {data?.run && s && p && o && (
            <>
              {/* one line: what waits for a person; the list itself is in the Inbox */}
              {waiting > 0 && (
                <Link href="/inbox" className="mt-6 flex items-center gap-3 rounded-2xl bg-white border border-line px-4 py-3 hover:border-brand-200">
                  <span className="size-2 rounded-full bg-[#f5a524] shrink-0" />
                  <span className="flex-1 text-[14px]"><b className="font-semibold">{waiting}</b> {waiting === 1 ? "item waits" : "items wait"} for your approval
                    <span className="text-mute"> · nothing goes out until you approve</span></span>
                  <span className="text-[13px] font-medium text-brand-700 whitespace-nowrap">Review in Inbox →</span>
                </Link>
              )}
              <StockAlerts />

              {/* about this plan, in two lines */}
              <div className="mt-9 text-[13px] text-mute leading-6">
                <div>
                  This plan: {plural(p.orders, "order")} ({p.order_value}) · {plural(p.transfers, "store")} sending stock to others
                  {p.transfer_saving ? ` (saves ${p.transfer_saving} vs buying)` : ""}{p.overstock ? ` · ${plural(p.overstock, "overstock plan")}` : ""}.{" "}
                  <Link href="/inbox#done" className="hover:text-ink">{plural(o.auto, "email")} went out on their own under your rules.</Link>
                </div>
                {data.forecast && (
                  <Link href="/data?tab=forecast" className="block hover:text-ink">
                    Forecast: <span className="text-ink/80 font-medium">{data.forecast.used}</span>{data.forecast.models > 1 ? `, ${data.forecast.why}` : ""}.
                    {data.forecast.disagree > 0 && <span className="text-warn-700"> Forecasts disagree on {data.forecast.disagree} item-store positions.</span>}
                  </Link>
                )}
                {data.notes?.map((n) => <div key={n} className="text-warn-700">{n}</div>)}
              </div>
            </>
          )}

          {!!turns.length && <div className="mt-8 space-y-5">
            {turns.map((t, i) => t.role === "user" ? (
              <div key={i} className="flex justify-end"><div className="max-w-[75%] rounded-2xl rounded-br-md bg-ink text-white text-[14.5px] px-4 py-2.5">{t.content}</div></div>
            ) : (
              <div key={i} className="flex gap-3.5">
                <AgentAvatar />
                <div className="flex-1 min-w-0 space-y-3">
                  {t.pending ? <div className="text-[14px] text-mute flex items-center gap-2 py-1"><Loader2 className="size-4 animate-spin" />Working on it…</div> : (
                    <>
                      {t.reply && <ToolSteps steps={t.reply.steps} />}
                      <div className="text-[15px] leading-7"><RichText text={t.content} /></div>
                      {t.reply?.tables.map((tb, j) => <ToolTableView key={j} t={tb} />)}
                      {t.reply?.proposals.map((pp, j) => <ProposalCard key={j} p={pp} onDone={reload} />)}
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>}
          <div ref={end} />
        </div>
      </div>

      {me?.llm && <div className="absolute bottom-0 left-0 right-0 pb-6 pt-10 bg-gradient-to-t from-canvas via-canvas to-transparent">
        <div className="max-w-[880px] mx-auto px-8">
          <form onSubmit={(e) => { e.preventDefault(); ask(q); }}
            className="rounded-2xl bg-white border border-line shadow-[0_6px_24px_rgba(16,40,28,.08)] flex items-center gap-2 pl-4 pr-2 py-2">
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ask about this week…"
              className="flex-1 min-w-0 outline-none text-[14.5px] py-1.5 placeholder:text-mute" />
            <div className="hidden lg:flex gap-1.5 text-[12px]">
              {SUGGEST.map((t) => (
                <button type="button" key={t} onClick={() => ask(t)} className="px-2.5 py-1 rounded-full bg-canvas text-mute whitespace-nowrap hover:text-ink">{t}</button>
              ))}
            </div>
            <button type="submit" aria-label="Send" disabled={!q.trim()} className="size-8 shrink-0 rounded-lg bg-brand-600 text-white grid place-items-center disabled:opacity-40"><ArrowUp className="size-4" /></button>
          </form>
        </div>
      </div>}

      <UploadModal open={upload} onClose={() => setUpload(false)}
        onDone={(r) => { setNote(doneNote(r)); reload(); }} />
    </div>
  );
}
