"use client";

import clsx from "clsx";
import { Check, FileSpreadsheet, TriangleAlert } from "lucide-react";
import { useRef, useState } from "react";
import { api, download, post } from "@/lib/api";
import { Button, Modal, Pill } from "./ui";

type Field = { field: string; column: string | null; method: string; confidence: number; needs_review: boolean };
type Mapping = {
  upload_id?: string; name?: string; matched: number; fields: number; to_confirm: number; remembered: number; blocked: boolean;
  tables: { table: string; sheet: string | null; errors: string[]; warnings: string[]; fields: Field[] }[];
};
export type RunResult = { run: number | null; name?: string; positions?: number; auto?: number; needs_you?: number; mapping?: Mapping };
export type RunBody = { upload_id?: string; name?: string; demo?: string };
export const doneNote = (r: RunResult) =>
  `Read ${r.name ?? "the workbook"}: checked ${r.positions ?? 0} item-store positions. Here is the plan.`;

const SHEETS = [
  ["Inventory", "on hand and on order per item and store; lead time per store if it differs"],
  ["Forecast", "daily units for the next 28 days (Project 1, XGBoost)"],
  ["Items", "supplier, unit cost and price, case pack, minimum order, holding cost"],
  ["Suppliers", "name, email, order fee"],
  ["Contacts", "store teams, line manager, merchandising"],
  ["Transport", "cost per unit from each supplier to each store, and between stores (store-to-store moves need it)"],
];

const METHOD: Record<string, string> = {
  remembered: "remembered", exact: "exact", synonym: "synonym", contains: "name", fuzzy: "similar name",
  llm: "LLM", confirmed: "you", missing: "missing",
};

// a column already named like the field ("on_hand" for on_hand) needs no attention: only renamed ones are shown
const sameName = (field: string, column?: string | null) =>
  !!column && column.toLowerCase().replace(/[^a-z0-9]/g, "") === field.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Upload the week's workbook: read it, show how its columns match the template, then run the agent.
 *  With onRun, the run itself is handed to the page (Home shows the agent working) and this window closes;
 *  if the run comes back with sheet problems or an error, onReopen brings the window back with them. */
export function UploadModal({ open, onClose, onDone, onRun, onReopen }: {
  open: boolean; onClose: () => void; onDone?: (r: RunResult) => void;
  onRun?: (body: RunBody, name: string) => Promise<RunResult>; onReopen?: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [map, setMap] = useState<Mapping | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const [drag, setDrag] = useState(false);
  const [showAll, setShowAll] = useState<Record<string, boolean>>({});   // tables whose same-name columns are shown

  async function pick(f: File) {
    setBusy("read");
    setErr("");
    try {
      const fd = new FormData();
      fd.append("file", f);
      setMap(await api<Mapping>("/upload", { method: "POST", body: fd }));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
      if (input.current) input.current.value = "";
    }
  }

  async function run(body: RunBody, name: string) {
    setErr("");
    if (onRun) {
      onClose();
      try {
        const r = await onRun(body, name);
        if (r.run == null) {
          setMap(r.mapping ?? null);
          setErr("Some sheets have problems. Fix the workbook and upload it again.");
          onReopen?.();
        } else setMap(null);
      } catch (e) {
        setErr((e as Error).message);
        onReopen?.();
      }
      return;
    }
    setBusy("run");
    try {
      const r = await post<RunResult>("/runs", body);
      if (r.run == null) {
        setMap(r.mapping ?? null);
        setErr("Some sheets have problems. Fix the workbook and upload it again.");
      } else {
        onDone?.(r);
        setMap(null);
        onClose();
      }
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const link = "text-14 font-medium text-ink-2 underline decoration-line-strong underline-offset-[3px] hover:text-ink hover:decoration-ink-3";
  return (
    <Modal open={open} onClose={onClose} title="Upload this week's stock count" wide={!!map}>
      {!map ? (
        <div>
          <p className="text-14 text-ink-2 text-pretty">One Excel file with these sheets. Sheet and column names can differ: the agent matches them and asks you about anything unclear.</p>
          <table className="mt-4 w-full text-14">
            <tbody>
              {SHEETS.map(([n, d]) => (
                <tr key={n} className="border-t border-line last:border-b">
                  <td className="py-2 pr-4 w-28 align-top font-medium whitespace-nowrap">{n}</td>
                  <td className="py-2 text-ink-3">{d}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <button onClick={() => input.current?.click()} disabled={busy === "read"}
            onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
            onDrop={(e) => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files?.[0]; if (f) pick(f); }}
            className={clsx("w-full mt-4 rounded-panel border border-dashed p-6 grid place-items-center gap-2 text-center transition-colors",
              drag ? "border-ink bg-subtle" : "border-line-strong hover:border-ink-4 hover:bg-subtle")}>
            <FileSpreadsheet className="size-6 text-ink-3" strokeWidth={1.5} />
            <span className="text-14 font-medium">{busy === "read" ? "Reading the workbook…" : "Choose the Excel file"}</span>
            <span className="text-12 text-ink-3">or drop it here · .xlsx</span>
          </button>
          <input ref={input} type="file" accept=".xlsx" className="hidden" onChange={(e) => e.target.files?.[0] && pick(e.target.files[0])} />
          {err && <p className="text-14 text-risk-ink mt-3">{err}</p>}
          <div className="mt-6 pt-4 border-t border-line flex flex-wrap items-center gap-x-4 gap-y-3">
            <div className="flex-1 min-w-[220px] text-14">
              <div className="font-medium">No file yet?</div>
              <div className="text-ink-3">Run the sample: 30 items in 10 stores (California, Texas, Wisconsin), 5 suppliers.</div>
            </div>
            <Button loading={busy === "run"} onClick={() => run({ demo: "sample" }, "the sample data")}>Run the sample</Button>
          </div>
          {busy === "run" && <p className="text-12 text-ink-3 mt-2">Planning the sample: forecasting, projecting stock, sizing orders, drafting the emails. About 20 seconds.</p>}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-4">
            <button className={link} onClick={() => download("/template", "upload_template.xlsx").catch((e) => setErr(e.message))}>Download the blank template</button>
            <button className={link} onClick={() => download("/template?filled=true", "sample_data.xlsx").catch((e) => setErr(e.message))}>Download the sample</button>
          </div>
        </div>
      ) : (
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <FileSpreadsheet className="size-5 text-ink-3" strokeWidth={1.5} />
            <div className="text-16 font-semibold flex-1 min-w-0 truncate">{map.name}</div>
            <Pill tone={map.matched === map.fields ? "green" : "gray"}>{map.matched} of {map.fields} fields matched</Pill>
            {map.remembered > 0 && <Pill>{map.remembered} from a saved layout</Pill>}
            {map.to_confirm > 0 && <Pill tone="amber">{map.to_confirm} to check</Pill>}
          </div>
          <div className="mt-4 rounded-panel border border-line divide-y divide-line">
            {map.tables.map((t) => {
              const same = t.fields.filter((f) => f.method !== "missing" && !f.needs_review && sameName(f.field, f.column)).length;
              const shown = t.fields.filter((f) => showAll[t.table] || f.method === "missing" || f.needs_review || !sameName(f.field, f.column));
              const warns = t.warnings.filter((w) => !/optional field|LLM call failed|optional/.test(w));
              return (
                <div key={t.table} className="px-4 py-3">
                  <div className="flex items-center gap-2 text-14">
                    {t.errors.length ? <TriangleAlert className="size-4 text-risk" /> : <Check className="size-4 text-accent" strokeWidth={2.25} />}
                    <span className="font-medium">{t.table}</span>
                    <span className="text-ink-3">from sheet “{t.sheet ?? "not found"}”</span>
                  </div>
                  {t.errors.map((e) => <div key={e} className="mt-1 ml-6 text-14 text-risk-ink">{e}</div>)}
                  {warns.map((w) => <div key={w} className="mt-1 ml-6 text-12 text-warn-ink">{w}</div>)}
                  {(shown.length > 0 || same > 0) && (
                    <div className="mt-2 ml-6 flex flex-wrap gap-1">
                      {shown.map((f) => (
                        <span key={f.field} title={`${f.field} ← ${f.column ?? "—"} (${METHOD[f.method] ?? f.method})`}
                          className={clsx("inline-flex items-center h-6 px-2 rounded-ctl text-12 ring-1 ring-inset",
                            f.method === "missing" ? "ring-risk/40 text-risk-ink" : f.needs_review ? "ring-warn/50 text-warn-ink bg-warn-soft" : "ring-line text-ink-2")}>
                          <span className="code">{f.field}</span><span className="mx-1 text-ink-4">←</span>{f.column ?? "—"}
                        </span>
                      ))}
                      {same > 0 && (
                        <button onClick={() => setShowAll({ ...showAll, [t.table]: !showAll[t.table] })}
                          className="h-6 px-2 rounded-ctl text-12 text-ink-3 hover:text-ink hover:bg-subtle">
                          {showAll[t.table] ? "Hide the columns named as in the template" : `+ ${same} named as in the template`}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          {err && <p className="text-14 text-risk-ink mt-3">{err}</p>}
          <div className="flex flex-wrap items-center gap-2 mt-6">
            <Button variant="primary" size="lg" loading={busy === "run"} disabled={map.blocked}
              onClick={() => run({ upload_id: map.upload_id, name: map.name }, map.name ?? "your workbook")}>Run the agent</Button>
            <Button variant="ghost" size="lg" onClick={() => { setMap(null); setErr(""); }}>Choose another file</Button>
            <span className="text-12 text-ink-3 ml-auto">Nothing goes out until you approve.</span>
          </div>
        </div>
      )}
    </Modal>
  );
}
