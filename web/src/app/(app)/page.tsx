"use client";

import { ArrowUp, Check, Loader2, Upload } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import { ProposalCard, RichText, ToolSteps, ToolTableView } from "@/components/chat";
import { UploadModal } from "@/components/upload";
import { AgentAvatar, Button, Card, IconTile, Spinner } from "@/components/ui";
import { fetcher, money, post, type Card as CardT, type ChatReply, type Me } from "@/lib/api";

type Agent = {
  run: { id: number; snapshot: string; source: string; at: string } | null;
  summary?: { positions: number; critical: number; risk: number; pos: number; po_total: number; transfers: number; auto: number };
  decide?: (CardT & { reply_id?: number | null })[];
  done?: { n: number; text: string; extra: string }[];
  events?: { at: string; text: string; intent: string }[];
};
type Turn = { role: "user" | "assistant"; content: string; reply?: ChatReply; pending?: boolean };

const SUGGEST = ["What if Supplier C is 3 days late?", "Where is the most sales at risk?", "Can another store cover CA_3?"];

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

function NeedRow({ c, onDone }: { c: CardT & { reply_id?: number | null }; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const answer = c.kind === "supplier_answer";
  const href = c.reply_id ? `/inbox#reply-${c.reply_id}` : `/inbox#${c.id}`;
  async function approve() {
    setBusy(true);
    try {
      const r = await post<{ label: string }>(`/messages/${c.id}/approve`, {});
      setMsg(r.label);
      setTimeout(onDone, 1200);
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flex items-center gap-4 px-5 py-4">
      <IconTile name={c.kind} size={40} tone={answer ? "blue" : c.kind === "overstock_plan" ? "amber" : "green"} />
      <Link href={href} className="flex-1 min-w-0 group">
        <div className="text-[14.5px] font-medium group-hover:text-brand-700">{c.title}{c.value && <span className="text-mute font-normal"> · {c.value}</span>}</div>
        <div className="text-[12.5px] text-mute line-clamp-1">{msg || c.why}</div>
      </Link>
      {msg ? <Check className="size-5 text-brand-600" />
        : answer ? <Link href={href}><Button variant="primary">Answer</Button></Link>
        : c.kind === "overstock_plan" ? <Link href={href}><Button>Review</Button></Link>
        : <Button variant="primary" loading={busy} onClick={approve} title={c.needs_manager && c.status !== "pending_manager" ? "Goes to the line manager next" : undefined}>Approve</Button>}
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
  const end = useRef<HTMLDivElement>(null);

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
  const hello = me ? `${greeting()}${name ? `, ${name}` : ""}` : " ";   // only in the browser: the time of day isn't known at build time
  const s = data?.summary;
  const decide = data?.decide ?? [];
  const sent = (data?.done ?? []).filter((d) => !d.text.includes("wait")).reduce((a, d) => a + d.n, 0);
  const latest = data?.events?.find((e) => e.intent !== "confirmed") ?? data?.events?.[0];   // the one that changed something

  return (
    <div className="h-screen flex flex-col">
      <div className="flex-1 overflow-y-auto no-scrollbar">
        <div className="max-w-[880px] mx-auto px-8 pt-9 pb-44">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="text-[26px] font-semibold">{hello}</div>
              <div className="text-[13.5px] text-mute mt-1">
                {data?.run ? <>Stock count of {data.run.snapshot} · from {data.run.source}</> : "No stock count yet"}
              </div>
            </div>
            <Button variant="primary" className="shrink-0 whitespace-nowrap" onClick={() => setUpload(true)}><Upload className="size-4" />Upload this week&apos;s Excel</Button>
          </div>

          {isLoading && <Spinner />}
          {note && <div className="mt-5 rounded-xl bg-brand-50 border border-brand-100 px-4 py-3 text-[13.5px] text-brand-700">{note}</div>}

          {data && !data.run && (
            <div className="mt-7 flex gap-3.5">
              <AgentAvatar />
              <Card className="flex-1 px-5 py-4 text-[15px] leading-7">
                Upload this week&apos;s stock count. I&apos;ll check every item and store, plan orders and transfers,
                send the routine emails your settings allow, and bring you the rest.
              </Card>
            </div>
          )}

          {data?.run && s && (
            <>
              <div className="mt-7 flex gap-3.5">
                <AgentAvatar />
                <Card className="flex-1 rounded-tl-md px-5 py-4 text-[15px] leading-7">
                  I planned this week. <b className="font-semibold">{sent} email{sent === 1 ? "" : "s"} went out</b> under your settings
                  {decide.length ? <> and <b className="font-semibold">{decide.length === 1 ? "1 thing needs" : `${decide.length} things need`} you</b>.</> : " and nothing needs you."}
                  {latest && <> Latest from suppliers: {latest.text}</>}
                  <div className="flex flex-wrap gap-2 mt-3 text-[12.5px]">
                    {s.critical > 0 && <span className="px-2.5 py-1 rounded-full bg-risk-50 text-risk-700">{s.critical} item-store positions run short</span>}
                    <span className="px-2.5 py-1 rounded-full bg-canvas text-mute">{money(s.risk)} of sales at risk · {s.pos} orders worth {money(s.po_total)}</span>
                  </div>
                </Card>
              </div>

              <div className="mt-8 flex items-baseline justify-between">
                <div className="text-[16px] font-semibold">Needs you <span className="text-mute font-normal">· {decide.length}</span></div>
                <Link href="/inbox" className="text-[13px] text-brand-700 font-medium">Open in Inbox</Link>
              </div>
              {decide.length ? (
                <Card className="mt-3 divide-y divide-line">
                  {decide.slice(0, 6).map((c) => <NeedRow key={c.id} c={c} onDone={reload} />)}
                </Card>
              ) : <Card className="mt-3 px-5 py-6 text-[14px] text-mute">Nothing right now. I&apos;ll bring you the next thing that needs a person.</Card>}

              {!!data.done?.length && (
                <>
                  <div className="mt-8 text-[16px] font-semibold">Done on my own</div>
                  <Card className="mt-3 px-5 py-4 flex items-center gap-4 text-[13.5px]">
                    <IconTile name="box-check" size={36} />
                    <div className="flex-1 flex flex-wrap gap-x-5 gap-y-1">
                      {data.done.map((d) => (
                        <span key={d.text}><b className="font-semibold">{d.n}</b> {d.text}{d.extra && <span className="text-mute"> ({d.extra})</span>}</span>
                      ))}
                    </div>
                    <Link href="/inbox" className="text-[13px] text-brand-700 font-medium whitespace-nowrap">See all</Link>
                  </Card>
                </>
              )}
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
                      {t.reply?.proposals.map((p, j) => <ProposalCard key={j} p={p} onDone={reload} />)}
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
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ask me anything about this week…"
              className="flex-1 min-w-0 outline-none text-[14.5px] py-1.5 placeholder:text-mute" />
            <div className="hidden lg:flex gap-1.5 text-[12px]">
              {SUGGEST.slice(0, 2).map((t) => (
                <button type="button" key={t} onClick={() => ask(t)} className="px-2.5 py-1 rounded-full bg-canvas text-mute whitespace-nowrap hover:text-ink">{t}</button>
              ))}
            </div>
            <button type="submit" aria-label="Send" disabled={!q.trim()} className="size-8 shrink-0 rounded-lg bg-brand-600 text-white grid place-items-center disabled:opacity-40"><ArrowUp className="size-4" /></button>
          </form>
        </div>
      </div>

      <UploadModal open={upload} onClose={() => setUpload(false)}
        onDone={(r) => { setNote(`Done: ${r.auto} routine emails went out under your settings; ${r.needs_you} wait for you.`); reload(); }} />
    </div>
  );
}
