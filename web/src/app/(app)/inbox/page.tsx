"use client";

import clsx from "clsx";
import { ArrowLeft, Check, FileSpreadsheet, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import { FilesCard, type FileCard } from "@/components/files";
import { AddSupplierMessage, Direction, INTENT_TONE, ReplyView, ThreadView, type InCard } from "@/components/inbox-views";
import { Button, Card, IconTile, Pill, STATUS_TONE, Spinner } from "@/components/ui";
import { Why } from "@/components/why";
import { ago, agoText, fetcher, post, type Card as CardT, type Explain } from "@/lib/api";

type Mailbox = { mode: string; address: string | null; every_s: number; checked_at: string | null; error: string | null; read: number };
type Detail = CardT & {
  kind_label: string; to_name: string; to_addr: string; subject: string; opening: string; closing: string;
  table_html: string; attachment_name?: string; comment?: string; check_note?: string; llm_used: boolean;
  submitted_by?: string; approved_by?: string; sent_at?: string; explain: Explain; actions: string[]; needs_answer: boolean;
  po_message_id: number | null; files: FileCard[]; ref?: string;
};
type Item = (CardT & { type: "message"; counterpart: string; at: string }) | (InCard & { type: "reply"; at: string; open_for_me: number });
type Sel = { kind: "message" | "reply" | "order"; id: number } | null;
const TABS = [["needs", "Needs you"], ["waiting", "Waiting"], ["done", "Done"]] as const;

function MessageView({ id, onChanged, openOrder }: { id: number; onChanged: () => void; openOrder: (po: number) => void }) {
  const { data: d, mutate } = useSWR<Detail>(`/messages/${id}`, fetcher);
  const [edit, setEdit] = useState(false);
  const [draft, setDraft] = useState({ subject: "", opening: "", closing: "" });
  const [comment, setComment] = useState("");
  const [ask, setAsk] = useState<"reject" | "return" | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (d) {
      setDraft({ subject: d.subject, opening: d.opening, closing: d.closing });
      setEdit(d.needs_answer && d.actions.includes("edit"));
    }
    setMsg(null);
    setAsk(null);
  }, [d]);

  if (!d) return <Spinner />;

  async function act(path: string, body: object) {
    setBusy(true);
    setMsg(null);
    try {
      const r = await post<{ label?: string; status: string }>(`/messages/${id}/${path}`, body);
      setMsg({ ok: true, text: r.label ?? (r.status === "rejected" ? "Rejected" : "Returned to the operator") });
      mutate();
      onChanged();
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  const approveLabel = d.status === "pending_manager" ? "Approve and send" : d.needs_manager ? "Approve, send to manager" : "Approve and send";
  const poRef = d.files.find((f) => f.kind === "attachment" && f.direction === "out")?.name.replace(/\.xlsx$/, "") ?? null;

  return (
    <div className="max-w-[760px] mx-auto px-8 py-7">
      <div className="flex items-start justify-between gap-4">
        <IconTile name={d.kind} size={52} tone={d.kind === "transfer" ? "amber" : d.kind === "supplier_answer" ? "blue" : "green"} />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-1.5">
            <Pill tone={STATUS_TONE[d.status] ?? "gray"}>{d.status_label}</Pill>
            {d.submitted_by === "agent" && <Pill tone="green">Sent by the agent</Pill>}
            <span className="text-[12px] text-mute">{d.kind_label}</span>
            {d.po_message_id && d.po_message_id !== d.id && (
              <button onClick={() => openOrder(d.po_message_id!)} className="text-[12px] text-brand-700 font-medium ml-auto">Whole order</button>
            )}
          </div>
          <div className="text-[22px] font-semibold leading-tight">{d.title}</div>
        </div>
        <div className="text-[22px] font-semibold whitespace-nowrap">{d.value}</div>
      </div>

      <div className="mt-5 rounded-2xl bg-brand-50 border border-brand-100 p-4 text-[13.5px]">
        <div className="font-semibold text-brand-700 flex items-center gap-1.5 mb-1.5"><Sparkles className="size-4" />Why I drafted this</div>
        <div className="text-ink/80 leading-relaxed">{d.why}</div>
        {d.auto_reason && <div className="text-ink/70 mt-1">Rule: {d.auto_reason}.</div>}
        {d.comment && !d.why.includes(d.comment) && <div className="text-ink/70 mt-1">Note: {d.comment}</div>}
        {!!d.explain.steps.length && <div className="mt-3"><Why data={d.explain} /></div>}
      </div>

      <Card className="mt-5">
        <div className="px-5 py-3.5 border-b border-line text-[13px] space-y-1">
          <div><span className="text-mute w-16 inline-block">To</span>{d.to_name} &lt;{d.to_addr || "no address"}&gt;</div>
          <div className="flex items-center"><span className="text-mute w-16 inline-block shrink-0">Subject</span>
            {edit ? <input value={draft.subject} onChange={(e) => setDraft({ ...draft, subject: e.target.value })}
              className="flex-1 rounded-md border border-line px-2 py-1 outline-none focus:border-brand-500" /> : d.subject}
          </div>
        </div>
        <div className="px-5 py-4 text-[14px] leading-6">
          {edit ? (
            <textarea value={draft.opening} onChange={(e) => setDraft({ ...draft, opening: e.target.value })} rows={6}
              className="w-full rounded-md border border-line px-3 py-2 outline-none focus:border-brand-500" />
          ) : <div className="whitespace-pre-wrap">{d.opening}</div>}
          {d.table_html && <div className="email-table" dangerouslySetInnerHTML={{ __html: d.table_html }} />}
          {edit ? (
            <textarea value={draft.closing} onChange={(e) => setDraft({ ...draft, closing: e.target.value })} rows={3}
              className="w-full rounded-md border border-line px-3 py-2 mt-2 outline-none focus:border-brand-500" />
          ) : <div className="whitespace-pre-wrap mt-2">{d.closing}</div>}
          {d.attachment_name && (
            <div className="mt-3 inline-flex items-center gap-2 text-[12px] px-2.5 py-1.5 rounded-lg border border-line">
              <FileSpreadsheet className="size-3.5 text-brand-600" />{d.attachment_name}
            </div>
          )}
        </div>
        <div className="px-5 py-2.5 border-t border-line text-[11.5px] text-mute">
          {d.check_note ?? (d.llm_used ? "LLM wording" : "Template wording")}. Numbers come from the plan and are locked.
        </div>
      </Card>

      {msg && <div className={clsx("mt-4 text-[13.5px] flex items-center gap-1.5", msg.ok ? "text-brand-700" : "text-risk-700")}>{msg.ok && <Check className="size-4" />}{msg.text}</div>}

      {!!d.actions.length && !msg?.ok && (
        <div className="mt-5">
          {ask ? (
            <div className="flex gap-2">
              <input autoFocus value={comment} onChange={(e) => setComment(e.target.value)}
                placeholder={ask === "return" ? "What should the operator change?" : "Why are you rejecting it? (optional)"}
                className="flex-1 rounded-lg border border-line px-3 py-2 text-[13.5px] outline-none focus:border-brand-500" />
              <Button variant="dark" loading={busy} onClick={() => act(ask, { comment })}>{ask === "return" ? "Return" : "Reject"}</Button>
              <Button variant="ghost" onClick={() => setAsk(null)}>Cancel</Button>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              {d.actions.includes("approve") && (
                <Button variant="primary" loading={busy} onClick={() => act("approve", edit ? draft : {})}>{approveLabel}</Button>
              )}
              {d.actions.includes("edit") && !edit && <Button onClick={() => setEdit(true)}>Edit the wording</Button>}
              {d.actions.includes("return") && <Button onClick={() => setAsk("return")}>Return with a comment</Button>}
              {d.actions.includes("reject") && <Button variant="ghost" className="ml-auto" onClick={() => setAsk("reject")}>Reject</Button>}
            </div>
          )}
        </div>
      )}

      {!!d.files.length && <div className="mt-6"><FilesCard files={d.files} poId={d.po_message_id} poRef={poRef} /></div>}
    </div>
  );
}

export default function InboxPage() {
  const [tab, setTab] = useState<string>("needs");
  const [sel, setSel] = useState<Sel>(null);
  const [back, setBack] = useState<Sel>(null);
  const [adding, setAdding] = useState(false);
  const [checking, setChecking] = useState(false);
  const [checkMsg, setCheckMsg] = useState("");
  const { mutate: refresh } = useSWRConfig();
  const list = useSWR<{ items: Item[]; counts: Record<string, number>; mail: string; mailbox?: Mailbox }>(`/inbox/all?tab=${tab}`, fetcher, { refreshInterval: 30000 });

  useEffect(() => {
    const h = window.location.hash.slice(1);
    if (h.startsWith("reply-")) setSel({ kind: "reply", id: Number(h.slice(6)) });
    else if (h.startsWith("order-")) setSel({ kind: "order", id: Number(h.slice(6)) });
    else if (Number(h)) setSel({ kind: "message", id: Number(h) });
  }, []);
  const first = list.data?.items[0];
  const current: Sel = sel ?? (first ? { kind: first.type, id: first.id } : null);   // nothing picked: show the top one

  function go(next: Sel, keepBack = false) {
    setBack(keepBack ? current : null);
    setSel(next);
    const h = !next ? "" : next.kind === "reply" ? `reply-${next.id}` : next.kind === "order" ? `order-${next.id}` : String(next.id);
    window.history.replaceState(null, "", h ? `/inbox#${h}` : "/inbox");
  }
  const changed = () => { list.mutate(); refresh("/me"); refresh("/agent"); };
  const live = list.data?.mail === "live";
  const mb = list.data?.mailbox;

  async function checkNow() {
    setChecking(true);
    setCheckMsg("");
    try {
      const r = await post<{ new: number; reply_ids: number[] }>("/mailbox/check");
      setCheckMsg(r.new ? `${r.new} new supplier message${r.new > 1 ? "s" : ""}` : "No new supplier mail");
      changed();
      if (r.reply_ids.length) go({ kind: "reply", id: r.reply_ids[0] });
    } catch (e) {
      setCheckMsg((e as Error).message);
    } finally {
      setChecking(false);
    }
  }

  return (
    <div className="h-screen flex">
      <section className="w-[420px] shrink-0 border-r border-line bg-white flex flex-col">
        <div className="px-5 pt-6 pb-3 border-b border-line">
          <div className="flex items-center justify-between">
            <div className="text-[22px] font-semibold">Inbox</div>
            <button onClick={() => setAdding(true)} className="text-[12.5px] text-brand-700 font-medium">Add a supplier message</button>
          </div>
          <div className="flex gap-1.5 mt-3 text-[13px] font-medium">
            {TABS.map(([k, l]) => (
              <button key={k} onClick={() => { setTab(k); go(null); }}
                className={clsx("px-3 py-1.5 rounded-lg", tab === k ? "bg-ink text-white" : "text-mute hover:bg-canvas")}>
                {l} {list.data?.counts?.[k] ?? ""}
              </button>
            ))}
          </div>
          <div className={clsx("mt-3 text-[12px] flex items-center gap-2", mb?.error ? "text-risk-700" : "text-mute")}>
            <span className={clsx("size-1.5 rounded-full shrink-0", live ? (mb?.error ? "bg-risk-500" : "bg-brand-500") : "bg-mute/50")} />
            <span className="flex-1 truncate">{live
              ? (mb?.error ? `Couldn't read the mailbox: ${mb.error}` : `Reading ${mb?.address}${mb?.checked_at ? ` · checked ${agoText(mb.checked_at)}` : ""}`)
              : "Email test mode: supplier replies are added by hand"}</span>
            {live && <button onClick={checkNow} disabled={checking} className="font-medium text-brand-700 disabled:opacity-50">{checking ? "Checking…" : "Check now"}</button>}
          </div>
          {checkMsg && <div className="text-[12px] text-mute mt-1">{checkMsg}</div>}
        </div>
        <ul className="flex-1 overflow-y-auto no-scrollbar text-[13.5px]">
          {!list.data ? <Spinner /> : !list.data.items.length ? (
            <div className="px-5 py-12 text-center text-mute">{tab === "needs" ? "Nothing needs you. The agent will bring you the next thing." : "Nothing here."}</div>
          ) : list.data.items.map((i) => {
            const on = current?.kind === i.type && current.id === i.id;
            return (
              <li key={`${i.type}${i.id}`}>
                <button onClick={() => go({ kind: i.type, id: i.id })}
                  className={clsx("w-full text-left px-5 py-3.5 border-b border-line border-l-[3px]", on ? "bg-brand-50/60 border-l-brand-500" : "border-l-transparent hover:bg-canvas")}>
                  {i.type === "reply" ? (
                    <>
                      <div className="flex items-center gap-2">
                        <Direction dir="in" />
                        <span className="font-semibold flex-1 truncate">{i.supplier} replied</span>
                        <span className="text-[12px] text-mute">{ago(i.received_at)}</span>
                      </div>
                      <div className="pl-8 mt-0.5 line-clamp-2">{i.summary}</div>
                      <div className="pl-8 mt-1.5 flex gap-1.5 flex-wrap">
                        <Pill tone={INTENT_TONE[i.intent] ?? "gray"}>{i.intent_label}</Pill>
                        {i.open_for_me > 0 && <Pill tone="blue">needs you</Pill>}
                        {i.status === "unmatched" && <Pill tone="red">no order matched</Pill>}
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="flex items-center gap-2">
                        <Direction dir="out" />
                        <span className="font-semibold flex-1 truncate">{i.title}</span>
                        <span className="text-[12px] text-mute">{i.value || ago(i.at)}</span>
                      </div>
                      <div className="pl-8 text-mute mt-0.5 truncate">{i.why}</div>
                      {tab !== "needs" && (
                        <div className="pl-8 mt-1.5 flex gap-1.5">
                          <Pill tone={STATUS_TONE[i.status] ?? "gray"}>{i.status_label}</Pill>
                          {i.by_agent && <Pill tone="green">by agent</Pill>}
                        </div>
                      )}
                    </>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      </section>
      <section className="flex-1 overflow-y-auto no-scrollbar">
        {back && (
          <button onClick={() => go(back)} className="mx-8 mt-5 text-[12.5px] text-mute hover:text-ink flex items-center gap-1"><ArrowLeft className="size-3.5" />Back</button>
        )}
        {!current ? <div className="h-full grid place-items-center text-mute text-[14px]">{list.data ? "Nothing to show." : ""}</div>
          : current.kind === "message" ? <MessageView key={`m${current.id}`} id={current.id} onChanged={changed} openOrder={(po) => go({ kind: "order", id: po }, true)} />
          : current.kind === "reply" ? <ReplyView key={`r${current.id}`} id={current.id} onChanged={changed}
              openMessage={(id) => go({ kind: "message", id }, true)} openThread={(po) => go({ kind: "order", id: po }, true)} />
          : <ThreadView key={`t${current.id}`} id={current.id} openMessage={(id) => go({ kind: "message", id }, true)} openReply={(id) => go({ kind: "reply", id }, true)} />}
      </section>
      <AddSupplierMessage open={adding} live={live} onClose={() => setAdding(false)} onDone={(id) => { changed(); setTab("needs"); go({ kind: "reply", id }); }} />
    </div>
  );
}
