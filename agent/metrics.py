"""Operations metrics from the platform's own records (messages, audit log, replies, runs)."""
import json

import pandas as pd

from . import store

DECIDED = ("sent", "rejected", "pending_manager", "approved_waiting", "returned", "send_failed")
OPERATOR_DONE = ("approved", "submitted for manager approval", "approved; waits for its purchase order", "rejected draft")
AUTO = ("exact", "synonym", "contains", "fuzzy", "llm", "remembered")

# Manual minutes per task in the current process (editable on the page; these are assumptions, not measurements)
MANUAL_MIN = {"upload": 30, "supplier_po": 15, "store_arrival": 5, "transfer": 10, "overstock_plan": 20,
              "escalation": 15, "store_update": 5, "supplier_issue": 10, "supplier_answer": 8, "reply": 8}
REVIEW_MIN = {"draft": 1.5, "upload": 3, "reply": 1}


def _ts(x):
    return pd.to_datetime(x, errors="coerce")


def compute(manual=None, review=None) -> dict:
    manual, review = {**MANUAL_MIN, **(manual or {})}, {**REVIEW_MIN, **(review or {})}
    m = store.messages()
    a = store.audit(100000)
    r = store.replies()
    runs = store.runs()
    out = {}
    if m.empty:
        return out
    a["at"] = _ts(a["at"])
    edited = set(a.loc[a.action == "edited draft", "message_id"].dropna().astype(int))
    returned = set(a.loc[a.action == "returned to operator", "message_id"].dropna().astype(int))
    d = m[m.status.isin(DECIDED)].copy()
    d["outcome"] = "approved as drafted"
    d.loc[d.id.isin(edited), "outcome"] = "approved after edits"
    d.loc[d.id.isin(returned), "outcome"] = "returned by manager"
    d.loc[d.status == "rejected", "outcome"] = "rejected"
    d.loc[d.submitted_by == "agent", "outcome"] = "sent by the agent"
    out["outcomes"] = d.outcome.value_counts()
    out["auto"] = int((d.outcome == "sent by the agent").sum())
    out["straight_through"] = (float(d.outcome.isin(["approved as drafted", "sent by the agent"]).mean())
                               if len(d) else None)
    out["decided"], out["drafts"] = len(d), len(m)
    out["waiting"] = int(m.status.isin(["draft", "returned"]).sum())
    out["waiting_manager"] = int((m.status == "pending_manager").sum())

    # turnaround: draft created -> operator decision; submitted -> manager decision
    first_op = a[a.action.isin(OPERATOR_DONE)].groupby("message_id").at.min()
    created = m.set_index("id").created_at.map(_ts)
    op_min = ((first_op - created.reindex(first_op.index)).dt.total_seconds() / 60).dropna()
    sub = a[a.action == "submitted for manager approval"].groupby("message_id").at.min()
    mgr = a[a.action.isin(["manager approved", "returned to operator"])].groupby("message_id").at.min()
    mgr_min = ((mgr - sub.reindex(mgr.index)).dt.total_seconds() / 60).dropna()
    out["operator_minutes"] = float(op_min.median()) if len(op_min) else None
    out["manager_minutes"] = float(mgr_min.median()) if len(mgr_min) else None

    out["sent_by_kind"] = m[m.status == "sent"].kind.value_counts()
    out["send_failed"] = int((m.status == "send_failed").sum())
    if not r.empty:
        out["reply_intents"] = r.intent.value_counts()
        sent = m.set_index("id").sent_at.map(_ts)
        hrs = ((_ts(r.received_at) - r.matched_message.map(sent)).dt.total_seconds() / 3600).dropna()
        out["reply_hours"] = float(hrs.median()) if len(hrs) else None

    maps = []
    for _, run in runs.iterrows():
        s = json.loads(run.summary or "{}").get("mapping") or {}
        if s:
            tot = sum(s.values())
            maps.append({"run": run.id, "fields": tot, "automatic": sum(v for k, v in s.items() if k in AUTO),
                         "remembered": s.get("remembered", 0), "confirmed by a person": s.get("confirmed", 0),
                         "missing": s.get("missing", 0)})
    out["mapping"] = pd.DataFrame(maps)

    # time saved (estimate)
    kinds = m[m.status == "sent"].kind.value_counts().to_dict()
    n_runs, n_replies = len(runs), len(r)
    manual_min = n_runs * manual["upload"] + sum(manual.get(k, 5) * v for k, v in kinds.items()) + n_replies * manual["reply"]
    human = int((d.outcome != "sent by the agent").sum())          # drafts the agent sent cost no review time
    review_min = n_runs * review["upload"] + human * review["draft"] + n_replies * review["reply"]
    out["manual_minutes"], out["review_minutes"] = manual_min, review_min
    out["hours_saved"] = (manual_min - review_min) / 60
    return out
