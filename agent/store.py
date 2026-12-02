"""SQLite persistence: users and roles, agent runs, messages and their approval state, audit log."""
import hashlib
import io
import json
import os
import secrets
import sqlite3
import zlib
from collections import OrderedDict
from datetime import datetime
from pathlib import Path

import pandas as pd

from .schema import DEFAULTS

DB = Path(os.getenv("APP_DB", Path(__file__).resolve().parents[1] / "data" / "app.db"))
ROLES = ("operator", "line_manager", "admin")

SCHEMA = """
create table if not exists users (username text primary key, display_name text, role text, email text,
    salt text, pw_hash text, active integer default 1);
create table if not exists settings (key text primary key, value text);
create table if not exists runs (id integer primary key autoincrement, created_at text, created_by text,
    source_name text, snapshot_date text, params text, summary text);
create table if not exists run_tables (run_id integer, name text, data text, primary key (run_id, name));
create table if not exists messages (id integer primary key autoincrement, run_id integer, kind text,
    ref text, recipient_role text, to_addr text, to_name text, subject text, opening text, table_html text,
    table_text text, closing text, facts text, attachment_name text, attachment blob,
    needs_manager integer, depends_on text, status text, drafted_by text, llm_used integer,
    check_note text, comment text, submitted_by text, approved_by text, created_at text, updated_at text, sent_at text);
create table if not exists audit (id integer primary key autoincrement, at text, username text, role text,
    action text, message_id integer, run_id integer, detail text);
create table if not exists mapping_profiles (id integer primary key autoincrement, table_name text,
    sheet_name text, signature text, headers text, mapping text, created_by text, created_at text,
    last_used text, uses integer default 0);
create table if not exists replies (id integer primary key autoincrement, received_at text, source text,
    from_addr text, subject text, body text, email_message_id text, matched_message integer, intent text,
    new_date text, changes text, summary text, method text, actions text);
create table if not exists trace (id integer primary key autoincrement, run_id integer, agent text, step text,
    detail text, status text, ms integer, at text, actor text);
create table if not exists files (id integer primary key autoincrement, created_at text, direction text, kind text,
    name text, mime text, size integer, sha256 text, path text, po_message_id integer, message_id integer,
    reply_id integer, read_note text);
"""
# columns added after the first release; added in place on older databases
MIGRATIONS = {"messages": {"email_message_id": "text", "supplier_status": "text", "supplier_note": "text",
                           "parent_message": "integer", "auto_reason": "text"}}


def now() -> str:
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def conn() -> sqlite3.Connection:
    DB.parent.mkdir(parents=True, exist_ok=True)
    c = sqlite3.connect(DB, check_same_thread=False)
    c.row_factory = sqlite3.Row
    c.executescript(SCHEMA)
    for table, cols in MIGRATIONS.items():
        have = {r["name"] for r in c.execute(f"pragma table_info({table})")}
        for col, typ in cols.items():
            if col not in have:
                c.execute(f"alter table {table} add column {col} {typ}")
    return c


# ---------- users ----------
def _hash(pw: str, salt: str) -> str:
    return hashlib.pbkdf2_hmac("sha256", pw.encode(), bytes.fromhex(salt), 200_000).hex()


def upsert_user(username, display_name, role, email, password=None):
    assert role in ROLES, role
    with conn() as c:
        row = c.execute("select salt, pw_hash from users where username=?", (username,)).fetchone()
        salt, h = (row["salt"], row["pw_hash"]) if row else (None, None)
        if password:
            salt = secrets.token_hex(16)
            h = _hash(password, salt)
        c.execute("insert or replace into users values (?,?,?,?,?,?,1)", (username, display_name, role, email, salt, h))


def bootstrap_users():
    """On a fresh server (empty database), create the demo accounts from secrets / environment variables."""
    with conn() as c:
        if c.execute("select count(*) from users").fetchone()[0]:
            return
    spec = [("operator", "Olivia (operator)", "operator", "", "DEMO_OPERATOR_PASSWORD"),
            ("manager", "Max (line manager)", "line_manager", os.getenv("DEMO_MANAGER_EMAIL", ""), "DEMO_MANAGER_PASSWORD"),
            ("admin", "Ada (admin)", "admin", "", "DEMO_ADMIN_PASSWORD")]
    for u, name, role, email, var in spec:
        if os.getenv(var):
            upsert_user(u, name, role, email, os.environ[var])
    if os.getenv("ADMIN_EMAIL") and os.getenv("ADMIN_PASSWORD"):
        upsert_user(os.environ["ADMIN_EMAIL"], os.getenv("ADMIN_NAME", "Admin"), "admin", os.environ["ADMIN_EMAIL"],
                    os.environ["ADMIN_PASSWORD"])


def check_login(username: str, password: str):
    """Sign in with the username or the email address (case-insensitive)."""
    with conn() as c:
        row = c.execute("select * from users where active=1 and (lower(username)=lower(?) or lower(email)=lower(?))",
                        (username.strip(), username.strip())).fetchone()
    if row and row["salt"] and secrets.compare_digest(_hash(password, row["salt"]), row["pw_hash"]):
        return dict(row)
    return None


def change_password(username: str, old: str, new: str) -> bool:
    with conn() as c:
        row = c.execute("select * from users where username=?", (username,)).fetchone()
    if not row or not secrets.compare_digest(_hash(old, row["salt"]), row["pw_hash"]):
        return False
    upsert_user(row["username"], row["display_name"], row["role"], row["email"], new)
    return True


def set_active(username: str, active: bool):
    with conn() as c:
        c.execute("update users set active=? where username=?", (int(active), username))


def users() -> pd.DataFrame:
    with conn() as c:
        return pd.read_sql("select username, display_name, role, email, active from users order by role", c)


def users_with_role(role: str) -> list[dict]:
    with conn() as c:
        return [dict(r) for r in c.execute("select * from users where role=? and active=1", (role,))]


# ---------- settings ----------
def settings() -> dict:
    with conn() as c:
        stored = {r["key"]: json.loads(r["value"]) for r in c.execute("select * from settings")}
    for w, d in (("safety_weeks", "safety_days"), ("overstock_weeks", "overstock_days")):
        weeks = stored.pop(w, None)            # saved before the unit was days: a week is 7 days
        if weeks is not None and d not in stored:
            v = float(weeks) * 7
            stored[d] = int(v) if v.is_integer() else v
    return {**DEFAULTS, **stored}


def save_setting(key, value):
    with conn() as c:
        c.execute("insert or replace into settings values (?,?)", (key, json.dumps(value)))


# ---------- runs ----------
def save_run(user, source_name, snapshot, params, summary, tables: dict[str, pd.DataFrame]) -> int:
    with conn() as c:
        cur = c.execute("insert into runs (created_at, created_by, source_name, snapshot_date, params, summary) "
                        "values (?,?,?,?,?,?)", (now(), user, source_name, str(snapshot), json.dumps(params),
                                                 json.dumps(summary)))
        rid = cur.lastrowid
        for name, df in tables.items():
            c.execute("insert into run_tables values (?,?,?)", (rid, name, _pack(name, df)))
    return rid


PARQUET_TABLES = {"input_forecast"}     # the sales history: large, and every reader parses its dates anyway


def _pack(name: str, df: pd.DataFrame) -> bytes:
    """Parquet for the big sales history (fast to read back at 10,000+ series); for the other tables the same JSON
    as before, compressed (about a tenth of the size). Old rows stay plain text and still read."""
    if name in PARQUET_TABLES:
        try:
            buf = io.BytesIO()
            df.to_parquet(buf, index=False)
            return b"PQ1" + buf.getvalue()
        except Exception:                      # a column Parquet can't hold (mixed types): fall back to JSON
            pass
    return zlib.compress(df.to_json(orient="split", date_format="iso").encode("utf-8"), 6)


def supersede(run_id: int, keep: list[int] | None = None) -> int:
    """A new stock count replaces the plan: close the open plan drafts (not reply follow-ups) of earlier runs whose
    stock count is the same day or older: the agent's plan messages, its change and cancellation notices, and
    transfers a person asked the chat for. keep: ids that stay open (e.g. unchanged and already with the manager)."""
    keep = [int(x) for x in (keep or [])] or [-1]
    with conn() as c:
        snap = c.execute("select snapshot_date from runs where id=?", (run_id,)).fetchone()
        cur = c.execute("update messages set status='superseded', comment=?, updated_at=? where run_id < ? and "
                        "(drafted_by in ('agent','agent (change)','agent (cancel)') or drafted_by like 'agent (asked by%') "
                        "and status in ('draft','returned','pending_manager','approved_waiting') "
                        f"and id not in ({','.join('?' * len(keep))}) "
                        "and run_id in (select id from runs where substr(snapshot_date,1,10) <= substr(?,1,10))",
                        (f"replaced by the plan of run {run_id}", now(), run_id, *keep,
                         str(snap[0]) if snap else "9999"))
        return cur.rowcount


def update_run_summary(run_id: int, summary: dict):
    with conn() as c:
        c.execute("update runs set summary=? where id=?", (json.dumps(summary, default=str), run_id))


def newest_snapshot() -> str | None:
    """The latest stock-count date any plan was made from."""
    with conn() as c:
        r = c.execute("select max(substr(snapshot_date,1,10)) from runs").fetchone()
        return r[0] if r and r[0] else None


def unstick_sending(minutes: int = 10) -> int:
    """At start-up: an item left in 'sending' (the process stopped mid-send) goes to Problems for a person to check."""
    cut = (pd.Timestamp(now()) - pd.Timedelta(minutes=minutes)).strftime("%Y-%m-%d %H:%M:%S")
    with conn() as c:
        cur = c.execute("update messages set status='send_failed', comment='stopped while sending: check whether it "
                        "went out before sending again', updated_at=? where status='sending' and updated_at < ?",
                        (now(), cut))
        return cur.rowcount


def claim(mid: int, from_statuses, to_status: str = "sending") -> bool:
    """Move a message on only if it is still in one of from_statuses: two people acting at once can't both win."""
    st = [from_statuses] if isinstance(from_statuses, str) else list(from_statuses)
    with conn() as c:
        cur = c.execute(f"update messages set status=?, updated_at=? where id=? and status in ({','.join('?' * len(st))})",
                        (to_status, now(), mid, *st))
        return cur.rowcount == 1


def delete_run(run_id: int):
    """Remove a run that failed half-way, so no half-built plan is shown. Anything it already sent is kept, with the run."""
    with conn() as c:
        if c.execute("select count(*) from messages where run_id=? and status in ('sent','sending')", (run_id,)).fetchone()[0]:
            c.execute("update messages set status='superseded', comment='the run stopped half-way' where run_id=? "
                      "and status in ('draft','returned','pending_manager','approved_waiting')", (run_id,))
            return
        for t in ("run_tables", "messages", "trace"):
            c.execute(f"delete from {t} where run_id=?", (run_id,))
        c.execute("delete from runs where id=?", (run_id,))


def runs() -> pd.DataFrame:
    with conn() as c:
        return pd.read_sql("select * from runs order by id desc", c)


_RUN_TABLES: "OrderedDict[tuple, pd.DataFrame]" = OrderedDict()     # a saved run never changes: parse each table once


def run_table(run_id: int, name: str) -> pd.DataFrame:
    with conn() as c:
        made = c.execute("select created_at from runs where id=?", (run_id,)).fetchone()
        key = (DB, int(run_id), name, made["created_at"] if made else None)   # a demo reset can reuse run ids
        if key in _RUN_TABLES:
            _RUN_TABLES.move_to_end(key)
            return _RUN_TABLES[key].copy()                 # a copy: callers may change their frame
        row = c.execute("select data from run_tables where run_id=? and name=?", (run_id, name)).fetchone()
    if not row:
        return pd.DataFrame()
    raw = row["data"]
    if isinstance(raw, (bytes, bytearray)) and raw[:3] == b"PQ1":
        df = pd.read_parquet(io.BytesIO(raw[3:]))
    else:
        text = zlib.decompress(raw).decode("utf-8") if isinstance(raw, (bytes, bytearray)) else raw
        # dtype=False: IDs such as "007" stay text instead of becoming 7
        df = pd.read_json(io.StringIO(text), orient="split", dtype=False)
    _RUN_TABLES[key] = df
    while len(_RUN_TABLES) > 60:
        _RUN_TABLES.popitem(last=False)
    return df.copy()


# ---------- messages ----------
COLS = ("run_id kind ref recipient_role to_addr to_name subject opening table_html table_text closing facts "
        "attachment_name attachment needs_manager depends_on status drafted_by llm_used check_note "
        "parent_message").split()


def add_message(**m) -> int:
    m.setdefault("created_at", now())
    m["updated_at"] = m["created_at"]
    keys = [k for k in COLS if k in m] + ["created_at", "updated_at"]
    with conn() as c:
        cur = c.execute(f"insert into messages ({','.join(keys)}) values ({','.join('?' * len(keys))})",
                        [m[k] for k in keys])
        return cur.lastrowid


def messages(run_id=None, status=None) -> pd.DataFrame:
    q, args = "select * from messages where 1=1", []
    if run_id is not None:
        q += " and run_id=?"; args.append(run_id)
    if status is not None:
        statuses = [status] if isinstance(status, str) else list(status)
        q += f" and status in ({','.join('?' * len(statuses))})"; args += statuses
    with conn() as c:
        return pd.read_sql(q + " order by id", c, params=args)


def message(mid: int) -> dict:
    with conn() as c:
        return dict(c.execute("select * from messages where id=?", (mid,)).fetchone())


def update_message(mid: int, **fields):
    fields["updated_at"] = now()
    with conn() as c:
        c.execute(f"update messages set {', '.join(f'{k}=?' for k in fields)} where id=?", [*fields.values(), mid])


# ---------- audit ----------
def log(user: dict | None, action: str, message_id=None, run_id=None, detail=""):
    with conn() as c:
        c.execute("insert into audit (at, username, role, action, message_id, run_id, detail) values (?,?,?,?,?,?,?)",
                  (now(), (user or {}).get("username", "system"), (user or {}).get("role", "system"), action,
                   message_id, run_id, detail))


def audit_for(message_id: int) -> pd.DataFrame:
    with conn() as c:
        return pd.read_sql("select * from audit where message_id=? order by id", c, params=[message_id])


def audit(limit=300) -> pd.DataFrame:
    with conn() as c:
        return pd.read_sql("select * from audit order by id desc limit ?", c, params=[limit])


# ---------- supplier replies ----------
def add_reply(**r) -> int:
    r.setdefault("received_at", now())
    keys = list(r)
    with conn() as c:
        return c.execute(f"insert into replies ({','.join(keys)}) values ({','.join('?' * len(keys))})",
                         [r[k] for k in keys]).lastrowid


def replies() -> pd.DataFrame:
    with conn() as c:
        return pd.read_sql("select * from replies order by id desc", c)


def known_reply_ids() -> set[str]:
    with conn() as c:
        return {r[0] for r in c.execute("select email_message_id from replies where email_message_id is not null")}


def our_message_ids() -> set[str]:
    """Message-IDs of the emails this copy of the app sent and the replies it read: a thread is ours if it cites one."""
    with conn() as c:
        sent = {r[0] for r in c.execute("select email_message_id from messages where coalesce(email_message_id, '') != ''")}
    return sent | known_reply_ids()


# ---------- mapping memory ----------
def _sig(headers) -> str:
    from .mapping import norm
    return "|".join(sorted(norm(h) for h in headers))


def find_profile(table: str, headers: list[str]):
    """A saved mapping for this table whose layout matches the uploaded sheet (same headers, or 90% the same)."""
    sig = _sig(headers)
    have = set(sig.split("|"))
    with conn() as c:
        rows = [dict(r) for r in c.execute("select * from mapping_profiles where table_name=? order by id desc", (table,))]
    for r in rows:
        mapping = json.loads(r["mapping"])
        cols = {v for v in mapping.values() if v}
        saved = set(r["signature"].split("|"))
        overlap = len(have & saved) / max(len(have | saved), 1)
        if (r["signature"] == sig or overlap >= 0.9) and cols <= set(headers):
            with conn() as c:
                c.execute("update mapping_profiles set uses=uses+1, last_used=? where id=?", (now(), r["id"]))
            return r["id"], mapping
    return None


def save_profile(table: str, sheet: str, headers: list[str], mapping: dict, username: str) -> int:
    sig = _sig(headers)
    with conn() as c:
        row = c.execute("select id from mapping_profiles where table_name=? and signature=?", (table, sig)).fetchone()
        if row:
            c.execute("update mapping_profiles set mapping=?, sheet_name=?, created_by=?, created_at=? where id=?",
                      (json.dumps(mapping), sheet, username, now(), row["id"]))
            return row["id"]
        return c.execute("insert into mapping_profiles (table_name, sheet_name, signature, headers, mapping, created_by,"
                         " created_at) values (?,?,?,?,?,?,?)",
                         (table, sheet, sig, json.dumps(headers, ensure_ascii=False), json.dumps(mapping), username,
                          now())).lastrowid


def profiles() -> pd.DataFrame:
    with conn() as c:
        return pd.read_sql("select id, table_name, sheet_name, mapping, created_by, created_at, last_used, uses "
                           "from mapping_profiles order by id desc", c)


def delete_profile(pid: int):
    with conn() as c:
        c.execute("delete from mapping_profiles where id=?", (pid,))
