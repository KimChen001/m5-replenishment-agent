"use client";

import clsx from "clsx";
import { Flag, Plus, Snowflake } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import useSWR, { useSWRConfig } from "swr";
import { clicked, Finale, HolidayBand, sendGift, useHoliday } from "@/components/holiday";
import { AddSupplierMessage, FLAG_RE, MessageView, PROBLEM_INTENTS, ReplyView, ThreadView, when, type Frame, type InCard } from "@/components/inbox-views";
import { usePeople } from "@/components/shell";
import { Button, fmt, KIND, rich, Spinner, Tabs } from "@/components/ui";
import { ago, approveMany, fetcher, post, type Card as CardT, type Me } from "@/lib/api";

type Mailbox = { mode: string; address: string | null; every_s: number; checked_at: string | null; error: string | null; read: number };
type Ask = "approve" | "answer" | "fyi";
type Item = (CardT & { type: "message"; counterpart: string; at: string; ask: Ask; audit: string })
  | (InCard & { type: "reply"; at: string; open_for_me: number; ask: Ask });
type Sel = { kind: "message" | "reply" | "order"; id: number } | null;
type Tab = "needs" | "waiting" | "done" | "problems";
type Supplier = { name: string; order: { po: string; units: number; delivery: string } | null };

const TABS: [Tab, string][] = [["needs", "To do"], ["waiting", "Waiting on others"], ["done", "Done"], ["problems", "Problems"]];
// To do, sorted into a few plain groups; what every row in a group shares is said once, in its header
// each group keeps its colour and icon (KIND): violet orders, green store moves, grey for the rest
const GROUPS: { key: string; title: string; bulk: boolean; look: keyof typeof KIND; match: (i: Item) => boolean }[] = [
  { key: "orders", title: "Orders to suppliers", bulk: true, look: "order", match: (i) => i.type === "message" && i.kind === "supplier_po" },
  { key: "moves", title: "Stock moves between stores", bulk: true, look: "move", match: (i) => i.type === "message" && i.kind === "transfer" },
  { key: "replies", title: "Replies from suppliers and stores", bulk: false, look: "reply", match: (i) => i.type === "reply" || i.kind === "supplier_answer" },
  { key: "other", title: "Other emails", bulk: false, look: "other", match: () => true },
];
const lookOf = (i: Item) => KIND[(GROUPS.find((g) => g.match(i)) ?? GROUPS[3]).look];
const BULK_KINDS: Record<string, string> = { store_arrival: "store notices", store_update: "store notices", doc_request: "document requests", supplier_reminder: "reminders" };
/** An email the team's own check flagged (the forecasts disagree) is never approved in bulk: it has to be opened. */
const flagged = (i: Item) => i.type === "message" && FLAG_RE.test(i.why);
const WIDE = "(min-width: 1200px)";
const useWide = () => useSyncExternalStore(
  (f) => { const m = window.matchMedia(WIDE); m.addEventListener("change", f); return () => m.removeEventListener("change", f); },
  () => window.matchMedia(WIDE).matches, () => true);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// deep links: #id (an email), #reply-id, #order-id (the whole order), or #needs / #waiting / #done (a list)
const subHash = (f: () => void) => { window.addEventListener("hashchange", f); return () => window.removeEventListener("hashchange", f); };
function parseHash(raw: string): { sel: Sel; tab: Tab | null } {
  const h = decodeURIComponent(raw.slice(1));
  if (h.startsWith("reply-")) return { sel: { kind: "reply", id: Number(h.slice(6)) }, tab: null };
  if (h.startsWith("order-")) return { sel: { kind: "order", id: Number(h.slice(6)) }, tab: null };
  if (Number(h)) return { sel: { kind: "message", id: Number(h) }, tab: null };
  return { sel: null, tab: TABS.some(([k]) => k === h) ? (h as Tab) : null };     // Home links straight to a list
}

export default function InboxPage() {
  const { data: me } = useSWR<Me>("/me", fetcher);
  const people = usePeople();
  const [holiday, toggleHoliday] = useHoliday();
  const wide = useWide();
  // the hash is read through the store (empty on the server), so a deep link opens its email without a hydration mismatch
  const hash = useSyncExternalStore(subHash, () => window.location.hash, () => "");
  const linked = parseHash(hash);
  const [picked, setPicked] = useState<Sel | undefined>(undefined);
  const [tabSet, setTab] = useState<Tab | null>(null);
  const [sheetSet, setSheet] = useState<boolean | null>(null);
  const sel = picked !== undefined ? picked : linked.sel;
  const tab = tabSet ?? linked.tab ?? "needs";
  const sheet = sheetSet ?? !!linked.sel;
  const [back, setBack] = useState<Sel>(null);
  const [adding, setAdding] = useState(false);
  const [finale, setFinale] = useState(false);
  const [checking, setChecking] = useState(false);
  const [checkMsg, setCheckMsg] = useState("");
  const [bulk, setBulk] = useState<{ key: string; sure: boolean; busy: boolean; msg: string } | null>(null);
  const { mutate: refresh } = useSWRConfig();
  const list = useSWR<{ items: Item[]; counts: Record<string, number>; mail: string; mailbox?: Mailbox }>(`/inbox/all?tab=${tab}`, fetcher, { refreshInterval: 30000 });
  const { data: sup } = useSWR<{ suppliers: Supplier[] }>("/data/suppliers", fetcher);
  const scroller = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const role = me?.user.role;
  const isMgr = role === "line_manager";
  const items = list.data?.items ?? [];
  const grouped = tab === "needs" && list.data
    ? GROUPS.map((g) => ({ ...g, items: items.filter((i) => GROUPS.find((x) => x.match(i))?.key === g.key) })).filter((g) => g.items.length)
    : null;
  const ordered = grouped ? grouped.flatMap((g) => g.items) : items;
  const first = ordered[0];
  const current: Sel = sel ?? (first ? { kind: first.type, id: first.id } : null);   // nothing picked: show the top one
  const counts = list.data?.counts ?? {};
  const pos = current ? ordered.findIndex((i) => i.type === current.kind && i.id === current.id) + 1 : 0;

  function go(next: Sel, keepBack = false) {
    setBack(keepBack ? current : null);
    setPicked(next);
    if (tabSet === null) setTab(tab);      // the list stays put when the hash moves on to an email
    if (next && !window.matchMedia(WIDE).matches) setSheet(true);
    const h = !next ? "" : next.kind === "reply" ? `reply-${next.id}` : next.kind === "order" ? `order-${next.id}` : String(next.id);
    window.history.replaceState(null, "", h ? `/inbox#${h}` : "/inbox");
  }
  function nav(dir: number) {
    const i = pos - 1 + dir;
    const nx = ordered[i];
    if (pos > 0 && nx) {
      go({ kind: nx.type, id: nx.id });
      requestAnimationFrame(() => document.querySelector(`[data-row="${nx.type}${nx.id}"]`)?.scrollIntoView({ block: "nearest" }));
    }
  }
  const acted = useRef(false);     // something was approved or answered here (the finale follows the last one)
  const changed = () => {
    acted.current = true;
    list.mutate(); refresh("/me"); refresh("/agent"); refresh("/alerts");
    refresh((k) => typeof k === "string" && (k.startsWith("/messages/") || k.startsWith("/replies/") || k.startsWith("/threads/")));
  };

  // the finale: from the link /inbox#finale, or when the last email that needs you is approved here (holiday scene on)
  const needsBefore = useRef<number | null>(null);
  const needsNow = list.data?.counts?.needs;
  useEffect(() => {
    if (needsNow === undefined) return;
    if (acted.current && holiday && (needsBefore.current ?? 0) > 0 && needsNow === 0) setFinale(true);
    needsBefore.current = needsNow;
  }, [needsNow, holiday]);
  const endFinale = () => {
    if (window.location.hash === "#finale") window.history.replaceState(null, "", "/inbox");
    setFinale(false);
  };

  // a link to another email (#id, #reply-id, #order-id) or list opens it: the hash leads again
  useEffect(() => {
    const h = () => { setPicked(undefined); setBack(null); setSheet(null); if (parseHash(window.location.hash).tab) setTab(null); };
    window.addEventListener("hashchange", h);
    return () => window.removeEventListener("hashchange", h);
  }, []);
  // a deep link scrolls its row into view once the list is there
  const scrolledTo = useRef(false);
  useEffect(() => {
    if (scrolledTo.current || !list.data) return;
    scrolledTo.current = true;
    if (sel) requestAnimationFrame(() => document.querySelector(`[data-row="${sel.kind}${sel.id}"]`)?.scrollIntoView({ block: "center" }));
  }, [list.data, sel]);
  // j / k or the arrow keys move through the list; Escape closes the sheet
  const navRef = useRef(nav);
  useEffect(() => { navRef.current = nav; });
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.closest?.("input, textarea, select, [role=dialog]") || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "j" || e.key === "ArrowDown") { e.preventDefault(); navRef.current(1); }
      if (e.key === "k" || e.key === "ArrowUp") { e.preventDefault(); navRef.current(-1); }
      if (e.key === "Escape") setSheet(false);
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);
  // the reader is sticky; its height follows the window so the decision bar is always on screen
  useEffect(() => {
    const sc = scroller.current;
    if (!sc) return;
    const fit = () => {
      const el = panel.current;
      if (!el) return;
      if (!window.matchMedia(WIDE).matches) { el.style.removeProperty("--panel-h"); return; }
      const top = Math.max(16, el.getBoundingClientRect().top - sc.getBoundingClientRect().top);
      el.style.setProperty("--panel-h", `${Math.max(360, sc.clientHeight - top - 16)}px`);
    };
    fit();
    sc.addEventListener("scroll", fit, { passive: true });
    window.addEventListener("resize", fit);
    return () => { sc.removeEventListener("scroll", fit); window.removeEventListener("resize", fit); };
  });

  async function approveGroup(key: string, rows: Item[]) {
    if (!bulk || bulk.key !== key || !bulk.sure) {
      setBulk({ key, sure: true, busy: false, msg: "" });
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setBulk((b) => (b && b.key === key && b.sure && !b.busy ? null : b)), 5000);
      return;
    }
    if (timer.current) clearTimeout(timer.current);
    const from = clicked();     // the holiday scene's presents fly from the button into the sack
    setBulk({ key, sure: true, busy: true, msg: "" });
    try {
      const r = await approveMany(rows.map((i) => ({ id: i.id, status: i.status })));
      sendGift(from, rows.length);
      setBulk({ key, sure: false, busy: false, msg: r.text });
    } catch (e) {
      setBulk({ key, sure: false, busy: false, msg: (e as Error).message });
    } finally {
      changed();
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

  // delivery dates for the order rows (the list carries the title and amount only)
  const delivery = (i: Item) => {
    if (i.type !== "message" || i.kind !== "supplier_po") return null;
    const s = sup?.suppliers.find((x) => i.title.endsWith(` from ${x.name}`) && x.order);
    return s?.order && i.title.startsWith(`Order ${s.order.units} units`) ? s.order.delivery : null;
  };

  // what every row in a group shares, said once
  function note(key: string, rows: Item[]) {
    const limits = rows.map((i) => (i.type === "message" ? i.why.match(/Over the (\$[\d,]+) limit/)?.[1] : undefined));
    const lim = limits.find(Boolean);
    if (key === "orders") {
      if (isMgr) return `${cap(people.operator)} approved ${rows.length === 1 ? "it" : "these"}; ${rows.length === 1 ? "it goes" : "they go"} to the supplier when you approve.`;
      if (lim && limits.every(Boolean)) return rows.length === 1 ? `Over ${lim}: you approve, then ${cap(people.manager)}.` : `All ${rows.length} are over ${lim}: you approve, then ${cap(people.manager)}.`;
      return lim ? `Orders over ${lim}: you approve, then ${cap(people.manager)}.` : "You approve; the order goes to the supplier.";
    }
    if (key === "moves") {
      return isMgr ? `${cap(people.operator)} approved ${rows.length === 1 ? "it" : "these"}; one email per sending store.`
        : `Store moves always need you, then ${cap(people.manager)}. One email per sending store.`;
    }
    if (key === "replies") return "What came back, with the agent's reading of it.";
    return "";
  }

  // each row says only what differs from the others in its group
  function second(i: Item): ReactNode {
    if (i.type === "reply") {
      const problem = PROBLEM_INTENTS.has(i.intent);
      return (
        <>
          <span className={problem ? "text-warn-ink font-medium" : "text-ink-2"}>{i.intent_label}</span>
          <span className="mx-2 text-ink-4" aria-hidden="true">·</span>{i.summary}
        </>
      );
    }
    if (tab !== "needs") {
      return <span className={i.status === "send_failed" ? "text-risk-ink" : undefined}>{when(i.audit || i.status_label || "")}</span>;
    }
    if (i.kind === "supplier_po") {
      const dis = i.why.match(/Forecasts disagree on ([^:]+):/);
      // "Brings 3 item-store positions back to 42 days of stock" (older plans said "... back to 6 weeks of supply")
      const b = i.why.match(/Brings (\d+) item-store positions? back to (\d+(?:\.\d+)?) (days|weeks)/);
      const days = b ? (b[3] === "weeks" ? Number(b[2]) * 7 : Number(b[2])) : null;
      const by = delivery(i);
      const lead = dis ? <span className="text-warn-ink font-medium"><Flag className="inline size-3 mr-1 align-[-1px] text-warn" strokeWidth={2} />Forecasts disagree on {dis[1]}</span>
        : b ? `${b[1]} ${b[1] === "1" ? "position" : "positions"} back to ${days} days of stock` : null;
      return (
        <>
          {lead}
          {by && <>{lead && <span className="mx-2 text-ink-4" aria-hidden="true">·</span>}delivery by {fmt.day(by)}</>}
        </>
      );
    }
    if (i.kind === "transfer") {
      const c = i.why.match(/buying the same units would cost (\$[\d,]+)/);
      return c ? <>vs <b className="font-medium text-ink-2">{c[1]}</b> to buy the same units</> : i.why;
    }
    return i.why;
  }

  const row = (i: Item) => {
    const on = current?.kind === i.type && current.id === i.id && (wide || sheet);
    const title = i.type === "reply" ? `${i.supplier} replied` : i.title;
    const right = i.type === "reply" ? ago(i.received_at) : i.value || ago(i.at);
    const K = lookOf(i);
    return (
      <li key={`${i.type}${i.id}`}>
        <button onClick={() => go({ kind: i.type, id: i.id })} data-row={`${i.type}${i.id}`} aria-current={on || undefined}
          className={clsx("relative w-full grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 p-3 pl-4 max-md:pr-1 border-b border-line text-left transition-colors",
            on ? "bg-selected before:absolute before:left-0 before:-top-px before:bottom-0 before:w-0.5 before:bg-ink" : "hover:bg-subtle")}>
          {!on && <span aria-hidden="true" className={clsx("absolute left-1 top-3 bottom-3 w-[3px] rounded-full", K.bar)} />}
          <span className="min-w-0 truncate max-md:whitespace-normal text-14 font-medium">
            {!grouped && <K.icon aria-hidden="true" className={clsx("inline size-3.5 mr-1.5 align-[-2px] rounded-[3px]", K.tile.split(" ").find((c) => c.startsWith("text-")))} strokeWidth={2} />}
            {rich(title, { code: true })}</span>
          <span className={clsx("text-right whitespace-nowrap", i.type === "reply" ? "text-12 text-ink-3" : "text-14 font-medium")}>{right}</span>
          <span className="col-span-2 mt-1 text-12 text-ink-3 truncate max-md:whitespace-normal">{second(i)}</span>
        </button>
      </li>
    );
  };

  const groupHead = (g: { key: string; title: string; bulk: boolean; look: keyof typeof KIND; items: Item[] }, i: number) => {
    const fl = g.items.filter(flagged).length;
    let ok = g.items.filter((x) => x.ask === "approve" && !flagged(x));
    let what = "";
    if (!g.bulk) {
      // other emails: routine ones of one kind from one run (store notices, reminders) can still go in one click
      const sets = new Map<string, Item[]>();
      ok.forEach((x) => { if (x.type === "message" && BULK_KINDS[x.kind]) { const k = `${BULK_KINDS[x.kind]}|${x.run_id}`; sets.set(k, [...(sets.get(k) ?? []), x]); } });
      const [k, best] = [...sets.entries()].sort((p, q) => q[1].length - p[1].length)[0] ?? ["", []];
      ok = best;
      what = k.split("|")[0];
    }
    const b = bulk?.key === g.key ? bulk : null;
    const n = b?.msg || note(g.key, g.items);
    const K = KIND[g.look];
    return (
      <div className={clsx("grid grid-cols-[auto_minmax(0,1fr)_auto] gap-x-3 items-center rounded-[12px] p-3 mb-1", K.soft, i > 0 && "mt-8")}>
        <span aria-hidden="true" className={clsx("size-8 rounded-[9px] grid place-items-center", K.tile)}><K.icon className="size-4" strokeWidth={1.75} /></span>
        <h2 className="text-14 font-semibold">{g.title}<span className="ml-2 font-normal text-ink-3 tabular-nums">{g.items.length}</span></h2>
        {!g.bulk && ok.length >= 2 ? (
          <Button size="sm" variant={b?.sure ? "confirm" : "secondary"} loading={b?.busy} onClick={() => approveGroup(g.key, ok)}>
            {b?.sure ? `Confirm: approve ${ok.length}` : `Approve all ${ok.length} ${what}`}
          </Button>
        ) : g.bulk && ok.length >= 2 ? (
          <Button size="sm" variant={b?.sure ? "confirm" : "secondary"} loading={b?.busy}
            title={fl ? `${fl} flagged ${fl === 1 ? "email is" : "emails are"} left out: open ${fl === 1 ? "it" : "them"} to check the quantities` : undefined}
            onClick={() => approveGroup(g.key, ok)}>
            {b?.sure ? `Confirm: approve ${ok.length}` : fl ? <>Approve {ok.length}<span className="font-normal text-ink-3">· {fl} flagged</span></> : `Approve all ${ok.length}`}
          </Button>
        ) : <span />}
        {n && <p className={clsx("col-start-2 col-span-2 mt-0.5 text-12", b?.msg ? "text-ink-2" : "text-ink-3")}>{n}</p>}
      </div>
    );
  };

  const frame: Frame = { nav: pos > 0 ? { pos, total: ordered.length, go: nav } : null, onBack: back ? () => go(back) : null, onClose: () => setSheet(false) };
  const tabs = TABS.filter(([k]) => k !== "problems" || counts.problems || tab === "problems")
    .map(([key, label]) => ({ key, label, n: list.data ? counts[key] ?? 0 : null, tone: key === "problems" ? ("risk" as const) : undefined }));
  const mailLine = live ? (
    <span className={clsx("inline-flex items-center gap-2 min-w-0", mb?.error && "text-risk-ink")}>
      <span className={clsx("size-1.5 rounded-full shrink-0", mb?.error ? "bg-risk" : "bg-accent")} />
      {mb?.error ? <span className="truncate">Couldn&apos;t read the mailbox: {mb.error}</span> : <span className="text-ink-2 truncate">{mb?.address}</span>}
      {mb?.checked_at && !mb.error && <><span className="text-ink-4" aria-hidden="true">·</span><span className="whitespace-nowrap">checked {fmt.time(mb.checked_at)}</span></>}
      <span className="text-ink-4" aria-hidden="true">·</span>
      <button onClick={checkNow} disabled={checking}
        className="font-medium text-ink-2 underline decoration-line-strong underline-offset-[3px] hover:text-ink hover:decoration-ink-3 disabled:opacity-50 whitespace-nowrap">
        {checking ? "Checking…" : "Check now"}
      </button>
      {checkMsg && <><span className="text-ink-4" aria-hidden="true">·</span><span className="whitespace-nowrap">{checkMsg}</span></>}
    </span>
  ) : (
    <span className="inline-flex items-center gap-2"><span className="size-1.5 rounded-full shrink-0 ring-1 ring-inset ring-line-strong" />Email test mode: supplier replies are added by hand</span>
  );

  return (
    <div ref={scroller} className="h-full overflow-y-auto thin-scroll">
      <div className="max-w-[1440px] mx-auto px-8 max-md:px-4 pt-6 max-md:pt-4 pb-4 max-wide:pb-12">
        {holiday ? (
          // the holiday scene: snow, ornaments and a sack that catches every email approved (the snowflake turns it off)
          <header className="@container holiday-band relative overflow-hidden rounded-panel text-white flex items-end gap-4 px-6 max-md:px-4 pt-9 pb-5 min-h-[116px]">
            <HolidayBand kind="inbox" onOff={toggleHoliday} />
            <div data-holiday-title className="relative z-[2] min-w-0">
              <h1 className="text-28 max-md:text-20 font-semibold tracking-[-0.022em] [text-shadow:0_1px_12px_rgb(0_0_0/0.35)]">Inbox</h1>
              <p className="mt-1 max-md:hidden text-12 text-white/75 [&_*]:!text-white/75">{list.data && mailLine}</p>
            </div>
            {!isMgr && me && (
              <Button size="sm" data-stand className="relative z-[2] ml-auto @[720px]:mr-[236px]" onClick={() => setAdding(true)}><Plus className="size-3.5" strokeWidth={2} />Supplier message</Button>
            )}
          </header>
        ) : (
          <header className="flex items-center gap-4">
            <h1 className="text-28 max-md:text-20 font-semibold tracking-[-0.022em]">Inbox</h1>
            <span className="ml-auto max-md:hidden min-w-0 text-12 text-ink-3">{list.data && mailLine}</span>
            <Button variant="ghost" size="sm" className="max-md:hidden px-2" onClick={toggleHoliday} title="Turn on the holiday scene" aria-label="Turn on the holiday scene">
              <Snowflake className="size-4" strokeWidth={1.75} />
            </Button>
            {!isMgr && me && (
              <Button size="sm" className="max-md:ml-auto" onClick={() => setAdding(true)}><Plus className="size-3.5" strokeWidth={2} />Supplier message</Button>
            )}
          </header>
        )}

        <section className="mt-6 max-md:mt-4 grid gap-6 items-start grid-cols-1 wide:max-[1279px]:grid-cols-[360px_minmax(0,1fr)] min-[1280px]:grid-cols-[420px_minmax(0,1fr)]">
          <div className="min-w-0">
            <Tabs label="Inbox" tabs={tabs} on={tab} className="mb-6 max-md:mb-4" onChange={(k) => { setTab(k); setBulk(null); go(null); setSheet(false); }} />
            {!list.data ? <Spinner /> : !items.length && holiday && tab === "needs" ? (
              <div className="py-5 px-3 border-y border-line flex items-center gap-4">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/xmas/gift.webp" alt="" className="size-12 shrink-0 drop-shadow-[0_4px_6px_rgba(0,0,0,0.18)]" />
                <p className="text-14 text-ink-3 text-pretty"><b className="block font-semibold text-ink">All wrapped up. Merry Christmas!</b>
                  {isMgr ? `Nothing waits for your sign-off. What ${cap(people.operator)} approves over the limit comes here.`
                    : "Nothing to do. The agent will bring you the next thing that needs a person."}</p>
              </div>
            ) : !items.length ? (
              <p className="py-6 px-3 border-y border-line text-14 text-ink-3 text-pretty">
                {tab === "needs" ? (isMgr ? `Nothing waits for your sign-off. What ${cap(people.operator)} approves over the limit comes here.`
                  : "Nothing to do. The agent will bring you the next thing that needs a person.")
                  : tab === "waiting" ? "Nothing waits for someone else." : tab === "problems" ? "No problems." : "Nothing here yet."}
              </p>
            ) : grouped ? grouped.map((g, gi) => (
              <section key={g.key} aria-label={g.title}>
                {groupHead(g, gi)}
                <ul>{g.items.map(row)}</ul>
              </section>
            )) : <ul className="border-t border-line">{items.map(row)}</ul>}
          </div>

          <div onClick={() => setSheet(false)} aria-hidden="true"
            className={clsx("wide:hidden fixed inset-0 z-40 bg-ink/25 transition-opacity duration-150", sheet ? "opacity-100" : "opacity-0 pointer-events-none")} />
          <aside ref={panel} aria-label="Selected email"
            className={clsx("@container flex flex-col overflow-hidden bg-surface",
              "wide:sticky wide:top-4 wide:rounded-panel wide:border wide:border-line wide:h-[var(--panel-h,640px)]",
              "max-wide:fixed max-wide:inset-y-0 max-wide:right-0 max-wide:z-50 max-wide:w-[min(640px,92vw)] max-md:w-screen max-wide:shadow-pop max-wide:transition-[opacity,visibility] max-wide:duration-150",
              sheet ? "max-wide:opacity-100 max-wide:visible" : "max-wide:opacity-0 max-wide:invisible")}>
            {!current ? (
              <p className="m-auto p-6 text-14 text-ink-3 text-center text-pretty">{list.data ? "When an email needs you, it opens here." : ""}</p>
            ) : current.kind === "message" ? (
              <MessageView key={`m${current.id}`} id={current.id} frame={frame} onChanged={changed} openOrder={(po) => go({ kind: "order", id: po }, true)} />
            ) : current.kind === "reply" ? (
              <ReplyView key={`r${current.id}`} id={current.id} frame={frame} onChanged={changed}
                openMessage={(id) => go({ kind: "message", id }, true)} openThread={(po) => go({ kind: "order", id: po }, true)} />
            ) : (
              <ThreadView key={`t${current.id}`} id={current.id} frame={frame}
                openMessage={(id) => go({ kind: "message", id }, true)} openReply={(id) => go({ kind: "reply", id }, true)} />
            )}
          </aside>
        </section>
      </div>
      {(finale || hash === "#finale") && <Finale onClose={endFinale} />}
      <AddSupplierMessage open={adding} live={live} onClose={() => setAdding(false)} onDone={(id) => { changed(); setTab("needs"); go({ kind: "reply", id }); }} />
    </div>
  );
}
