"""HTTP API for the web app. The business logic stays in agent/; this only adds auth, JSON and file upload.

    uvicorn api.main:app --port 8000 --reload
"""
import asyncio
import base64
import csv
import hashlib
import hmac
import io
import json
import math
import os
import re
import secrets
import threading
import time
import uuid
import zipfile
from contextlib import asynccontextmanager
from pathlib import Path

import pandas as pd
from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, Request, UploadFile
from fastapi.responses import JSONResponse, Response
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from agent import brief, chat as chat_agent, feed, files, llm, mailer, metrics, store, trace, workflow
from agent.emails import KIND_LABEL
from agent.mapping import map_workbook, read_sheets, summary as map_summary
from agent.workflow import NotAllowed

from . import alerts as stock_alerts, data as datasets

ROOT = Path(__file__).resolve().parents[1]
llm.load_env()
store.bootstrap_users()
def _secret() -> bytes:
    """Token signing key: APP_SECRET in production; locally a random key kept in data/.app_secret across restarts."""
    if os.getenv("APP_SECRET"):
        return os.environ["APP_SECRET"].encode()
    f = ROOT / "data" / ".app_secret"
    if not f.exists():
        f.write_text(secrets.token_hex(32))
    return f.read_text().strip().encode()


SECRET = _secret()
MAILBOX = {"checked_at": None, "error": None, "read": 0}
_mail_lock = threading.Lock()


def poll_mailbox() -> list[dict]:
    """One pass over the agent mailbox. Runs every minute in live mode, or when someone presses Check now."""
    if not _mail_lock.acquire(blocking=False):
        return []                                  # a pass is already running
    try:
        out = workflow.check_mailbox(workflow.AGENT)
        MAILBOX.update(checked_at=store.now(), error=None, read=MAILBOX["read"] + len(out))
        return out
    except Exception as e:                         # bad password, network: show it, keep polling
        MAILBOX.update(checked_at=store.now(), error=str(e)[:200])
        return []
    finally:
        _mail_lock.release()


def mailbox_info() -> dict:
    live, c = not mailer.dry_run(), mailer.config()
    return {"mode": "live" if live else "dry run", "address": c["user"] if live else None,
            "saved_address": c["user"] or None, "test_inbox": c["redirect"] or None,
            "every_s": int(os.getenv("MAIL_POLL_SECONDS", "60")), **MAILBOX}


def _background(fn, *args):
    """Run fn in a daemon thread and await its result. The default thread pool is joined when Python exits, so a
    mailbox check or model call in progress kept Ctrl-C from stopping the server; a daemon thread doesn't."""
    loop = asyncio.get_running_loop()
    fut = loop.create_future()

    def settle(ok, value):
        if not fut.done():
            fut.set_result(value) if ok else fut.set_exception(value)

    def run():
        try:
            out = (True, fn(*args))
        except BaseException as e:                # noqa: BLE001 - handed back to the awaiting task
            out = (False, e)
        try:
            loop.call_soon_threadsafe(settle, *out)
        except RuntimeError:                      # the server already stopped
            pass

    threading.Thread(target=run, daemon=True, name=f"bg-{getattr(fn, '__name__', 'task')}").start()
    return fut


def _read_sample():
    """Read the sample workbook once at start-up (~10 s for its 118,000 rows), so the demo's first run doesn't wait."""
    try:
        read_sheets(ROOT / "data" / DEMOS["sample"])
    except Exception:
        pass


@asynccontextmanager
async def lifespan(_app):
    every = int(os.getenv("MAIL_POLL_SECONDS", "60"))

    async def loop():
        last_purge = 0.0
        while True:
            if time.time() - last_purge > 86400:
                last_purge = time.time()
                await _background(files.purge, int(store.settings().get("keep_months") or 0))
            if not mailer.dry_run():
                await _background(poll_mailbox)
            try:                                          # suppliers silent for a day get a reminder draft
                await _background(workflow.remind_silent_suppliers)
            except Exception:
                pass
            await asyncio.sleep(max(every, 5))
    store.unstick_sending()                                       # nothing stays stuck in 'sending' after a restart
    probe = asyncio.ensure_future(_background(llm.probe))        # so the sidebar knows at once if the model is off
    warm = asyncio.ensure_future(_background(_read_sample))      # the first "Try it with the sample data" is quick
    task = asyncio.create_task(loop()) if every > 0 else None       # 0 = no polling (tests)
    yield
    probe.cancel()
    warm.cancel()
    if task:
        task.cancel()


app = FastAPI(title="Replenish API", lifespan=lifespan)


@app.exception_handler(NotAllowed)
def _not_allowed(_req, e: NotAllowed):
    return JSONResponse(status_code=403, content={"detail": f"Your role can't do this ({e})."})
app.add_middleware(CORSMiddleware, allow_origins=os.getenv("WEB_ORIGINS", "http://localhost:3000").split(","),
                   allow_methods=["*"], allow_headers=["*"])
STATUS = {"draft": "Waits for approval", "returned": "Returned to you", "pending_manager": "Waiting for line manager",
          "approved_waiting": "Approved, waits for its order", "sent": "Sent", "rejected": "Rejected",
          "send_failed": "Send failed", "superseded": "Replaced by a newer plan", "sending": "Sending"}


# ---------------- helpers ----------------
def clean(x):
    """JSON-safe: NaN -> None, numpy -> python."""
    if isinstance(x, dict):
        return {k: clean(v) for k, v in x.items()}
    if isinstance(x, (list, tuple)):
        return [clean(v) for v in x]
    if isinstance(x, float) and (math.isnan(x) or math.isinf(x)):
        return None
    if hasattr(x, "item") and not isinstance(x, (str, bytes)):
        try:
            return clean(x.item())
        except (ValueError, AttributeError):
            pass
    return x


def records(df: pd.DataFrame) -> list[dict]:
    return clean(df.to_dict("records")) if len(df) else []


def latest_run() -> int | None:
    r = store.runs()
    return int(r.iloc[0].id) if len(r) else None


# ---------------- auth ----------------
def make_token(username: str, hours=12) -> str:
    body = f"{username}|{int(time.time()) + hours * 3600}"
    sig = hmac.new(SECRET, body.encode(), hashlib.sha256).hexdigest()
    return base64.urlsafe_b64encode(f"{body}|{sig}".encode()).decode()


def current_user(authorization: str = Header(default="")) -> dict:
    try:
        raw = base64.urlsafe_b64decode(authorization.removeprefix("Bearer ").encode()).decode()
        username, exp, sig = raw.rsplit("|", 2)
        ok = hmac.compare_digest(sig, hmac.new(SECRET, f"{username}|{exp}".encode(), hashlib.sha256).hexdigest())
    except Exception:
        ok = False
    if not ok or int(exp) < time.time():
        raise HTTPException(401, "Sign in again.")
    with store.conn() as c:
        row = c.execute("select * from users where username=? and active=1", (username,)).fetchone()
    if not row:
        raise HTTPException(401, "Sign in again.")
    u = dict(row)
    return {k: u[k] for k in ("username", "display_name", "role", "email")}


class Login(BaseModel):
    username: str
    password: str


_FAILS: dict[str, list[float]] = {}             # sign-in name or client address -> times of recent wrong passwords
FAIL_LIMIT, FAIL_WINDOW, FAIL_WAIT = 5, 600, 30


def _login_wait(keys: list[tuple[str, int]]) -> int:
    """Seconds before the next try is allowed: after 5 wrong passwords in 10 minutes for one name (or 20 from one
    address), each try waits 30 s after the last wrong one. It slows guessing; someone who mistypes waits half a minute."""
    now, wait = time.time(), 0
    for k, limit in keys:
        ts = [t for t in _FAILS.get(k, []) if now - t < FAIL_WINDOW]
        _FAILS[k] = ts
        if len(ts) >= limit and now - ts[-1] < FAIL_WAIT:
            wait = max(wait, int(FAIL_WAIT - (now - ts[-1])) + 1)
    return wait


@app.post("/api/login")
def login(body: Login, request: Request):
    keys = [(f"name:{body.username.strip().lower()}", FAIL_LIMIT),
            (f"addr:{request.client.host if request.client else '-'}", FAIL_LIMIT * 4)]
    wait = _login_wait(keys)
    if wait:
        raise HTTPException(429, f"Too many wrong passwords. Try again in {wait} seconds.")
    u = store.check_login(body.username.strip(), body.password)
    if not u:
        for k, _ in keys:
            _FAILS.setdefault(k, []).append(time.time())
        raise HTTPException(401, "Wrong email, username or password.")
    _FAILS.pop(keys[0][0], None)
    store.log(u, "signed in")
    return {"token": make_token(u["username"]), "user": {k: u[k] for k in ("username", "display_name", "role", "email")}}


DEMO_ACCOUNTS = ("operator", "manager", "admin")


def _demo_accounts() -> list[dict]:
    if not store.settings().get("demo_switch"):
        return []
    u = store.users()
    u = u[u.username.isin(DEMO_ACCOUNTS) & (u.active == 1)] if len(u) else u
    order = {k: i for i, k in enumerate(DEMO_ACCOUNTS)}
    return sorted(({"username": r.username, "display_name": r.display_name, "role": r.role} for r in u.itertuples()),
                  key=lambda x: order[x["username"]])


@app.get("/api/demo/accounts")
def demo_accounts():
    """The demo accounts one click away, when the admin has switched demo switching on (never on a shared server)."""
    return _demo_accounts()


class DemoSwitch(BaseModel):
    username: str


@app.post("/api/demo/switch")
def demo_switch(body: DemoSwitch):
    acc = {a["username"]: a for a in _demo_accounts()}
    if not acc:
        raise HTTPException(403, "Switching between demo accounts is off in Settings.")
    if body.username not in acc:
        raise HTTPException(400, "Only the demo accounts can be switched to.")
    store.log({"username": body.username, "role": acc[body.username]["role"]}, "signed in (demo switch)")
    return {"token": make_token(body.username), "user": acc[body.username]}


@app.get("/api/me")
def me(user=Depends(current_user)):
    needs = inbox_items(user)[1]["needs"]
    s = store.settings()
    return {"user": user, "needs_you": needs, "autonomy": autonomy_text(s), "auto_enabled": bool(s.get("auto_enabled", 1)),
            "mail": "dry run" if mailer.dry_run() else "live", "llm": llm.model_name() if llm.available() else None,
            "llm_status": llm.status()}


def autonomy_text(s: dict) -> str:
    if not s.get("auto_enabled", 1):
        return "Automatic sending is off: every email waits for a person."
    parts = []
    if s.get("auto_store_notices"):
        parts.append("store notices")
    if s.get("auto_internal"):
        parts.append("notes to the line manager")
    lim = min(float(s.get("auto_po_limit") or 0), float(s["approval_threshold"]))
    if lim > 0:
        parts.append(f"orders up to {brief.money(lim)}")
    if not parts:
        return "Asks a person before every email."
    return "Sends " + ", ".join(parts[:-1]) + (" and " if len(parts) > 1 else "") + parts[-1] + " on its own."


# ---------------- agent (conversation) ----------------
def _with_reply(cards: list[dict], r: pd.DataFrame) -> list[dict]:
    """A follow-up drafted from a supplier reply links to that reply, where the person answers it."""
    owner = {int(i): int(x["id"]) for x in (r.to_dict("records") if len(r) else []) for i in json.loads(x.get("actions") or "[]")}
    return [{**c, "reply_id": owner.get(int(c["id"]))} for c in cards]


def _home_needs(user) -> list[dict]:
    """The Inbox's Needs list (all runs, replies folded with their follow-ups), most urgent first."""
    items = [i for i in inbox_items(user)[0] if i["tab"] == "needs"]
    items.sort(key=lambda i: (i["type"] != "reply", -float(i.get("rank") or 0)))
    return [{**i, "reply_id": i["id"]} if i["type"] == "reply" else i for i in items]


def plan_counts(m: pd.DataFrame) -> dict:
    """What this run drafted, by kind (the week's plan)."""
    if not len(m):
        return {}
    first = m[(m.drafted_by == "agent") & (m.status != "superseded")]
    already = m[(m.drafted_by == "agent") & (m.status == "superseded") & (m.kind != "escalation")
                & m.comment.fillna("").str.startswith("already sent")]
    k = lambda kind: int((first.kind == kind).sum())   # noqa: E731
    val = sum(json.loads(f).get("total", 0) for f in first[first.kind == "supplier_po"].facts)
    tr = [json.loads(f) for f in first[first.kind == "transfer"].facts]
    saved = sum(t.get("buy_cost", 0) - t.get("transport_cost", 0) for t in tr if t.get("buy_cost"))
    return {"orders": k("supplier_po"), "order_value": brief.money(val), "transfers": k("transfer"),
            "transfer_saving": brief.money(saved) if saved > 0 else None,
            "notices": k("store_arrival"), "overstock": k("overstock_plan"), "already_sent": int(len(already))}


def outcome_counts(m: pd.DataFrame, user) -> dict:
    """Where every message of this run is now: sent by the agent, approved by people, waiting, needs you, failed."""
    if not len(m):
        return {}
    needs = brief.NEEDS[user["role"]]
    sent = m[m.status == "sent"]
    return {"auto": int((sent.approved_by == "agent").sum()), "approved": int((sent.approved_by != "agent").sum()),
            "needs": int(m.status.isin(needs).sum()),
            "waiting": int((m.status.isin(["pending_manager", "approved_waiting", "draft", "returned"])
                            & ~m.status.isin(needs)).sum()),
            "failed": int((m.status == "send_failed").sum()),
            # approved by a person (sent, with the line manager, or queued to go): the finale's count
            "by_people": int((m.submitted_by.notna() & (m.submitted_by != "agent")
                              & m.status.isin(["sent", "pending_manager", "approved_waiting"])).sum()),
            "with_manager": int((m.status == "pending_manager").sum())}


def _n(n: int, one: str, many: str) -> str:
    return f"{n} {one if n == 1 else many}"


def done_counts(m: pd.DataFrame) -> list[dict]:
    """What the agent sent on its own in this run, grouped the way a person would say it."""
    a = m[(m.submitted_by == "agent")] if len(m) else m
    if not len(a):
        return []
    sent = a[a.status == "sent"]
    k = lambda *ks: int(sent.kind.isin(ks).sum())   # noqa: E731
    po_val = sum(json.loads(f).get("total", 0) for f in sent[sent.kind == "supplier_po"].facts)
    rows = [(k("supplier_po"), "purchase order", "purchase orders", brief.money(po_val)),
            (k("store_arrival"), "delivery notice to a store", "delivery notices to stores", ""),
            (k("store_update"), "delivery change after a supplier replied", "delivery changes after supplier replies", ""),
            (k("escalation", "supplier_issue"), "note to the line manager", "notes to the line manager", ""),
            (k("doc_request"), "request for a confirmation document", "requests for confirmation documents", ""),
            (k("supplier_reminder"), "reminder to a supplier", "reminders to suppliers", ""),
            (int((a.status == "approved_waiting").sum()), "notice waits for its order", "notices wait for their order", "")]
    return [{"n": n, "text": (one if n == 1 else many), "extra": extra} for n, one, many, extra in rows if n]


@app.get("/api/agent")
def agent_home(user=Depends(current_user)):
    rid = latest_run()
    if rid is None:
        return {"run": None}
    run = store.runs().iloc[0]
    sm = brief.summary(rid)
    events = []
    m = store.messages(run_id=rid)
    r = store.replies()
    if len(r) and len(m):
        r = r[r.matched_message.isin(m.id)]
        for x in r.head(6).to_dict("records"):
            events.append({"at": x["received_at"], "text": f"{x.get('summary') or 'Supplier replied.'}",
                           "intent": x.get("intent"), "actions": json.loads(x.get("actions") or "[]")})
    inputs = {k: int(len(store.run_table(rid, f"input_{k}"))) for k in ("inventory", "items", "suppliers", "transport", "contacts")}
    return clean({"run": {"id": rid, "snapshot": run.snapshot_date, "source": run.source_name, "at": run.created_at},
                  "inputs": inputs,
                  "summary": {k: v for k, v in sm.items() if k != "top"}, "top": sm["top"], "done": done_counts(m),
                  "plan": plan_counts(m), "outcome": outcome_counts(m, user),
                  "forecast": json.loads(run.summary or "{}").get("forecast"),
                  "dates": {"moved": json.loads(run.summary or "{}").get("moved_days", 0),
                            "file": json.loads(run.summary or "{}").get("file_date")},
                  "notes": [n for n in store.run_table(rid, "notes").get("note", pd.Series(dtype=str)).tolist() if n],
                  "auto_enabled": bool(store.settings().get("auto_enabled", 1)),
                  "did": brief.did(rid), "decide": _home_needs(user), "noticed": brief.noticed(rid),
                  "events": events, "autonomy": autonomy_text(store.settings()),
                  "pipeline": {k: v for k, v in trace.pipeline(rid).items() if k != "events"}})


class Ask(BaseModel):
    question: str


ASK_SYSTEM = ("You are Replenish, a replenishment agent for a grocery chain, talking to a store operations colleague. "
              "Answer the question in 1-4 short sentences, in the user's language, using ONLY the facts in CONTEXT (the "
              "latest plan). Write plainly: never show field names such as lost_sales_risk or days_of_supply; say "
              "'sales at risk', 'days of stock left', 'runs out on'. Write money as $382 and round to whole units or one "
              "decimal. Use the per-store totals in CONTEXT.stores for questions about stores; an item belongs to the "
              "store named in its own row. Never compute new totals or invent dates, items or suppliers. If the facts do "
              "not answer the question, say what you would need. Answer in JSON: {\"answer\": \"...\", \"items\": [item_id, ...]}.")


@app.post("/api/agent/ask")
def ask(body: Ask, user=Depends(current_user)):
    rid = latest_run()
    if rid is None:
        return {"answer": "Upload a stock file first, then ask me about it."}
    if not llm.available():
        return {"answer": "The language model is off, so I can only show the plan. Open Inbox or Insights."}
    pos = store.run_table(rid, "positions")
    ctx = {"summary": {k: v for k, v in brief.summary(rid).items() if k != "top"},
           "positions": records(pos[["item_id", "store_id", "status", "on_hand", "on_order", "avg_daily_forecast",
                                     "days_of_supply", "lead_time_days", "stockout_date", "transfer_in", "order_units",
                                     "lost_sales_risk", "excess_value"]].round(2)),
           "stores": [{k: s[k] for k in ("store", "counts", "sales_at_risk", "excess_value", "revenue_28d", "critical_items")}
                      for s in datasets.stores(rid)["stores"]],
           "purchase_orders": records(store.run_table(rid, "purchase_orders")),
           "transfers": records(store.run_table(rid, "transfers")),
           "waiting_for_people": [{k: c[k] for k in ("title", "value", "why", "status")}
                                  for c in brief.decide("admin", rid)]}
    try:
        out = llm.chat_json(ASK_SYSTEM, json.dumps({"CONTEXT": ctx, "QUESTION": body.question[:500]}, default=str))
    except Exception:
        return {"answer": OFF_TEXT if not llm.available() else "I couldn't finish that. Try again."}
    store.log(user, "asked the agent", run_id=rid, detail=body.question[:200])
    return {"answer": str(out.get("answer", ""))[:1200], "items": out.get("items", [])[:10]}


OFF_TEXT = "The language model is off, so I can't use my tools. Open Inbox or Data instead."


class ChatReq(BaseModel):
    messages: list[dict]


@app.post("/api/agent/chat")
def agent_chat(body: ChatReq, user=Depends(current_user)):
    """The chat agent calls tools to answer and proposes actions; it never acts without a person's confirmation."""
    if not llm.available():
        return {"answer": OFF_TEXT, "steps": [], "tables": [], "proposals": []}
    try:
        if latest_run() is None:                   # before the first upload: how the app works, no stock numbers
            out = chat_agent.guide(body.messages, user, store.settings())
            store.log(user, "asked the agent", detail=str(body.messages[-1].get("content", ""))[:200])
            return clean(out)
        out = chat_agent.run(body.messages, user)
    except Exception:
        return {"answer": (f"{OFF_TEXT}" if not llm.available() else
                           "I couldn't finish that. Try again or ask differently."),
                "steps": [], "tables": [], "proposals": []}
    store.log(user, "asked the agent", run_id=latest_run(), detail=str(body.messages[-1].get("content", ""))[:200])
    return clean(out)


class Act(BaseModel):
    action: str
    args: dict


@app.post("/api/agent/act")
def agent_act(body: Act, user=Depends(current_user)):
    """Runs an action the agent proposed, after the person confirmed it, with the usual role checks."""
    a = body.args
    try:
        if body.action == "draft_transfer":
            mid = workflow.draft_transfer(user, int(a["run_id"]), a["item_id"], a["from_store"], a["to_store"],
                                          int(a["units"]), a.get("reason", ""), use_llm=llm.available())
            return {"ok": True, "message_id": mid,
                    "text": "Drafted. It's in your Inbox; after you approve it, the line manager signs off."}
        if body.action == "approve":
            mid = int(a["message_id"])
            m = store.message(mid)
            res = (workflow.manager_approve(user, mid) if m["status"] == "pending_manager"
                   else workflow.operator_approve(user, mid))
            return {"ok": True, "message_id": mid, "text": STATUS.get(res, res)}
    except NotAllowed as e:
        raise HTTPException(400, str(e))
    except (KeyError, ValueError, TypeError) as e:
        raise HTTPException(400, f"Missing or wrong detail: {e}")
    raise HTTPException(400, "Unknown action.")


@app.get("/api/runs/{rid}/trace")
def run_trace(rid: str, user=Depends(current_user)):
    run_id = latest_run() if rid == "latest" else int(rid)
    if run_id is None:
        return {"run_id": None}
    r = store.runs().set_index("id").loc[run_id]
    return clean({**trace.pipeline(run_id), "run": {"id": run_id, "snapshot": r.snapshot_date, "source": r.source_name,
                                                   "by": r.created_by, "at": r.created_at}})


PLAN_INPUT_ERRORS = ("This stock count is from", "The forecast sheet runs from", "The forecast holds several models",
                     "No forecast for this stock count")


# ---------------- shared forecast feed ----------------
@app.get("/api/forecasts")
def forecast_feed(user=Depends(current_user)):
    """What the shared forecast holds (None until the forecasting side sends one)."""
    return {"feed": feed.info()}


@app.post("/api/forecasts")
def forecast_feed_upload(file: UploadFile = File(...), user=Depends(current_user)):
    """The forecasting side (a model job or an admin) sends the forecast for every item and store: CSV, CSV.gz or
    Parquet with item_id, store_id, date, forecast_units [, model, actual_units]. It replaces the previous one."""
    workflow.require(user, "admin")
    data = file.file.read()
    if len(data) > 800_000_000:
        raise HTTPException(413, "This file is over 800 MB: send it as Parquet or gzip the CSV.")
    try:
        df = feed.read_upload(data, file.filename or "forecast.csv")
        note = feed.save(df, user["username"], file.filename or "forecast")
    except ValueError as e:
        raise HTTPException(400, str(e))
    except Exception as e:
        raise HTTPException(400, f"I couldn't read this forecast file ({type(e).__name__}: {str(e)[:120]}).")
    store.log(user, "sent the shared forecast", detail=f"{note['series']:,} item-store series, {note['rows']:,} rows, "
                                                        f"models {', '.join(note['models'])}")
    return {"feed": note}


@app.delete("/api/forecasts")
def forecast_feed_clear(user=Depends(current_user)):
    workflow.require(user, "admin")
    feed.clear()
    store.log(user, "removed the shared forecast")
    return {"feed": None}
DEMOS = {"sample": "dummy_data_filled.xlsx", "clean": "demo_clean.xlsx", "messy": "demo_messy.xlsx"}
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


@app.get("/api/template")
def template(filled: bool = False, user=Depends(current_user)):
    """The workbook to upload: blank (headers, one example row, a README sheet) or filled with the sample data."""
    f = "dummy_data_filled.xlsx" if filled else "dummy_data_template.xlsx"
    return Response((ROOT / "data" / f).read_bytes(), media_type=XLSX,
                    headers={"Content-Disposition": f"attachment; filename={f}"})


# ---------------- inbox ----------------
TABS = {"needs": None, "waiting": ["pending_manager", "approved_waiting"], "done": ["sent", "rejected", "send_failed"]}
ROLE_TO = {"supplier": "Supplier", "store_team": "Store", "manager": "Line manager", "merchandising": "Merchandising"}
INTENT = {"confirmed": "Confirmed", "delay": "Delivery delayed", "quantity_change": "Ships less",
          "cannot_supply": "Cannot supply", "question": "Asked a question", "other": "Replied", "unmatched": "Not matched",
          "store_reply": "Store replied"}
REPLIED = {"store_team": "Store replied", "manager": "Manager replied", "merchandising": "Merchandising replied"}


def intent_label(x: dict, msgs: pd.DataFrame) -> str:
    """What the reply was, in a word or two; a reply to one of our notices says who answered."""
    if x.get("intent") == "store_reply":
        ids = json.loads(x.get("actions") or "[]")
        fu = msgs[msgs.id.isin(ids)] if len(msgs) else msgs
        if x.get("method") == "acknowledgement":
            return "Acknowledged"
        return REPLIED.get(str(fu.iloc[0].recipient_role) if len(fu) else "", "Replied")
    return INTENT.get(x.get("intent"), x.get("intent"))


def counterpart(r: dict) -> str:
    """Who a message goes to, in plain words."""
    role = ROLE_TO.get(r.get("recipient_role"), r.get("recipient_role") or "")
    f = json.loads(r.get("facts") or "{}")
    if r.get("recipient_role") == "supplier":
        return f"{role} · {f.get('supplier') or r.get('to_name')}"
    if r.get("recipient_role") == "store_team":
        return f"{role} · {f.get('store') or f.get('from_store') or r.get('to_name')}"
    return role


def _reply_card(x: dict, msgs: pd.DataFrame) -> dict:
    """A supplier reply as an incoming item: who, which order, what the agent read, what it did."""
    po = msgs[msgs.id == x.get("matched_message")] if len(msgs) else msgs
    po_row = po.iloc[0].to_dict() if len(po) else None
    f = json.loads(po_row["facts"]) if po_row else {}
    ids = json.loads(x.get("actions") or "[]")
    fu = msgs[msgs.id.isin(ids)] if len(msgs) else msgs
    open_ = fu[fu.status.isin(["draft", "returned", "pending_manager"])] if len(fu) else fu
    status = ("unmatched" if po_row is None else "stranger" if x.get("method") == "-" else
              "needs" if len(open_) else "handled")
    label = {"needs": f"{len(open_)} follow-up{'s' if len(open_) != 1 else ''} need{'s' if len(open_) == 1 else ''} a person", "handled": "Handled",
             "unmatched": "Couldn't match it to an order",
             "stranger": "Not from the supplier: read it yourself"}[status]
    return {"id": int(x["id"]), "direction": "in", "received_at": x.get("received_at"), "source": x.get("source"),
            "from": x.get("from_addr"),
            "supplier": (counterpart(fu.iloc[0].to_dict()) if x.get("intent") == "store_reply" and len(fu)
                         else f.get("supplier") or x.get("from_addr")),
            "po": po_row["ref"] if po_row else None, "po_message_id": int(po_row["id"]) if po_row else None,
            "intent": x.get("intent"), "intent_label": intent_label(x, msgs),
            "summary": x.get("summary"), "new_date": x.get("new_date"), "status": status, "status_label": label,
            "follow_ups": int(len(fu)), "open": int(len(open_))}


@app.get("/api/inbox")
def inbox(tab: str = "needs", box: str = "out", user=Depends(current_user)):
    m = store.messages()
    if box == "in":
        r = store.replies()
        cards = [_reply_card(x, m) for x in r.to_dict("records")] if len(r) else []
        counts = {"needs": sum(c["status"] in ("needs", "unmatched") for c in cards),
                  "handled": sum(c["status"] == "handled" for c in cards), "all": len(cards)}
        sel = cards if tab == "all" else [c for c in cards if (c["status"] == "handled") == (tab == "handled")]
        return clean({"items": sel, "counts": counts, "box": "in", "mail": "dry run" if mailer.dry_run() else "live",
                      "mailbox": mailbox_info()})
    if not len(m):
        return {"items": [], "counts": {}, "box": "out"}
    s = store.settings()
    needs = brief.NEEDS[user["role"]]
    sel = {"needs": m.status.isin(needs), "waiting": m.status.isin(TABS["waiting"]) & ~m.status.isin(needs),
           "done": m.status.isin(TABS["done"])}
    counts = {k: int(v.sum()) for k, v in sel.items()}
    q = m[sel.get(tab, sel["needs"])].sort_values("id", ascending=False).head(200)
    items = [{**brief.describe(r, s), "status_label": STATUS.get(r["status"], r["status"]), "direction": "out",
              "counterpart": counterpart(r), "by_agent": r.get("submitted_by") == "agent"} for r in q.to_dict("records")]
    if tab == "needs":
        items.sort(key=lambda c: -c["rank"])
    return clean({"items": items, "counts": counts, "box": "out"})


@app.get("/api/mailbox")
def mailbox_status(user=Depends(current_user)):
    return clean(mailbox_info())


@app.post("/api/mailbox/check")
def mailbox_check(user=Depends(current_user)):
    if mailer.dry_run():
        raise HTTPException(400, "Email is in test mode. An admin can connect the agent's Gmail on the Rules page.")
    out = poll_mailbox()
    if MAILBOX["error"]:
        raise HTTPException(502, f"Couldn't read the mailbox: {MAILBOX['error']}")
    return clean({"new": len(out), "reply_ids": [r["reply_id"] for r in out], **mailbox_info()})


class MailConnect(BaseModel):
    address: str
    app_password: str
    test_inbox: str | None = None


@app.post("/api/mailbox/connect")
def mailbox_connect(body: MailConnect, user=Depends(current_user)):
    """Admin connects the agent's Gmail: we log in once to SMTP and IMAP, then switch email to live."""
    workflow.require(user, "admin")
    addr, pw = body.address.strip(), body.app_password.replace(" ", "").strip()
    if "@" not in addr or len(pw) < 8:
        raise HTTPException(400, "Enter the Gmail address and its 16-letter app password.")
    if (body.test_inbox or "").strip().lower() == addr.lower():
        raise HTTPException(400, "Use another inbox as the test inbox, not the agent's own address.")
    err = mailer.test_login(addr, pw)
    if err:
        raise HTTPException(400, err)
    mailer.save(user=addr, password=pw, live=True, redirect=(body.test_inbox or "").strip())
    store.log(user, "connected the agent mailbox", detail=addr + (f", test inbox {body.test_inbox}" if body.test_inbox else ""))
    return clean(mailbox_info())


class TestInbox(BaseModel):
    test_inbox: str = ""


@app.put("/api/mailbox/test-inbox")
def mailbox_test_inbox(body: TestInbox, user=Depends(current_user)):
    """Admin sets or clears the test inbox (every email goes there instead of the workbook's addresses)."""
    workflow.require(user, "admin")
    if mailer.config().get("source") == "env":
        raise HTTPException(400, "This mailbox is set by environment variables on the server: set MAIL_REDIRECT there.")
    addr = body.test_inbox.strip()
    if addr and ("@" not in addr or " " in addr or "," in addr):
        raise HTTPException(400, "Enter one email address, or leave it empty to send to the workbook's addresses.")
    if addr and addr.lower() == (mailer.config()["user"] or "").lower():
        raise HTTPException(400, "Use another inbox as the test inbox, not the agent's own address.")
    mailer.save(redirect=addr)
    store.log(user, "changed the test inbox", detail=addr or "none, emails go to the workbook's addresses")
    return clean(mailbox_info())


@app.post("/api/mailbox/disconnect")
def mailbox_disconnect(user=Depends(current_user)):
    workflow.require(user, "admin")
    mailer.save(live=False, password="")
    store.log(user, "disconnected the agent mailbox")
    return clean(mailbox_info())


def _names() -> dict:
    u = store.users()
    return dict(zip(u.username, u.display_name.str.split(" (", regex=False).str[0])) if len(u) else {}


def _audit(row: dict, names: dict) -> str:
    """One line a reviewer can trust: who let this go out, or what it is waiting for."""
    st = row["status"]
    who = lambda u: "the agent" if u == "agent" else names.get(u, u)   # noqa: E731
    if st == "sent":
        if row.get("approved_by") == "agent":
            return f"Sent automatically · rule: {row.get('auto_reason') or 'your settings'}"
        return f"Approved by {who(row.get('approved_by'))}" + (f" after {who(row.get('submitted_by'))}"
                                                               if row.get("submitted_by") not in (None, row.get("approved_by")) else "")
    if st == "approved_waiting":
        return f"Approved; goes out when {row.get('depends_on')} is sent"
    if st == "pending_manager":
        return f"Waiting for the line manager since {str(row.get('updated_at') or '')[:16]}"
    if st == "rejected":
        return f"Rejected{': ' + row['comment'] if row.get('comment') else ''}"
    if st == "send_failed":
        return f"Couldn't send: {row.get('comment') or 'unknown error'}"
    if st == "returned":
        return f"Returned by the line manager: {row.get('comment') or ''}"
    return ""


def inbox_items(user) -> tuple[list[dict], dict]:
    m, r = store.messages(), store.replies()
    s = store.settings()
    names = _names()
    needs = brief.NEEDS[user["role"]]
    owned = {}
    for x in (r.to_dict("records") if len(r) else []):
        for i in json.loads(x.get("actions") or "[]"):
            owned[int(i)] = int(x["id"])
    items = []
    for row in (m.to_dict("records") if len(m) else []):
        if int(row["id"]) in owned:
            continue                                       # shown inside the supplier reply it answers
        st = row["status"]
        if st == "superseded":
            continue                                       # replaced by a newer plan: kept in the order's history only
        if st == "approved_waiting" and row.get("submitted_by") == "agent" and row["kind"] in ("store_arrival",
                                                                                               "store_update"):
            continue                                       # routine notices waiting for their order: in the order's thread
        mine_ = st == "pending_manager" and row.get("submitted_by") == user["username"]
        tab = ("problems" if st == "send_failed" else "waiting" if mine_ else "needs" if st in needs
               else "waiting" if st in ("draft", "returned", *TABS["waiting"]) else "done")
        items.append({**brief.describe(row, s), "type": "message", "tab": tab, "audit": _audit(row, names),
                      "ask": "answer" if row["kind"] == "supplier_answer" and st in ("draft", "returned") else "approve",
                      "at": row.get("updated_at") or row.get("created_at"),
                      "status_label": STATUS.get(st, st), "counterpart": counterpart(row),
                      "by_agent": row.get("submitted_by") == "agent"})
    for x in (r.to_dict("records") if len(r) else []):
        c = _reply_card(x, m)
        fu = [i for i, rid in owned.items() if rid == c["id"]]
        mine = int(m[m.id.isin(fu) & m.status.isin(needs) & ~((m.status == "pending_manager")
                                                               & (m.submitted_by == user["username"]))].shape[0]) if len(m) else 0
        tab = "problems" if c["status"] in ("unmatched", "stranger") else "needs" if mine else \
              "waiting" if c["status"] == "needs" else "done"
        writes = [x for x in needs if x in ("draft", "returned")]     # only the operator writes an answer
        ans = bool(len(m[m.id.isin(fu) & (m.kind == "supplier_answer") & m.status.isin(writes)])) if len(m) else False
        items.append({**c, "type": "reply", "tab": tab, "at": c["received_at"], "open_for_me": mine,
                      "ask": "answer" if ans else "approve" if mine else "fyi"})
    counts = {t: sum(i["tab"] == t for i in items) for t in ("needs", "waiting", "done", "problems")}
    return items, counts


@app.get("/api/inbox/all")
def inbox_all(tab: str = "needs", user=Depends(current_user)):
    items, counts = inbox_items(user)
    sel = [i for i in items if i["tab"] == tab]
    sel.sort(key=lambda i: str(i.get("at") or ""), reverse=True)
    if tab == "needs":                                     # supplier replies first, then by value
        sel.sort(key=lambda i: (i["type"] != "reply", -float(i.get("rank") or 0)))
    return clean({"items": sel[:200], "counts": counts, "mail": "dry run" if mailer.dry_run() else "live",
                  "mailbox": mailbox_info()})


def _can_approve(r: dict, user) -> bool:
    """This person can approve the item as it stands, with one click (no answer to write, an address to send to)."""
    role = user["role"]
    if r["status"] in ("draft", "returned") and role in workflow.CAN["review"]:
        return bool(r.get("to_addr")) and "[ANSWER" not in (r.get("opening") or "")
    return (r["status"] == "pending_manager" and role in workflow.CAN["approve"]
            and r.get("submitted_by") != user["username"])


@app.get("/api/replies/{rid}")
def reply_detail(rid: int, user=Depends(current_user)):
    r = store.replies()
    x = r[r.id == rid] if len(r) else r
    if x.empty:
        raise HTTPException(404, "Not found")
    x = x.iloc[0].to_dict()
    m = store.messages()
    card = _reply_card(x, m)
    ids = json.loads(x.get("actions") or "[]")
    s = store.settings()
    def _store_part(r_: dict) -> dict:
        if r_["kind"] != "store_update":
            return {}
        f_ = json.loads(r_.get("facts") or "{}")
        return {"store": f_.get("store"), "units": f_.get("units"), "ordered_units": f_.get("ordered_units"),
                "new_date": f_.get("new_date"), "old_date": f_.get("old_date"), "lines": f_.get("lines")}

    follow = [{**brief.describe(r_, s), "status_label": STATUS.get(r_["status"], r_["status"]),
               "counterpart": counterpart(r_), "by_agent": r_.get("submitted_by") == "agent",
               "can_approve": _can_approve(r_, user),
               "held": r_["status"] in ("draft", "returned")      # held back by the agent: a person reads it first
                       and str(r_.get("comment") or "").startswith(("Held:", "Read by keyword rules")),
               "hold_reason": str(r_.get("comment") or "").removeprefix("Held: ")
                              if str(r_.get("comment") or "").startswith("Held:") else None,
               **_store_part(r_)}
              for r_ in m[m.id.isin(ids)].to_dict("records")]
    po_files = files.for_order(card["po_message_id"]) if card["po_message_id"] else files.for_reply(rid)
    po_row = m[m.id == card["po_message_id"]].iloc[0].to_dict() if card["po_message_id"] else None
    card["po_value"] = brief.money(json.loads(po_row["facts"]).get("total", 0)) if po_row else None
    card["po_supplier_status"] = po_row.get("supplier_status") if po_row else None
    return clean({**card, "subject": x.get("subject"), "body": x.get("body"), "method": x.get("method"),
                  "changes": json.loads(x["changes"]) if isinstance(x.get("changes"), str) and x["changes"] else [],
                  "follow": follow,
                  "files": [files.card(f) for f in po_files]})


@app.get("/api/threads")
def threads(user=Depends(current_user)):
    """One thread per purchase order: what we sent, what the supplier said, what followed."""
    m = store.messages()
    if not len(m):
        return {"items": []}
    r = store.replies()
    out = []
    for po in m[m.kind == "supplier_po"].sort_values("id", ascending=False).to_dict("records"):
        f = json.loads(po["facts"])
        rs = r[r.matched_message == po["id"]] if len(r) else r
        kids = m[(m.parent_message == po["id"]) | ((m.run_id == po["run_id"]) & (m.depends_on == po["ref"]))]
        open_ = (int(kids.status.isin(["draft", "returned", "pending_manager"]).sum())
                 + int(po["status"] in ("draft", "returned", "pending_manager")))
        last = max([po.get("updated_at") or ""] + kids.updated_at.fillna("").tolist()
                   + (rs.received_at.fillna("").tolist() if len(rs) else []))
        out.append({"po_message_id": int(po["id"]), "po": po["ref"], "run_id": int(po["run_id"]),
                    "supplier": f.get("supplier"), "value": brief.money(f.get("total", 0)), "units": f.get("units"),
                    "status": po["status"], "status_label": STATUS.get(po["status"], po["status"]),
                    "supplier_status": po.get("supplier_status"), "replies": int(len(rs)),
                    "messages": int(len(kids)) + 1, "open": open_, "last": last})
    return clean({"items": out})


@app.get("/api/threads/{po_id}")
def thread(po_id: int, user=Depends(current_user)):
    m = store.messages()
    po = m[m.id == po_id]
    if po.empty:
        raise HTTPException(404, "Not found")
    po = po.iloc[0].to_dict()
    r = store.replies()
    s = store.settings()
    ev = []

    def out_ev(x, label):
        c = brief.describe(x, s)
        at = x.get("sent_at") if isinstance(x.get("sent_at"), str) and x.get("sent_at") else x.get("created_at")
        ev.append({"at": at, "direction": "out", "label": label, "id": int(x["id"]),
                   "title": c["title"], "why": c["why"], "to": counterpart(x), "status": x["status"],
                   "status_label": STATUS.get(x["status"], x["status"]), "by_agent": x.get("submitted_by") == "agent",
                   "kind": x["kind"], "value": c["value"]})

    # story order: the order, its store notices, then each supplier reply followed by what it triggered
    out_ev(po, "Purchase order")
    for x in m[(m.run_id == po["run_id"]) & (m.depends_on == po["ref"])].to_dict("records"):
        out_ev(x, "Delivery notice")
    labels = {"store_update": "Delivery change to store", "supplier_issue": "Note to line manager",
              "supplier_answer": "Answer to supplier", "transfer": "Cover transfer",
              "doc_request": "Asked for the document", "supplier_reminder": "Reminder to supplier"}
    placed = set()
    rs = r[r.matched_message == po_id].sort_values("id") if len(r) else r
    for x in (rs.to_dict("records") if len(rs) else []):
        theirs = x.get("intent") == "store_reply"          # a store or the manager answering our notice
        ev.append({"at": x["received_at"], "direction": "in", "label": "Reply to our notice" if theirs else "Supplier reply",
                   "reply_id": int(x["id"]),
                   "title": x.get("summary") or "Supplier replied", "body": x.get("body"),
                   "intent_label": intent_label(x, m),
                   "to": f"From {x.get('from_addr')}", "status": "received", "status_label": "Received"})
        ids = json.loads(x.get("actions") or "[]")
        for y in m[m.id.isin(ids)].sort_values("id").to_dict("records"):
            out_ev(y, labels.get(y["kind"], "Follow-up"))
            placed.add(int(y["id"]))
    for y in m[(m.parent_message == po_id) & ~m.id.isin(list(placed))].to_dict("records"):
        out_ev(y, labels.get(y["kind"], "Follow-up"))
    f = json.loads(po["facts"])
    return clean({"po": po["ref"], "supplier": f.get("supplier"), "value": brief.money(f.get("total", 0)),
                  "delivery_by": f.get("delivery_by"), "supplier_status": po.get("supplier_status"),
                  "supplier_note": po.get("supplier_note"), "status_label": STATUS.get(po["status"], po["status"]),
                  "events": ev, "files": [files.card(f) for f in files.for_order(po_id)], "run_id": int(po["run_id"]),
                  "steps": [e for e in trace.events(int(po["run_id"])).to_dict("records")
                            if po["ref"] in str(e.get("detail", ""))]})


@app.get("/api/messages/{mid}")
def message(mid: int, user=Depends(current_user)):
    try:
        r = store.message(mid)
    except TypeError:
        raise HTTPException(404, "Not found")
    card = brief.describe(r)
    role = user["role"]
    actions = []
    if r["status"] in ("draft", "returned") and role in workflow.CAN["review"]:
        actions = ["approve", "edit", "reject"] if r.get("to_addr") else ["edit", "reject"]
    elif r["status"] == "send_failed" and role in workflow.CAN["review"]:
        actions = ["reject"]
    elif r["status"] == "pending_manager" and role in workflow.CAN["approve"]:
        actions = ["return"] if r.get("submitted_by") == user["username"] else ["approve", "return"]
    return clean({**card, "status_label": STATUS.get(r["status"], r["status"]), "kind_label": KIND_LABEL.get(r["kind"]),
                  "to_name": r["to_name"], "to_addr": r["to_addr"], "subject": r["subject"], "opening": r["opening"],
                  "closing": r["closing"], "table_html": r["table_html"], "attachment_name": r.get("attachment_name"),
                  "comment": r.get("comment"), "check_note": r.get("check_note"), "llm_used": bool(r.get("llm_used")),
                  "submitted_by": r.get("submitted_by"), "approved_by": r.get("approved_by"), "sent_at": r.get("sent_at"),
                  "explain": brief.explain(mid), "actions": actions,
                  "needs_answer": "[ANSWER" in (r["opening"] or ""), "po_message_id": workflow._po_of(r),
                  "gate": workflow.gate(r, store.settings()) if r["status"] in ("draft", "returned", "pending_manager") else None,
                  "audit": _audit(r, _names()),
                  "files": [files.card(f) for f in (files.for_order(workflow._po_of(r)) if workflow._po_of(r)
                                                     else [])]})


class Decision(BaseModel):
    subject: str | None = None
    opening: str | None = None
    closing: str | None = None
    comment: str | None = None
    expect: str | None = None          # the status the person saw; a different one means someone acted meanwhile


def _seen(mid: int, expect: str | None) -> dict:
    """The message as it is now: 404 if it doesn't exist, 409 if it changed since the person looked at it."""
    try:
        r = store.message(mid)
    except TypeError:                  # no such row
        raise HTTPException(404, "That item doesn't exist.")
    if expect and r["status"] != expect:
        raise HTTPException(409, f"This just changed: it is now {workflow.STATUS_WORD.get(r['status'], r['status'])}. "
                                 "Look at it again before deciding.")
    return r


@app.post("/api/messages/{mid}/approve")
def approve(mid: int, body: Decision, user=Depends(current_user)):
    r = _seen(mid, body.expect)
    if r["status"] not in ("draft", "returned", "pending_manager"):
        raise HTTPException(400, f"This item is already {workflow.STATUS_WORD.get(r['status'], r['status'])}.")
    try:
        if r["status"] == "pending_manager":
            res = workflow.manager_approve(user, mid, body.comment or "")
        else:
            edits = {k: getattr(body, k) for k in ("subject", "opening", "closing") if getattr(body, k) is not None}
            changed = {k: v for k, v in edits.items() if v != r[k]}
            res = workflow.operator_approve(user, mid, {**{k: r[k] for k in ("subject", "opening", "closing")}, **changed}
                                            if changed else None)
    except NotAllowed as e:
        raise HTTPException(400, str(e))
    if res not in STATUS:                               # _send returned the mail error instead of a status
        raise HTTPException(502, f"Approved, but sending failed: {str(res)[:160]}. It is listed under Problems.")
    return {"status": res, "label": STATUS.get(res, res)}


class Redraft(BaseModel):
    instruction: str
    expect: str | None = None


@app.post("/api/messages/{mid}/redraft")
def redraft(mid: int, body: Redraft, user=Depends(current_user)):
    _seen(mid, body.expect)
    if not body.instruction.strip():
        raise HTTPException(400, "Say what to change.")
    try:
        return workflow.redraft(user, mid, body.instruction.strip())
    except NotAllowed as e:
        raise HTTPException(400, str(e))


@app.post("/api/messages/{mid}/reject")
def reject(mid: int, body: Decision, user=Depends(current_user)):
    _seen(mid, body.expect)
    try:
        workflow.operator_reject(user, mid, body.comment or "")
    except NotAllowed as e:
        raise HTTPException(400, str(e))
    return {"status": "rejected"}


@app.post("/api/messages/{mid}/return")
def send_back(mid: int, body: Decision, user=Depends(current_user)):
    _seen(mid, body.expect)
    if not (body.comment or "").strip():
        raise HTTPException(400, "Say what to change.")
    try:
        workflow.manager_return(user, mid, body.comment)
    except NotAllowed as e:
        raise HTTPException(400, str(e))
    return {"status": "returned"}


# ---------------- upload and run ----------------
UPLOADS: dict[str, bytes] = {}


def _mapping_json(maps) -> dict:
    s = map_summary(maps)
    return clean({"tables": [{"table": t, "sheet": tm.sheet, "errors": tm.errors, "warnings": tm.warnings,
                              "fields": [{"field": m.field, "column": m.column, "method": m.method,
                                          "confidence": round(float(m.confidence or 0), 2), "needs_review": bool(m.needs_review)}
                                         for m in tm.matches]} for t, tm in maps.items()],
                  "matched": int((s.method != "missing").sum()), "fields": len(s),
                  "to_confirm": int((s.review.astype(bool) | (s.method == "missing")).sum()),
                  "remembered": int((s.method == "remembered").sum()),
                  "blocked": any(tm.errors for tm in maps.values())})


@app.post("/api/upload")
def upload(file: UploadFile = File(...), user=Depends(current_user)):
    workflow.require(user, "run")
    data = file.file.read()                       # a plain def runs in a worker thread: one big file can't block others
    if len(data) > 25_000_000:
        raise HTTPException(413, "This file is over 25 MB. Send one week's stock count and a 28-day forecast.")
    unpacked = _unpacked_mb(data)
    if unpacked and unpacked > 400:               # a real workbook unpacks to ~12x its size (25 MB -> ~310 MB)
        raise HTTPException(413, f"This workbook unpacks to {unpacked:,.0f} MB, more than the 400 MB the app reads. "
                                 "Send one week's stock count and a 28-day forecast.")
    uid = uuid.uuid4().hex
    while len(UPLOADS) >= 8:                      # keep the last few uploads only
        UPLOADS.pop(next(iter(UPLOADS)))
    UPLOADS[uid] = data
    try:
        maps = map_workbook(io.BytesIO(data), use_llm=llm.available(), memory=store.find_profile,
                            optional={"forecast"} if feed.info() else None)
    except Exception:
        raise HTTPException(400, _unreadable(data))
    if _only_template_examples(data):
        raise HTTPException(400, "This is the blank template with only its grey example rows. Replace them with "
                                 "your own rows (one per item and store) and upload it again.")
    return {"upload_id": uid, "name": file.filename, **_mapping_json(maps)}


def _unpacked_mb(data: bytes) -> float | None:
    """How big an .xlsx (a zip) says it is once unpacked: a few MB can hold gigabytes (a zip bomb) and fill memory."""
    if data[:2] != b"PK":
        return None
    try:
        return sum(i.file_size for i in zipfile.ZipFile(io.BytesIO(data)).infolist()) / 1e6
    except zipfile.BadZipFile:
        return None


def _unreadable(data: bytes) -> str:
    """Why a file isn't a workbook, in words a planner can act on (pandas' own message names its internals)."""
    if not data:
        return "The file is empty."
    if data[:4] == b"\xd0\xcf\x11\xe0":
        return "This is an old Excel file (.xls). Open it in Excel, save it as .xlsx and upload it again."
    if data[:2] != b"PK":
        head = data[:2000].decode("utf-8", "ignore")
        if head.count(",") + head.count(";") + head.count("\t") >= 3 and "\n" in head:
            return ("This is a CSV file. The app reads one Excel workbook (.xlsx) with a sheet per table: download "
                    "the blank template here and paste your rows into its sheets.")
    return "This isn't an Excel workbook (.xlsx). Save the file from Excel as .xlsx and upload it again."


_TEMPLATE: dict = {}


def _only_template_examples(data: bytes) -> bool:
    """True when every sheet holds nothing but the blank template's grey example row (the template uploaded as it
    came): planning it would order from the demo supplier for one example item."""
    try:
        if not _TEMPLATE:
            ex = pd.read_excel(ROOT / "data" / "dummy_data_template.xlsx", sheet_name=None, dtype=str)
            _TEMPLATE.update({k: v for k, v in ex.items() if k != "README"})
        got = {k: v for k, v in pd.read_excel(io.BytesIO(data), sheet_name=None, dtype=str).items() if k != "README"}
    except Exception:
        return False
    if not got or set(got) - set(_TEMPLATE) or any(len(v) > 1 for v in got.values()):
        return False
    return all(v.fillna("").equals(_TEMPLATE[k].fillna("")) for k, v in got.items() if len(v))


class RunReq(BaseModel):
    upload_id: str | None = None
    demo: str | None = None          # "clean" | "messy"
    name: str | None = None
    overrides: dict | None = None    # {table: {field: column}}


@app.post("/api/runs")
def run(body: RunReq, user=Depends(current_user)):
    workflow.require(user, "run")
    if body.demo:
        f = DEMOS.get(body.demo)
        if f is None:
            raise HTTPException(400, "Unknown demo file.")
        data, name = (ROOT / "data" / f).read_bytes(), f
    elif body.upload_id in UPLOADS:
        data, name = UPLOADS[body.upload_id], body.name or "upload.xlsx"
    else:
        raise HTTPException(400, "Upload the workbook again.")
    with trace.timed() as t_map:
        try:
            maps = map_workbook(io.BytesIO(data), use_llm=llm.available(), overrides=body.overrides,
                                memory=store.find_profile, optional={"forecast"} if feed.info() else None)
        except Exception:
            raise HTTPException(400, _unreadable(data))
    mj = _mapping_json(maps)
    if mj["blocked"]:
        return {"run": None, "mapping": mj}
    for t, tm in maps.items():
        if tm.sheet:
            store.save_profile(t, tm.sheet, tm.headers, {m.field: m.column for m in tm.matches}, user["username"])
    stats = map_summary(maps).method.value_counts().to_dict()
    try:
        rid = workflow.run_agent(user, name, {k: v.data for k, v in maps.items()}, store.settings(),
                                 use_llm=llm.available(), mapping_stats=stats, intake={"ms": t_map["ms"]})
    except NotAllowed:
        raise
    except ValueError as e:
        if str(e).startswith(PLAN_INPUT_ERRORS):  # the agent's own check, already in plain words: show it whole
            raise HTTPException(400, f"{e} Nothing was saved.")
        raise HTTPException(400, f"The plan could not be made from this file ({type(e).__name__}: {str(e)[:140]}). "
                                 "Check the sheets against the template; nothing was saved.")
    except Exception as e:
        raise HTTPException(400, f"The plan could not be made from this file ({type(e).__name__}: {str(e)[:140]}). "
                                 "Check the sheets against the template; nothing was saved.")
    m = store.messages(run_id=rid)
    pos = store.run_table(rid, "positions")
    return {"run": rid, "name": name, "positions": int(len(pos)), "auto": int((m.status == "sent").sum()),
            "needs_you": int((m.status == "draft").sum())}


class SimReply(BaseModel):
    po: str
    text: str


@app.post("/api/replies/simulate")
def simulate_reply(body: SimReply, user=Depends(current_user)):
    m = store.messages(status="sent")
    po = m[(m.kind == "supplier_po") & (m.ref == body.po)]
    if po.empty:
        raise HTTPException(400, "That order has not been sent.")
    try:
        out = workflow.process_reply(user, {"subject": f"Re: {body.po}", "body": body.text,
                                            "from_addr": po.iloc[-1].to_addr}, "simulated", use_llm=llm.available(),
                                     po_ref=body.po)
    except NotAllowed as e:
        raise HTTPException(400, str(e))
    return clean(out)


@app.post("/api/replies")
async def add_supplier_message(po: str = Form(...), text: str = Form(""), file: UploadFile | None = File(None),
                               user=Depends(current_user)):
    """A supplier message that reached us another way (phone, another inbox): pasted in, with its original file
    if there is one, and read like any reply."""
    m = store.messages(status="sent")
    row = m[(m.kind == "supplier_po") & (m.ref == po)]
    if row.empty:
        raise HTTPException(400, "That order has not been sent.")
    atts = []
    if file is not None and file.filename:
        data = await file.read()
        if len(data) > 15 * 1024 * 1024:
            raise HTTPException(400, "That file is over 15 MB.")
        atts = [(file.filename, file.content_type or "application/octet-stream", data)]
    if not text.strip() and not atts:
        raise HTTPException(400, "Paste what the supplier said or attach their file.")
    try:
        out = workflow.process_reply(user, {"subject": f"Re: {po}", "body": text, "attachments": atts,
                                            "from_addr": row.iloc[-1].to_addr}, "pasted", use_llm=llm.available(),
                                     po_ref=po)
    except NotAllowed as e:
        raise HTTPException(400, str(e))
    return clean(out)


@app.get("/api/files/{fid}")
def file_download(fid: int, user=Depends(current_user)):
    got = files.get(fid)
    if not got:
        raise HTTPException(404, "File not found")
    row, data = got
    return Response(data, media_type=row["mime"] or "application/octet-stream",
                    headers={"Content-Disposition": _disposition(row["name"]),
                             "X-Unchanged": "yes" if files.unchanged(row, data) else "no"})


@app.get("/api/orders/{po_id}/files.zip")
def order_files_zip(po_id: int, user=Depends(current_user)):
    rows = files.for_order(po_id)
    if not rows:
        raise HTTPException(404, "No files on this order yet")
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        lines = io.StringIO()                     # a file name can hold a comma: proper CSV quoting
        out = csv.writer(lines, lineterminator="\n")
        out.writerow(["file", "direction", "received_or_sent", "sha256", "unchanged"])
        for r in rows:
            got = files.get(r["id"])
            if not got:
                continue
            row, data = got
            name = f"{row['id']:04d}_{row['direction']}_{Path(str(row['name']).replace(chr(92), '/')).name}"
            z.writestr(name, data)
            out.writerow([name, row["direction"], row["created_at"], row["sha256"], files.unchanged(row, data)])
        z.writestr("fingerprints.csv", lines.getvalue())
    ref = store.messages()
    ref = ref.loc[ref.id == po_id, "ref"]
    name = (ref.iloc[0] if len(ref) else f"order-{po_id}") + "_originals.zip"
    return Response(buf.getvalue(), media_type="application/zip", headers={"Content-Disposition": _disposition(name)})


def _disposition(name: str) -> str:
    """A download header that works for any file name (accents, Chinese, quotes)."""
    from urllib.parse import quote
    ascii_ = "".join(ch if 32 <= ord(ch) < 127 and ch not in '"\\' else "_" for ch in str(name)) or "file"
    return f"attachment; filename=\"{ascii_}\"; filename*=UTF-8''{quote(str(name))}"


@app.get("/api/orders/sent")
def sent_orders(user=Depends(current_user)):
    m = store.messages(status="sent")
    m = m[(m.kind == "supplier_po") & ~m.supplier_status.fillna("").str.startswith("cancelled")]
    m = m.sort_values("id", ascending=False)
    return records(m[["id", "run_id", "ref", "to_name", "sent_at", "supplier_status", "supplier_note"]])


# ---------------- insights ----------------
@app.get("/api/insights")
def insights(user=Depends(current_user)):
    k = metrics.compute()
    m = store.messages()
    rid = latest_run()
    by_run = []
    if len(m):
        d = m[m.status.isin(["sent", "approved_waiting", "pending_manager", "rejected", "returned"])]
        for run_id, g in d.groupby("run_id"):
            agent_n = int((g.submitted_by == "agent").sum())
            mgr = int((g.approved_by.notna() & (g.approved_by != "agent") & g.submitted_by.notna()
                       & (g.approved_by != g.submitted_by)).sum() + (g.status == "returned").sum())
            by_run.append({"run": f"Run {run_id}", "agent": agent_n, "manager": mgr,
                           "operator": int(len(g) - agent_n - mgr)})
    pos = store.run_table(rid, "positions") if rid else pd.DataFrame()
    top = pos.sort_values("lost_sales_risk", ascending=False).head(6) if len(pos) else pos
    sup = []
    if rid:
        mm = m[(m.run_id == rid) & (m.kind == "supplier_po")]
        for x in mm.to_dict("records"):
            f = json.loads(x["facts"])
            sup.append({"supplier": f.get("supplier"), "po": x["ref"], "status": STATUS.get(x["status"], x["status"]),
                        "supplier_status": x.get("supplier_status"), "note": x.get("supplier_note")})
    return clean({"kpi": {"auto": k.get("auto", 0), "decided": k.get("decided", 0),
                          "auto_share": (k.get("auto", 0) / k["decided"]) if k.get("decided") else None,
                          "hours_saved": k.get("hours_saved"), "operator_minutes": k.get("operator_minutes"),
                          "manager_minutes": k.get("manager_minutes"), "reply_hours": k.get("reply_hours"),
                          "sales_at_risk": float(pos.lost_sales_risk.sum()) if len(pos) else None,
                          "critical": int((pos.status == "CRITICAL").sum()) if len(pos) else None},
                  "by_run": by_run, "health": pos.status.value_counts().to_dict() if len(pos) else {},
                  "top_risks": [{"label": f"{t.item_id} · {t.store_id}", "value": round(float(t.lost_sales_risk), 2)}
                                for t in top.itertuples() if t.lost_sales_risk > 0],
                  "suppliers": sup, "positions": len(pos)})


@app.get("/api/alerts")
def get_alerts(user=Depends(current_user)):
    """Stock alerts of the latest plan: one sentence for the alarm, one for the action."""
    rid = latest_run()
    return {"run": None, "alerts": [], "counts": {}} if rid is None else clean(stock_alerts.alerts(rid))


@app.get("/api/alerts/detail")
def get_alert_detail(item: str, at: str, user=Depends(current_user)):
    """The details behind one alert: days of stock, projected stock, the other stores and the supplier order."""
    rid = latest_run()
    d = stock_alerts.detail(rid, item, at) if rid is not None else None
    if d is None:
        raise HTTPException(404, "No such item and store in the latest plan.")
    return clean(d)


@app.get("/api/plan")
def plan(user=Depends(current_user)):
    rid = latest_run()
    if rid is None:
        return {"run": None}
    out = {"run": rid}
    for t in ("positions", "purchase_orders", "order_lines", "transfers", "overstock"):
        df = store.run_table(rid, t)
        for c in [c for c in df.columns if c.endswith("_date")]:
            df[c] = df[c].astype("string").str[:10]
        out[t] = records(df.round(2))
    return out


# ---------------- data: SKUs, stores, suppliers ----------------
@app.get("/api/data/skus")
def skus(user=Depends(current_user)):
    return clean(datasets.skus(latest_run()))


@app.get("/api/data/skus/{item_id}")
def sku(item_id: str, user=Depends(current_user)):
    return clean(datasets.sku(latest_run(), item_id))


@app.get("/api/data/stores")
def stores(user=Depends(current_user)):
    return clean(datasets.stores(latest_run()))


@app.get("/api/data/forecast")
def forecast_view(user=Depends(current_user)):
    return clean(datasets.forecast(latest_run()))


@app.get("/api/data/suppliers")
def suppliers(user=Depends(current_user)):
    return clean(datasets.suppliers(latest_run()))


# ---------------- rules, team, activity ----------------
class Rules(BaseModel):
    auto_store_notices: int | None = None
    auto_internal: int | None = None
    auto_po_limit: float | None = None
    safety_days: float | None = None
    overstock_days: float | None = None
    transfer_keep_days: float | None = None
    holding_rate: float | None = None
    forecast_model: str | None = None
    approval_threshold: float | None = None
    auto_enabled: int | None = None
    keep_months: int | None = None
    read_attachments: int | None = None
    ask_for_document: int | None = None
    ask_document_over: float | None = None
    demo_switch: int | None = None


@app.get("/api/rules")
def get_rules(user=Depends(current_user)):
    totals = []
    for rid in store.runs().id.head(1).astype(int) if len(store.runs()) else []:      # the latest plan
        po = store.run_table(rid, "purchase_orders")
        totals += [round(float(t), 2) for t in po.total] if len(po) else []
    return {"settings": store.settings(), "summary": autonomy_text(store.settings()), "can_edit": user["role"] == "admin",
            "preview": {"po_totals": totals, "runs": int(min(1, len(store.runs())))}}


@app.put("/api/rules")
def put_rules(body: Rules, user=Depends(current_user)):
    workflow.require(user, "admin")
    changed = {k: v for k, v in body.model_dump().items() if v is not None}
    cur = {**store.settings(), **changed}
    bounds = {"safety_days": (7, 182), "overstock_days": (14, 728), "transfer_keep_days": (0, 365), "holding_rate": (0.01, 1), "auto_po_limit": (0, 1e7),
              "approval_threshold": (1, 1e7), "keep_months": (1, 120), "ask_document_over": (0, 1e7)}
    for k, (lo, hi) in bounds.items():
        if k in changed and not (isinstance(changed[k], (int, float)) and lo <= float(changed[k]) <= hi):
            raise HTTPException(400, f"{k.replace('_', ' ')} must be between {lo:g} and {hi:g}.")
    if float(cur["overstock_days"]) <= float(cur["safety_days"]):
        raise HTTPException(400, "The overstock line must be above the safety stock (in days of stock).")
    for k, v in changed.items():
        store.save_setting(k, v)
    store.log(user, "changed rules", detail=json.dumps(changed))
    return {"settings": store.settings(), "summary": autonomy_text(store.settings())}


@app.get("/api/team")
def team(user=Depends(current_user)):
    """Everyone sees who is on the team and their role; only an admin sees sign-in names and email addresses."""
    u = store.users()
    if user["role"] == "admin":
        return records(u[["username", "display_name", "role", "email", "active"]].assign(key=u.username))
    return [{"key": f"m{i}", "display_name": r.display_name, "role": r.role, "active": int(r.active)}
            for i, r in enumerate(u.itertuples())]


@app.get("/api/activity")
def activity(limit: int = 200, user=Depends(current_user)):
    """Who did what, by display name: a sign-in name can be a person's email address, which only an admin sees."""
    a = store.audit(min(limit, 1000))
    u = store.users()
    names = {r.username: str(r.display_name).split(" (")[0] for r in u.itertuples()} if len(u) else {}
    if len(a) and "username" in a:
        a = a.assign(username=[x if x == "agent" else names.get(x, "someone" if "@" in str(x) else x)
                               for x in a.username]) if user["role"] != "admin" else             a.assign(username=[x if x == "agent" else names.get(x, x) for x in a.username])
    return records(a)


# ---------------- the class game: everyone restocks the shelves from their phone ----------------
# A QR code on the big screen (/live, and at the end of the finale) opens /play on phones, no sign-in. Each tap is
# one box; the phones send their taps once a second and the shelves fill as the total grows. Only numbers are kept,
# in memory (a restart clears them): a random device id and a made-up name such as "Frosty Penguin", nothing else.
GAME: dict = {"sid": 0, "code": None, "state": "off", "goal": 1500, "fixed_goal": False, "boxes": 0, "players": {},
              "go_at": 0.0, "done_at": 0.0}
_GAME_LOCK = threading.Lock()
GAME_MAX_PLAYERS, GAME_TAPS_PER_S, GAME_COUNTDOWN_S = 300, 15, 3.5
GAME_PER_PLAYER = 120          # boxes per player: about 20 s if everyone taps 6 times a second, 40 s if half do
GAME_MIN_GOAL = 1000           # a small room still has a goal that takes a while
_ADJ = ["Jolly", "Speedy", "Sparkly", "Cozy", "Frosty", "Merry", "Snowy", "Twinkly", "Brave", "Cheery", "Zippy", "Fluffy"]
_WHO = ["Elf", "Reindeer", "Penguin", "Snowman", "Polar Bear", "Beaver", "Owl", "Fox", "Snow Hare", "Gingerbread"]


def _game_dev(d: str) -> str:
    return re.sub(r"[^A-Za-z0-9-]", "", d or "")[:64]


def _game_ok(code: str) -> bool:
    return bool(GAME["code"]) and hmac.compare_digest(re.sub(r"[^A-Z0-9]", "", (code or "").upper()), GAME["code"])


def _auto_goal() -> int:
    return max(GAME_MIN_GOAL, min(20000, GAME_PER_PLAYER * len(GAME["players"])))


def _game_view(dev: str | None = None, full: bool = False) -> dict:
    now = time.time()
    ps = sorted(GAME["players"].values(), key=lambda p: -p["boxes"])
    # before the start the goal grows with every elf who joins; it is fixed when the game starts
    goal = GAME["goal"] if GAME["fixed_goal"] or GAME["state"] in ("play", "done") else _auto_goal()
    out = {"state": GAME["state"], "goal": goal, "boxes": min(GAME["boxes"], goal), "players": len(ps),
           "go_in": round(max(0.0, GAME["go_at"] - now), 2) if GAME["state"] == "play" else None,
           "took_s": round(GAME["done_at"] - GAME["go_at"], 1) if GAME["state"] == "done" else None,
           "top": [{"name": p["name"], "boxes": p["boxes"]} for p in ps[:3] if p["boxes"]]}
    if full:
        out.update(code=GAME["code"], names=[p["name"] for p in sorted(GAME["players"].values(), key=lambda p: p["at"])][-24:])
    if dev and dev in GAME["players"]:
        me = GAME["players"][dev]
        out["me"] = {"name": me["name"], "boxes": me["boxes"], "rank": 1 + sum(1 for p in ps if p["boxes"] > me["boxes"])}
    return out


class GameOpen(BaseModel):
    code: str | None = None
    goal: int | None = None


@app.get("/api/game")
def game_get(user=Depends(current_user)):
    """The big screen: the code for the QR link, who joined, the boxes so far."""
    return _game_view(full=True)


@app.post("/api/game/open")
def game_open(body: GameOpen, user=Depends(current_user)):
    """Open the game for phones to join. A session that is already open stays as it is (the finale and the big screen
    both call this); the same code reopens a closed one; another code (or none) starts a new one."""
    code = re.sub(r"[^A-Z0-9]", "", (body.code or "").upper())[:12]
    if code and len(code) < 4:
        raise HTTPException(400, "Use 4 to 12 letters or digits for the code.")
    with _GAME_LOCK:
        if GAME["state"] != "off" and (not code or code == GAME["code"]):
            pass
        elif code and code == GAME["code"]:
            for p in GAME["players"].values():
                p["boxes"] = 0
            GAME.update(state="lobby", boxes=0, go_at=0.0, done_at=0.0)
        else:
            GAME.update(sid=GAME["sid"] + 1, code=code or "".join(secrets.choice("ABCDEFGHJKMNPQRSTUVWXYZ23456789") for _ in range(5)),
                        state="lobby", goal=1500, fixed_goal=False, boxes=0, players={}, go_at=0.0, done_at=0.0)
        if body.goal:
            GAME.update(goal=max(50, min(20000, int(body.goal))), fixed_goal=True)
    return _game_view(full=True)


@app.post("/api/game/start")
def game_start(user=Depends(current_user)):
    """3, 2, 1, go: taps count from the end of the countdown. Starting again after the end plays a new round."""
    with _GAME_LOCK:
        if GAME["state"] == "off":
            raise HTTPException(400, "Open the game first.")
        for p in GAME["players"].values():
            p["boxes"] = 0
        if not GAME["fixed_goal"]:
            GAME["goal"] = _auto_goal()
        GAME.update(state="play", boxes=0, go_at=time.time() + GAME_COUNTDOWN_S, done_at=0.0)
    return _game_view(full=True)


@app.post("/api/game/close")
def game_close(user=Depends(current_user)):
    GAME["state"] = "off"
    return _game_view(full=True)


class GameJoin(BaseModel):
    code: str
    device: str


@app.get("/api/game/public")
def game_public(c: str = "", d: str = ""):
    """For phones: the state of the game this link belongs to, and this phone's own boxes."""
    if not _game_ok(c):
        return {"state": "unknown"}
    return _game_view(_game_dev(d))


@app.post("/api/game/join")
def game_join(body: GameJoin):
    if not _game_ok(body.code) or GAME["state"] == "off":
        raise HTTPException(403, "The game isn't open right now.")
    dev = _game_dev(body.device)
    if not dev:
        raise HTTPException(400, "Reload the page and try again.")
    with _GAME_LOCK:
        if dev not in GAME["players"]:
            if len(GAME["players"]) >= GAME_MAX_PLAYERS:
                raise HTTPException(429, "The game is full. Cheer from the side!")
            taken = {p["name"] for p in GAME["players"].values()}
            name = next((n for n in (f"{secrets.choice(_ADJ)} {secrets.choice(_WHO)}" for _ in range(12)) if n not in taken),
                        f"Elf {len(taken) + 1}")
            GAME["players"][dev] = {"name": name, "boxes": 0, "at": time.time(), "last": 0.0}
    return _game_view(dev)


class GameTap(BaseModel):
    code: str
    device: str
    n: int


@app.post("/api/game/tap")
def game_tap(body: GameTap):
    """A phone's taps since its last send. At most 15 a second count, so a script can't fill the shelves alone."""
    dev = _game_dev(body.device)
    if not _game_ok(body.code) or dev not in GAME["players"]:
        raise HTTPException(403, "Join the game first.")
    now = time.time()
    with _GAME_LOCK:
        p = GAME["players"][dev]
        if GAME["state"] == "play" and now >= GAME["go_at"]:
            window = min(3.0, now - max(p["last"], GAME["go_at"]))
            n = max(0, min(int(body.n), round(GAME_TAPS_PER_S * window) + 2))
            p["boxes"] += n
            GAME["boxes"] += n
            if GAME["boxes"] >= GAME["goal"]:
                GAME.update(state="done", done_at=now)
        p["last"] = now
    return _game_view(dev)


# ---------------------------------------------------------------------------------------------------------------------
# The cameo for the end of the class game: a photo and the words of a speech bubble, set once by a signed-in presenter
# and shown on every big screen. Kept in data/cameo/ on the server (not in the code); only signed-in users can read it.
# A song file, if any, stays in the presenter's browser.
CAMEO_DIR = ROOT / "data" / "cameo"
CAMEO_MAX_BYTES = 2_000_000
_CAMEO_DEFAULT = {"say": "Amazing!", "music": True}


def _cameo_photo() -> Path | None:
    for ext in ("jpg", "png", "webp"):
        f = CAMEO_DIR / f"photo.{ext}"
        if f.exists():
            return f
    return None


def _cameo_view() -> dict:
    try:
        s = {**_CAMEO_DEFAULT, **json.loads((CAMEO_DIR / "cameo.json").read_text(encoding="utf-8"))}
    except (OSError, ValueError):
        s = dict(_CAMEO_DEFAULT)
    f = _cameo_photo()
    return {"say": str(s["say"])[:40], "music": bool(s["music"]), "photo": int(f.stat().st_mtime) if f else None}


class CameoSettings(BaseModel):
    say: str | None = None
    music: bool | None = None


@app.get("/api/game/cameo")
def cameo_get(user=Depends(current_user)):
    return _cameo_view()


@app.put("/api/game/cameo")
def cameo_put(body: CameoSettings, user=Depends(current_user)):
    s = _cameo_view()
    if body.say is not None:
        s["say"] = body.say.strip()[:40]
    if body.music is not None:
        s["music"] = body.music
    CAMEO_DIR.mkdir(parents=True, exist_ok=True)
    (CAMEO_DIR / "cameo.json").write_text(json.dumps({"say": s["say"], "music": s["music"]}), encoding="utf-8")
    return _cameo_view()


@app.get("/api/game/cameo/photo")
def cameo_photo(user=Depends(current_user)):
    f = _cameo_photo()
    if not f:
        raise HTTPException(404, "No cameo photo.")
    kind = {"jpg": "image/jpeg", "png": "image/png", "webp": "image/webp"}[f.suffix[1:]]
    return Response(f.read_bytes(), media_type=kind, headers={"Cache-Control": "private, no-cache"})


@app.post("/api/game/cameo/photo")
def cameo_photo_put(file: UploadFile = File(...), user=Depends(current_user)):
    data = file.file.read(CAMEO_MAX_BYTES + 1)
    if len(data) > CAMEO_MAX_BYTES:
        raise HTTPException(413, "Use a photo under 2 MB.")
    ext = "jpg" if data[:3] == b"\xff\xd8\xff" else "png" if data[:8] == b"\x89PNG\r\n\x1a\n" \
        else "webp" if data[:4] == b"RIFF" and data[8:12] == b"WEBP" else None
    if not ext:
        raise HTTPException(400, "Use a JPEG, PNG or WebP photo.")
    CAMEO_DIR.mkdir(parents=True, exist_ok=True)
    for old in CAMEO_DIR.glob("photo.*"):
        old.unlink()
    (CAMEO_DIR / f"photo.{ext}").write_bytes(data)
    return _cameo_view()


@app.delete("/api/game/cameo/photo")
def cameo_photo_delete(user=Depends(current_user)):
    for old in CAMEO_DIR.glob("photo.*"):
        old.unlink()
    return _cameo_view()
