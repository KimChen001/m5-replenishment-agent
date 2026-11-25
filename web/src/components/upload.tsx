"use client";

import { CheckCircle2, TriangleAlert } from "lucide-react";
import { BrandIcon } from "./brand-icon";
import { useRef, useState } from "react";
import { api, post } from "@/lib/api";
import { Button, Modal, Pill } from "./ui";

type Field = { field: string; column: string | null; method: string; confidence: number; needs_review: boolean };
type Mapping = {
  upload_id?: string; name?: string; matched: number; fields: number; to_confirm: number; remembered: number; blocked: boolean;
  tables: { table: string; sheet: string | null; errors: string[]; warnings: string[]; fields: Field[] }[];
};
type RunResult = { run: number | null; auto?: number; needs_you?: number; mapping?: Mapping };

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
    <Modal open={open} onClose={onClose} title="New stock file" wide={!!map}>
      {!map ? (
        <div>
          <button onClick={() => input.current?.click()}
            className="w-full rounded-xl border-2 border-dashed border-line hover:border-brand-200 hover:bg-brand-50/40 p-8 text-center">
            <BrandIcon name="search" size={48} className="mx-auto" />
            <div className="font-medium mt-2">{busy === "read" ? "Reading the workbook…" : "Choose an Excel workbook"}</div>
            <div className="text-[13px] text-mute mt-1">Inventory, forecast, items, suppliers and contacts. Sheet and column names can differ: I'll match them.</div>
          </button>
          <input ref={input} type="file" accept=".xlsx" className="hidden" onChange={(e) => e.target.files?.[0] && pick(e.target.files[0])} />
          <div className="flex items-center gap-2 mt-4 text-[13px] text-mute">
            Or try the demo:
            <Button size="sm" loading={busy === "run"} onClick={() => run({ demo: "clean" })}>Clean workbook</Button>
            <Button size="sm" loading={busy === "run"} onClick={() => run({ demo: "messy" })}>Messy workbook</Button>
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
