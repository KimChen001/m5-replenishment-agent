"use client";

import clsx from "clsx";
import { ArrowLeft, Check, ChevronDown, ChevronRight, FileSpreadsheet, Sparkles, Wand2 } from "lucide-react";
import { useEffect, useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import { FilesCard, type FileCard } from "@/components/files";
import { AddSupplierMessage, Direction, INTENT_TONE, ReplyView, ThreadView, type InCard } from "@/components/inbox-views";
import { Button, Card, IconTile, Pill, STATUS_TONE, Spinner } from "@/components/ui";
import { Why } from "@/components/why";
import { ago, agoText, fetcher, post, type Card as CardT, type Explain, type Me, approveMany } from "@/lib/api";

type Mailbox = { mode: string; address: string | null; every_s: number; checked_at: string | null; error: string | null; read: number };
type Gate = { why: string; who: string; next: string };
type Detail = CardT & {
  kind_label: string; to_name: string; to_addr: string; subject: string; opening: string; closing: string;
  table_html: string; attachment_name?: string; comment?: string; check_note?: string; llm_used: boolean;
  submitted_by?: string; approved_by?: string; sent_at?: string; explain: Explain; actions: string[]; needs_answer: boolean;
  po_message_id: number | null; files: FileCard[]; gate: Gate | null; audit: string;
};
type Ask = "approve" | "answer" | "fyi";
type Item = (CardT & { type: "message"; counterpart: string; at: string; ask: Ask; audit: string })
  | (InCard & { type: "reply"; at: string; open_for_me: number; ask: Ask });
type Sel = { kind: "message" | "reply" | "order"; id: number } | null;
const TABS = [["needs", "To do"], ["waiting", "Waiting on others"], ["done", "Done"], ["problems", "Problems"]] as const;
const ASK: Record<Ask, [string, "green" | "blue" | "gray"]> = { approve: ["Approve", "green"], answer: ["Answer", "blue"], fyi: ["FYI", "gray"] };
// To do, sorted into a few plain groups instead of one mixed list
const GROUPS: { key: string; title: string; note: string; bulk: boolean; match: (i: Item) => boolean }[] = [
  { key: "orders", title: "Orders to suppliers", note: "Orders over $1,000 also go to the line manager after you.", bulk: true,
    match: (i) => i.type === "message" && i.kind === "supplier_po" },
  { key: "moves", title: "Stock moves between stores", note: "One email per sending store; the line manager signs off after you.", bulk: true,
    match: (i) => i.type === "message" && i.kind === "transfer" },
  { key: "replies", title: "Replies from suppliers and stores", note: "What came back, with the agent's reading of it.", bulk: false,
    match: (i) => i.type === "reply" || i.kind === "supplier_answer" },
  { key: "other", title: "Other emails", note: "The overstock list, notes to the line manager, store updates.", bulk: false, match: () => true },
];
const KIND_PLURAL: Record<string, string> = { transfer: "transfers", store_arrival: "store notices", store_update: "store notices", doc_request: "document requests", supplier_reminder: "reminders" };

function MessageView({ id, similar, onChanged, openOrder }: { id: number; similar: { id: number; status: string }[]; onChanged: () => void; openOrder: (po: number) => void }) {
  const { data: me } = useSWR<Me>("/me", fetcher);
  const { data: d, mutate } = useSWR<Detail>(`/messages/${id}`, fetcher);
  const [edit, setEdit] = useState(false);
  const [draft, setDraft] = useState({ subject: "", opening: "", closing: "" });
  const [comment, setComment] = useState("");
  const [ask, setAsk] = useState<"reject" | "return" | "tell" | null>(null);
  const [busy, setBusy] = useState(false);
  const [sure, setSure] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [why, setWhy] = useState(false);

  useEffect(() => {
    if (d) {
      setDraft({ subject: d.subject, opening: d.opening, closing: d.closing });
      setEdit(d.needs_answer && d.actions.includes("edit"));
    }
  }, [d]);

  if (!d) return <Spinner />;

  async function act(path: string, body: object) {
    setBusy(true);
    setMsg(null);
    try {
      const r = await post<{ label?: string; status: string }>(`/messages/${id}/${path}`, { ...body, expect: d?.status });
      setMsg({ ok: true, text: r.label ?? (r.status === "rejected" ? "Rejected" : "Returned to the operator") });
      setAsk(null);
      mutate();
      onChanged();
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }
  async function tell() {
    setBusy(true);
    setMsg(null);
    try {
      const r = await post<{ ok: boolean; note: string }>(`/messages/${id}/redraft`, { instruction: comment, expect: d?.status });
      setMsg({ ok: r.ok, text: r.note });
      if (r.ok) { setComment(""); setAsk(null); setEdit(false); mutate(); }
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }
  async function approveAll() {
    if (!sure) { setSure(true); return; }
    setBusy(true);
    try {
      const r = await approveMany([{ id, status: d!.status }, ...similar]);
      setMsg({ ok: r.failed.length === 0, text: r.text });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      mutate();                 // refresh even when one of them failed half-way
      onChanged();
      setBusy(false);
      setSure(false);
    }
  }

  const approveLabel = d.status === "pending_manager" ? "Approve and send" : d.needs_manager ? "Approve, send to manager" : "Approve and send";
  const poRef = d.files.find((f) => f.kind === "attachment" && f.direction === "out")?.name.replace(/\.xlsx$/, "") ?? null;
  const open = !!d.actions.length && !msg?.ok;

  return (
    <div className="max-w-[760px] mx-auto px-8 py-7">
      <div className="flex items-start justify-between gap-4">
        <IconTile name={d.kind} size={52} tone={d.kind === "transfer" ? "amber" : d.kind === "supplier_answer" ? "blue" : "green"} />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-1.5">
            <Pill tone={STATUS_TONE[d.status] ?? "gray"}>{d.status_label}</Pill>
            <span className="text-[12px] text-mute">{d.kind_label}</span>
            {d.po_message_id && (
              <button onClick={() => openOrder(d.po_message_id!)} className="text-[12px] text-brand-700 font-medium ml-auto">Whole order</button>
            )}
          </div>
          <div className="text-[22px] font-semibold leading-tight">{d.title}</div>
          <div className="text-[13.5px] text-mute mt-1 leading-6">{d.why}</div>
        </div>
        <div className="text-[22px] font-semibold whitespace-nowrap">{d.value}</div>
      </div>

      {/* the decision, first: why it waits, what approving does, the buttons */}
      {open ? (
        <Card className="mt-5 px-5 py-4 border-2 border-brand-200">
          {d.gate ? (
            <div className="text-[13.5px] space-y-1">
              <div><span className="text-mute">Why it waits for you:</span> {d.gate.why}</div>
              <div><span className="text-mute">If you approve:</span> {d.gate.next}</div>
            </div>
          ) : <div className="text-[13.5px]">{d.audit || d.status_label}{d.comment ? `: ${d.comment}` : ""}</div>}
          {ask ? (
            <div className="mt-3 flex gap-2">
              <input autoFocus value={comment} onChange={(e) => setComment(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && comment.trim()) { if (ask === "tell") tell(); else act(ask, { comment }); } }}
                placeholder={ask === "tell" ? "e.g. Shorter, and mention the delivery is urgent" : ask === "return" ? "Note for the operator (they can reword it or reject it; quantities come from the plan)" : "Why are you rejecting it? (optional)"}
                className="flex-1 rounded-lg border border-line px-3 py-2 text-[13.5px] outline-none focus:border-brand-500" />
              <Button variant="dark" loading={busy} disabled={ask !== "reject" && !comment.trim()}
                onClick={() => (ask === "tell" ? tell() : act(ask, { comment }))}>{ask === "tell" ? "Rewrite" : ask === "return" ? "Return" : "Reject"}</Button>
              <Button variant="ghost" onClick={() => { setAsk(null); setComment(""); }}>Cancel</Button>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2 mt-3">
              {d.actions.includes("approve") && (
                <Button variant="primary" loading={busy && !sure} onClick={() => act("approve", edit ? draft : {})}>{approveLabel}</Button>
              )}
              {d.actions.includes("approve") && similar.length > 0 && d.status !== "pending_manager" && (
                <Button variant={sure ? "dark" : "secondary"} loading={busy && sure} onClick={approveAll}>
                  {sure ? `Confirm: approve ${similar.length + 1}` : `Approve all ${similar.length + 1} ${KIND_PLURAL[d.kind] ?? "like this"}`}
                </Button>
              )}
              {d.actions.includes("edit") && !edit && <Button onClick={() => setEdit(true)}>Edit</Button>}
              {d.actions.includes("edit") && !d.needs_answer && !!me?.llm && (
                <Button onClick={() => setAsk("tell")}><Wand2 className="size-4" />Tell the agent…</Button>
              )}
              {d.actions.includes("return") && <Button onClick={() => setAsk("return")}>Return with a comment</Button>}
              {d.actions.includes("reject") && <Button variant="ghost" className="ml-auto" onClick={() => setAsk("reject")}>Reject with a note</Button>}
            </div>
          )}
          {msg && <div className={clsx("mt-3 text-[13px] flex items-center gap-1.5", msg.ok ? "text-brand-700" : "text-risk-700")}>{msg.ok && <Check className="size-4" />}{msg.text}</div>}
        </Card>
      ) : (
        <div className={clsx("mt-5 rounded-xl px-4 py-3 text-[13.5px] flex items-center gap-2", msg?.ok ? "bg-brand-50 text-brand-700" : "bg-canvas text-ink/80")}>
          {msg?.ok && <Check className="size-4" />}{msg?.ok ? msg.text : d.audit || d.status_label}
        </div>
      )}

      {/* the draft itself */}
      <Card className="mt-4">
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
          {d.table_html && <div className="email-table overflow-x-auto" dangerouslySetInnerHTML={{ __html: d.table_html }} />}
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

      {/* the numbers behind it, one click away */}
      {!!d.explain.steps.length && (
        <div className="mt-4">
          <button onClick={() => setWhy(!why)} className="text-[13px] text-brand-700 font-medium flex items-center gap-1">
            {why ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}<Sparkles className="size-4" />Show the numbers behind this
          </button>
          {why && <div className="mt-2 rounded-2xl bg-brand-50 border border-brand-100 p-4"><Why data={d.explain} /></div>}
        </div>
      )}

      {!!d.files.length && <div className="mt-6"><FilesCard files={d.files} poId={d.po_message_id} poRef={poRef} /></div>}
    </div>
  );
}

export default function InboxPage() {
  const { data: meTop } = useSWR<Me>("/me", fetcher);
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
    else if (TABS.some(([k]) => k === h)) setTab(h);     // Home links straight to a list
  }, []);
  const grouped = tab === "needs" && list.data
    ? GROUPS.map((g) => ({ ...g, items: list.data!.items.filter((i) => GROUPS.find((x) => x.match(i))?.key === g.key) })).filter((g) => g.items.length)
    : null;
  const ordered = grouped ? grouped.flatMap((g) => g.items) : list.data?.items ?? [];
  const first = ordered[0];
  const current: Sel = sel ?? (first ? { kind: first.type, id: first.id } : null);   // nothing picked: show the top one
  const counts = list.data?.counts ?? {};
  const tabs = TABS.filter(([k]) => k !== "problems" || counts.problems || tab === "problems");
  const cur = list.data?.items.find((i) => i.type === "message" && current?.kind === "message" && i.id === current.id);
  const similar = tab === "needs" && cur && cur.type === "message" && KIND_PLURAL[cur.kind]
    ? list.data!.items.filter((i) => i.type === "message" && i.kind === cur.kind && i.id !== cur.id && i.run_id === cur.run_id)
      .map((i) => ({ id: i.id, status: i.status })) : [];

  function go(next: Sel, keepBack = false) {
    setBack(keepBack ? current : null);
    setSel(next);
    const h = !next ? "" : next.kind === "reply" ? `reply-${next.id}` : next.kind === "order" ? `order-${next.id}` : String(next.id);
    window.history.replaceState(null, "", h ? `/inbox#${h}` : "/inbox");
  }
  const changed = () => { list.mutate(); refresh("/me"); refresh("/agent"); refresh("/alerts"); };
  const [bulk, setBulk] = useState<{ key: string; sure: boolean; busy: boolean; msg: string } | null>(null);
  async function approveGroup(key: string, items: Item[]) {
    if (!bulk || bulk.key !== key || !bulk.sure) { setBulk({ key, sure: true, busy: false, msg: "" }); return; }
    setBulk({ key, sure: true, busy: true, msg: "" });
    try {
      const r = await approveMany(items.map((i) => ({ id: i.id, status: i.status })));
      setBulk({ key, sure: false, busy: false, msg: r.text });
      changed();
    } catch (e) {
      setBulk({ key, sure: false, busy: false, msg: (e as Error).message });
    }
  }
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

  const row = (i: Item) => {
        const on = current?.kind === i.type && current.id === i.id;
        const tag = tab === "needs" && i.ask !== "approve" ? ASK[i.ask] : null;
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
                    {tag && <Pill tone={tag[1]}>{tag[0]}</Pill>}
                    <Pill tone={INTENT_TONE[i.intent] ?? "gray"}>{i.intent_label}</Pill>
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
                  {tab === "needs" ? (
                    <div className="pl-8 mt-0.5 flex items-center gap-2">
                      {tag && <Pill tone={tag[1]}>{tag[0]}</Pill>}
                      <span className="text-mute truncate">{i.why}</span>
                    </div>
                  ) : (
                    <div className={clsx("pl-8 mt-0.5 truncate", i.status === "send_failed" ? "text-risk-700" : "text-mute")}>{i.audit || i.status_label}</div>
                  )}
                </>
              )}
            </button>
          </li>
        );
  };

  return (
    <div className="h-full flex">
      <section className={clsx("w-full lg:w-[clamp(300px,32vw,420px)] shrink-0 border-r border-line bg-white flex-col",
        sel ? "hidden lg:flex" : "flex")}>
        <div className="px-5 pt-6 pb-3 border-b border-line">
          <div className="flex items-center justify-between">
            <div className="text-[22px] font-semibold">Inbox</div>
            {meTop?.user.role !== "line_manager" && (
              <button onClick={() => setAdding(true)} className="text-[12.5px] text-brand-700 font-medium">Add a supplier message</button>
            )}
          </div>
          <div className="flex gap-1.5 mt-3 text-[13px] font-medium">
            {tabs.map(([k, l]) => (
              <button key={k} onClick={() => { setTab(k); go(null); }}
                className={clsx("px-3 py-1.5 rounded-lg", tab === k ? (k === "problems" ? "bg-risk-700 text-white" : "bg-ink text-white")
                  : k === "problems" ? "text-risk-700 hover:bg-risk-50" : "text-mute hover:bg-canvas")}>
                {l} {counts[k] ?? ""}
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
            <div className="px-5 py-12 text-center text-mute">{tab === "needs" ? "Nothing to do. The agent will bring you the next thing that needs a person." : "Nothing here."}</div>
          ) : grouped ? grouped.map((g) => (
            <li key={g.key}>
              <div className="px-5 pt-4 pb-2 bg-canvas/70 border-b border-line">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-[13.5px] flex-1">{g.title} <span className="text-mute font-normal">· {g.items.length}</span></span>
                  {g.bulk && g.items.length > 1 && g.items.every((i) => i.ask === "approve") && (
                    <Button size="sm" variant={bulk?.key === g.key && bulk.sure ? "dark" : "secondary"} loading={bulk?.key === g.key && bulk.busy}
                      onClick={() => approveGroup(g.key, g.items)}>
                      {bulk?.key === g.key && bulk.sure ? `Confirm: approve ${g.items.length}` : `Approve all ${g.items.length}`}
                    </Button>
                  )}
                </div>
                <div className="text-[12px] text-mute mt-0.5">{bulk?.key === g.key && bulk.msg ? bulk.msg : g.note}</div>
              </div>
              <ul>{g.items.map((i) => row(i))}</ul>
            </li>
          )) : list.data.items.map((i) => row(i))}
        </ul>
      </section>
      <section className={clsx("flex-1 min-w-0 overflow-y-auto", sel ? "block" : "hidden lg:block")}>
        {sel && (
          <button onClick={() => go(null)} className="lg:hidden mx-6 mt-4 text-[13px] text-brand-700 font-medium flex items-center gap-1">
            <ArrowLeft className="size-3.5" />All items
          </button>
        )}
        {back && (
          <button onClick={() => go(back)} className="mx-8 mt-5 text-[12.5px] text-mute hover:text-ink flex items-center gap-1"><ArrowLeft className="size-3.5" />Back</button>
        )}
        {!current ? <div className="h-full grid place-items-center text-mute text-[14px]">{list.data ? "Nothing to show." : ""}</div>
          : current.kind === "message" ? <MessageView key={`m${current.id}`} id={current.id} similar={similar} onChanged={changed} openOrder={(po) => go({ kind: "order", id: po }, true)} />
          : current.kind === "reply" ? <ReplyView key={`r${current.id}`} id={current.id} onChanged={changed}
              openMessage={(id) => go({ kind: "message", id }, true)} openThread={(po) => go({ kind: "order", id: po }, true)} />
          : <ThreadView key={`t${current.id}`} id={current.id} openMessage={(id) => go({ kind: "message", id }, true)} openReply={(id) => go({ kind: "reply", id }, true)} />}
      </section>
      <AddSupplierMessage open={adding} live={live} onClose={() => setAdding(false)} onDone={(id) => { changed(); setTab("needs"); go({ kind: "reply", id }); }} />
    </div>
  );
}
