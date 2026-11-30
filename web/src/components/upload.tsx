"use client";

import { CheckCircle2, TriangleAlert } from "lucide-react";
import { BrandIcon } from "./brand-icon";
import { useRef, useState } from "react";
import { api, download, post } from "@/lib/api";
import { Button, Modal, Pill } from "./ui";

type Field = { field: string; column: string | null; method: string; confidence: number; needs_review: boolean };
type Mapping = {
  upload_id?: string; name?: string; matched: number; fields: number; to_confirm: number; remembered: number; blocked: boolean;
  tables: { table: string; sheet: string | null; errors: string[]; warnings: string[]; fields: Field[] }[];
};
export type RunResult = { run: number | null; name?: string; positions?: number; auto?: number; needs_you?: number; mapping?: Mapping };
export const doneNote = (r: RunResult) =>
  `Read ${r.name ?? "the workbook"}: checked ${r.positions ?? 0} item-store positions. Here is the plan.`;

const SHEETS = [
  ["Inventory", "on hand and on order per item and store; lead time per store if it differs"],
  ["Forecast", "daily units for the next 28 days (Project 1)"],
  ["Items", "supplier, unit cost and price, case pack, minimum order, holding cost"],
  ["Suppliers", "name, email, order fee"],
  ["Contacts", "store teams, line manager, merchandising"],
  ["Transport", "optional: cost per unit from each supplier to each store, and between stores"],
];

const METHOD: Record<string, string> = {
  remembered: "remembered", exact: "exact", synonym: "synonym", contains: "name", fuzzy: "similar name",
  llm: "LLM", confirmed: "you", missing: "missing",
};

// a column already named like the field ("on_hand" for on_hand) needs no attention: only renamed ones are shown
const sameName = (field: string, column?: string | null) =>
  !!column && column.toLowerCase().replace(/[^a-z0-9]/g, "") === field.toLowerCase().replace(/[^a-z0-9]/g, "");

export function UploadModal({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: (r: RunResult) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [map, setMap] = useState<Mapping | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState("");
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
    }
  }

  async function run(body: object) {
    setBusy("run");
    setErr("");
    try {
      const r = await post<RunResult>("/runs", body);
      if (r.run == null) {
        setMap(r.mapping ?? null);
        setErr("Some sheets have problems. Fix the workbook and upload it again.");
      } else {
        onDone(r);
        setMap(null);
        onClose();
      }
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Upload this week's stock count" wide={!!map}>
      {!map ? (
        <div>
          <div className="text-[13.5px] text-mute">One Excel file with these sheets. Start from the template, or try the sample data first. Sheet and column names can differ: I match them and ask you about anything unclear.</div>
          <ul className="mt-3 rounded-xl border border-line divide-y divide-line text-[13px]">
            {SHEETS.map(([n, d]) => <li key={n} className="flex gap-3 px-3.5 py-2"><span className="w-24 font-medium shrink-0">{n}</span><span className="text-mute">{d}</span></li>)}
          </ul>
          <button onClick={() => input.current?.click()}
            className="w-full mt-4 rounded-xl border-2 border-dashed border-line hover:border-brand-200 hover:bg-brand-50/40 p-6 text-center">
            <BrandIcon name="search" size={40} className="mx-auto" />
            <div className="font-medium mt-2">{busy === "read" ? "Reading the workbook…" : "Choose the Excel file"}</div>
          </button>
          <input ref={input} type="file" accept=".xlsx" className="hidden" onChange={(e) => e.target.files?.[0] && pick(e.target.files[0])} />
          <div className="mt-4 rounded-xl bg-brand-50/60 border border-brand-100 px-4 py-3 flex items-center gap-3">
            <div className="flex-1 min-w-0 text-[13px]">
              <div className="font-medium">No file yet?</div>
              <div className="text-mute">Run the sample: 30 items in 10 stores (California, Texas, Wisconsin), 5 suppliers.</div>
            </div>
            <Button size="sm" variant="primary" className="whitespace-nowrap" loading={busy === "run"} onClick={() => run({ demo: "sample" })}>Run the sample</Button>
          </div>
          {busy === "run" && <div className="text-[12.5px] text-mute mt-2">Planning the sample: scoring the forecasts, projecting stock, sizing orders, drafting the emails. About 20 seconds.</div>}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-3 text-[12.5px]">
            <button className="text-brand-700 hover:underline" onClick={() => download("/template", "upload_template.xlsx").catch((e) => setErr(e.message))}>Download the blank template</button>
            <button className="text-brand-700 hover:underline" onClick={() => download("/template?filled=true", "sample_data.xlsx").catch((e) => setErr(e.message))}>Download the sample</button>
          </div>
          {err && <div className="text-[13px] text-risk-700 mt-3">{err}</div>}
        </div>
      ) : (
        <div>
          <div className="flex items-center gap-3">
            <div className="text-[15px] font-medium flex-1">{map.name}</div>
            <Pill tone="green">{map.matched} / {map.fields} fields matched</Pill>
            {map.remembered > 0 && <Pill tone="blue">{map.remembered} remembered</Pill>}
            {map.to_confirm > 0 && <Pill tone="amber">{map.to_confirm} to check</Pill>}
          </div>
          <div className="mt-4 space-y-3">
            {map.tables.map((t) => (
              <div key={t.table} className="rounded-xl border border-line">
                <div className="flex items-center gap-2 px-4 py-2.5 border-b border-line text-[13.5px]">
                  {t.errors.length ? <TriangleAlert className="size-4 text-risk-500" /> : <CheckCircle2 className="size-4 text-brand-600" />}
                  <span className="font-medium">{t.table}</span><span className="text-mute">← sheet “{t.sheet ?? "not found"}”</span>
                </div>
                {t.errors.map((e) => <div key={e} className="px-4 py-2 text-[12.5px] text-risk-700">{e}</div>)}
                {t.warnings.filter((w) => !/optional field|LLM call failed|optional/.test(w)).map((w) => (
                  <div key={w} className="px-4 py-1.5 text-[12.5px] text-warn-700">{w}</div>
                ))}
                <div className="px-4 py-2 flex flex-wrap gap-1.5">
                  {t.fields.filter((f) => showAll[t.table] || f.method === "missing" || f.needs_review || !sameName(f.field, f.column)).map((f) => (
                    <span key={f.field} title={`${f.field} ← ${f.column ?? "—"} (${METHOD[f.method] ?? f.method})`}
                      className={`text-[11.5px] px-2 py-0.5 rounded-md border ${f.method === "missing" ? "border-risk-500/40 text-risk-700" : f.needs_review ? "border-warn-700/30 text-warn-700" : "border-line text-mute"}`}>
                      {f.field} ← {f.column ?? "—"}
                    </span>
                  ))}
                  {(() => {
                    const same = t.fields.filter((f) => f.method !== "missing" && !f.needs_review && sameName(f.field, f.column)).length;
                    if (!same) return null;
                    return (
                      <button onClick={() => setShowAll({ ...showAll, [t.table]: !showAll[t.table] })}
                        className="text-[11.5px] px-2 py-0.5 rounded-md text-mute hover:text-ink">
                        {showAll[t.table] ? "hide the columns named as in the template" : `+ ${same} named as in the template`}
                      </button>
                    );
                  })()}
                </div>
              </div>
            ))}
          </div>
          {err && <div className="text-[13px] text-risk-700 mt-3">{err}</div>}
          <div className="flex gap-2 mt-5">
            <Button variant="primary" loading={busy === "run"} disabled={map.blocked}
              onClick={() => run({ upload_id: map.upload_id, name: map.name })}>Run the agent</Button>
            <Button variant="ghost" onClick={() => setMap(null)}>Choose another file</Button>
          </div>
          {busy === "run" && <div className="text-[12.5px] text-mute mt-2">Planning: scoring the forecasts, projecting stock day by day, sizing orders and transfers, drafting the emails. About 20 seconds.</div>}
        </div>
      )}
    </Modal>
  );
}
