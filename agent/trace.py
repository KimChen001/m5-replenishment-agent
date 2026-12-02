"""What each sub-agent did in a run: one row per step (tool call, check or decision), for the 'How it ran' view.

Sub-agents: intake (read and match the workbook), stock (project stock day by day), planner (transfers and
orders), writer (draft and word the emails, number check), policy (the admin's rules: send or ask a person),
reply (read supplier replies, re-plan), chat (tool calls made while answering a person).
"""
import re
import time
from contextlib import contextmanager

import pandas as pd

from . import store

AGENTS = {
    "intake": ("Intake agent", "Reads the workbook, matches its columns and screens names for hidden instructions"),
    "stock": ("Stock agent", "Projects stock day by day for every item and store with the forecast"),
    "planner": ("Planner agent", "Moves spare stock between stores first, then sizes orders to case and minimum"),
    "writer": ("Writer agent", "Builds every email from the plan; the LLM only words it; a check rejects any new number"),
    "policy": ("Your rules", "Sends what the admin's rules allow; everything else waits for a person"),
    "reply": ("Reply agent", "Reads supplier replies, updates the order, drafts follow-ups and covers shortfalls"),
    "chat": ("Chat agent", "Answers questions with tools and proposes actions for a person to confirm"),
}


def log(run_id, agent: str, step: str, detail: str = "", status: str = "ok", ms: int | None = None, actor: str = "agent"):
    with store.conn() as c:
        c.execute("insert into trace (run_id, agent, step, detail, status, ms, at, actor) values (?,?,?,?,?,?,?,?)",
                  (run_id, agent, step, str(detail)[:400], status, ms, store.now(), actor))


@contextmanager
def timed():
    """with timed() as t: ...; t["ms"] holds the elapsed milliseconds."""
    t = {"ms": 0}
    start = time.perf_counter()
    try:
        yield t
    finally:
        t["ms"] = int((time.perf_counter() - start) * 1000)


# runs planned before the unit was days logged "57 below 6 weeks at delivery" / "61 positions above 26 weeks after
# transfers": the same lines in days of stock (a week is 7 days)
_WEEKS = re.compile(r"\b(below|above) (\d+(?:\.\d+)?) weeks (at delivery|after transfers)")


def events(run_id: int) -> pd.DataFrame:
    with store.conn() as c:
        ev = pd.read_sql("select * from trace where run_id=? order by id", c, params=[run_id])
    ev["detail"] = ev.detail.map(lambda t: _WEEKS.sub(lambda m: f"{m[1]} {float(m[2]) * 7:g} days of stock {m[3]}", t)
                                 if isinstance(t, str) else t)
    return ev


def pipeline(run_id: int) -> dict:
    """The run as nodes (sub-agents), the rule gate, human checkpoints and the reply loop."""
    from . import store as st
    ev = events(run_id)
    m = st.messages(run_id=run_id)

    def node(key, headline):
        e = ev[ev.agent == key]
        return {"key": key, "name": AGENTS[key][0], "about": AGENTS[key][1], "steps": int(len(e)),
                "ms": int(e.ms.fillna(0).sum()) if len(e) else 0, "headline": headline,
                "status": "warn" if (e.status == "warn").any() else ("done" if len(e) else "idle")}

    def last(key, step):
        e = ev[(ev.agent == key) & (ev.step == step)]
        return e.detail.iloc[-1] if len(e) else ""

    # counted from where the messages are now: only what went out is "sent"
    sent_ = int((m.status == "sent").sum()) if len(m) else 0
    wait_ = int((m.status == "approved_waiting").sum()) if len(m) else 0
    hold = int(m.status.isin(["draft", "returned", "pending_manager"]).sum()) if len(m) else 0
    auto = int(((m.submitted_by == "agent") & (m.status == "sent")).sum()) if len(m) else 0
    nodes = [node("intake", last("intake", "match_fields")), node("stock", last("stock", "classify")),
             node("planner", "; ".join(x for x in [last("planner", "plan_transfers"), last("planner", "size_orders")] if x)),
             node("writer", last("writer", "summary") or last("writer", "build_emails")),
             {**node("policy", f"{sent_} sent · {wait_} wait for their order · {hold} need a person"),
              "auto": auto, "hold": hold}]
    from . import mailer                          # here, not at the top: mailer is light, trace is imported early
    live = not mailer.dry_run()
    reply = {**node("reply", last("reply", "read_reply") or ("Watching the inbox for supplier replies" if live else
                                                              "Email test mode: supplier replies are added by hand in the Inbox")),
             "live": live}
    n_chat = int((ev.agent == "chat").sum())
    chat = node("chat", f"{n_chat} tool call{'s' if n_chat != 1 else ''} while answering questions")
    checkpoints = {"operator": int(m.status.isin(["draft", "returned"]).sum()) if len(m) else 0,
                   "manager": int((m.status == "pending_manager").sum()) if len(m) else 0,
                   "sent": int((m.status == "sent").sum()) if len(m) else 0,
                   "auto_sent": int(((m.submitted_by == "agent") & (m.status == "sent")).sum()) if len(m) else 0,
                   "auto_waiting": int(((m.submitted_by == "agent") & (m.status == "approved_waiting")).sum()) if len(m) else 0}
    return {"run_id": run_id, "nodes": nodes, "reply": reply, "chat": chat, "checkpoints": checkpoints,
            "events": ev.fillna("").to_dict("records")}
