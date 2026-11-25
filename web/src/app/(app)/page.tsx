"use client";

import clsx from "clsx";
import { ArrowUp, Check, ChevronDown, ChevronRight, ChevronUp, Loader2, Paperclip, User, Workflow } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import { ProposalCard, RichText, ToolSteps, ToolTableView } from "@/components/chat";
import { UploadModal } from "@/components/upload";
import { AgentAvatar, Button, Card, IconTile, KindIcon, Spinner } from "@/components/ui";
import { Why } from "@/components/why";
import { fetcher, money, post, type Card as CardT, type ChatReply, type Did, type Explain, type Me, type Pipeline } from "@/lib/api";

type Agent = {
  run: { id: number; snapshot: string; source: string; at: string } | null;
  summary?: { positions: number; critical: number; risk: number; pos: number; po_total: number; transfers: number; auto: number };
  did?: Did[];
  decide?: CardT[];
  noticed?: { icon: string; text: string; done?: string }[];
  pipeline?: Omit<Pipeline, "events">;
};
type Turn = { role: "user" | "assistant"; content: string; reply?: ChatReply; pending?: boolean };

const SUGGEST = ["What if Supplier C is 3 days late?", "Where is the most sales at risk?", "Can another store cover CA_3?", "What's waiting for me?"];
const SHORT: Record<string, string> = { intake: "Read the file", stock: "Projected stock", planner: "Planned orders", writer: "Wrote emails", policy: "Applied your rules" };

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

function ApprovalPath({ c }: { c: CardT }) {
  const steps = c.status === "pending_manager" ? ["You sign off", "I send it"]
    : c.needs_manager ? ["You approve", "Line manager signs off", "I send it"] : ["You approve", "I send it"];
  return (
    <div className="flex flex-wrap items-center gap-1.5 mt-3 text-[11.5px] text-mute">
      {steps.map((s, i) => (
        <span key={s} className="flex items-center gap-1.5">
          <span className={clsx("px-2 py-0.5 rounded-full", i === 0 ? "bg-ink text-white" : "border border-line")}>{i + 1} {s}</span>
          {i < steps.length - 1 && <ChevronRight className="size-3" />}
        </span>
      ))}
    </div>
  );
}

const KIND_TAG: Record<string, string> = {
  supplier_po: "Purchase order", transfer: "Store-to-store transfer", overstock_plan: "Overstock plan",
  supplier_answer: "Supplier question", store_arrival: "Store notice", store_update: "Store notice",
  escalation: "Note to manager", supplier_issue: "Note to manager",
};

function Decision({ c, onDone }: { c: CardT; onDone: () => void }) {
  const [why, setWhy] = useState<Explain | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const answer = c.kind === "supplier_answer";
  const label = c.status === "pending_manager" ? "Approve and send" : c.needs_manager ? "Approve, send to manager" : "Approve and send";

  async function toggleWhy() {
    if (!why) setWhy((await fetcher<{ explain: Explain }>(`/messages/${c.id}`)).explain);
    setOpen(!open);
  }
  async function approve() {
    setBusy(true);
    try {
      const r = await post<{ label: string }>(`/messages/${c.id}/approve`, {});
      setMsg(r.label);
      setTimeout(onDone, 900);
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="p-4">
      <div className="flex items-start gap-3">
        <IconTile name={c.kind} size={44} tone={c.kind === "transfer" ? "amber" : answer ? "blue" : "green"} />
        <div className="flex-1 min-w-0">
          <div className={clsx("text-[11px] font-semibold uppercase tracking-wide", c.kind === "transfer" ? "text-warn-700" : answer ? "text-info-700" : "text-brand-700")}>
            {KIND_TAG[c.kind] ?? c.kind}{c.status === "returned" ? " · returned to you" : ""}
          </div>
          <div className="flex items-baseline justify-between gap-3">
            <div className="font-semibold text-[15px]">{c.title}</div>
            <div className="font-semibold text-[15px] whitespace-nowrap">{c.value}</div>
          </div>
          <div className="text-[13.5px] text-mute mt-0.5 leading-relaxed">{c.why}</div>
          {!answer && <ApprovalPath c={c} />}
          {open && <div className="mt-3"><Why data={why ?? undefined} /></div>}
          {msg ? (
            <div className="mt-3 text-[13px] text-brand-700 flex items-center gap-1.5"><Check className="size-4" />{msg}</div>
          ) : (
            <div className="flex flex-wrap gap-2 mt-3">
              {answer ? <Link href={`/inbox#${c.id}`}><Button variant="primary">Write the answer</Button></Link>
                : <Button variant="primary" loading={busy} onClick={approve}>{label}</Button>}
              {["supplier_po", "transfer", "overstock_plan"].includes(c.kind) && (
                <Button onClick={toggleWhy}>{open ? "Hide the numbers" : "Show the numbers"}</Button>
              )}
              <Link href={`/inbox#${c.id}`}><Button variant="ghost">Open the email</Button></Link>
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}

function DidTable({ rows, auto }: { rows: Did[]; auto: number }) {
  const [open, setOpen] = useState(true);
  return (
    <Card className="overflow-hidden">
      <button onClick={() => setOpen(!open)} className="w-full px-4 py-3 border-b border-line flex items-center justify-between text-left">
        <span className="text-[14px] font-medium flex items-center gap-2">
          <span className="size-5 rounded-full bg-brand-100 text-brand-700 grid place-items-center"><Check className="size-3" /></span>
          Sent without asking you · {auto} messages <span className="text-mute font-normal">· your rules allow these</span>
        </span>
        <span className="text-[12px] text-mute flex items-center gap-1">{open ? <>Hide <ChevronUp className="size-3.5" /></> : <>Show <ChevronDown className="size-3.5" /></>}</span>
      </button>
      {open && (
        <table className="w-full text-[13px]">
          <thead className="text-mute text-left"><tr className="border-b border-line">
            <th className="px-4 py-2 font-medium">What</th><th className="font-medium">To</th><th className="font-medium text-right pr-4">Amount</th><th className="font-medium pr-4">Allowed by</th>
          </tr></thead>
          <tbody>
            {rows.map((d, i) => (
              <tr key={i} className="border-b border-line last:border-0">
                <td className="px-4 py-2.5"><span className="inline-flex items-center gap-2"><KindIcon name={d.icon} size={22} />{d.what}</span></td>
                <td className="text-mute">{d.to}</td>
                <td className="text-right pr-4 font-medium">{d.amount || "–"}</td>
                <td className="pr-4"><Link href="/rules" className="text-[11.5px] px-2 py-0.5 rounded-full bg-brand-50 text-brand-700 whitespace-nowrap hover:bg-brand-100">{d.rule}</Link></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

export default function AgentPage() {
  const { data, mutate, isLoading } = useSWR<Agent>("/agent", fetcher);
  const { data: me } = useSWR<Me>("/me", fetcher);
  const { mutate: refresh } = useSWRConfig();
  const [upload, setUpload] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [q, setQ] = useState("");
  const [note, setNote] = useState("");
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => { end.current?.scrollIntoView({ behavior: "smooth" }); }, [turns]);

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
  const s = data?.summary;
  const decide = data?.decide ?? [];
  const pipe = data?.pipeline;

  return (
    <div className="h-screen flex flex-col">
      <header className="h-14 shrink-0 border-b border-line bg-white/70 flex items-center justify-between px-8">
        <div className="text-[13px] text-mute truncate">
          {data?.run ? <>Run {data.run.id} · stock count of <span className="text-ink font-medium">{data.run.snapshot}</span> · {data.run.source}</> : "No stock count yet"}
        </div>
        {data?.run && <Link href="/runs" className="text-[13px] font-medium flex items-center gap-1.5 text-brand-700"><Workflow className="size-4" />See how it ran</Link>}
      </header>

      <div className="flex-1 overflow-y-auto no-scrollbar">
        <div className="max-w-[820px] mx-auto px-6 pt-7 pb-52 space-y-6">
          {isLoading && <Spinner />}
          {note && <div className="rounded-xl bg-brand-50 border border-brand-100 px-4 py-3 text-[13.5px] text-brand-700">{note}</div>}

          {data && !data.run && (
            <div className="flex gap-3.5">
              <AgentAvatar />
              <div className="text-[15px] leading-7">{greeting()}{name && `, ${name}`}. Upload this week&apos;s stock count and my agents will check every item and store, plan orders and transfers, send the routine emails your rules allow, and bring you the rest.
                <div className="mt-3"><Button variant="primary" onClick={() => setUpload(true)}><Paperclip className="size-4" />Upload stock count</Button></div>
              </div>
            </div>
          )}

          {data?.run && s && (
            <>
              <div className="flex gap-3.5">
                <AgentAvatar />
                <div className="flex-1">
                  <div className="text-[15px] leading-7">
                    {greeting()}{name && `, ${name}`}. I ran the plan on the stock count of {data.run.snapshot}.{" "}
                    {s.critical > 0 ? <><b className="font-semibold">{s.critical} item-store positions run out before any delivery can arrive</b> ({money(s.risk)} of sales at risk).</> : "Nothing runs out before the next delivery."}{" "}
                    {decide.length ? `${decide.length === 1 ? "One thing needs" : `${decide.length} things need`} you.` : "Nothing needs you."}
                  </div>
                  {pipe && (
                    <div className="flex flex-wrap items-center gap-1.5 mt-3 text-[12px]">
                      {pipe.nodes.map((n) => (
                        <Link key={n.key} href="/runs" className="flex items-center gap-1.5">
                          <span className={clsx("px-2 py-1 rounded-md border flex items-center gap-1", n.status === "warn" ? "bg-warn-50 border-warn-700/20 text-warn-700" : "bg-white border-line")}>
                            {n.status === "idle" ? <span className="size-3 rounded-full border border-line" /> : <Check className="size-3 text-brand-600" />}{SHORT[n.key] ?? n.name}
                          </span>
                          <ChevronRight className="size-3 text-mute" />
                        </Link>
                      ))}
                      <Link href="/inbox" className="px-2 py-1 rounded-md bg-warn-50 border border-warn-700/20 text-warn-700 flex items-center gap-1">
                        <User className="size-3" />Waiting for you · {decide.length}
                      </Link>
                    </div>
                  )}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-4">
                    {([[s.critical, "run out first", "bell", "red"], [money(s.risk), "sales at risk", "money", "red"],
                      [s.pos, `orders · ${money(s.po_total)}`, "truck", "green"], [s.transfers, "stores sending stock", "box-transfer", "green"]] as const).map(([v, l, ic, tone]) => (
                      <Card key={String(l)} className="px-3.5 py-3 flex items-center gap-3">
                        <IconTile name={ic} size={38} tone={tone} />
                        <div><div className="text-[21px] font-semibold leading-tight">{v}</div><div className="text-[12px] text-mute">{l}</div></div>
                      </Card>
                    ))}
                  </div>
                </div>
              </div>

              {!!data.did?.length && (
                <div className="flex gap-3.5"><div className="w-8 shrink-0" /><div className="flex-1"><DidTable rows={data.did} auto={s.auto} /></div></div>
              )}

              <div className="flex gap-3.5">
                <div className="w-8 shrink-0" />
                <div className="flex-1 space-y-3">
                  {decide.slice(0, 4).map((c) => <Decision key={c.id} c={c} onDone={reload} />)}
                  {decide.length > 4 && <Link href="/inbox" className="text-[13px] text-brand-700 font-medium">See the other {decide.length - 4} in Inbox →</Link>}
                </div>
              </div>

              {!!data.noticed?.length && (
                <div className="flex gap-3.5">
                  <AgentAvatar />
                  <div className="flex-1">
                    <div className="text-[15px] leading-7">A few things I noticed:</div>
                    <ul className="mt-2 space-y-2.5">
                      {data.noticed.map((n, i) => (
                        <li key={i} className="flex gap-2.5 text-[14px] leading-6">
                          <KindIcon name={n.icon} size={24} className="mt-0.5" />
                          <div>{n.text}{n.done && <div className="text-[13px] text-brand-700">{n.done}</div>}</div>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}
            </>
          )}

          {turns.map((t, i) => t.role === "user" ? (
            <div key={i} className="flex justify-end"><div className="max-w-[75%] rounded-2xl rounded-br-md bg-ink text-white text-[14.5px] px-4 py-2.5">{t.content}</div></div>
          ) : (
            <div key={i} className="flex gap-3.5">
              <AgentAvatar />
              <div className="flex-1 min-w-0 space-y-3">
                {t.pending ? <div className="text-[14px] text-mute flex items-center gap-2 py-1"><Loader2 className="size-4 animate-spin" />Working on it: calling my tools…</div> : (
                  <>
                    {t.reply && <ToolSteps steps={t.reply.steps} />}
                    <div className="text-[15px] leading-7"><RichText text={t.content} /></div>
                    {t.reply?.tables.map((tb, j) => <ToolTableView key={j} t={tb} />)}
                    {t.reply?.proposals.map((p, j) => <ProposalCard key={j} p={p} onDone={reload} />)}
                  </>
                )}
              </div>
            </div>
          ))}
          <div ref={end} />
        </div>
      </div>

      <div className="absolute bottom-0 left-0 right-0 pb-6 pt-10 bg-gradient-to-t from-canvas via-canvas to-transparent">
        <div className="max-w-[820px] mx-auto px-6">
          <form onSubmit={(e) => { e.preventDefault(); ask(q); }} className="rounded-2xl bg-white border border-line shadow-[0_6px_24px_rgba(16,40,28,.08)] p-3">
            <textarea value={q} onChange={(e) => setQ(e.target.value)} rows={1}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); ask(q); } }}
              placeholder="Ask or tell Replenish what to do: what-ifs, where stock is, draft a transfer, approve…"
              className="w-full resize-none outline-none text-[14.5px] px-1.5 py-1.5 placeholder:text-mute" />
            <div className="flex items-center justify-between mt-1.5 gap-2">
              <div className="flex gap-1.5 text-[12px] overflow-x-auto no-scrollbar">
                <button type="button" onClick={() => setUpload(true)} className="px-2.5 py-1 rounded-full border border-brand-200 bg-brand-50 text-brand-700 flex items-center gap-1 whitespace-nowrap"><Paperclip className="size-3.5" />Upload stock count</button>
                {SUGGEST.map((t) => (
                  <button type="button" key={t} onClick={() => ask(t)} className="px-2.5 py-1 rounded-full bg-canvas text-mute whitespace-nowrap hover:text-ink">{t}</button>
                ))}
              </div>
              <button type="submit" aria-label="Send" disabled={!q.trim()} className="size-8 shrink-0 rounded-lg bg-ink text-white grid place-items-center disabled:opacity-40"><ArrowUp className="size-4" /></button>
            </div>
          </form>
        </div>
      </div>

      <UploadModal open={upload} onClose={() => setUpload(false)}
        onDone={(r) => { setNote(`Run ${r.run} is done: ${r.auto} routine messages went out under your rules; ${r.needs_you} wait for a person.`); reload(); }} />
    </div>
  );
}
