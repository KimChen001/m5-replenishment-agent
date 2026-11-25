"use client";

import clsx from "clsx";
import { ArrowDownLeft, ArrowUpRight, Check, FileSpreadsheet, ListTree, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import { Button, Card, IconTile, KindIcon, Pill, STATUS_TONE, Spinner } from "@/components/ui";
import { AddSupplierMessage, Direction, INTENT_TONE, ReplyView, ThreadView, type InCard, type ThreadCard } from "@/components/inbox-views";
import { Why } from "@/components/why";
import { ago, agoText, fetcher, post, type Card as CardT, type Explain } from "@/lib/api";

type List = { items: CardT[]; counts: Record<string, number> };
type Mailbox = { mode: string; address: string | null; every_s: number; checked_at: string | null; error: string | null; read: number };
type Detail = CardT & {
  kind_label: string; to_name: string; to_addr: string; subject: string; opening: string; closing: string;
  table_html: string; attachment_name?: string; comment?: string; check_note?: string; llm_used: boolean;
  submitted_by?: string; approved_by?: string; sent_at?: string; explain: Explain; actions: string[]; needs_answer: boolean;
};
const TABS = [["needs", "Needs you"], ["waiting", "Waiting"], ["done", "Done"]] as const;

function MessageView({ id, onChanged }: { id: number; onChanged: () => void }) {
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

  return (
    <div className="max-w-[760px] mx-auto px-8 py-7">
      <div className="flex items-start justify-between gap-4">
        <IconTile name={d.kind} size={52} tone={d.kind === "transfer" ? "amber" : d.kind === "supplier_answer" ? "blue" : "green"} />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-1.5">
            <Pill tone={STATUS_TONE[d.status] ?? "gray"}>{d.status_label}</Pill>
            {d.submitted_by === "agent" && <Pill tone="green">Sent by the agent</Pill>}
            <span className="text-[12px] text-mute">{d.kind_label} · run {d.run_id}</span>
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
    </div>
  );
}

type OutCard = CardT & { counterpart: string };
type Box = "out" | "in" | "orders";
type Sel = { box: Box; id: number } | null;
const IN_TABS = [["needs", "Needs a person"], ["handled", "Handled"], ["all", "All"]] as const;
const BOXES: [Box, string, string][] = [["out", "To send", "Emails the agent drafted for suppliers, stores and managers"],
  ["in", "From suppliers", "Replies suppliers sent us and what the agent did"], ["orders", "By order", "Each purchase order's whole conversation"]];

export default function InboxPage() {
  const [box, setBox] = useState<Box>("out");
  const [tab, setTab] = useState<string>("needs");
  const [sel, setSel] = useState<Sel>(null);
  const [adding, setAdding] = useState(false);
  const { mutate: refresh } = useSWRConfig();
  const out = useSWR<{ items: OutCard[]; counts: Record<string, number> }>(box === "out" ? `/inbox?box=out&tab=${tab}` : null, fetcher);
  const inn = useSWR<{ items: InCard[]; counts: Record<string, number>; mail: string; mailbox?: Mailbox }>(
    box === "in" ? `/inbox?box=in&tab=${tab}` : "/inbox?box=in&tab=all", fetcher, { refreshInterval: 30000 });
  const [checking, setChecking] = useState(false);
  const [checkMsg, setCheckMsg] = useState("");
  const orders = useSWR<{ items: ThreadCard[] }>(box === "orders" ? "/threads" : null, fetcher);

  useEffect(() => {
    const h = window.location.hash.slice(1);
    if (h.startsWith("reply-")) { setBox("in"); setTab("all"); setSel({ box: "in", id: Number(h.slice(6)) }); }
    else if (h.startsWith("order-")) { setBox("orders"); setSel({ box: "orders", id: Number(h.slice(6)) }); }
    else if (Number(h)) setSel({ box: "out", id: Number(h) });
  }, []);
  useEffect(() => {
    if (sel) return;
    if (box === "out" && out.data?.items.length) setSel({ box, id: out.data.items[0].id });
    if (box === "in" && inn.data?.items.length && tab !== "all") setSel({ box, id: inn.data.items[0].id });
    if (box === "orders" && orders.data?.items.length) setSel({ box, id: orders.data.items[0].po_message_id });
  }, [box, tab, sel, out.data, inn.data, orders.data]);

  function go(b: Box, id: number | null, t?: string) {
    setBox(b);
    if (t) setTab(t);
    setSel(id == null ? null : { box: b, id });
    window.history.replaceState(null, "", id == null ? "/inbox" : `/inbox#${b === "out" ? "" : b === "in" ? "reply-" : "order-"}${id}`);
  }
  const changed = () => { out.mutate(); inn.mutate(); orders.mutate(); refresh("/me"); };
  const tabs = box === "out" ? TABS : box === "in" ? IN_TABS : [];
  const counts = box === "out" ? out.data?.counts : inn.data?.counts;
  const live = inn.data?.mail === "live";
  const mb = inn.data?.mailbox;
  async function checkNow() {
    setChecking(true);
    setCheckMsg("");
    try {
      const r = await post<{ new: number; reply_ids: number[] }>("/mailbox/check");
      setCheckMsg(r.new ? `${r.new} new supplier message${r.new > 1 ? "s" : ""}` : "No new supplier mail");
      changed();
      if (r.reply_ids.length) go("in", r.reply_ids[0], "all");
    } catch (e) {
      setCheckMsg((e as Error).message);
    } finally {
      setChecking(false);
    }
  }

  return (
    <div className="h-screen flex">
      <section className="w-[440px] shrink-0 border-r border-line bg-white flex flex-col">
        <div className="px-5 pt-5 pb-3 border-b border-line">
          <div className="text-[20px] font-semibold">Inbox</div>
          <div className="grid grid-cols-3 gap-1 mt-3 p-1 rounded-xl bg-canvas text-[12.5px] font-medium">
            {BOXES.map(([b, l, hint]) => (
              <button key={b} title={hint} onClick={() => go(b, null, b === "in" ? "needs" : "needs")}
                className={clsx("py-1.5 rounded-lg flex items-center justify-center gap-1.5", box === b ? "bg-white shadow-sm text-ink" : "text-mute hover:text-ink")}>
                {b === "out" ? <ArrowUpRight className="size-3.5 text-brand-600" /> : b === "in" ? <ArrowDownLeft className="size-3.5 text-info-700" /> : <ListTree className="size-3.5" />}
                {l}{b === "in" && !!inn.data?.counts?.needs && <span className="text-[10.5px] px-1.5 rounded-full bg-info-700 text-white">{inn.data.counts.needs}</span>}
              </button>
            ))}
          </div>
          <div className="text-[12px] text-mute mt-2">{BOXES.find((x) => x[0] === box)?.[2]}</div>
          {!!tabs.length && (
            <div className="flex gap-1 mt-3 text-[12.5px] font-medium">
              {tabs.map(([k, l]) => (
                <button key={k} onClick={() => go(box, null, k)}
                  className={clsx("px-2.5 py-1 rounded-lg", tab === k ? "bg-ink text-white" : "text-mute hover:bg-canvas")}>
                  {l} {counts?.[k] ?? ""}
                </button>
              ))}
            </div>
          )}
          {box === "in" && (
            <div className={clsx("mt-3 rounded-lg px-3 py-2 text-[12px]", mb?.error ? "bg-risk-50 text-risk-700" : "bg-info-50 text-info-700")}>
              <div className="flex items-start gap-2">
                <span className="flex-1">{live
                  ? <>I read <b className="font-semibold">{mb?.address}</b> every {Math.round((mb?.every_s ?? 60) / 60)} min
                    {mb?.checked_at ? ` · last checked ${agoText(mb.checked_at)}` : " · first check starting"}.
                    Only replies about our orders, or from addresses we wrote to, show up here.</>
                  : "Email is in test mode: replies can't arrive by email yet. Paste one in, or simulate one from Data → Suppliers."}</span>
                <span className="flex flex-col items-end gap-1 shrink-0">
                  {live && <button onClick={checkNow} disabled={checking} className="font-semibold whitespace-nowrap underline underline-offset-2 disabled:opacity-50">
                    {checking ? "Checking…" : "Check now"}</button>}
                  <button onClick={() => setAdding(true)} className="font-semibold whitespace-nowrap underline underline-offset-2">Add a message</button>
                </span>
              </div>
              {mb?.error && <div className="mt-1">Couldn&apos;t read the mailbox: {mb.error}</div>}
              {checkMsg && <div className="mt-1 text-ink/70">{checkMsg}</div>}
            </div>
          )}
        </div>
        <ul className="flex-1 overflow-y-auto no-scrollbar text-[13.5px]">
          {box === "out" && (!out.data ? <Spinner /> : !out.data.items.length ? <Empty /> : out.data.items.map((c) => (
            <li key={c.id}>
              <button onClick={() => go("out", c.id)} className={rowCls(sel?.box === "out" && sel.id === c.id)}>
                <div className="flex items-center gap-2">
                  <Direction dir="out" />
                  <span className="font-semibold flex-1 truncate">{c.title}</span>
                  <span className="text-[12px] text-mute">{ago(c.updated_at)}</span>
                </div>
                <div className="pl-8 text-[12px] text-mute mt-0.5">To {c.counterpart}</div>
                <div className="pl-8 text-mute mt-0.5 truncate">{c.why}</div>
                <div className="pl-8 mt-1.5 flex gap-1.5 items-center">
                  <Pill tone={STATUS_TONE[c.status] ?? "gray"}>{c.status_label}</Pill>
                  {c.by_agent && <Pill tone="green">sent by agent</Pill>}
                  {c.value && <span className="text-[12px] text-mute ml-auto">{c.value}</span>}
                </div>
              </button>
            </li>
          )))}
          {box === "in" && (!inn.data ? <Spinner /> : !inn.data.items.length ? <Empty text="No supplier messages yet." /> : inn.data.items.map((c) => (
            <li key={c.id}>
              <button onClick={() => go("in", c.id)} className={rowCls(sel?.box === "in" && sel.id === c.id)}>
                <div className="flex items-center gap-2">
                  <Direction dir="in" />
                  <span className="font-semibold flex-1 truncate">{c.supplier}</span>
                  <span className="text-[12px] text-mute">{ago(c.received_at)}</span>
                </div>
                <div className="pl-8 text-[12px] text-mute mt-0.5">About {c.po ?? "an unknown order"}</div>
                <div className="pl-8 mt-0.5 line-clamp-2">{c.summary}</div>
                <div className="pl-8 mt-1.5 flex gap-1.5 items-center">
                  <Pill tone={INTENT_TONE[c.intent] ?? "gray"}>{c.intent_label}</Pill>
                  <Pill tone={c.status === "handled" ? "green" : c.status === "unmatched" ? "red" : "amber"}>{c.status_label}</Pill>
                </div>
              </button>
            </li>
          )))}
          {box === "orders" && (!orders.data ? <Spinner /> : !orders.data.items.length ? <Empty /> : orders.data.items.map((o) => (
            <li key={o.po_message_id}>
              <button onClick={() => go("orders", o.po_message_id)} className={rowCls(sel?.box === "orders" && sel.id === o.po_message_id)}>
                <div className="flex items-center gap-2">
                  <KindIcon name="truck" size={22} />
                  <span className="font-semibold flex-1 truncate">{o.supplier}</span>
                  <span className="text-[12px] text-mute">{o.value}</span>
                </div>
                <div className="pl-8 text-[12px] text-mute mt-0.5">{o.po} · run {o.run_id} · {o.messages} messages{o.replies ? ` · ${o.replies} repl${o.replies > 1 ? "ies" : "y"}` : ""}</div>
                <div className="pl-8 mt-1.5 flex gap-1.5 items-center">
                  <Pill tone={STATUS_TONE[o.status] ?? "gray"}>{o.status_label}</Pill>
                  {o.supplier_status && <Pill tone={o.supplier_status === "awaiting reply" ? "gray" : "blue"}>supplier: {o.supplier_status}</Pill>}
                  {!!o.open && <Pill tone="amber">{o.open} need a person</Pill>}
                </div>
              </button>
            </li>
          )))}
        </ul>
      </section>
      <section className="flex-1 overflow-y-auto no-scrollbar">
        {!sel ? <div className="h-full grid place-items-center text-mute text-[14px]">Pick something on the left.</div>
          : sel.box === "out" ? <MessageView key={`m${sel.id}`} id={sel.id} onChanged={changed} />
          : sel.box === "in" ? <ReplyView key={`r${sel.id}`} id={sel.id} openMessage={(id) => go("out", id, "needs")} openThread={(id) => go("orders", id)} />
          : <ThreadView key={`t${sel.id}`} id={sel.id} openMessage={(id) => go("out", id, "needs")} openReply={(id) => go("in", id, "all")} />}
      </section>
      <AddSupplierMessage open={adding} live={live} onClose={() => setAdding(false)} onDone={(id) => { changed(); go("in", id, "all"); }} />
    </div>
  );
}

function rowCls(on: boolean) {
  return clsx("w-full text-left px-5 py-3.5 border-b border-line border-l-[3px]", on ? "bg-brand-50/60 border-l-brand-500" : "border-l-transparent hover:bg-canvas");
}

function Empty({ text = "Nothing here." }: { text?: string }) {
  return <div className="px-5 py-10 text-center text-mute">{text}</div>;
}
