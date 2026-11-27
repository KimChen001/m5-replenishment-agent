"use client";

import clsx from "clsx";
import { ArrowUp, Check, Loader2, Upload } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import { ProposalCard, RichText, ToolSteps, ToolTableView } from "@/components/chat";
import { doneNote, UploadModal, type RunResult } from "@/components/upload";
import { AgentAvatar, Button, Card, IconTile, Spinner } from "@/components/ui";
import { agoText, fetcher, money, post, type Card as CardT, type ChatReply, type Me } from "@/lib/api";

type Need = CardT & { reply_id?: number | null; type?: string; supplier?: string; po?: string; intent_label?: string;
  summary?: string; ask?: string };
type Agent = {
  run: { id: number; snapshot: string; source: string; at: string } | null;
  summary?: { positions: number; critical: number; risk: number; pos: number; po_total: number; transfers: number; auto: number };
  decide?: Need[];
  events?: { at: string; text: string; intent: string }[];
  plan?: { orders: number; order_value: string; transfers: number; transfer_saving?: string | null; notices: number; overstock: number };
  notes?: string[];
  outcome?: { auto: number; approved: number; needs: number; waiting: number; failed: number };
  forecast?: { used: string; why: string; models: number; disagree: number } | null;
  auto_enabled?: boolean;
};
type Turn = { role: "user" | "assistant"; content: string; reply?: ChatReply; pending?: boolean };

const SUGGEST = ["What if Supplier C is 3 days late?", "Where is the most sales at risk?"];
// several of these at once fold into one row with "Approve all"
const GROUP: Record<string, [string, string]> = {
  transfer: ["Move stock between stores", "transfers"], store_arrival: ["Delivery notices to stores", "notices"],
  store_update: ["Delivery changes to stores", "notices"], doc_request: ["Requests for confirmation documents", "requests"],
};

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

async function approveAll(ids: number[]) {
  const out: string[] = [];
  for (const id of ids) out.push((await post<{ label: string }>(`/messages/${id}/approve`, {})).label);
  return out;
}

function ReplyRow({ c }: { c: Need }) {
  const href = `/inbox#reply-${c.id}`;
  return (
    <div className="flex items-center gap-4 px-5 py-4">
      <IconTile name="chat" size={40} tone="blue" />
      <Link href={href} className="flex-1 min-w-0 group">
        <div className="text-[14.5px] font-medium group-hover:text-brand-700">{c.supplier} replied<span className="text-mute font-normal"> · {c.po} · {c.intent_label}</span></div>
        <div className="text-[12.5px] text-mute line-clamp-1">{c.summary}</div>
      </Link>
      <Link href={href}><Button variant={c.ask === "answer" ? "primary" : "secondary"}>{c.ask === "answer" ? "Answer" : "Review"}</Button></Link>
    </div>
  );
}

function NeedRow({ items, onDone }: { items: Need[]; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [sure, setSure] = useState(false);
  const [msg, setMsg] = useState("");
  const [failed, setFailed] = useState(false);
  const c = items[0];
  const many = items.length > 1;
  const answer = c.kind === "supplier_answer";
  const href = c.reply_id ? `/inbox#reply-${c.reply_id}` : `/inbox#${c.id}`;
  const total = items.reduce((a, x) => a + Number(String(x.value || "").replace(/[$,]/g, "") || 0), 0);

  async function approve() {
    if (many && !sure) { setSure(true); return; }
    setBusy(true);
    try {
      const labels = await approveAll(items.map((x) => x.id));
      setMsg(many ? `${labels.length} approved: ${labels[0]}` : labels[0]);
      setFailed(false);
      setTimeout(onDone, 1200);
    } catch (e) {
      setMsg((e as Error).message);
      setFailed(true);
      setTimeout(onDone, 2500);
    } finally {
      setBusy(false);
      setSure(false);
    }
  }
  return (
    <div className="flex items-center gap-4 px-5 py-4">
      <IconTile name={c.kind} size={40} tone={answer ? "blue" : c.kind === "overstock_plan" ? "amber" : "green"} />
      <Link href={many ? "/inbox" : href} className="flex-1 min-w-0 group">
        <div className="text-[14.5px] font-medium group-hover:text-brand-700">
          {many ? `${GROUP[c.kind]?.[0] ?? c.title} · ${items.length} ${GROUP[c.kind]?.[1] ?? "items"}` : c.title}
          {(many ? total > 0 : !!c.value) && <span className="text-mute font-normal"> · {many ? money(total) : c.value}{c.kind === "transfer" ? " transport" : ""}</span>}
        </div>
        <div className={clsx("text-[12.5px] line-clamp-1", failed ? "text-risk-700" : "text-mute")}>{msg || (many ? items.map((x) => x.title).join(" · ") : c.why)}</div>
      </Link>
      {msg && !failed ? <Check className="size-5 text-brand-600 shrink-0" />
        : answer ? <Link href={href}><Button variant="primary">Answer</Button></Link>
        : c.kind === "overstock_plan" ? <Link href={href}><Button>Review</Button></Link>
        : <Button variant={sure ? "dark" : "primary"} loading={busy} onClick={approve} className="whitespace-nowrap"
            title={c.needs_manager && c.status !== "pending_manager" ? "Goes to the line manager next" : undefined}>
            {sure ? `Confirm: approve ${items.length}` : many ? `Approve all ${items.length}` : "Approve"}
          </Button>}
    </div>
  );
}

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
  const latest = data?.events?.find((e) => e.intent !== "confirmed") ?? data?.events?.[0];   // the one that changed something
  // fold several of the same kind into one row; orders and questions stay one per row
  const rows: Need[][] = [];
  for (const c of decide) {
    const g = c.type !== "reply" && GROUP[c.kind] ? rows.find((r) => r[0].kind === c.kind && r[0].type !== "reply") : undefined;
    if (g) g.push(c); else rows.push([c]);
  }

  return (
    <div className="h-screen flex flex-col">
      <div className="flex-1 overflow-y-auto no-scrollbar">
        <div className="max-w-[880px] mx-auto px-8 pt-9 pb-44">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="text-[26px] font-semibold">{hello}</div>
              {data?.run && (
                <div className="text-[13px] text-mute mt-1 flex items-center gap-2 flex-wrap">
                  <span className={clsx("size-1.5 rounded-full", data.auto_enabled ? "bg-brand-500" : "bg-warn-700")} />
                  {data.auto_enabled ? "Agent on" : <Link href="/settings" className="text-warn-700 font-medium">Automatic sending is off: everything waits for you</Link>}
                  <span>· last run {agoText(data.run.at)} · stock count of {data.run.snapshot}</span>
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
                  <span className="text-[12.5px] text-mute">Sample: 30 items, 4 California stores, 5 suppliers</span>
                </div>}
              </Card>
            </div>
          )}

          {data?.run && s && p && o && (
            <>
              {/* the week's plan, in one card */}
              <div className="mt-7 flex gap-3.5">
                <AgentAvatar />
                <Card className="flex-1 rounded-tl-md px-5 py-4">
                  <div className="text-[12px] font-semibold text-mute uppercase tracking-wide">This week&apos;s plan</div>
                  <div className="text-[15px] leading-7 mt-1">
                    {plural(p.orders, "order")} ({p.order_value}) · {plural(p.transfers, "transfer")}
                    {p.transfer_saving ? <span className="text-mute"> (save {p.transfer_saving} vs buying)</span> : null} · {plural(p.notices, "store notice")}
                    {p.overstock ? ` · ${plural(p.overstock, "overstock plan")}` : ""}
                  </div>
                  <div className="text-[14px] text-ink/80 leading-6">
                    <b className="font-semibold">{o.auto} went out under your rules</b>; <b className="font-semibold">{o.needs} need you</b>.
                    {s.critical > 0 && <> {s.critical} item-store positions run short ({money(s.risk)} of sales at risk).</>}
                  </div>
                  {data.forecast && (
                    <Link href="/data?tab=forecast" className="block text-[13px] text-mute mt-2 leading-5 hover:text-ink">
                      Forecast: <span className="text-ink/80 font-medium">{data.forecast.used}</span>{data.forecast.models > 1 ? `, ${data.forecast.why}` : ""}.
                      {data.forecast.disagree > 0 && <span className="text-warn-700"> Forecasts disagree on {data.forecast.disagree} item-store positions.</span>}
                    </Link>
                  )}
                  {data.notes?.map((n) => <div key={n} className="text-[13px] text-warn-700 mt-1 leading-5">{n}</div>)}
                  {latest && <div className="text-[13.5px] text-mute mt-2 leading-6">Latest from suppliers: {latest.text}</div>}
                </Card>
              </div>

              {/* what needs you: a preview of the Inbox, similar items folded */}
              <div className="mt-8 flex items-baseline justify-between">
                <div className="text-[16px] font-semibold">Needs you <span className="text-mute font-normal">· {decide.length}</span></div>
                <Link href="/inbox" className="text-[13px] text-brand-700 font-medium">See all in Inbox</Link>
              </div>
              {rows.length ? (
                <Card className="mt-3 divide-y divide-line">
                  {rows.slice(0, 5).map((r) => r[0].type === "reply" ? <ReplyRow key={`r${r[0].id}`} c={r[0]} />
                    : <NeedRow key={r.map((x) => x.id).join("-")} items={r} onDone={reload} />)}
                  {rows.length > 5 && (
                    <Link href="/inbox" className="block px-5 py-3 text-[13px] text-brand-700 font-medium">
                      + {rows.slice(5).reduce((a, r) => a + r.length, 0)} more in the Inbox
                    </Link>
                  )}
                </Card>
              ) : <Card className="mt-3 px-5 py-6 text-[14px] text-mute">Nothing right now. I&apos;ll bring you the next thing that needs a person.</Card>}

              {/* where everything ended up; each number opens that list */}
              <div className="mt-6 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[13px] text-mute">
                <span className="mr-1">This run:</span>
                {([[o.auto, "sent automatically", "done"], [o.approved, "approved by people", "done"], [o.needs, "need you", "needs"],
                  [o.waiting, "waiting", "waiting"], [o.failed, "failed", "problems"]] as const).map(([n, l, tab], i) => (
                  <span key={l} className="flex items-center gap-1.5">
                    {i > 0 && <span>·</span>}
                    <Link href={`/inbox#${tab}`} className={clsx("hover:text-brand-700", l === "failed" && n > 0 && "text-risk-700 font-medium", l === "need you" && n > 0 && "text-ink font-medium")}>
                      {n} {l}
                    </Link>
                  </span>
                ))}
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

      <div className="absolute bottom-0 left-0 right-0 pb-6 pt-10 bg-gradient-to-t from-canvas via-canvas to-transparent">
        <div className="max-w-[880px] mx-auto px-8">
          <form onSubmit={(e) => { e.preventDefault(); ask(q); }}
            className="rounded-2xl bg-white border border-line shadow-[0_6px_24px_rgba(16,40,28,.08)] flex items-center gap-2 pl-4 pr-2 py-2">
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ask about this week: what-ifs, where stock is, which orders wait for suppliers…"
              className="flex-1 min-w-0 outline-none text-[14.5px] py-1.5 placeholder:text-mute" />
            <div className="hidden lg:flex gap-1.5 text-[12px]">
              {SUGGEST.map((t) => (
                <button type="button" key={t} onClick={() => ask(t)} className="px-2.5 py-1 rounded-full bg-canvas text-mute whitespace-nowrap hover:text-ink">{t}</button>
              ))}
            </div>
            <button type="submit" aria-label="Send" disabled={!q.trim()} className="size-8 shrink-0 rounded-lg bg-brand-600 text-white grid place-items-center disabled:opacity-40"><ArrowUp className="size-4" /></button>
          </form>
        </div>
      </div>

      <UploadModal open={upload} onClose={() => setUpload(false)}
        onDone={(r) => { setNote(doneNote(r)); reload(); }} />
    </div>
  );
}
