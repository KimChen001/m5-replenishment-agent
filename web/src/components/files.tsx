"use client";

import clsx from "clsx";
import { Download, File as FileIcon, FileSpreadsheet, FileText, ImageIcon, Mail } from "lucide-react";
import { useState } from "react";
import { agoText, download } from "@/lib/api";

export type FileCard = {
  id: number; name: string; kind: "email" | "attachment"; direction: "in" | "out"; size: number; mime: string; at: string;
  fingerprint: string; note?: string | null; reply_id?: number | null; message_id?: number | null;
};

const size = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`);

function Icon({ f }: { f: FileCard }) {
  const n = f.name.toLowerCase();
  const I = f.kind === "email" ? Mail : /\.(xlsx|xls|xlsm|csv)$/.test(n) ? FileSpreadsheet : n.endsWith(".pdf") ? FileText
    : f.mime.startsWith("image/") ? ImageIcon : FileIcon;
  return <I className="size-4 shrink-0 text-ink-3" strokeWidth={1.75} aria-hidden="true" />;
}

/** Every original on one order: what the supplier sent and what we sent, kept as they were, with fingerprints. */
export function FilesCard({ files, poId, poRef }: { files: FileCard[]; poId: number | null; poRef?: string | null }) {
  const [more, setMore] = useState(false);
  const [err, setErr] = useState("");
  if (!files.length) return null;
  // what matters first: everything from the supplier, the order itself and its Excel; store notices fold away
  const key = (f: FileCard) => f.direction === "in" || f.kind === "attachment" || (poRef ? f.name === `${poRef}.eml` : false);
  const main = files.filter(key).sort((a, b) => (a.direction === b.direction ? b.id - a.id : a.direction === "in" ? -1 : 1));
  const rest = files.filter((f) => !key(f));
  const shown = more ? [...main, ...rest] : main;
  const get = (path: string, name: string) => download(path, name).catch((e) => setErr((e as Error).message));

  return (
    <section aria-label="Original files">
      <div className="flex items-baseline justify-between gap-4 pb-2">
        <h3 className="text-14 font-semibold">
          Files on {poRef ? <span className="code">{poRef}</span> : "this message"}
          <span className="ml-2 text-12 font-normal text-ink-3">originals, kept as they were</span>
        </h3>
        {poId && (
          <button onClick={() => get(`/orders/${poId}/files.zip`, `${poRef ?? "order"}_originals.zip`)}
            className="inline-flex items-center gap-1 text-12 font-medium text-ink-2 hover:text-ink shrink-0">
            <Download className="size-3.5" strokeWidth={1.75} />Download all
          </button>
        )}
      </div>
      <ul className="border-t border-line">
        {shown.map((f) => (
          <li key={f.id} className="border-b border-line">
            <button onClick={() => get(`/files/${f.id}`, f.name)} title="Download the original"
              className="w-full text-left grid grid-cols-[16px_minmax(0,1fr)_auto] gap-x-3 items-start py-3 px-1 hover:bg-subtle transition-colors">
              <span className="mt-0.5"><Icon f={f} /></span>
              <span className="min-w-0">
                <span className="block truncate text-14">
                  <span className="font-medium">{f.kind === "email" ? (f.direction === "in" ? (f.name.startsWith("store_") ? "Store's original message" : "Supplier's original message") : f.name) : f.name}</span>
                  <span className="text-ink-3"> · {size(f.size)} · {agoText(f.at)}</span>
                </span>
                <span className={clsx("block mt-0.5 text-12 truncate", f.note?.includes("person") ? "text-warn-ink" : "text-ink-3")}>
                  {f.note ? `${f.note} · ` : ""}fingerprint {f.fingerprint}
                </span>
              </span>
              <span className="text-12 text-ink-3 whitespace-nowrap mt-0.5">
                {f.direction === "in" ? (f.name.startsWith("store_") ? "From the store" : "From the supplier") : "We sent"}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {!!rest.length && (
        <button onClick={() => setMore(!more)} className="mt-2 text-12 font-medium text-ink-2 hover:text-ink">
          {more ? "Show less" : `+ ${rest.length} more email${rest.length > 1 ? "s" : ""} we sent about this order (store notices, notes)`}
        </button>
      )}
      {err && <p className="mt-2 text-12 text-risk-ink">{err}</p>}
    </section>
  );
}
