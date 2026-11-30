"use client";

import clsx from "clsx";
import { ArrowDownLeft, ArrowUpRight, Check, ChevronRight, Paperclip, Quote } from "lucide-react";
import { useState } from "react";
import useSWR from "swr";
import { agoText, api, approveMany, fetcher, post } from "@/lib/api";
import { FilesCard, type FileCard } from "./files";
import { Button, Card, Modal, Pill, STATUS_TONE, Spinner } from "./ui";

export type InCard = {
  id: number; direction: "in"; received_at: string; source: string; from: string; supplier: string; po: string | null;
  po_message_id: number | null; intent: string; intent_label: string; summary: string; new_date?: string | null;
  status: "needs" | "handled" | "unmatched"; status_label: string; follow_ups: number; open: number;
};
type FollowUp = { id: number; kind: string; title: string; why: string; status: string; status_label: string; counterpart: string; by_agent: boolean; value: string;
  can_approve?: boolean; held?: boolean; hold_reason?: string | null; store?: string; units?: number; ordered_units?: number;
  new_date?: string; old_date?: string; lines?: { item_id: string; ordered: number; units: number }[] | null };
type ReplyDetail = InCard & {
  subject: string; body: string; method: string; changes: { item_id: string; units: number }[]; follow: FollowUp[];
  files: FileCard[]; po_value: string | null; po_supplier_status: string | null;
};
type Ev = { at: string; direction: "in" | "out"; label: string; id?: number; reply_id?: number; title: string; why?: string; body?: string;
  to: string; status: string; status_label: string; by_agent?: boolean; intent_label?: string; value?: string };
type Step = { id: number; agent: string; step: string; detail: string; status: string; at: string; actor?: string };
type Thread = { po: string; supplier: string; value: string; delivery_by: string; supplier_status?: string; supplier_note?: string;
  status_label: string; events: Ev[]; files: FileCard[]; run_id: number; steps: Step[] };
const AGENT_NAME: Record<string, string> = { intake: "Intake", stock: "Stock", planner: "Planner", writer: "Writer", policy: "Rules",
  reply: "Reply reader", chat: "Chat" };
type Msg = { id: number; opening: string; subject: string; closing: string; status: string; actions: string[] };

export const INTENT_TONE: Record<string, "amber" | "red" | "blue" | "green" | "gray"> = {
  delay: "amber", quantity_change: "amber", cannot_supply: "red", question: "blue", confirmed: "green", other: "gray", unmatched: "red", store_reply: "blue",
};
const SOURCE: Record<string, string> = { imap: "by email", pasted: "added by hand", simulated: "simulated" };
const OPEN = ["draft", "returned", "pending_manager"];

export function Direction({ dir }: { dir: "in" | "out" }) {
  return dir === "in"
    ? <span className="size-6 rounded-full bg-info-50 text-info-700 grid place-items-center shrink-0" title="From a supplier"><ArrowDownLeft className="size-3.5" /></span>
    : <span className="size-6 rounded-full bg-brand-50 text-brand-700 grid place-items-center shrink-0" title="We send"><ArrowUpRight className="size-3.5" /></span>;
}

function Step({ tone, children }: { tone: "green" | "blue" | "amber" | "gray"; children: React.ReactNode }) {
  const c = { green: "bg-brand-50 text-brand-700", blue: "bg-info-50 text-info-700", amber: "bg-warn-50 text-warn-700 font-medium", gray: "bg-canvas text-mute" }[tone];
  return <span className={clsx("px-2.5 py-1 rounded-lg", c)}>{children}</span>;
}

/** The supplier asked something: the person writes one line, it goes into the drafted reply, and it is sent. */
function AnswerBox({ id, supplier, onDone }: { id: number; supplier: string; onDone: () => void }) {
  const { data: m, mutate } = useSWR<Msg>(`/messages/${id}`, fetcher);
  const [text, setText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  if (!m) return null;
  if (!m.actions.includes("approve")) return null;
  // the part a person writes: the [ANSWER] placeholder, or (once returned) the paragraph after the greeting and thanks
  const paras = m.opening.split("\n\n");
  const placeholder = /\[ANSWER[^\]]*\]/.test(m.opening);
  const at = placeholder ? -1 : Math.max(paras.length - 1, 0);
  const value = text ?? (placeholder ? "" : paras[at] ?? "");
  async function send() {
    if (!m) return;
    setBusy(true);
    setMsg(null);
    try {
      const opening = placeholder ? m.opening.replace(/\[ANSWER[^\]]*\]/, value.trim())
        : paras.map((p, i) => (i === at ? value.trim() : p)).join("\n\n");
      const r = await post<{ label?: string }>(`/messages/${id}/approve`, { subject: m.subject, opening, closing: m.closing, expect: m.status });
      setMsg({ ok: true, text: r.label ?? "Sent" });
      mutate();
      onDone();
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }
  async function noReply() {
    setBusy(true);
    setMsg(null);
    try {
      await post(`/messages/${id}/reject`, { comment: "No reply needed", expect: m?.status });
      setMsg({ ok: true, text: "No reply sent" });
      mutate();
      onDone();
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card className="mt-4 px-5 py-4 border-2 border-brand-200">
      <div className="text-[14px] font-medium">Your answer to {supplier}</div>
      <div className="text-[12.5px] text-mute">I don&apos;t answer for the company. Your words go into a reply to them.</div>
      {msg?.ok ? (
        <div className="mt-3 text-[13.5px] text-brand-700 flex items-center gap-1.5"><Check className="size-4" />{msg.text}</div>
      ) : (
        <>
          <textarea value={value} onChange={(e) => setText(e.target.value)} rows={3}
            placeholder={/^(Store|Line manager|Merchandising)/.test(supplier) ? "e.g. Thanks. We'll check with the supplier and let you know."
              : "e.g. Yes, ship the 48 now and the rest on 5 April."}
            className="mt-2 w-full rounded-xl border border-line px-4 py-3 text-[14px] outline-none focus:border-brand-500" />
          {msg && <div className="text-[13px] text-risk-700 mt-1">{msg.text}</div>}
          <div className="flex items-center gap-2 mt-2">
            <Button variant="primary" loading={busy} disabled={!value.trim()} onClick={send}>Send</Button>
            <Button disabled={busy} onClick={noReply}>No reply needed</Button>
          </div>
        </>
      )}
    </Card>
  );
}

export function ReplyView({ id, openMessage, openThread, onChanged }: {
  id: number; openMessage: (id: number) => void; openThread: (po: number) => void; onChanged: () => void;
}) {
  const { data: d, mutate } = useSWR<ReplyDetail>(`/replies/${id}`, fetcher);
  const [busy, setBusy] = useState(false);
  const [sure, setSure] = useState(false);
  const [note, setNote] = useState("");
  const [sureSplit, setSureSplit] = useState(false);
  if (!d) return <Spinner />;
  const answer = d.follow.find((f) => f.kind === "supplier_answer" && ["draft", "returned"].includes(f.status));
  const sent = d.follow.filter((f) => f.status === "sent").length;
  const others = d.follow.filter((f) => f !== answer);
  // store updates the agent held back (it guessed the split, or the reply also asked something): one check, one approval
  const heldUpdates = others.filter((f) => f.held && !!f.hold_reason && f.kind === "store_update" && f.can_approve)
    .sort((a, b) => String(a.store).localeCompare(String(b.store)));
  const reasons = [...new Set(heldUpdates.map((f) => f.hold_reason).filter(Boolean))];
  const ready = others.filter((f) => f.can_approve && f.kind !== "supplier_answer" && !heldUpdates.includes(f));
  const anyHeld = others.some((f) => f.held && !heldUpdates.includes(f));
  async function approveSplit() {
    if (!sureSplit) { setSureSplit(true); return; }
    setBusy(true);
    setNote("");
    try {
      setNote((await approveMany(heldUpdates.map((f) => ({ id: f.id, status: f.status })))).text);
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setBusy(false);
      setSureSplit(false);
      mutate();
      onChanged();
    }
  }
  async function approveAll() {
    if (!sure) { setSure(true); return; }
    setBusy(true);
    setNote("");
    try {
      setNote((await approveMany(ready.map((f) => ({ id: f.id, status: f.status })))).text);
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setBusy(false);
      setSure(false);
      mutate();
      onChanged();
    }
  }
  return (
    <div className="max-w-[760px] mx-auto px-8 py-7">
      <div className="flex items-center gap-2 text-[12px]">
        <Pill tone="blue"><ArrowDownLeft className="size-3" />From {d.supplier}</Pill>
        <span className="text-mute">about {d.po ?? "no order found"} · {SOURCE[d.source] ?? d.source} · {agoText(d.received_at)}</span>
      </div>
      <div className="text-[22px] font-semibold leading-tight mt-2">{d.supplier} · {d.intent_label}</div>
      <div className="text-[14px] text-ink/80 mt-1.5 leading-6">{d.summary}</div>

      {d.po && (
        <div className="mt-4 flex items-center gap-2 text-[12.5px] flex-wrap">
          <Step tone="green">Order sent{d.po_value ? ` · ${d.po_value}` : ""}</Step><ChevronRight className="size-4 text-mute" />
          <Step tone="blue">{d.intent_label}</Step>
          {!!sent && <><ChevronRight className="size-4 text-mute" /><Step tone="green">{sent} follow-up{sent > 1 ? "s" : ""} sent</Step></>}
          {answer && <><ChevronRight className="size-4 text-mute" /><Step tone="amber">Your answer</Step></>}
          {!answer && d.status === "needs" && <><ChevronRight className="size-4 text-mute" /><Step tone="amber">Waiting for approval</Step></>}
          {d.po_message_id && <button onClick={() => openThread(d.po_message_id!)} className="ml-auto text-brand-700 font-medium">Whole order</button>}
        </div>
      )}

      <Card className="mt-5 px-5 py-4 text-[14px] leading-6 relative">
        <Quote className="size-4 text-line absolute right-4 top-4" />
        <div className="text-[12px] text-mute mb-1.5">What they wrote · {d.from}</div>
        <div className="whitespace-pre-wrap italic">{d.body || "(no text; see the attached file)"}</div>
        <div className="flex flex-wrap gap-2 mt-3 text-[12px]">
          {d.new_date && <span className="px-2 py-1 rounded-md bg-canvas">New delivery date: <b className="font-medium">{d.new_date}</b></span>}
          {d.changes.map((c) => <span key={c.item_id} className="px-2 py-1 rounded-md bg-warn-50 text-warn-700">{c.item_id}: can ship {c.units}</span>)}
          <span className="px-2 py-1 rounded-md bg-canvas text-mute">Read by {d.method === "llm" ? "the LLM, checked by code" : d.method === "-" ? "nobody: kept for a person to read" : d.method === "acknowledgement" ? "a rule: a short thank-you, nothing to answer" : d.method}</span>
        </div>
      </Card>

      {!!d.files.length && <div className="mt-4"><FilesCard files={d.files} poId={d.po_message_id} poRef={d.po} /></div>}

      {!!heldUpdates.length && (
        <Card className="mt-4 px-5 py-4 text-[13.5px]">
          <div className="font-medium">Check the {heldUpdates.length} store updates once, then send them together</div>
          {!!reasons.length && <div className="text-[12.5px] text-warn-700 mt-0.5 leading-5">{reasons.map((x) => x!.charAt(0).toUpperCase() + x!.slice(1)).join(" ")}</div>}
          <table className="w-full mt-3 text-[13px] tabular-nums">
            <thead className="text-mute text-left"><tr className="border-b border-line">
              <th className="font-normal py-1.5">Store</th><th className="font-normal text-right">Units now</th>
              <th className="font-normal text-right">Ordered</th><th className="font-normal pl-4">Delivery</th>
              <th className="font-normal">What changes</th>
            </tr></thead>
            <tbody className="divide-y divide-line">
              {heldUpdates.map((f) => (
                <tr key={f.id} onClick={() => openMessage(f.id)} className="cursor-pointer hover:bg-canvas">
                  <td className="py-1.5 font-medium">{f.store}</td>
                  <td className={clsx("text-right", f.units !== f.ordered_units && "text-warn-700 font-medium")}>{f.units}</td>
                  <td className="text-right text-mute">{f.ordered_units}</td>
                  <td className="pl-4">{f.new_date}{f.old_date && f.new_date !== f.old_date ? <span className="text-mute"> (was {f.old_date})</span> : ""}</td>
                  <td className="text-mute">{f.lines?.length ? f.lines.map((l) => `${l.item_id}: ${l.units} of ${l.ordered}`).join("; ") : "date only"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="flex items-center gap-3 mt-3">
            <Button variant={sureSplit ? "dark" : "primary"} loading={busy} onClick={approveSplit}>
              {sureSplit ? `Confirm: send ${heldUpdates.length} store updates` : `Looks right: approve all ${heldUpdates.length}`}
            </Button>
            <span className="text-[12.5px] text-mute">To change one store, click its row.</span>
          </div>
        </Card>
      )}

      <Card className="mt-4 px-5 py-4 text-[13.5px]">
        <div className="flex items-center gap-2 mb-2">
          <div className="text-[12px] text-mute flex-1">What I did</div>
          {note && <span className="text-[12.5px] text-mute">{note}</span>}
          {ready.length > 1 && !anyHeld && (
            <Button variant={sure ? "dark" : "primary"} loading={busy} onClick={approveAll}>
              {sure ? `Confirm: approve ${ready.length}` : `Approve all ${ready.length}`}
            </Button>
          )}
        </div>
        {!others.length && <div className="text-mute">{d.method === "acknowledgement"
          ? "They acknowledged our notice; nothing to answer."
          : d.intent === "store_reply"
          ? "Nothing changes on its own: their message waits for your answer."
          : <>Updated the order&apos;s status; nothing else was needed.</>}</div>}
        {others.map((f) => (
          <button key={f.id} onClick={() => openMessage(f.id)} className="w-full text-left py-1 hover:text-brand-700">
            <span className="flex items-center gap-2">
              {f.status === "sent" ? <Check className="size-4 text-brand-600 shrink-0" /> : <span className="size-4 rounded-full border-2 border-warn-700/50 shrink-0" />}
              <span className="flex-1 min-w-0 truncate">{f.title} <span className="text-mute">· {f.counterpart}</span></span>
              <Pill tone={STATUS_TONE[f.status] ?? "gray"}>{f.status_label}</Pill>
            </span>
            {f.held && f.why && !heldUpdates.includes(f) && <span className="block pl-6 text-[12.5px] text-warn-700 leading-5">{f.why}</span>}
          </button>
        ))}
      </Card>

      {answer && <AnswerBox id={answer.id} supplier={d.supplier} onDone={() => { mutate(); onChanged(); }} />}
    </div>
  );
}

function Steps({ steps }: { steps: Step[] }) {
  const [open, setOpen] = useState(false);
  if (!steps.length) return null;
  return (
    <div className="mt-2">
      <button onClick={() => setOpen(!open)} className="text-[13px] text-brand-700 font-medium flex items-center gap-1">
        <ChevronRight className={clsx("size-4 transition", open && "rotate-90")} />Show the agent&apos;s steps on this order ({steps.length})
      </button>
      {open && (
        <Card className="mt-2 px-5 py-3">
          <ol className="text-[12.5px] space-y-1.5">
            {steps.map((e) => (
              <li key={e.id} className="flex gap-3">
                <span className="text-mute w-[44px] shrink-0 font-mono">{e.at.slice(11, 16)}</span>
                <span className={clsx("shrink-0 w-[92px]", e.status === "warn" ? "text-warn-700" : e.status === "hold" ? "text-info-700" : "text-brand-700")}>{AGENT_NAME[e.agent] ?? e.agent}</span>
                <span className="flex-1 min-w-0 text-ink/80">{e.detail}{e.actor && e.actor !== "agent" ? <span className="text-mute"> · {e.actor}</span> : null}</span>
              </li>
            ))}
          </ol>
        </Card>
      )}
    </div>
  );
}

export function ThreadView({ id, openMessage, openReply }: { id: number; openMessage: (id: number) => void; openReply: (id: number) => void }) {
  const { data: t } = useSWR<Thread>(`/threads/${id}`, fetcher);
  if (!t) return <Spinner />;
  return (
    <div className="max-w-[780px] mx-auto px-8 py-7">
      <div className="text-[12px] text-mute">Whole order</div>
      <div className="text-[22px] font-semibold leading-tight">{t.supplier} · {t.po}</div>
      <div className="text-[13px] text-mute mt-1">{t.value} · due {t.delivery_by} · {t.status_label}{t.supplier_note && (!t.supplier_status || t.supplier_status === "awaiting reply") ? ` · ${t.supplier_note}` : t.supplier_status ? ` · supplier: ${t.supplier_status}` : ""}</div>
      {!!t.files.length && <div className="mt-5"><FilesCard files={t.files} poId={id} poRef={t.po} /></div>}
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
      <Steps steps={t.steps} />
    </div>
  );
}

export function AddSupplierMessage({ open, onClose, onDone, live }: { open: boolean; onClose: () => void; onDone: (replyId: number) => void; live: boolean }) {
  const { data: orders } = useSWR<{ ref: string; to_name: string; sent_at: string }[]>(open ? "/orders/sent" : null, fetcher);
  const [po, setPo] = useState("");
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const refs = [...new Set((orders ?? []).map((o) => o.ref))];
  async function send() {
    setBusy(true);
    setMsg("");
    try {
      const form = new FormData();
      form.append("po", po);
      form.append("text", text);
      if (file) form.append("file", file);
      const r = await api<{ reply_id: number }>("/replies", { method: "POST", body: form });
      setText("");
      setFile(null);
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
        {live ? "Replies to the agent's mailbox arrive on their own. Use this for messages that came another way, like a phone call or another inbox."
          : "Email is in test mode, so supplier replies can't arrive by email yet. Paste what the supplier said and attach their file if there is one."}
      </div>
      <label className="block text-[13px] font-medium mt-4">Which order is it about?</label>
      <select value={po} onChange={(e) => setPo(e.target.value)}
        className="mt-1.5 w-full rounded-lg border border-line px-3 py-2 text-[13.5px] bg-white">
        <option value="" disabled>Choose the order</option>
        {refs.map((r) => <option key={r} value={r}>{r}</option>)}
      </select>
      <label className="block text-[13px] font-medium mt-3">What did the supplier say?</label>
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={4}
        placeholder="e.g. We can only ship 24 of the 48 FOODS_1_036; everything else arrives two days late, on 5 April."
        className="mt-1.5 w-full rounded-lg border border-line px-3 py-2 text-[13.5px] outline-none focus:border-brand-500" />
      <label className="mt-3 flex items-center gap-2 text-[13px] cursor-pointer w-fit">
        <span className="px-3 py-1.5 rounded-lg border border-line flex items-center gap-1.5 hover:bg-canvas"><Paperclip className="size-3.5" />{file ? "Change file" : "Attach their file"}</span>
        <span className="text-mute truncate max-w-[260px]">{file ? file.name : "PDF, Excel, CSV or a photo; kept as the original"}</span>
        <input type="file" className="hidden" accept=".pdf,.xlsx,.xls,.csv,.txt,image/*" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      </label>
      {msg && <div className="text-[13px] text-risk-700 mt-2">{msg}</div>}
      {busy && <div className="text-[12.5px] text-mute mt-2">Reading it, checking it against the order and drafting the follow-ups. About 10 seconds.</div>}
      <div className="flex gap-2 mt-4">
        <Button variant="primary" loading={busy} disabled={(!text.trim() && !file) || !po} onClick={send}><Check className="size-4" />Read it</Button>
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
      </div>
    </Modal>
  );
}

