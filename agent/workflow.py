"""Approval workflow with role checks. Nothing leaves the platform without a human approval.

    draft --operator approves--> pending_manager --line manager approves--> sent
                         \\--> (no manager step needed) -----------------> sent
                         \\--> approved_waiting (store notice waits for its PO) -> sent with the PO
    draft --operator rejects--> rejected
    pending_manager --line manager returns--> returned --operator edits and resubmits--> pending_manager

Line-manager approval is needed for purchase orders above the approval threshold, for
store-to-store transfers and for the overstock plan. The person who submitted an item
cannot approve it at the manager step.
"""
import json

import pandas as pd

from . import emails, inbox, mailer, store
from .engine import plan as make_plan

CAN = {
    "run": {"operator", "admin"},
    "review": {"operator", "admin"},
    "approve": {"line_manager", "admin"},
    "admin": {"admin"},
}


class NotAllowed(Exception):
    pass


def require(user: dict, action: str):
    if user["role"] not in CAN[action]:
        raise NotAllowed(f"{user['role']} cannot {action}")


def run_agent(user, source_name: str, tables: dict[str, pd.DataFrame], params: dict, use_llm=True,
              mapping_stats: dict | None = None) -> int:
    require(user, "run")
    out = make_plan(tables, params)
    pos = out["positions"]
    summary = {"critical": int((pos.status == "CRITICAL").sum()), "reorder": int((pos.status == "REORDER").sum()),
               "overstock": int((pos.status == "OVERSTOCK").sum()), "ok": int((pos.status == "OK").sum()),
               "no_data": int((pos.status == "NO DATA").sum()),
               "po_total": round(float(out["purchase_orders"].total.sum()), 2) if len(out["purchase_orders"]) else 0.0,
               "sales_at_risk": round(float(pos.lost_sales_risk.sum()), 2), "mapping": mapping_stats or {}}
    snap = out["snapshot"].snapshot_date.iloc[0]
    rid = store.save_run(user["username"], source_name, snap, params, summary,
                         {**{k: v for k, v in out.items()}, **{f"input_{k}": v for k, v in tables.items()}})
    drafts = emails.build(out, tables["contacts"], tables["suppliers"], params)
    if use_llm:
        drafts = emails.polish_all(drafts)
    for d in drafts:
        store.add_message(run_id=rid, kind=d["kind"], ref=d["ref"], recipient_role=d["recipient_role"],
                          to_addr=d["to_addr"], to_name=d["to_name"], subject=d["subject"], opening=d["opening"],
                          table_html=d["table_html"], table_text=d["table_text"], closing=d["closing"],
                          facts=json.dumps(d["facts"], default=str), attachment_name=d.get("attachment_name"),
                          attachment=d.get("attachment"), needs_manager=int(d["needs_manager"]),
                          depends_on=d.get("depends_on"), status="draft", drafted_by="agent",
                          llm_used=int(d.get("llm_used", 0)), check_note=d.get("check_note", "template"))
    store.log(user, "run agent", run_id=rid, detail=json.dumps(summary))
    return rid


def _po_sent(run_id, po_ref) -> bool:
    m = store.messages(run_id=run_id)
    return bool(((m.kind == "supplier_po") & (m.ref == po_ref) & (m.status == "sent")).any())


def _send(user, mid):
    m = store.message(mid)
    ok, note = mailer.send(m)
    store.update_message(mid, status="sent" if ok else "send_failed", sent_at=store.now() if ok else None,
                         comment=note, email_message_id=m.get("_message_id"),
                         supplier_status="awaiting reply" if ok and m["kind"] == "supplier_po" else m.get("supplier_status"))
    store.log(user, "sent" if ok else "send failed", message_id=mid, run_id=m["run_id"], detail=note)
    if ok and m["kind"] == "supplier_po":                     # release the store notices for this PO
        waiting = store.messages(run_id=m["run_id"], status="approved_waiting")
        for wid in waiting[waiting.depends_on == m["ref"]].id:
            _send(user, int(wid))
    return ok, note


def operator_approve(user, mid, edits: dict | None = None):
    require(user, "review")
    m = store.message(mid)
    if m["status"] not in ("draft", "returned"):
        raise NotAllowed(f"message is {m['status']}")
    final = edits or {k: m[k] for k in ("subject", "opening", "closing")}
    if "[ANSWER" in " ".join(final.values()):
        raise NotAllowed("replace the [ANSWER] placeholder with your answer before approving")
    if edits:
        old = {k: m[k] for k in ("subject", "opening", "closing")}
        ok, why = emails.edited_numbers_ok(json.loads(m["facts"]), old, edits)
        if not ok and m["kind"] != "supplier_answer":     # a person's own answer may contain new facts
            raise NotAllowed(f"edit rejected: {why}")
        store.update_message(mid, **edits)
        store.log(user, "edited draft", message_id=mid, run_id=m["run_id"])
    store.update_message(mid, submitted_by=user["username"])
    if m["needs_manager"]:
        store.update_message(mid, status="pending_manager")
        store.log(user, "submitted for manager approval", message_id=mid, run_id=m["run_id"])
        return "pending_manager"
    if m["depends_on"] and not _po_sent(m["run_id"], m["depends_on"]):
        store.update_message(mid, status="approved_waiting")
        store.log(user, "approved; waits for its purchase order", message_id=mid, run_id=m["run_id"])
        return "approved_waiting"
    store.update_message(mid, approved_by=user["username"])
    store.log(user, "approved", message_id=mid, run_id=m["run_id"])
    ok, note = _send(user, mid)
    return "sent" if ok else note


def operator_reject(user, mid, comment=""):
    require(user, "review")
    m = store.message(mid)
    store.update_message(mid, status="rejected", comment=comment)
    store.log(user, "rejected draft", message_id=mid, run_id=m["run_id"], detail=comment)


def manager_approve(user, mid, comment=""):
    require(user, "approve")
    m = store.message(mid)
    if m["status"] != "pending_manager":
        raise NotAllowed(f"message is {m['status']}")
    if m["submitted_by"] == user["username"]:
        raise NotAllowed("you submitted this item; another approver must sign it off")
    store.update_message(mid, approved_by=user["username"], comment=comment)
    store.log(user, "manager approved", message_id=mid, run_id=m["run_id"], detail=comment)
    ok, note = _send(user, mid)
    return "sent" if ok else note


def manager_return(user, mid, comment):
    require(user, "approve")
    m = store.message(mid)
    store.update_message(mid, status="returned", comment=comment)
    store.log(user, "returned to operator", message_id=mid, run_id=m["run_id"], detail=comment)


def notify_managers(user, n_items: int, app_url="http://localhost:8501"):
    """One summary email to every line manager after the operator submits a batch."""
    for mgr in store.users_with_role("line_manager"):
        if not mgr.get("email"):
            continue
        note = {"to_addr": mgr["email"], "to_name": mgr["display_name"], "kind": "approval_request", "id": "notify",
                "subject": f"{n_items} replenishment item(s) await your approval",
                "opening": (f"Hi {mgr['display_name']},\n\n{user['display_name']} submitted {n_items} item(s) for your "
                            f"approval. Nothing is sent to suppliers or stores until you approve."),
                "table_text": "", "table_html": "", "closing": f"Review them at {app_url}\n\nReplenishment agent"}
        ok, msg = mailer.send(note)
        store.log(user, "notified line manager", detail=f"{mgr['username']}: {msg}")


# ---------- supplier replies ----------
STATUS_TEXT = {"confirmed": "confirmed", "delay": "delayed", "quantity_change": "quantities changed",
               "cannot_supply": "cannot supply", "question": "question from supplier", "other": "replied"}


def _draft(run_id, parent_id, d: dict, use_llm: bool) -> int:
    if use_llm:
        d = emails.polish(d)
    return store.add_message(run_id=run_id, kind=d["kind"], ref=d["ref"], recipient_role=d["recipient_role"],
                             to_addr=d["to_addr"], to_name=d["to_name"], subject=d["subject"], opening=d["opening"],
                             table_html=d["table_html"], table_text=d["table_text"], closing=d["closing"],
                             facts=json.dumps(d["facts"], default=str), needs_manager=0, status="draft",
                             drafted_by="agent (reply)", llm_used=int(d.get("llm_used", 0)),
                             check_note=d.get("check_note", "template"), parent_message=parent_id)


def process_reply(user, reply: dict, source: str = "imap", use_llm: bool = True) -> dict:
    """Match a reply to its purchase order, read it, update the PO and draft the follow-ups for review."""
    if source == "simulated":
        require(user, "review")
    msgs = store.messages(status="sent")
    m = inbox.match(reply, msgs[msgs.kind == "supplier_po"])
    if m is None:
        rid = store.add_reply(source=source, from_addr=reply.get("from_addr"), subject=reply.get("subject"),
                              body=reply.get("body"), email_message_id=reply.get("email_message_id"),
                              intent="unmatched", summary="no purchase order found in headers, subject or body",
                              method="-", actions="[]")
        store.log(user, "reply not matched", detail=f"reply {rid}: {reply.get('subject', '')[:80]}")
        return {"reply_id": rid, "intent": "unmatched", "actions": []}
    run_id, facts = int(m["run_id"]), json.loads(m["facts"])
    pos_ = store.run_table(run_id, "purchase_orders")
    sup_id = pos_.loc[pos_.po_id == m["ref"], "supplier_id"].iloc[0]
    lines = store.run_table(run_id, "order_lines")
    lines = lines[lines.supplier_id == sup_id]
    cls, method = inbox.classify(reply["body"], facts, sorted(lines.item_id.unique()), use_llm)
    note = cls["summary"] + (f" New date {cls['new_date']}." if cls["new_date"] else "")
    store.update_message(int(m["id"]), supplier_status=STATUS_TEXT[cls["intent"]], supplier_note=note)
    contacts = store.run_table(run_id, "input_contacts")
    actions = []
    supplier = facts["supplier"]
    # one reply can carry a new date, a shortfall and a question: each gets its own follow-up
    date_moved = bool(cls["new_date"]) and cls["new_date"] != str(facts["delivery_by"])[:10]
    can_ship = {c["item_id"]: c["units"] for c in cls["changes"]}
    n_stores = lines.groupby("item_id").store_id.nunique()
    if date_moved and cls["intent"] in ("delay", "quantity_change"):
        for st_id, g in lines.groupby("store_id"):
            addr, name = emails.find_contact(contacts, "store_team", st_id)
            g = g.copy()
            g["order_units"] = g.order_units.astype(int)
            # a shortfall on an item that only this store ordered is known per store; otherwise it is shown as a note
            g["units"] = [min(u, int(can_ship[i])) if i in can_ship and n_stores[i] == 1 else u
                          for i, u in zip(g.item_id, g.order_units)]
            g["note"] = [("" if n_stores[i] == 1 else f"supplier short: {can_ship[i]} in total for all stores")
                         if i in can_ship else "" for i in g.item_id]
            tbl = pd.DataFrame({"Item": g.item_id, "Units": g.units})
            if g.note.str.len().any():
                tbl["Note"] = g.note.values
            h, t = emails.table(tbl)
            f = {"store": st_id, "po_id": m["ref"], "supplier": supplier, "old_date": facts["delivery_by"],
                 "new_date": cls["new_date"], "units": int(g.units.sum()), "ordered_units": int(g.order_units.sum()),
                 "changes": cls["changes"]}
            actions.append(_draft(run_id, int(m["id"]), dict(
                kind="store_update", ref=f"{m['ref']}/{st_id}/update", recipient_role="store_team", to_addr=addr,
                to_name=name, facts=f, table_html=h, table_text=t,
                subject=f"{st_id}: {supplier} delivery moved to {cls['new_date']} ({m['ref']})",
                opening=(f"Hi {name},\n\n{supplier} now expects to deliver {m['ref']} on {cls['new_date']} instead "
                         f"of {facts['delivery_by']}. Please adjust receiving for the {f['units']} units below."),
                closing="Thanks,\nReplenishment team"), use_llm))
    if cls["intent"] in ("delay", "quantity_change", "cannot_supply"):
        addr, name = emails.find_contact(contacts, "manager")
        ordered = lines.groupby("item_id").order_units.sum()
        ch = {c["item_id"]: c["units"] for c in cls["changes"]}
        tbl = pd.DataFrame({"Item": ordered.index, "Ordered": ordered.astype(int).values,
                            "Supplier can ship": [ch.get(i, "") for i in ordered.index]})
        if ch:
            tbl = tbl[tbl.Item.isin(ch)]
        h, t = emails.table(tbl)
        f = {"po_id": m["ref"], "supplier": supplier, "intent": STATUS_TEXT[cls["intent"]],
             "old_date": facts["delivery_by"], "new_date": cls["new_date"] or "", "changes": cls["changes"],
             "summary": cls["summary"]}
        actions.append(_draft(run_id, int(m["id"]), dict(
            kind="supplier_issue", ref=f"{m['ref']}/issue", recipient_role="manager", to_addr=addr, to_name=name,
            facts=f, table_html=h, table_text=t,
            subject=f"{m['ref']}: {supplier} {STATUS_TEXT[cls['intent']]}",
            opening=(f"Hi {name},\n\n{supplier} replied to {m['ref']}: {cls['summary']}"
                     + (f" The new delivery date is {cls['new_date']}." if cls["new_date"] else "")
                     + " The affected items are below. The operator will re-plan the gap in the next agent run."),
            closing="Replenishment agent"), use_llm))
    if cls["intent"] == "question" or cls.get("question"):
        q = cls.get("question") or reply["body"][:300]
        f = {"po_id": m["ref"], "supplier": supplier, "question": q,
             "delivery_by": facts["delivery_by"], "units": facts["units"], "total": facts["total"]}
        actions.append(_draft(run_id, int(m["id"]), dict(
            kind="supplier_answer", ref=f"{m['ref']}/answer", recipient_role="supplier", to_addr=m["to_addr"],
            to_name=m["to_name"], facts=f, table_html="", table_text="",
            subject=f"Re: {m['subject']}",
            opening=(f"Dear {m['to_name']},\n\nThank you for your reply about {m['ref']}. You asked: \"{q}\"\n\n"
                     "[ANSWER: the planner writes the answer here]"),
            closing="Kind regards,\nReplenishment team"), use_llm))
    rid = store.add_reply(source=source, from_addr=reply.get("from_addr"), subject=reply.get("subject"),
                          body=reply.get("body"), email_message_id=reply.get("email_message_id"),
                          matched_message=int(m["id"]), intent=cls["intent"], new_date=cls["new_date"],
                          changes=json.dumps(cls["changes"]), summary=cls["summary"], method=method,
                          actions=json.dumps(actions))
    store.log(user, f"supplier reply: {cls['intent']}", message_id=int(m["id"]), run_id=run_id,
              detail=f"reply {rid}; drafts {actions}")
    return {"reply_id": rid, "po": m["ref"], **cls, "method": method, "actions": actions}


def check_mailbox(user) -> list[dict]:
    """Read new mail in the agent inbox (live mode only) and process each reply."""
    if mailer.dry_run():
        return []
    return [process_reply(user, r, "imap") for r in inbox.fetch_imap(store.known_reply_ids())]
