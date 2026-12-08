"use client";

import clsx from "clsx";
import { ArrowRight, Check, Loader2, Snowflake, Upload } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import useSWR, { useSWRConfig } from "swr";
import { AlertDetail, groupAlerts, keyOf } from "@/components/alerts";
import { AskBar, ChatPanel, type Turn } from "@/components/chat";
import { GIFT_EVENT, HolidayBand, SantaHat, useHoliday, type SantaLine } from "@/components/holiday";
import { takeUploadFlag, UPLOAD_EVENT, usePeople } from "@/components/shell";
import { UploadModal, type RunBody, type RunResult } from "@/components/upload";
import { Button, Dot, fmt, KIND, plural, rich } from "@/components/ui";
import { approveOne, download, fetcher, post, type AgentHome, type Alerts, type ChatReply, type Me, type StockAlert } from "@/lib/api";

// Home is the agent's logic laid out as four columns, left to right:
//   1 your stock count -> 2 what will run out -> 3 the replenishment plan (moves, orders) -> 4 pending approval.
// Empty before the first upload; during a run each column lights up in turn; then each fills with the plan.

const MODEL = "XGBoost";   // the team's Project 1 forecast; the run names the model it used
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
// milliseconds per step while the request is in flight; the last step waits for the answer
const STEP_MS = [1800, 2400, 2400];
const WORKING = ["Reading your Excel…", "Counting days of stock…", "Finding the cheapest fix…", "Writing the emails…"];
const COLS = ["Your stock count", "Will run out", "Replenishment plan", "Pending approval"];

type Plan = {
  positions: { item_id: string; store_id: string; status: string }[];
  purchase_orders: { po_id: string; supplier_name: string; units: number; total: number; delivery_date: string; lines: number }[];
  transfers: { item_id: string; from_store: string; to_store: string; units: number; transport_cost: number }[];
};
type Todo = { id: number | string; type: "message" | "reply"; kind?: string; status: string; title?: string; value?: string;
  ask?: string; supplier?: string; summary?: string; counterpart?: string };
type ColState = "todo" | "now" | "done";

export default function HomePage() {
  const { data, mutate } = useSWR<AgentHome>("/agent", fetcher);
  const live = !!data?.run;
  const { data: al } = useSWR<Alerts>(live ? "/alerts" : null, fetcher);
  const { data: plan } = useSWR<Plan>(live ? "/plan" : null, fetcher);
  const { data: todo, mutate: reTodo } = useSWR<{ items: Todo[] }>(live ? "/inbox/all?tab=needs" : null, fetcher);
  const { data: me } = useSWR<Me>("/me", fetcher);
  const { mutate: refresh } = useSWRConfig();
  const people = usePeople();
  const [holiday, toggleHoliday] = useHoliday();
  const [celebrate, setCelebrate] = useState(0);     // goes up when a new plan is on screen: Santa delivers presents

  const [upload, setUpload] = useState(false);
  const [step, setStep] = useState<number | null>(null);      // the run in progress: 0..4
  const [runName, setRunName] = useState("");
  const [reveal, setReveal] = useState(false);
  const [runErr, setRunErr] = useState("");
  const [sel, setSel] = useState<string | null>(null);
  const [lowAll, setLowAll] = useState(false);
  const [view, setView] = useState<"alert" | "chat">("alert");
  const [sheet, setSheet] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [chatBusy, setChatBusy] = useState(false);

  const role = me?.user.role;
  const mgr = role === "line_manager";
  const canRun = !!me && !mgr;

  // the phone top bar's upload button, and other pages asking Home to open the upload window
  useEffect(() => {
    const open = () => setUpload(true);
    window.addEventListener(UPLOAD_EVENT, open);
    if (takeUploadFlag()) setTimeout(open, 0);
    return () => window.removeEventListener(UPLOAD_EVENT, open);
  }, []);

  const reloadAll = () => {
    mutate();
    refresh("/alerts");
    refresh("/plan");
    refresh("/me");
    refresh((k) => typeof k === "string" && (k.startsWith("/inbox") || k.startsWith("/messages/")));
  };

  /** Runs the agent while the four columns light up in turn; the plan fills them when the answer comes. */
  async function startRun(body: RunBody, name: string): Promise<RunResult> {
    setRunErr("");
    setReveal(false);
    setSheet(false);
    setRunName(name);
    let s = 0;
    setStep(0);
    let t: ReturnType<typeof setTimeout> | undefined;
    const tick = () => {
      if (s >= STEP_MS.length) return;
      t = setTimeout(() => { s += 1; setStep(s); tick(); }, STEP_MS[s]);
    };
    tick();
    try {
      const r = await post<RunResult>("/runs", body);
      clearTimeout(t);
      if (r.run == null) { setStep(null); return r; }
      while (s < 4) { s += 1; setStep(s); await sleep(380); }
      await Promise.all([mutate(), refresh("/alerts"), refresh("/plan"), refresh("/me"),
        refresh((k) => typeof k === "string" && k.startsWith("/inbox"))]);
      setSel(null);
      setLowAll(false);
      setStep(null);
      setReveal(true);
      setCelebrate((c) => c + 1);
      return r;
    } catch (e) {
      clearTimeout(t);
      setStep(null);
      throw e;
    }
  }
  const runSample = () => startRun({ demo: "sample" }, "the sample data").catch((e) => setRunErr((e as Error).message));

  // ---------- alerts and the selected one ----------
  const groups = useMemo(() => groupAlerts(al?.alerts ?? []), [al]);
  const byKey = useMemo(() => new Map([...groups.CRITICAL, ...groups.REORDER, ...groups.OVERSTOCK].map((a) => [keyOf(a), a])), [groups]);
  const selA: StockAlert | undefined = sel ? byKey.get(sel) : undefined;
  function select(a: StockAlert) {
    setSel(keyOf(a));
    setView("alert");
    setSheet(true);
  }
  function nav(dir: number) {
    if (!selA) return;
    const rows = groups[selA.status], i = rows.indexOf(selA);
    const nx = rows[Math.max(0, Math.min(rows.length - 1, i + dir))];
    if (nx && nx !== selA) select(nx);
  }
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") setSheet(false); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);

  async function ask(text: string) {
    setView("chat");
    setSheet(true);
    const history = [...turns.filter((t) => !t.pending).map(({ role: r, content }) => ({ role: r, content })), { role: "user", content: text }];
    setTurns((t) => [...t, { role: "user", content: text }, { role: "assistant", content: "", pending: true }]);
    setChatBusy(true);
    try {
      const r = await post<ChatReply>("/agent/chat", { messages: history });
      setTurns((t) => [...t.slice(0, -1), { role: "assistant", content: r.answer, reply: r }]);
    } catch (e) {
      setTurns((t) => [...t.slice(0, -1), { role: "assistant", content: (e as Error).message }]);
    } finally {
      setChatBusy(false);
    }
  }

  if (!data) return <div className="h-full" />;

  const modal = canRun && <UploadModal open={upload} onClose={() => setUpload(false)} onRun={startRun} onReopen={() => setUpload(true)} />;

  // ---------- which state the page is in ----------
  const running = step != null;
  const empty = !running && !data.run;
  const ready = !running && !!data.run && !!al;
  const state = (i: number): ColState => (step != null ? (i < step ? "done" : i === step ? "now" : "todo") : empty ? (i === 0 ? "now" : "todo") : "done");

  // ---------- the header ----------
  let title = "";
  let sub: ReactNode = "";
  if (step != null) {
    title = WORKING[Math.min(step, 3)];
    sub = `The agent is working through ${runName}. Nothing goes out until you approve.`;
  } else if (empty) {
    title = mgr ? "Waiting for this week’s stock count." : "Upload this week’s stock count.";
    sub = mgr ? `${cap(people.operator)} uploads the Excel; what needs your sign-off comes to you.`
      : "The agent goes through it in four steps, left to right. Nothing goes out until you approve.";
  } else if (data.run) {
    title = headline(data, groups.CRITICAL);
    const tip = data.dates?.moved && data.dates.file
      ? `${data.run.source} is dated ${fmt.long(data.dates.file)}; its dates were moved forward so the stock count is today.` : data.run.source;
    sub = <span className="cursor-default" title={tip}>Stock count {fmt.day(data.run.snapshot)} · {data.run.source}</span>;
  }
  const o = data.outcome, p = data.plan;
  const santa = santaLines({ running, empty, mgr, data, crit: groups.CRITICAL, needs: todo ? todo.items.length : o?.needs ?? 0 });

  return (
    <div className="h-full flex flex-col overflow-y-auto xl:overflow-hidden thin-scroll bg-[#f6f4ef]">
      <header className={clsx("relative shrink-0 flex flex-wrap items-end justify-between gap-x-8 gap-y-3 px-8 max-md:px-4 pt-6 max-md:pt-4 pb-5",
        holiday && "@container holiday-band overflow-hidden text-white pb-7 mb-4 min-[1032px]:min-h-[150px]", reveal && "animate-rise")}>
        {/* the holiday scene: snow, ornaments and Santa behind the title (the snowflake turns it off) */}
        {holiday && <HolidayBand lines={santa} celebrate={celebrate} ride={ready} onAsk={me?.llm && (ready || empty) ? ask : undefined} onOff={toggleHoliday} />}
        <div data-holiday-title className={clsx("relative z-[2] min-w-0", holiday && "@[960px]:max-w-[calc(100%-310px)]")}>
          <h1 key={title} className={clsx("text-28 max-md:text-20 font-semibold tracking-[-0.022em] text-balance animate-fade-in", holiday && "[text-shadow:0_1px_12px_rgb(0_0_0/0.35)]")}>{title}</h1>
          <p className={clsx("mt-1 text-14 text-pretty flex items-center gap-2", holiday ? "text-white/75" : "text-ink-3")}>
            {running && <Loader2 className="size-3.5 animate-spin shrink-0" />}{sub}
          </p>
          {runErr && <p className={clsx("mt-1 text-14", holiday ? "text-[#ffb4ab]" : "text-risk-ink")}>{runErr}</p>}
          {ready && data.notes?.map((n) => <p key={n} className={clsx("mt-1 text-12", holiday ? "text-[#ffd98a]" : "text-warn-ink")}>{n}</p>)}
        </div>
        {!holiday && (
          <div className="flex items-center gap-2">
            <Button variant="ghost" className="max-md:hidden px-2" onClick={toggleHoliday} title="Turn on the holiday scene" aria-label="Turn on the holiday scene">
              <Snowflake className="size-4" strokeWidth={1.75} />
            </Button>
            {ready && canRun && (
              <Button className="max-md:hidden" onClick={() => setUpload(true)}><Upload className="size-4" strokeWidth={1.75} />Upload this week’s Excel</Button>
            )}
          </div>
        )}
      </header>

      {/* below xl the page scrolls: the cards keep their height instead of being squeezed into the screen */}
      <div className="flex-1 max-xl:flex-none min-h-0 px-8 max-md:px-4 pb-4 grid gap-4 grid-cols-1 md:grid-cols-2 xl:grid-cols-4">
        {/* 1 your stock count */}
        <Column hat={holiday} busy={running} n={1} state={state(0)} title={COLS[0]}
          big={ready ? fmt.n0(data.summary?.positions ?? 0) : undefined} unit="item-store positions"
          line={ready ? `${storeCount(plan)} stores · ${itemCount(plan)} items · ${(data.pipeline?.nodes[0]?.headline ?? "").split(";")[0]}` : undefined}
          idle={empty ? "Stock on hand for every item at every store. Upload it as Excel; the agent matches your columns." : "Reading the sheets and matching your columns."}
          foot={ready && canRun ? <Button size="sm" className="w-full justify-center" onClick={() => setUpload(true)}><Upload className="size-4" strokeWidth={1.75} />Upload a new stock count</Button> : null}>
          {empty && canRun && (
            <div className="rounded-[10px] bg-white p-3 space-y-2 shadow-[0_1px_2px_rgba(20,23,20,0.06)]">
              <Button variant="primary" className="w-full justify-center" onClick={() => setUpload(true)}><Upload className="size-4" />Upload Excel</Button>
              <Button className="w-full justify-center" onClick={runSample}>Try it with the sample data</Button>
              <button onClick={() => download("/template", "upload_template.xlsx").catch((e) => setRunErr((e as Error).message))}
                className="block w-full pt-1 text-12 font-medium text-ink-2 underline decoration-line-strong underline-offset-[3px] hover:text-ink">Download the blank template</button>
            </div>
          )}
          {ready && data.inputs && <SheetCard inputs={data.inputs} used={data.forecast?.used || MODEL} />}
          {ready && plan && <StoreRows plan={plan} />}
        </Column>

        {/* 2 what will run out */}
        <Column hat={holiday} busy={running} n={2} state={state(1)} title={COLS[1]}
          big={ready ? fmt.n0(groups.CRITICAL.length) : undefined} unit={ready ? runOutWhen(data, groups.CRITICAL) : ""}
          line={ready ? (groups.REORDER.length ? `${plural(groups.REORDER.length, "more is", "more are")} getting low (below ${al?.safety_days ?? 42} days of supply)` : "Nothing else is getting low") : undefined}
          idle={empty ? `The agent forecasts each item’s daily sales with ${MODEL} and counts how many days the stock lasts.` : `Forecasting with ${MODEL}, day by day, for every item at every store.`}>
          {ready && (
            <div>
              {groups.CRITICAL.map((a) => <AlertRow key={keyOf(a)} a={a} on={sheet && selA === a} onClick={() => select(a)} />)}
              {groups.REORDER.length > 0 && (
                <>
                  <p className="px-4 pt-4 pb-2 text-12 font-medium text-ink-3">Getting low (below {al?.safety_days ?? 42} days of supply) · {fmt.n0(groups.REORDER.length)}</p>
                  {(lowAll ? groups.REORDER : groups.REORDER.slice(0, 4)).map((a) => <AlertRow key={keyOf(a)} a={a} on={sheet && selA === a} onClick={() => select(a)} />)}
                  {!lowAll && groups.REORDER.length > 4 && (
                    <button onClick={() => setLowAll(true)} className="w-full px-4 py-3 text-left text-12 font-medium text-ink-2 hover:bg-subtle hover:text-ink">
                      Show all {fmt.n0(groups.REORDER.length)}
                    </button>
                  )}
                </>
              )}
            </div>
          )}
        </Column>

        {/* 3 the fix */}
        <Column hat={holiday} busy={running} n={3} state={state(2)} title={COLS[2]}
          big={ready ? fmt.n0((p?.transfers ?? 0) + (p?.orders ?? 0)) : undefined}
          unit={(p?.transfers ?? 0) + (p?.orders ?? 0) === 1 ? "replenishment plan proposed" : "replenishment plans proposed"}
          line={ready ? `${plural(p?.transfers ?? 0, "store move")} · ${plural(p?.orders ?? 0, "supplier order")}` : undefined}
          idle={empty ? "First it moves stock from stores that have plenty; what is still missing is ordered from the supplier." : "Comparing store moves with supplier orders, item by item."}
          foot={ready && p?.transfer_saving ? <p className="text-12 text-ink-3">Moving instead of buying saves <b className="font-semibold text-ink">{p.transfer_saving}</b>.</p> : null}>
          {ready && plan && <FixRows plan={plan} />}
        </Column>

        {/* 4 your approval */}
        <Column hat={holiday} busy={running} n={4} state={step != null ? state(3) : empty ? "todo" : (o?.needs ?? 0) > 0 ? "now" : "done"} title={COLS[3]}
          big={ready ? fmt.n0(todo ? todo.items.length : o?.needs ?? 0) : undefined}
          unit={mgr ? "emails for your sign-off" : "emails for your review"}
          line={ready ? pendingMoney(todo?.items ?? []) : undefined}
          idle={empty ? "Every order and store move becomes an email. You read it and approve; only then is it sent." : "Writing an email for each order and store move, and checking every number."}
          foot={ready ? (
            <Link href="/inbox" className="flex items-center justify-center gap-1 h-7 px-3 rounded-ctl bg-surface text-ink text-12 font-medium shadow-ctl ring-1 ring-inset ring-line-strong hover:bg-subtle transition-colors">
              Open the Inbox<ArrowRight className="size-3.5" strokeWidth={1.75} />
            </Link>) : null}>
          {ready && <TodoRows items={todo?.items ?? []} onDone={() => { reTodo(); reloadAll(); }} />}
        </Column>
      </div>

      {(ready || empty) && me?.llm && <div className="shrink-0 px-8 max-md:px-4"><AskBar onAsk={ask} busy={chatBusy} chips={!turns.length} suggest={empty ? FIRST_QUESTIONS : suggestions(groups.CRITICAL, plan)} /></div>}

      {/* details and chat: a drawer from the right, only when asked for */}
      <div onClick={() => setSheet(false)} aria-hidden="true"
        className={clsx("fixed inset-0 z-40 bg-ink/25 transition-opacity duration-150", sheet ? "opacity-100" : "opacity-0 pointer-events-none")} />
      <aside aria-label={view === "chat" ? "Ask Replenish" : "Alert details"}
        className={clsx("@container fixed inset-y-0 right-0 z-50 w-[min(640px,94vw)] max-md:w-screen flex flex-col overflow-hidden bg-surface shadow-pop",
          "transition-[opacity,visibility,translate] duration-150", sheet ? "opacity-100 visible translate-x-0" : "opacity-0 invisible translate-x-4")}>
        {view === "chat" ? (
          <ChatPanel turns={turns} back={selA ? `${selA.item} at ${selA.store}` : null} busy={chatBusy} withInput onAsk={ask}
            onBack={() => { if (selA) setView("alert"); else setSheet(false); }} onProposalDone={reloadAll} />
        ) : selA ? (
          <AlertDetail key={keyOf(selA)} a={selA} pos={groups[selA.status].indexOf(selA) + 1} total={groups[selA.status].length}
            onNav={nav} onClose={() => setSheet(false)} me={me} people={people} onApproved={reloadAll} />
        ) : null}
      </aside>
      {modal}
    </div>
  );
}

// ---------- the four columns: pillars with a coloured head, a tinted body and white cards ----------
// the app's own colours, in the order of the story: grey data, red problem, amber fix, green go.
// c = stripe and number, on = the number's ink, ink = the count on white, then a soft head and an almost neutral body
const PILLAR = [
  { c: "#646a64", on: "#ffffff", ink: "#4a504b", head: "#ebebe6", body: "#f4f3ef" },   // 1 your stock count: ink grey (just the data)
  { c: "#dc3c3d", on: "#ffffff", ink: "#ae2f2b", head: "#fbe8e8", body: "#fcf4f4" },   // 2 will run out: risk red, as on Data
  { c: "#ec9a1c", on: "#3a2700", ink: "#845700", head: "#fbefd9", body: "#fcf7ee" },   // 3 the plan: warn amber, the fix for what is low
  { c: "#17694a", on: "#ffffff", ink: "#145e42", head: "#e2efe7", body: "#f1f7f3" },   // 4 your approval: the accent green of Approve
];

function Column({ hat, busy, n, state, title, big, unit, line, idle, foot, children }: {
  hat?: boolean; busy?: boolean; n: number; state: ColState; title: string; big?: string; unit?: string; line?: string; idle?: string; foot?: ReactNode; children?: ReactNode;
}) {
  const c = PILLAR[n - 1];
  const working = !!busy && state === "now" && big == null;   // a spinner only while a run is in flight
  const off = state === "todo";
  return (
    <div className="relative min-h-0 max-xl:h-[600px] max-md:h-auto max-md:max-h-[600px]">
      <section className="h-full flex flex-col rounded-[14px] overflow-hidden ring-1 ring-inset ring-black/[0.05] transition-colors duration-300"
        style={{ background: off ? "#efeee9" : c.body }}>
        <div className="shrink-0 h-12 px-4 flex items-center gap-2.5 border-t-[3px] transition-colors duration-300"
          style={{ background: off ? "#e7e6e1" : c.head, borderTopColor: off ? "#c9c8c2" : c.c }}>
          <span className="relative shrink-0">
            <span data-gift-target={n} className="size-6 rounded-full grid place-items-center text-12 font-semibold transition-colors duration-300"
              style={{ background: off ? "#b3b2ac" : c.c, color: off ? "#ffffff" : c.on }}>
              {working ? <Loader2 className="size-3.5 animate-spin" /> : state === "done" && big == null ? <Check className="size-3.5" strokeWidth={2.5} /> : n}
            </span>
            {hat && <SantaHat className="absolute -top-[12px] -left-[8px] w-[23px] -rotate-[20deg] pointer-events-none drop-shadow-[0_1px_1px_rgba(0,0,0,0.25)]" />}
          </span>
          <span className={clsx("text-14 font-semibold truncate", off ? "text-ink-3" : "text-ink")}>{title}</span>
          {big != null && <span className="ml-auto h-6 min-w-6 px-2 rounded-full bg-white grid place-items-center text-12 font-semibold tabular-nums" style={{ color: c.ink }}>{big}</span>}
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto thin-scroll p-3 space-y-2.5">
          {big != null ? (
            <div className="px-1 pt-1 pb-1 animate-fade-in">
              <p className="text-16 font-semibold text-ink">{big} {unit}</p>
              {line && <p className="mt-0.5 text-12 text-ink-2 text-pretty">{line}</p>}
            </div>
          ) : (
            <div className={clsx("rounded-[10px] p-4 text-14 text-pretty", off ? "text-ink-3 border border-dashed border-[#cfcec8]" : "bg-white text-ink-2 shadow-[0_1px_2px_rgba(20,23,20,0.06)]")}>
              {working && <p className="mb-2 text-12 font-semibold uppercase tracking-[0.04em] text-ink">Working on it…</p>}
              {idle}
            </div>
          )}
          {children}
        </div>
        {foot && <div className={clsx("shrink-0 p-3 pt-0", off ? "" : "")}>{foot}</div>}
      </section>
    </div>
  );
}

/** A white card inside a pillar. */
function Tile({ children, onClick, on, className }: { children: ReactNode; onClick?: () => void; on?: boolean; className?: string }) {
  const cls = clsx("block w-full text-left rounded-[10px] bg-white p-3.5 shadow-[0_1px_2px_rgba(20,23,20,0.06)] ring-1 ring-inset transition-[box-shadow]",
    on ? "ring-ink" : "ring-black/[0.04]", onClick && "hover:shadow-[0_4px_12px_rgba(20,23,20,0.08)]", className);
  return onClick ? <button onClick={onClick} className={cls}>{children}</button> : <div className={cls}>{children}</div>;
}

const storeCount = (p?: Plan) => (p ? new Set(p.positions.map((x) => x.store_id)).size : 0);
const itemCount = (p?: Plan) => (p ? new Set(p.positions.map((x) => x.item_id)).size : 0);

/** Column 1: the sheets the Excel held; suppliers, costs and contacts all come from here. */
function SheetCard({ inputs, used }: { inputs: NonNullable<AgentHome["inputs"]>; used: string }) {
  const rows: [string, string][] = [
    ["Stock count", `${fmt.n0(inputs.inventory)} rows`],
    ["Forecast", /^xgboost/i.test(used) ? "XGBoost, daily for the next 28 days" : `${used}, daily for the next 28 days`],
    ["Items", `${fmt.n0(inputs.items)} items: supplier, price, minimum order`],
    ["Suppliers", `${fmt.n0(inputs.suppliers)} suppliers: email, order fee, freight`],
    ["Transport", `${fmt.n0(inputs.transport)} routes and costs`],
    ["Contacts", `${fmt.n0(inputs.contacts)} store and team emails`],
  ];
  return (
    <Tile>
      <p className="text-14 font-semibold">From your Excel</p>
      <dl className="mt-2 space-y-1.5 text-12">
        {rows.map(([k, v]) => (
          <div key={k} className="flex gap-2"><dt className="w-[74px] shrink-0 text-ink-3">{k}</dt><dd className="text-ink-2 min-w-0">{v}</dd></div>
        ))}
      </dl>
    </Tile>
  );
}

/** Column 1: each store as a card: how many of its items run out or are getting low. */
function StoreRows({ plan }: { plan: Plan }) {
  const by = new Map<string, { n: number; out: number; low: number }>();
  plan.positions.forEach((x) => {
    if (x.status === "NO DATA") return;
    const r = by.get(x.store_id) ?? { n: 0, out: 0, low: 0 };
    r.n += 1;
    if (x.status === "CRITICAL") r.out += 1;
    if (x.status === "REORDER") r.low += 1;
    by.set(x.store_id, r);
  });
  return (
    <>
      {[...by.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([st, r]) => (
        <Tile key={st}>
          <div className="flex items-center justify-between gap-2">
            <span className="text-14 font-semibold">Store <span className="code">{st}</span></span>
            <span className="text-12 text-ink-3">{r.n} items</span>
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5 text-12">
            {r.out > 0 && <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-risk-soft text-risk-ink font-medium"><Dot tone="risk" />{r.out} run out</span>}
            {r.low > 0 && <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-warn-soft text-warn-ink font-medium"><Dot tone="warn" />{r.low} getting low</span>}
            {!r.out && !r.low && <span className="px-2 py-0.5 rounded-full bg-accent-soft text-accent-ink font-medium">all fine</span>}
          </div>
        </Tile>
      ))}
    </>
  );
}

/** Column 2: one alert as a card: the alarm (item, store, day) and the action under it. */
function AlertRow({ a, on, onClick }: { a: StockAlert; on: boolean; onClick: () => void }) {
  const red = a.status === "CRITICAL";
  const act = a.actions[0];
  return (
    <Tile onClick={onClick} on={on}>
      <div className="flex items-center justify-between gap-2 text-12 font-medium">
        <span className={clsx("inline-flex items-center gap-1.5", red ? "text-risk-ink" : "text-warn-ink")}>
          <span className={clsx("size-1.5 rounded-full", red ? "bg-risk" : "bg-warn")} />
          {a.runs_out ? `Runs out ${fmt.day(a.runs_out)}` : "Getting low"}
        </span>
        <span className="text-ink-3 tabular-nums">{fmt.days(a.dos)} days left</span>
      </div>
      <p className="mt-2 text-14 font-semibold">{rich(`${a.item} at ${a.store}`, { code: true })}</p>
      {act && <p className="mt-1 text-12 text-ink-2 text-pretty">{rich(act.text, { code: true, nums: true, b: "font-semibold" })}</p>}
    </Tile>
  );
}

/** Column 3: the moves (one card per sending store) and the orders (one card per supplier). */
function FixRows({ plan }: { plan: Plan }) {
  const moves = new Map<string, { to: Set<string>; units: number; cost: number; items: Set<string> }>();
  plan.transfers.forEach((t) => {
    const m = moves.get(t.from_store) ?? { to: new Set<string>(), units: 0, cost: 0, items: new Set<string>() };
    m.to.add(t.to_store);
    m.units += t.units;
    m.cost += t.transport_cost;
    m.items.add(t.item_id);
    moves.set(t.from_store, m);
  });
  const mv = [...moves.entries()].sort((a, b) => b[1].units - a[1].units);
  const Tag = ({ children, tone }: { children: ReactNode; tone: "move" | "order" }) => {
    const K = KIND[tone];
    return <span className={clsx("inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-12 font-medium", K.tag)}><K.icon className="size-3" strokeWidth={2} />{children}</span>;
  };
  return (
    <>
      {mv.map(([from, m]) => (
        <Tile key={from}>
          <div className="flex items-center justify-between gap-2"><Tag tone="move">Store move</Tag><span className="text-12 text-ink-3 tabular-nums">{fmt.usd(m.cost)} transport</span></div>
          <p className="mt-2 text-14 font-semibold"><span className="code">{from}</span> <span className="text-ink-3 font-normal">→</span>{" "}
            {[...m.to].sort().map((x, k) => <span key={x}>{k > 0 && ", "}<span className="code">{x}</span></span>)}</p>
          <p className="mt-1 text-12 text-ink-2">{fmt.n0(m.units)} units of {plural(m.items.size, "item")}</p>
        </Tile>
      ))}
      {plan.purchase_orders.map((po) => (
        <Tile key={po.po_id}>
          <div className="flex items-center justify-between gap-2"><Tag tone="order">Supplier order</Tag><span className="text-12 text-ink-3 tabular-nums">{fmt.usd(po.total)}</span></div>
          <p className="mt-2 text-14 font-semibold">{po.supplier_name}</p>
          <p className="mt-1 text-12 text-ink-2">{fmt.n0(po.units)} units, {plural(po.lines, "line")} · arrives {fmt.day(po.delivery_date)}</p>
        </Tile>
      ))}
    </>
  );
}

/** Column 4: the emails waiting for this person; approve one right here (it asks once more) or open it in the Inbox. */
function TodoRows({ items, onDone }: { items: Todo[]; onDone: () => void }) {
  const [sure, setSure] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState("");
  if (!items.length) return <Tile><p className="text-14 text-ink-3">Nothing waits for you.</p></Tile>;
  async function approve(t: Todo, el: HTMLElement) {
    const k = `${t.type}${t.id}`;
    if (sure !== k) { setSure(k); return; }
    setBusy(k);
    setErr("");
    try {
      const r = el.getBoundingClientRect();
      await approveOne(Number(t.id), t.status);
      window.dispatchEvent(new CustomEvent(GIFT_EVENT, { detail: { from: { x: r.left + r.width / 2, y: r.top + r.height / 2 } } }));
      onDone();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
      setSure(null);
    }
  }
  return (
    <>
      {err && <p className="px-1 text-12 text-risk-ink">{err}</p>}
      {items.map((t) => {
        const k = `${t.type}${t.id}`;
        const reply = t.type === "reply";
        const href = reply ? `/inbox#reply-${t.id}` : `/inbox#${t.id}`;
        return (
          <Tile key={k}>
            <Link href={href} className="block group">
              <p className="text-14 font-medium group-hover:underline decoration-line-strong underline-offset-2 text-pretty">
                {reply ? `${t.supplier ?? t.counterpart} replied` : sepTitle(t.title)}
              </p>
              <p className="text-12 text-ink-3 truncate">{reply ? t.summary : [t.counterpart, t.value].filter(Boolean).join(" · ")}</p>
            </Link>
            {!reply && t.ask === "approve" && (
              <div className="mt-2 flex items-center gap-2">
                <Button size="sm" variant={sure === k ? "primary" : undefined} loading={busy === k} onClick={(e) => approve(t, e.currentTarget)}>
                  {sure === k ? "Confirm: approve" : "Approve"}
                </Button>
                {sure === k && <button onClick={() => setSure(null)} className="text-12 text-ink-3 hover:text-ink">Cancel</button>}
              </div>
            )}
          </Tile>
        );
      })}
    </>
  );
}

/** Ask Santa on the holiday band: a question chip each, his answer, and the column (col) his present lands on. */
function santaLines({ running, empty, mgr, data, crit, needs }: {
  running: boolean; empty: boolean; mgr: boolean; data: AgentHome; crit: StockAlert[]; needs: number;
}): SantaLine[] {
  if (running) return [{ text: "Checking my list twice…" }];
  if (empty) return mgr
    ? [{ q: "What will I get?", text: "When this week’s stock count is in, I’ll bring you what needs your sign-off.", col: 4 }]
    : [{ q: "How do I start?", text: "Upload this week’s stock count and I’ll check my list.", col: 1 },
      { q: "No file at hand?", text: "Try it with the sample data: it’s in the first column.", col: 1 }];
  const p = data.plan, n = crit.length;
  const out: SantaLine[] = [{
    q: "What runs out?", ask: "Which items run out first, and is each one covered by the plan?",
    text: !n ? "Nothing runs out before its next delivery. Ho ho ho!"
      : (data.summary?.covered ?? 0) >= n ? `Store moves reach all ${plural(n, "item")} that would run out. They are in the red column.`
      : `There is a fix planned for each of the ${plural(n, "item")} that would run out. They are in the red column.`,
    col: 2,
  }];
  if (p) out.push({ q: "What’s the fix?", ask: "What is the plan: which store moves and supplier orders, and why?", text: `${plural(p.transfers ?? 0, "store move")} and ${plural(p.orders ?? 0, "supplier order")} are ready.`, col: 3 });
  if (p?.transfer_saving) out.push({ q: "How much do we save?", ask: "How much does moving stock between stores save compared with ordering from suppliers?", text: `Moving stock between stores instead of buying saves ${p.transfer_saving}.`, col: 3 });
  out.push(needs
    ? { q: "What’s waiting for me?", ask: "Which emails are waiting for my approval, and what does each one commit?", text: `${plural(needs, "email is", "emails are")} waiting for ${mgr ? "your sign-off" : "your review"}. Nothing goes out until it is approved.`, col: 4 }
    : { q: "What’s waiting for me?", text: "Nothing is waiting for you. Merry Christmas!", col: 4 });
  return out;
}

/** Questions about this plan's own items and suppliers. */
/** Before the first upload the chat explains the app. */
const FIRST_QUESTIONS = ["What does Replenish do?", "What goes in the Excel?", "Who approves the emails?"];

function suggestions(crit: StockAlert[], plan?: Plan) {
  const out: string[] = [];
  const a = crit[0];
  if (a) out.push(`Why will ${a.item} at ${a.store} run out?`);
  out.push("Why move stock instead of ordering more?");
  const po = plan?.purchase_orders[0];
  if (po) out.push(`What if ${po.supplier_name.replace(/ \(demo\)$/, "")} delivers 3 days late?`);
  return out;
}

/** Pillar 4's subtitle: how much money the emails waiting for review commit. */
function pendingMoney(items: Todo[]) {
  const usd = (v?: string) => Number(String(v ?? "").replace(/[$,]/g, "")) || 0;
  const orders = items.filter((t) => t.kind === "supplier_po").reduce((a, t) => a + usd(t.value), 0);
  const moves = items.filter((t) => t.kind === "transfer").reduce((a, t) => a + usd(t.value), 0);
  const parts = [orders > 0 ? `${fmt.usd(orders)} in supplier orders` : "", moves > 0 ? `${fmt.usd(moves)} in transport` : ""].filter(Boolean);
  return parts.length ? `${parts.join(" · ")}. Nothing is sent until approved.` : "Nothing is sent until approved.";
}

const sepTitle = (s?: string) => (s ?? "").replace(/\b(\d{4,})\b/g, (m) => Number(m).toLocaleString("en-US"));
const cap = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);

/** "run out within 3 days" / "run out by tomorrow" for column 2. */
function runOutWhen(d: AgentHome, crit: StockAlert[]) {
  const last = crit.map((a) => a.runs_out).filter(Boolean).sort().pop();
  const days = last && d.run ? Math.round((Date.parse(last) - Date.parse(d.run.snapshot.slice(0, 10))) / 864e5) : null;
  return days == null ? "run out before a delivery" : days <= 1 ? "run out by tomorrow" : `run out within ${days} days`;
}

/** The page title once the plan is there: what runs out and whether it is covered. */
function headline(d: AgentHome, crit: StockAlert[]) {
  const s = d.summary!;
  const n = s.critical;
  if (!n) return "Nothing runs out before its next delivery.";
  const cov = s.covered ?? 0;
  const when = runOutWhen(d, crit).replace("run out ", "");
  return cov >= n ? `${plural(n, "item")} will run out ${when}. Store moves cover all of them.`
    : `${plural(n, "item")} will run out ${when}. The agent planned a fix for each.`;
}
