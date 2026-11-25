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
type RunResult = { run: number | null; auto?: number; needs_you?: number; mapping?: Mapping };

const SHEETS = [
  ["Stock", "on hand and on order, per item and store, with the count date"],
  ["Forecast", "daily units for the next 28 days and the forecast error"],
  ["Items", "unit cost and price, case pack, minimum order, lead time, supplier"],
  ["Suppliers", "name, email, order fee, freight per unit"],
  ["Contacts", "store teams, line manager, merchandising"],
];

const METHOD: Record<string, string> = {
  remembered: "remembered", exact: "exact", synonym: "synonym", contains: "name", fuzzy: "similar name",
  llm: "LLM", confirmed: "you", missing: "missing",
};

export function UploadModal({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: (r: RunResult) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [map, setMap] = useState<Mapping | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState("");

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
          <div className="text-[13.5px] text-mute">One Excel file with these five sheets. Sheet and column names can differ: I match them and ask you about anything unclear.</div>
          <ul className="mt-3 rounded-xl border border-line divide-y divide-line text-[13px]">
            {SHEETS.map(([n, d]) => <li key={n} className="flex gap-3 px-3.5 py-2"><span className="w-24 font-medium shrink-0">{n}</span><span className="text-mute">{d}</span></li>)}
          </ul>
          <div className="mt-3 rounded-lg bg-canvas px-3.5 py-2.5 text-[12.5px] text-mute">
            Sales history is already loaded: 365 days of M5 Walmart sales for these stores and SKUs (see Data). You don&apos;t upload it.
          </div>
          <button onClick={() => input.current?.click()}
            className="w-full mt-4 rounded-xl border-2 border-dashed border-line hover:border-brand-200 hover:bg-brand-50/40 p-6 text-center">
            <BrandIcon name="search" size={40} className="mx-auto" />
            <div className="font-medium mt-2">{busy === "read" ? "Reading the workbook…" : "Choose the Excel file"}</div>
          </button>
          <input ref={input} type="file" accept=".xlsx" className="hidden" onChange={(e) => e.target.files?.[0] && pick(e.target.files[0])} />
          <div className="flex flex-wrap items-center gap-2 mt-4 text-[13px] text-mute">
            <Button size="sm" onClick={() => download("/template", "stock_count_template.xlsx").catch((e) => setErr(e.message))}>Download template</Button>
            <span className="ml-auto">Or run the demo:</span>
            <Button size="sm" loading={busy === "run"} onClick={() => run({ demo: "clean" })}>Clean file</Button>
            <Button size="sm" loading={busy === "run"} onClick={() => run({ demo: "messy" })}>Messy file</Button>
          </div>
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
                <div className="px-4 py-2 flex flex-wrap gap-1.5">
                  {t.fields.map((f) => (
                    <span key={f.field} title={`${f.field} ← ${f.column ?? "—"} (${METHOD[f.method] ?? f.method})`}
                      className={`text-[11.5px] px-2 py-0.5 rounded-md border ${f.method === "missing" ? "border-risk-500/40 text-risk-700" : f.needs_review ? "border-warn-700/30 text-warn-700" : "border-line text-mute"}`}>
                      {f.field} ← {f.column ?? "—"}
                    </span>
                  ))}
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
        </div>
      )}
      {!map && err && <div className="text-[13px] text-risk-700 mt-3">{err}</div>}
    </Modal>
  );
}
