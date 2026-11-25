"use client";

import clsx from "clsx";
import { ArrowDownLeft, ArrowUpRight, Check, Quote } from "lucide-react";
import { useState } from "react";
import useSWR from "swr";
import { agoText, fetcher, post } from "@/lib/api";
import { BrandIcon } from "./brand-icon";
import { Button, Card, Modal, Pill, STATUS_TONE, Spinner } from "./ui";

export type InCard = {
  id: number; direction: "in"; received_at: string; source: string; from: string; supplier: string; po: string | null;
  po_message_id: number | null; intent: string; intent_label: string; summary: string; new_date?: string | null;
  status: "needs" | "handled" | "unmatched"; status_label: string; follow_ups: number; open: number;
};
export type ThreadCard = {
  po_message_id: number; po: string; run_id: number; supplier: string; value: string; units: number; status: string;
  status_label: string; supplier_status?: string | null; replies: number; messages: number; open: number; last: string;
};
type FollowUp = { id: number; title: string; why: string; status: string; status_label: string; counterpart: string; by_agent: boolean; value: string; kind: string };
type ReplyDetail = InCard & { subject: string; body: string; method: string; changes: { item_id: string; units: number }[]; follow: FollowUp[] };
type Ev = { at: string; direction: "in" | "out"; label: string; id?: number; reply_id?: number; title: string; why?: string; body?: string;
  to: string; status: string; status_label: string; by_agent?: boolean; intent_label?: string; value?: string };
type Thread = { po: string; supplier: string; value: string; delivery_by: string; supplier_status?: string; supplier_note?: string; status_label: string; events: Ev[] };

export const INTENT_TONE: Record<string, "amber" | "red" | "blue" | "green" | "gray"> = {
  delay: "amber", quantity_change: "amber", cannot_supply: "red", question: "blue", confirmed: "green", other: "gray", unmatched: "red",
};
const SOURCE: Record<string, string> = { imap: "by email", pasted: "pasted in", simulated: "simulated" };

export function Direction({ dir }: { dir: "in" | "out" }) {
  return dir === "in"
    ? <span className="size-6 rounded-full bg-info-50 text-info-700 grid place-items-center shrink-0" title="From a supplier"><ArrowDownLeft className="size-3.5" /></span>
    : <span className="size-6 rounded-full bg-brand-50 text-brand-700 grid place-items-center shrink-0" title="We send"><ArrowUpRight className="size-3.5" /></span>;
}

export function ReplyView({ id, openMessage, openThread }: { id: number; openMessage: (id: number) => void; openThread: (po: number) => void }) {
  const { data: d } = useSWR<ReplyDetail>(`/replies/${id}`, fetcher);
  if (!d) return <Spinner />;
  return (
    <div className="max-w-[760px] mx-auto px-8 py-7">
      <div className="flex items-center gap-2 mb-1.5">
        <Pill tone="blue"><ArrowDownLeft className="size-3" />From a supplier</Pill>
        <Pill tone={INTENT_TONE[d.intent] ?? "gray"}>{d.intent_label}</Pill>
        <span className="text-[12px] text-mute">{SOURCE[d.source] ?? d.source} · {agoText(d.received_at)}</span>
      </div>
      <div className="flex items-start gap-3">
        <div className="size-[52px] rounded-xl bg-info-50 grid place-items-center shrink-0"><BrandIcon name="chat" size={34} tone="blue" /></div>
        <div className="flex-1 min-w-0">
          <div className="text-[22px] font-semibold leading-tight">{d.supplier}</div>
          <div className="text-[13px] text-mute mt-0.5">{d.from} · about {d.po ?? "no order found"}</div>
        </div>
      </div>

      <div className="mt-5 text-[12px] font-semibold text-mute uppercase tracking-wide">What they wrote</div>
      <Card className="mt-2 px-5 py-4 text-[14px] leading-6 relative">
        <Quote className="size-4 text-line absolute right-4 top-4" />
        <div className="text-[12px] text-mute mb-1.5">{d.subject}</div>
        <div className="whitespace-pre-wrap">{d.body}</div>
      </Card>

      <div className="mt-5 text-[12px] font-semibold text-mute uppercase tracking-wide">What I read</div>
      <Card className="mt-2 px-5 py-4 text-[13.5px]">
        <div>{d.summary}</div>
        <div className="flex flex-wrap gap-2 mt-3 text-[12.5px]">
          <span className="px-2 py-1 rounded-md bg-canvas">Meaning: <b className="font-medium">{d.intent_label}</b></span>
          {d.new_date && <span className="px-2 py-1 rounded-md bg-canvas">New delivery date: <b className="font-medium">{d.new_date}</b></span>}
          {d.changes.map((c) => <span key={c.item_id} className="px-2 py-1 rounded-md bg-warn-50 text-warn-700">{c.item_id}: can ship {c.units}</span>)}
          <span className="px-2 py-1 rounded-md bg-canvas text-mute">Read by: {d.method === "llm" ? "LLM, checked by code" : d.method}</span>
        </div>
      </Card>

      <div className="mt-5 text-[12px] font-semibold text-mute uppercase tracking-wide">What I did about it</div>
      <Card className="mt-2 divide-y divide-line">
        {!d.follow.length && <div className="px-5 py-4 text-[13.5px] text-mute">Updated the order's status; nothing else was needed.</div>}
        {d.follow.map((f) => (
          <button key={f.id} onClick={() => openMessage(f.id)} className="w-full text-left px-5 py-3 flex items-center gap-3 hover:bg-canvas">
            <Direction dir="out" />
            <div className="flex-1 min-w-0">
              <div className="text-[13.5px] font-medium truncate">{f.title}</div>
              <div className="text-[12px] text-mute truncate">To {f.counterpart} · {f.why}</div>
            </div>
            <Pill tone={STATUS_TONE[f.status] ?? "gray"}>{f.status_label}</Pill>
          </button>
        ))}
      </Card>
      {d.po_message_id && (
        <Button className="mt-4" onClick={() => openThread(d.po_message_id!)}>Open the whole order: {d.po}</Button>
      )}
    </div>
  );
}

export function ThreadView({ id, openMessage, openReply }: { id: number; openMessage: (id: number) => void; openReply: (id: number) => void }) {
  const { data: t } = useSWR<Thread>(`/threads/${id}`, fetcher);
  if (!t) return <Spinner />;
  return (
    <div className="max-w-[780px] mx-auto px-8 py-7">
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="text-[12px] text-mute">Order thread</div>
          <div className="text-[22px] font-semibold leading-tight">{t.supplier} · {t.po}</div>
          <div className="text-[13px] text-mute mt-1">{t.value} · due {t.delivery_by} · {t.status_label}{t.supplier_status ? ` · supplier: ${t.supplier_status}` : ""}</div>
        </div>
      </div>
      <ol className="mt-6 relative">
        <span className="absolute left-[11px] top-2 bottom-2 w-px bg-line" />
        {t.events.map((e, i) => (
          <li key={i} className="relative pl-10 pb-4">
            <span className="absolute left-0 top-1"><Direction dir={e.direction} /></span>
            <button onClick={() => (e.direction === "in" ? e.reply_id && openReply(e.reply_id) : e.id && openMessage(e.id))}
              className={clsx("w-full text-left rounded-xl border px-4 py-3 hover:border-brand-200", e.direction === "in" ? "bg-info-50/50 border-info-700/15" : "bg-white border-line")}>
              <div className="flex items-center gap-2 text-[12px]">
                <span className={clsx("font-semibold uppercase tracking-wide", e.direction === "in" ? "text-info-700" : "text-brand-700")}>{e.label}</span>
                <span className="text-mute">{e.direction === "in" ? e.to : `to ${e.to}`}</span>
                <span className="ml-auto flex items-center gap-1.5">
                  {e.by_agent && <Pill tone="green">by agent</Pill>}
                  {e.direction === "in" && e.intent_label && <Pill tone="blue">{e.intent_label}</Pill>}
                  {e.direction === "out" && <Pill tone={STATUS_TONE[e.status] ?? "gray"}>{e.status_label}</Pill>}
                </span>
              </div>
              <div className="text-[14px] font-medium mt-1">{e.title}{e.value ? <span className="text-mute font-normal"> · {e.value}</span> : null}</div>
              {e.direction === "in" && e.body && <div className="text-[13px] text-ink/80 mt-1.5 italic line-clamp-3">“{e.body}”</div>}
              {e.direction === "out" && e.why && <div className="text-[12.5px] text-mute mt-0.5 line-clamp-2">{e.why}</div>}
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}

export function AddSupplierMessage({ open, onClose, onDone, live }: { open: boolean; onClose: () => void; onDone: (replyId: number) => void; live: boolean }) {
  const { data: orders } = useSWR<{ ref: string; to_name: string; sent_at: string }[]>(open ? "/orders/sent" : null, fetcher);
  const [po, setPo] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const refs = [...new Set((orders ?? []).map((o) => o.ref))];
  async function send() {
    setBusy(true);
    setMsg("");
    try {
      const r = await post<{ reply_id: number; intent: string; actions: number[]; auto?: unknown[] }>("/replies", { po: po || refs[0], text });
      setText("");
      onDone(r.reply_id);
      onClose();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open={open} onClose={onClose} title="Add a supplier message">
      <div className="text-[13px] text-mute leading-relaxed">
        {live ? "Replies to the agent's mailbox are read automatically every minute. Use this for messages that came another way, like a phone call or another inbox."
          : "Email is in test mode, so supplier replies can't arrive by email yet. Paste what the supplier said (by email, phone or chat) and I'll read it like a reply."}
      </div>
      <label className="block text-[13px] font-medium mt-4">Which order is it about?</label>
      <select value={po || refs[0] || ""} onChange={(e) => setPo(e.target.value)}
        className="mt-1.5 w-full rounded-lg border border-line px-3 py-2 text-[13.5px] bg-white">
        {refs.map((r) => <option key={r} value={r}>{r}</option>)}
      </select>
      <label className="block text-[13px] font-medium mt-3">What did the supplier say?</label>
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={5}
        placeholder="e.g. We can only ship 24 of the 48 FOODS_1_036; everything else arrives two days late, on 5 April."
        className="mt-1.5 w-full rounded-lg border border-line px-3 py-2 text-[13.5px] outline-none focus:border-brand-500" />
      {msg && <div className="text-[13px] text-risk-700 mt-2">{msg}</div>}
      <div className="flex gap-2 mt-4">
        <Button variant="primary" loading={busy} disabled={!text.trim() || !refs.length} onClick={send}><Check className="size-4" />Read it</Button>
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
      </div>
    </Modal>
  );
}
