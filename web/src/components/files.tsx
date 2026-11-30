"use client";

import clsx from "clsx";
import { Download, File as FileIcon, FileSpreadsheet, FileText, ImageIcon, Mail } from "lucide-react";
import { useState } from "react";
import { agoText, download } from "@/lib/api";
import { Card } from "./ui";

export type FileCard = {
  id: number; name: string; kind: "email" | "attachment"; direction: "in" | "out"; size: number; mime: string; at: string;
  fingerprint: string; note?: string | null; reply_id?: number | null; message_id?: number | null;
};

const size = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`);

function Icon({ f }: { f: FileCard }) {
  const n = f.name.toLowerCase();
  const I = f.kind === "email" ? Mail : /\.(xlsx|xls|xlsm|csv)$/.test(n) ? FileSpreadsheet : n.endsWith(".pdf") ? FileText
    : f.mime.startsWith("image/") ? ImageIcon : FileIcon;
  return (
    <span className={clsx("size-8 rounded-lg grid place-items-center shrink-0", f.direction === "in" ? "bg-info-50 text-info-700" : "bg-brand-50 text-brand-700")}>
      <I className="size-4" />
    </span>
  );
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
    <Card className="overflow-hidden text-[13.5px]">
      <div className="flex items-center justify-between px-5 pt-4 pb-2">
        <div className="text-[12px] text-mute">Files on {poRef ?? "this message"} <span className="opacity-70">· originals, kept as they were</span></div>
        {poId && (
          <button onClick={() => get(`/orders/${poId}/files.zip`, `${poRef ?? "order"}_originals.zip`)}
            className="text-[12.5px] text-brand-700 font-medium flex items-center gap-1"><Download className="size-3.5" />Download all</button>
        )}
      </div>
      <ul className="divide-y divide-line">
        {shown.map((f) => (
          <li key={f.id}>
            <button onClick={() => get(`/files/${f.id}`, f.name)} title="Download the original"
              className="w-full text-left flex items-center gap-3 px-5 py-2.5 hover:bg-canvas">
              <Icon f={f} />
              <div className="flex-1 min-w-0">
                <div className="truncate"><span className="font-medium">{f.kind === "email" ? (f.direction === "in" ? (f.name.startsWith("store_") ? "Store's original message" : "Supplier's original message") : f.name) : f.name}</span>
                  <span className="text-mute"> · {size(f.size)} · {agoText(f.at)}</span></div>
                <div className={clsx("text-[12px] truncate", f.note?.startsWith("read") ? "text-brand-700" : f.note?.includes("person") ? "text-warn-700" : "text-mute")}>
                  {f.note ? `${f.note} · ` : ""}fingerprint {f.fingerprint}
                </div>
              </div>
              <span className={clsx("text-[11.5px] px-2 py-0.5 rounded-full shrink-0", f.direction === "in" ? "bg-info-50 text-info-700" : "bg-brand-50 text-brand-700")}>
                {f.direction === "in" ? (f.name.startsWith("store_") ? "from store" : "from supplier") : "we sent"}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {!!rest.length && (
        <button onClick={() => setMore(!more)} className="w-full text-left px-5 py-2.5 border-t border-line text-[12.5px] text-mute hover:text-ink">
          {more ? "Show less" : `+ ${rest.length} more email${rest.length > 1 ? "s" : ""} we sent about this order (store notices, notes)`}
        </button>
      )}
      {err && <div className="px-5 pb-3 text-[12.5px] text-risk-700">{err}</div>}
    </Card>
  );
}
