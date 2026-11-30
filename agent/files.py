"""Original files: every email we send or receive, and every attachment, kept exactly as it was and filed under its order.

Each file is written once under data/files/ and recorded with its SHA-256 fingerprint, so anyone can check later
that it has not changed since it arrived or left. Excel, CSV and PDFs with a text layer are read so the agent can
compare them with the order; there is no OCR, so scanned PDFs and photos are kept for a person to look at.
"""
import hashlib
import io
import os
import re
from datetime import datetime, timedelta
from pathlib import Path

import pandas as pd

from . import store

# a test copy of the database (APP_DB) files its originals next to itself, never in the repo
DIR = Path(os.getenv("FILES_DIR") or (Path(os.environ["APP_DB"]).resolve().parent / "files" if os.getenv("APP_DB")
                                      else Path(__file__).resolve().parents[1] / "data" / "files"))
TEXT_LIMIT = 6000          # characters of attachment text passed to the reader


def _safe(name: str) -> str:
    name = re.sub(r"[^\w.\- ]+", "_", name or "file").strip() or "file"
    return name[-120:]


def save(data: bytes, name: str, mime: str, direction: str, kind: str, po_message_id=None, message_id=None,
         reply_id=None, read_note: str | None = None) -> int:
    """direction: 'in' (from a supplier) or 'out' (we sent it). kind: 'email' (.eml / pasted text) or 'attachment'."""
    data = bytes(data or b"")
    sha = hashlib.sha256(data).hexdigest()
    sub = DIR / datetime.now().strftime("%Y-%m")
    sub.mkdir(parents=True, exist_ok=True)
    path = sub / f"{sha[:16]}_{_safe(name)}"
    if not path.exists():
        path.write_bytes(data)
    with store.conn() as c:
        return c.execute(
            "insert into files (created_at, direction, kind, name, mime, size, sha256, path, po_message_id, "
            "message_id, reply_id, read_note) values (?,?,?,?,?,?,?,?,?,?,?,?)",
            (store.now(), direction, kind, name, mime, len(data), sha, str(path.relative_to(DIR)),
             po_message_id, message_id, reply_id, read_note)).lastrowid


def _rows(where: str, args) -> list[dict]:
    with store.conn() as c:
        return [dict(r) for r in c.execute(f"select * from files where {where} order by id", args)]


def for_order(po_message_id: int) -> list[dict]:
    return _rows("po_message_id=?", (po_message_id,))


def for_reply(reply_id: int) -> list[dict]:
    return _rows("reply_id=?", (reply_id,))


def get(fid: int) -> tuple[dict, bytes] | None:
    r = _rows("id=?", (fid,))
    if not r:
        return None
    p = DIR / r[0]["path"]
    return (r[0], p.read_bytes()) if p.exists() else None


def unchanged(row: dict, data: bytes) -> bool:
    return hashlib.sha256(data).hexdigest() == row["sha256"]


def card(r: dict) -> dict:
    """A file as the web app shows it."""
    return {"id": r["id"], "name": r["name"], "kind": r["kind"], "direction": r["direction"], "size": r["size"],
            "mime": r["mime"], "at": r["created_at"], "fingerprint": r["sha256"][:4] + "…" + r["sha256"][-3:],
            "note": r.get("read_note"), "reply_id": r.get("reply_id"), "message_id": r.get("message_id")}


def read_text(name: str, mime: str, data: bytes) -> tuple[str | None, str]:
    """Text the agent can read from an attachment, and a short note on what happened. No OCR."""
    n = (name or "").lower()
    try:
        if n.endswith((".xlsx", ".xlsm", ".xls")):
            sheets = pd.read_excel(io.BytesIO(data), sheet_name=None)
            rows = sum(len(d) for d in sheets.values())
            text = "\n\n".join(f"Sheet {k}:\n{d.head(80).to_string(index=False)}" for k, d in sheets.items())
            return text[:TEXT_LIMIT], f"read: {rows} row{'s' if rows != 1 else ''} in {len(sheets)} sheet{'s' if len(sheets) != 1 else ''}"
        if n.endswith(".csv"):
            d = None
            for enc in ("utf-8-sig", "gb18030", "big5"):       # Chinese ERP exports are often GBK or Big5
                try:
                    d = pd.read_csv(io.BytesIO(data), encoding=enc)
                    break
                except (UnicodeDecodeError, ValueError):
                    continue
            if d is None:
                return None, "couldn't read this CSV's text encoding"
            return d.head(80).to_string(index=False)[:TEXT_LIMIT], f"read: {len(d)} row{'s' if len(d) != 1 else ''}"
        if n.endswith(".pdf") or mime == "application/pdf":
            from pypdf import PdfReader
            pdf = PdfReader(io.BytesIO(data))
            text = "\n".join((p.extract_text() or "") for p in pdf.pages[:10]).strip()
            if len(text) < 20:
                return None, "scanned PDF: kept for a person to look at (no OCR)"
            return text[:TEXT_LIMIT], f"read: {len(pdf.pages)} page{'s' if len(pdf.pages) != 1 else ''} of text"
        if n.endswith((".txt", ".eml")) or (mime or "").startswith("text/"):
            for enc in ("utf-8", "gb18030", "big5"):
                try:
                    return data.decode(enc)[:TEXT_LIMIT], "read"
                except UnicodeDecodeError:
                    continue
            return data.decode("utf-8", "replace")[:TEXT_LIMIT], "read (some characters unreadable)"
        if (mime or "").startswith("image/") or n.endswith((".png", ".jpg", ".jpeg", ".heic", ".gif")):
            return None, "image: kept for a person to look at (no OCR)"
    except Exception as e:
        return None, f"kept, but couldn't read it ({str(e)[:60]})"
    return None, "kept"


def purge(months: int) -> int:
    """Delete originals older than the retention period. Returns how many were removed."""
    if not months or months <= 0:
        return 0
    cut = (datetime.now() - timedelta(days=int(months) * 30.4)).strftime("%Y-%m-%d %H:%M:%S")
    old = _rows("created_at < ?", (cut,))
    for r in old:
        p = DIR / r["path"]
        with store.conn() as c:
            c.execute("delete from files where id=?", (r["id"],))
            still = c.execute("select count(*) from files where path=?", (r["path"],)).fetchone()[0]
        if not still and p.exists():
            p.unlink()
    return len(old)
