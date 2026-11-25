"use client";

import clsx from "clsx";
import { ArrowUp, Check, ChevronDown, ChevronUp, Paperclip, Upload } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import { UploadModal } from "@/components/upload";
import { AgentAvatar, Button, Card, IconTile, KindIcon, Spinner } from "@/components/ui";
import { Why } from "@/components/why";
import { fetcher, money, post, type Card as CardT, type Explain, type Me } from "@/lib/api";

type Agent = {
  run: { id: number; snapshot: string; source: string; at: string } | null;
  summary?: { positions: number; critical: number; risk: number; pos: number; po_total: number; transfers: number; auto: number };
  did?: { icon: string; text: string; why?: string }[];
  decide?: CardT[];
  noticed?: { icon: string; text: string; done?: string }[];
};
type Chat = { q: string; a?: string; err?: boolean };

const SUGGEST = ["Why these orders?", "Which store is most at risk?", "Which items are overstocked?"];

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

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
      setTimeout(onDone, 700);
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="p-4 shadow-[0_1px_2px_rgba(16,40,28,.04)]">
      <div className="flex items-start gap-3">
        <IconTile name={c.kind} size={44} tone={c.kind === "transfer" ? "amber" : answer ? "blue" : "green"} />
        <div className="flex-1 min-w-0">
          <div className="flex items-baseline justify-between gap-3">
            <div className="font-semibold text-[15px]">{c.title}</div>
            <div className="font-semibold text-[15px] whitespace-nowrap">{c.value}</div>
          </div>
          <div className="text-[13.5px] text-mute mt-0.5 leading-relaxed">{c.why}</div>
          {open && <div className="mt-3"><Why data={why ?? undefined} /></div>}
          {msg ? (
            <div className="mt-3 text-[13px] text-brand-700 flex items-center gap-1.5"><Check className="size-4" />{msg}</div>
          ) : (
            <div className="flex flex-wrap gap-2 mt-3.5">
              {answer ? (
                <Link href={`/inbox#${c.id}`}><Button variant="primary">Write the answer</Button></Link>
              ) : (
                <Button variant="primary" loading={busy} onClick={approve}>{label}</Button>
              )}
              {["supplier_po", "transfer", "overstock_plan"].includes(c.kind) && (
                <Button onClick={toggleWhy}>{open ? "Hide the numbers" : "Why?"}</Button>
              )}
              <Link href={`/inbox#${c.id}`}><Button variant="ghost">Open the email</Button></Link>
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}

export default function AgentPage() {
  const { data, mutate, isLoading } = useSWR<Agent>("/agent", fetcher);
  const { data: me } = useSWR<Me>("/me", fetcher);
  const { mutate: refresh } = useSWRConfig();
  const [showDid, setShowDid] = useState(true);
  const [upload, setUpload] = useState(false);
  const [chat, setChat] = useState<Chat[]>([]);
  const [q, setQ] = useState("");
  const [note, setNote] = useState("");
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => { end.current?.scrollIntoView({ behavior: "smooth" }); }, [chat.length]);

  async function ask(text: string) {
    if (!text.trim()) return;
    setQ("");
    setChat((c) => [...c, { q: text }]);
    try {
      const r = await post<{ answer: string }>("/agent/ask", { question: text });
      setChat((c) => c.map((x, i) => (i === c.length - 1 ? { ...x, a: r.answer } : x)));
    } catch (e) {
      setChat((c) => c.map((x, i) => (i === c.length - 1 ? { ...x, a: (e as Error).message, err: true } : x)));
    }
  }
  const reload = () => { mutate(); refresh("/me"); };

  const name = me?.user.display_name.split(" (")[0].split(" ")[0] ?? "";
  const s = data?.summary;
  const decide = data?.decide ?? [];

  return (
    <div className="h-screen flex flex-col">
      <header className="h-14 shrink-0 border-b border-line bg-white/70 flex items-center justify-between px-8">
        <div className="text-[13px] text-mute truncate">
          {data?.run ? <>Stock count of <span className="text-ink font-medium">{data.run.snapshot}</span> · {data.run.source} · {s?.positions} item-store positions</> : "No stock count yet"}
        </div>
        <Button size="sm" onClick={() => setUpload(true)}><Upload className="size-4" />New stock file</Button>
      </header>

      <div className="flex-1 overflow-y-auto no-scrollbar">
        <div className="max-w-[780px] mx-auto px-6 pt-8 pb-48 space-y-7">
          {isLoading && <Spinner />}
          {note && <div className="rounded-xl bg-brand-50 border border-brand-100 px-4 py-3 text-[13.5px] text-brand-700">{note}</div>}

          {data && !data.run && (
            <div className="flex gap-3.5">
              <AgentAvatar />
              <div className="text-[15px] leading-7">{greeting()}{name && `, ${name}`}. Upload this week's stock count and I'll check every item and store, plan the orders and transfers, send the routine emails and bring you the rest.
                <div className="mt-3"><Button variant="primary" onClick={() => setUpload(true)}><Upload className="size-4" />Upload a stock file</Button></div>
              </div>
            </div>
          )}

          {data?.run && s && (
            <>
              <div className="flex gap-3.5">
                <AgentAvatar />
                <div className="flex-1">
                  <div className="text-[15px] leading-7">
                    {greeting()}{name && `, ${name}`}. I checked the stock count of {data.run.snapshot}.{" "}
                    {s.critical > 0 ? <><b className="font-semibold">{s.critical} item-store positions will run out before any delivery can arrive</b>, putting about {money(s.risk)} of sales at risk.</> : "Nothing runs out before the next delivery."}{" "}
                    Here is what I did.
                  </div>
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
                <div className="flex gap-3.5">
                  <div className="w-8 shrink-0" />
                  <Card className="flex-1">
                    <button onClick={() => setShowDid(!showDid)} className="w-full flex items-center justify-between px-4 py-3 border-b border-line">
                      <span className="flex items-center gap-2 text-[14px] font-medium">
                        <span className="size-5 rounded-full bg-brand-100 text-brand-700 grid place-items-center"><Check className="size-3" /></span>
                        Handled on my own · {s.auto} messages
                      </span>
                      <span className="text-[12px] text-mute flex items-center gap-1">{showDid ? <>Hide <ChevronUp className="size-3.5" /></> : <>Show <ChevronDown className="size-3.5" /></>}</span>
                    </button>
                    {showDid && (
                      <ul className="divide-y divide-line text-[13.5px]">
                        {data.did.map((d, i) => (
                          <li key={i} className="flex items-center gap-3 px-4 py-2.5">
                            <KindIcon name={d.icon} size={24} />
                            <span className="flex-1">{d.text}</span>
                            <span className="text-[11px] text-mute text-right max-w-[180px]">{d.why}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </Card>
                </div>
              )}

              <div className="flex gap-3.5">
                <div className="w-8 shrink-0" />
                <div className="flex-1 space-y-3">
                  <div className="text-[15px]">
                    {decide.length ? `${decide.length === 1 ? "One thing needs" : `${decide.length} things need`} you:` : "Nothing needs you right now."}
                  </div>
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

          {chat.map((c, i) => (
            <div key={i} className="space-y-5">
              <div className="flex justify-end"><div className="max-w-[75%] rounded-2xl rounded-br-md bg-ink text-white text-[14.5px] px-4 py-2.5">{c.q}</div></div>
              <div className="flex gap-3.5">
                <AgentAvatar />
                <div className={clsx("flex-1 text-[15px] leading-7 whitespace-pre-wrap", c.err && "text-risk-700")}>{c.a ?? <span className="text-mute">Looking at the plan…</span>}</div>
              </div>
            </div>
          ))}
          <div ref={end} />
        </div>
      </div>

      <div className="absolute bottom-0 left-0 right-0 pb-6 pt-10 bg-gradient-to-t from-canvas via-canvas to-transparent">
        <div className="max-w-[780px] mx-auto px-6">
          <form onSubmit={(e) => { e.preventDefault(); ask(q); }}
            className="rounded-2xl bg-white border border-line shadow-[0_6px_24px_rgba(16,40,28,.08)] p-3">
            <textarea value={q} onChange={(e) => setQ(e.target.value)} rows={1}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); ask(q); } }}
              placeholder="Ask Replenish anything about the plan…"
              className="w-full resize-none outline-none text-[14.5px] px-1.5 py-1.5 placeholder:text-mute" />
            <div className="flex items-center justify-between mt-1.5 gap-2">
              <div className="flex gap-1.5 text-[12px] overflow-x-auto no-scrollbar">
                <button type="button" onClick={() => setUpload(true)} className="px-2.5 py-1 rounded-full border border-line text-mute flex items-center gap-1 whitespace-nowrap hover:text-ink"><Paperclip className="size-3.5" />Stock file</button>
                {SUGGEST.map((t) => (
                  <button type="button" key={t} onClick={() => ask(t)} className="px-2.5 py-1 rounded-full bg-canvas text-mute whitespace-nowrap hover:text-ink">{t}</button>
                ))}
              </div>
              <button type="submit" aria-label="Send" className="size-8 shrink-0 rounded-lg bg-ink text-white grid place-items-center disabled:opacity-40" disabled={!q.trim()}>
                <ArrowUp className="size-4" />
              </button>
            </div>
          </form>
        </div>
      </div>

      <UploadModal open={upload} onClose={() => setUpload(false)}
        onDone={(r) => { setNote(`Run ${r.run} is done: I sent or approved ${r.auto} routine messages on my own; ${r.needs_you} wait for a person.`); reload(); }} />
    </div>
  );
}
