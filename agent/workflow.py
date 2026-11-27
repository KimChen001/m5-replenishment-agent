"""Approval workflow with role checks.

The agent sends routine messages itself, within limits an admin sets (autopilot below): store notices,
internal notes to the line manager, and purchase orders up to a dollar limit. Everything else waits for a person.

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
import re

import pandas as pd

from . import emails, files, forecasts, inbox, mailer, store, trace
from .brief import needs_mgr
from .engine import _routes, plan as make_plan
from .llm import model_name as llm_name

CAN = {
    "run": {"operator", "admin"},
    "review": {"operator", "admin"},
    "approve": {"line_manager", "admin"},
    "admin": {"admin"},
}


class NotAllowed(Exception):
    pass


STATUS_WORD = {"pending_manager": "waiting for the line manager", "approved_waiting": "approved and waiting for its order",
               "sent": "sent", "rejected": "rejected", "send_failed": "failed to send",
               "superseded": "replaced by a newer plan", "returned": "returned to the operator", "draft": "a draft"}


AGENT = {"username": "agent", "role": "agent", "display_name": "Agent"}


def require(user: dict, action: str):
    if user["role"] not in CAN[action]:
        raise NotAllowed(f"{user['role']} cannot {action}")


def run_agent(user, source_name: str, tables: dict[str, pd.DataFrame], params: dict, use_llm=True,
              mapping_stats: dict | None = None, intake: dict | None = None) -> int:
    require(user, "run")
    snap0 = forecasts.snapshot_of(tables)
    with trace.timed() as t_fc:
        keys = set(zip(tables["inventory"].item_id.astype(str), tables["inventory"].store_id.astype(str)))
        fx = forecasts.prepare(tables["forecast"], snap0, int(params.get("horizon_days", 28)),
                               params.get("forecast_model", "auto"), keys=keys)
    with trace.timed() as t_plan:
        out = make_plan({**tables, "forecast": fx.plan_rows}, params)
    for k in ("positions", "order_lines"):
        out[k] = forecasts.annotate(out[k], fx)
    out["model_scores"], out["forecast_used"], out["forecast_weekly"] = fx.scores, fx.plan_rows, fx.weekly
    pos = out["positions"]
    summary = {"critical": int((pos.status == "CRITICAL").sum()), "reorder": int((pos.status == "REORDER").sum()),
               "overstock": int((pos.status == "OVERSTOCK").sum()), "ok": int((pos.status == "OK").sum()),
               "no_data": int((pos.status == "NO DATA").sum()),
               "po_total": round(float(out["purchase_orders"].total.sum()), 2) if len(out["purchase_orders"]) else 0.0,
               "sales_at_risk": round(float(pos.get("lost_sales_risk", pd.Series(dtype=float)).sum()), 2),
               "mapping": mapping_stats or {},
               "forecast": {"used": fx.used, "why": fx.why, "models": int(len(fx.scores)) or 1,
                            "disagree": int(pos.get("models_disagree", pd.Series(dtype=bool)).fillna(False).sum())}}
    snap = out["snapshot"].snapshot_date.iloc[0]
    rid = store.save_run(user["username"], source_name, snap, params, summary,
                         {**{k: v for k, v in out.items()}, **{f"input_{k}": v for k, v in tables.items()}})

    try:
        # --- trace: intake, stock and planner agents ---
        ms_ = mapping_stats or {}
        n_fields = sum(ms_.values())
        trace.log(rid, "intake", "read_workbook", f"{source_name}: {len(tables)} sheets, "
                  f"{sum(len(v) for v in tables.values())} rows", ms=(intake or {}).get("ms"))
        trace.log(rid, "intake", "match_fields", f"{n_fields - ms_.get('missing', 0)} of {n_fields} fields matched"
                  + (f"; {ms_.get('remembered')} from a saved layout" if ms_.get("remembered") else "")
                  + (f"; {ms_.get('llm')} by the LLM" if ms_.get("llm") else "")
                  + (f"; {ms_.get('confirmed')} confirmed by a person" if ms_.get("confirmed") else ""))
        trace.log(rid, "intake", "screen_text", "names and emails checked for hidden instructions: none found")
        sc = fx.scores
        trace.log(rid, "stock", "choose_forecast", f"{len(sc) or 1} forecasts compared"
                  + (f" on {sc.weeks.max():g} weeks of past sales: " + ", ".join(f"{r.model} WAPE {r.wape:.0%}"
                     for r in sc.sort_values('wape').itertuples() if pd.notna(r.wape)) if len(sc) else "")
                  + f"; the plan uses {fx.used} ({fx.why})", ms=t_fc["ms"])
        trace.log(rid, "stock", "project_stock", f"{len(pos)} item-store positions projected day by day over "
                  f"{params.get('horizon_days', 28)} days with the forecast, to the day a new order would arrive")
        trace.log(rid, "stock", "classify", f"{summary['critical']} run out before delivery, {summary['reorder']} below "
                  f"{params.get('safety_weeks', 6):g} weeks at delivery, "
                  f"{summary['ok']} healthy, {summary['overstock']} overstocked, {summary['no_data']} without forecast")
        tr = out["transfers"]
        trace.log(rid, "planner", "plan_transfers", f"{tr.from_store.nunique() if len(tr) else 0} stores send "
                  f"{int(tr.units.sum()) if len(tr) else 0} units of spare stock"
                  + (f" for ${float(tr.transport_cost.sum()):,.0f} in transport instead of ${float(tr.buy_cost.sum()):,.0f} "
                     "of buying" if len(tr) and "buy_cost" in tr else ""), ms=t_plan["ms"])
        po_ = out["purchase_orders"]
        trace.log(rid, "planner", "size_orders", f"{len(po_)} purchase orders, ${summary['po_total']:,.0f}; each line max(EOQ, MOQ, gap) "
                  f"in whole cases; {int(po_.needs_manager_approval.sum()) if len(po_) else 0} over the approval limit")
        ov = out["overstock"]
        if len(ov):
            trace.log(rid, "planner", "flag_overstock", f"{len(ov)} positions above {params.get('overstock_weeks', 26):g} weeks "
                      f"after transfers, ${float(ov.excess_value.sum()):,.0f} at cost")

        with trace.timed() as t_build:
            drafts = emails.build(out, tables["contacts"], tables["suppliers"], params)
        trace.log(rid, "writer", "build_emails", f"{len(drafts)} drafts; every table and number written by code",
                  ms=t_build["ms"])
        if use_llm:
            with trace.timed() as t_llm:
                drafts = emails.polish_all(drafts)
            ok = sum(1 for d in drafts if d.get("llm_used"))
            trace.log(rid, "writer", "llm.word_emails", f"{llm_name()} worded {len(drafts)} drafts in parallel",
                      ms=t_llm["ms"])
            for d in drafts:
                note = d.get("check_note", "template")
                trace.log(rid, "writer", "check_numbers", f"{d['ref']}: {note}",
                          status="ok" if d.get("llm_used") else "warn")
            trace.log(rid, "writer", "summary", f"{ok} of {len(drafts)} LLM drafts passed the number check; "
                      f"{len(drafts) - ok} kept the template")
        for d in drafts:
            store.add_message(run_id=rid, kind=d["kind"], ref=d["ref"], recipient_role=d["recipient_role"],
                              to_addr=d["to_addr"], to_name=d["to_name"], subject=d["subject"], opening=d["opening"],
                              table_html=d["table_html"], table_text=d["table_text"], closing=d["closing"],
                              facts=json.dumps(d["facts"], default=str), attachment_name=d.get("attachment_name"),
                              attachment=d.get("attachment"), needs_manager=int(d["needs_manager"]),
                              depends_on=d.get("depends_on"), status="draft", drafted_by="agent",
                              llm_used=int(d.get("llm_used", 0)), check_note=d.get("check_note", "template"))
        n_old = store.supersede(rid)
        if n_old:
            trace.log(rid, "policy", "supersede", f"{n_old} open drafts of earlier runs closed: this plan replaces them")
            store.log(AGENT, "closed earlier drafts", run_id=rid, detail=f"{n_old} open drafts replaced by run {rid}")
        store.log(user, "run agent", run_id=rid, detail=json.dumps(summary))
        autopilot(run_id=rid)
    except Exception:
        store.delete_run(rid)                      # no half-built plan on Home
        raise
    return rid


def _po_sent(run_id, po_ref) -> bool:
    m = store.messages(run_id=run_id)
    return bool(((m.kind == "supplier_po") & (m.ref == po_ref) & (m.status == "sent")).any())


def _po_of(m: dict) -> int | None:
    """The purchase order a message belongs to, if any."""
    if m["kind"] == "supplier_po":
        return int(m["id"])
    if m.get("parent_message") and m["parent_message"] == m["parent_message"]:   # not NaN
        return int(m["parent_message"])
    if m.get("depends_on"):
        po = store.messages(run_id=m["run_id"])
        po = po[(po.kind == "supplier_po") & (po.ref == m["depends_on"])]
        return int(po.iloc[0].id) if len(po) else None
    return None


def _keep_sent(m: dict):
    """File the exact email that went out (and the order's Excel) as originals."""
    po = _po_of(m)
    if m.get("_raw"):
        files.save(m["_raw"], f"{(m.get('ref') or 'email').replace('/', '_')}.eml", "message/rfc822", "out", "email",
                   po_message_id=po, message_id=int(m["id"]),
                   read_note="test mode: saved, not sent" if mailer.dry_run() else "sent")
    if m.get("attachment") is not None and m.get("attachment_name"):
        files.save(bytes(m["attachment"]), m["attachment_name"],
                   "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "out", "attachment",
                   po_message_id=po, message_id=int(m["id"]), read_note="the order as the supplier received it")


def _send(user, mid):
    m = store.message(mid)
    ok, note = mailer.send(m)
    store.update_message(mid, status="sent" if ok else "send_failed", sent_at=store.now() if ok else None,
                         comment=(m.get("comment") or note) if ok else note, email_message_id=m.get("_message_id"),
                         supplier_status="awaiting reply" if ok and m["kind"] == "supplier_po" else m.get("supplier_status"))
    store.log(user, "sent" if ok else "send failed", message_id=mid, run_id=m["run_id"], detail=note)
    if ok:
        _keep_sent(m)
    if ok and m["kind"] == "store_update" and m.get("parent_message") == m.get("parent_message") and m.get("parent_message"):
        po = store.message(int(m["parent_message"]))          # what this store has now been told
        f, fu = _facts(po), _facts(m)
        f.setdefault("store_dates", {})[str(fu.get("store"))] = fu.get("new_date")
        store.update_message(int(po["id"]), facts=json.dumps(f, default=str))
    if ok and m["kind"] == "supplier_po":                     # release the store notices for this PO
        waiting = store.messages(run_id=m["run_id"], status="approved_waiting")
        for wid in waiting[waiting.depends_on == m["ref"]].id:
            w = store.message(int(wid))
            if not store.claim(int(wid), "approved_waiting"):
                continue
            store.update_message(int(wid), approved_by=w.get("submitted_by") or user["username"])
            _send(user, int(wid))
    return ok, note


SAME_KEYS = ("units", "total", "lines", "value", "rows", "excess_value", "po_total", "critical")


def _facts(m: dict) -> dict:
    return json.loads(m["facts"]) if isinstance(m.get("facts"), str) else (m.get("facts") or {})


def sent_copy(m: dict) -> dict | None:
    """The plan message with the same reference that already went out (a re-run of the same week), if any.
    Reply follow-ups are never compared: a second delay or question on an order is a new message."""
    if m.get("drafted_by") != "agent":
        return None
    s = store.messages(status="sent")
    if not len(s):
        return None
    same_ref = (s.ref == m["ref"]) | s.ref.str.fullmatch(re.escape(str(m["ref"])) + r"-\d+").fillna(False)
    s = s[same_ref & (s.kind == m["kind"]) & (s.id != int(m["id"]))].sort_values("sent_at")
    return s.iloc[-1].to_dict() if len(s) else None


def same_content(a: dict, b: dict) -> bool:
    fa, fb = _facts(a), _facts(b)
    if not all(fa.get(k) == fb.get(k) for k in SAME_KEYS):
        return False
    if fa.get("line_sig") is not None and fb.get("line_sig") is not None:   # the lines themselves, not the layout
        return fa["line_sig"] == fb["line_sig"] and str(fa.get("arrival", "")) == str(fb.get("arrival", ""))
    return True


def sent_before(m: dict) -> str | None:
    """When the very same message already went out, its send time (it is never sent twice)."""
    c = sent_copy(m)
    return str(c["sent_at"])[:16] if c and same_content(c, m) else None


def _renumber(m: dict, copy: dict) -> str:
    """A changed order for a week whose order already went out gets its own number, says which order it replaces,
    and its store notices follow (a store whose lines and date didn't change isn't told again)."""
    old, prev = m["ref"], copy["ref"]
    taken = store.messages()
    n = 2
    while ((taken.ref == f"{old}-{n}") & (taken.kind == "supplier_po")).any():
        n += 1
    new = f"{old}-{n}"
    f = {**_facts(m), "po_id": new, "replaces": prev, "replaces_message_id": copy.get("email_message_id")}
    fo = _facts(copy)
    when = str(copy["sent_at"])[:16]
    note = (f"Changes {prev} sent on {when}: {fo.get('units')} → {f.get('units')} units, "
            f"${float(fo.get('total', 0)):,.2f} → ${float(f.get('total', 0)):,.2f}. Send it as {new}, or reject it.")
    greet, _, rest = m["opening"].partition("\n\n")
    opening = (f"{greet}\n\nThis replaces {prev} sent on {when[:10]}: please cancel {prev} and ship only the lines "
               f"below.\n\n{rest.replace(old, new)}")
    store.update_message(int(m["id"]), ref=new, subject=f"Change to {prev}: " + m["subject"].replace(old, new),
                         opening=opening, attachment_name=(m.get("attachment_name") or "").replace(old, new),
                         facts=json.dumps(f, default=str), comment=note)
    sent = store.messages(status="sent")
    deps = store.messages(run_id=m["run_id"])
    for d in deps[deps.depends_on == old].to_dict("records"):
        told = sent[(sent.kind == "store_arrival") & (sent.ref == d["ref"].replace(old, prev))] if len(sent) else sent
        if len(told) and same_content(told.iloc[-1].to_dict(), d):
            store.update_message(int(d["id"]), status="superseded", comment=f"this store was already told on "
                                 f"{str(told.iloc[-1].sent_at)[:16]}; its lines didn't change")
            continue
        fd = {**_facts(d), "po_id": new}
        store.update_message(int(d["id"]), depends_on=new, ref=d["ref"].replace(old, new), subject=d["subject"].replace(old, new),
                             opening=d["opening"].replace(old, new), facts=json.dumps(fd, default=str))
    return note


def auto_reason(m: dict, s: dict) -> str | None:
    """Why the agent may send this message without a person, or None."""
    if not s.get("auto_enabled", 1):
        return None
    k = m["kind"]
    if k in ("store_arrival", "store_update") and s.get("auto_store_notices"):
        return "store notices go out automatically"
    if k == "doc_request" and s.get("ask_for_document"):
        return "requests for a confirmation document go out automatically"
    if k in ("escalation", "supplier_issue") and s.get("auto_internal"):
        return "notes to the line manager go out automatically"
    if k == "supplier_po" and not m["needs_manager"]:
        limit = min(float(s.get("auto_po_limit") or 0), float(s["approval_threshold"]))
        if limit > 0 and float(json.loads(m["facts"]).get("total", 1e18)) <= limit:
            return f"orders up to ${limit:,.0f} go out automatically"
    return None


def autopilot(run_id=None, ids=None) -> list[dict]:
    """Approve and send the drafts the admin's rules allow; everything else stays for a person."""
    s = store.settings()
    m = store.messages(run_id=run_id, status="draft")
    if ids is not None:
        m = m[m.id.isin(list(ids))]
    m = m.assign(_o=(m.kind != "supplier_po").astype(int)).sort_values(["_o", "id"])   # orders first
    done = []
    for mid in m.id.astype(int):
        msg = store.message(mid)
        why = auto_reason(msg, s) if msg["status"] == "draft" else None
        copy = sent_copy(msg)
        if copy and msg["status"] == "draft":
            if same_content(copy, msg):                # a re-run of the same week: the very same message already went out
                store.update_message(mid, status="superseded", comment=f"already sent on {str(copy['sent_at'])[:16]}")
                trace.log(msg["run_id"], "policy", "already_sent", f"{msg['ref']}: already went out; not sent again")
                continue
            if msg["kind"] == "supplier_po":           # a different order for the same week: a person decides
                note = _renumber(msg, copy)
                trace.log(msg["run_id"], "policy", "changed_order", note, status="hold")
                continue
            if msg["kind"] == "escalation":
                store.update_message(mid, subject=f"Updated: {msg['subject']}")
                msg = store.message(mid)
            elif msg["kind"] in ("store_arrival", "transfer", "overstock_plan"):
                store.update_message(mid, comment=f"Changes what was sent on {str(copy['sent_at'])[:16]}: check it before it goes out.")
                continue
        dup = None
        if not why or dup or "[ANSWER" in (msg["opening"] or "") or not msg["to_addr"]:
            reason = (f"the same {msg['ref']} already went out on {dup}" if dup else
                      "a person must write the answer" if "[ANSWER" in (msg["opening"] or "") else
                      "automatic sending is switched off" if not s.get("auto_enabled", 1) else
                      "no email address" if not msg["to_addr"] else
                      "line-manager approval needed" if msg["needs_manager"] else "no rule allows sending it")
            trace.log(msg["run_id"], "policy", "needs_person", f"{msg['ref']} ({msg['kind']}): {reason}", status="hold")
            continue
        if msg["depends_on"] and not _po_sent(msg["run_id"], msg["depends_on"]):
            if not store.claim(mid, "draft", "approved_waiting"):
                continue
            store.update_message(mid, submitted_by=AGENT["username"], auto_reason=why)
            store.log(AGENT, "approved automatically; waits for its purchase order", message_id=mid,
                      run_id=msg["run_id"], detail=why)
            trace.log(msg["run_id"], "policy", "allowed_waits", f"{msg['ref']}: {why}; goes out with {msg['depends_on']}")
            done.append({"id": mid, "kind": msg["kind"], "outcome": "waiting", "why": why})
            continue
        if not store.claim(mid, "draft"):
            continue                                   # someone acted on it meanwhile
        store.update_message(mid, submitted_by=AGENT["username"], auto_reason=why, approved_by=AGENT["username"])
        store.log(AGENT, "approved automatically", message_id=mid, run_id=msg["run_id"], detail=why)
        ok, note = _send(AGENT, mid)
        trace.log(msg["run_id"], "policy", "allowed_sent" if ok else "send_failed", f"{msg['ref']}: {why}",
                  status="ok" if ok else "warn")
        done.append({"id": mid, "kind": msg["kind"], "outcome": "sent" if ok else "failed", "why": why})
    return done


def operator_approve(user, mid, edits: dict | None = None):
    require(user, "review")
    m = store.message(mid)
    if m["status"] not in ("draft", "returned"):
        raise NotAllowed(f"this item is already {STATUS_WORD.get(m['status'], m['status'])}")
    if sent_before(m):
        raise NotAllowed(f"{m['ref']} already went out on {sent_before(m)}; this copy is not sent again")
    if not m.get("to_addr"):
        raise NotAllowed(f"there is no email address for {m.get('to_name') or 'this recipient'}: add it to the "
                         "contacts sheet and upload again, or reject this item")
    if edits:
        edits = {**edits, "subject": " ".join(str(edits.get("subject", m["subject"])).split())}
    final = edits or {k: m[k] for k in ("subject", "opening", "closing")}
    if "[ANSWER" in " ".join(final.values()):
        raise NotAllowed("replace the [ANSWER] placeholder with your answer before approving")
    if edits:
        old = {k: m[k] for k in ("subject", "opening", "closing")}
        extra = _reply_numbers(mid) if str(m.get("comment") or "").startswith("Read by keyword rules") else None
        ok, why = emails.edited_numbers_ok(old, edits, m.get("table_text") or "", extra)
        if not ok and m["kind"] != "supplier_answer":     # a person's own answer may contain new facts
            raise NotAllowed(f"edit rejected: {why}")

    def save_edit():                                  # only once this person has won the item
        if edits:
            who = user["display_name"].split(" (")[0]
            store.update_message(mid, **edits, check_note=(f"answer written by {who}" if m["kind"] == "supplier_answer"
                                                            else f"edited by {who}; the plan's numbers are unchanged"))
            store.log(user, "edited draft", message_id=mid, run_id=m["run_id"])
    if needs_mgr(m, store.settings()):
        if not store.claim(mid, ("draft", "returned"), "pending_manager"):
            raise NotAllowed("someone else just acted on this item")
        save_edit()
        store.update_message(mid, submitted_by=user["username"], needs_manager=1)
        store.log(user, "submitted for manager approval", message_id=mid, run_id=m["run_id"])
        return "pending_manager"
    if m["depends_on"] and not _po_sent(m["run_id"], m["depends_on"]):
        if not store.claim(mid, ("draft", "returned"), "approved_waiting"):
            raise NotAllowed("someone else just acted on this item")
        save_edit()
        store.update_message(mid, submitted_by=user["username"])
        store.log(user, "approved; waits for its purchase order", message_id=mid, run_id=m["run_id"])
        return "approved_waiting"
    if not store.claim(mid, ("draft", "returned")):
        raise NotAllowed("someone else just acted on this item")
    save_edit()
    store.update_message(mid, submitted_by=user["username"], approved_by=user["username"])
    store.log(user, "approved", message_id=mid, run_id=m["run_id"])
    ok, note = _send(user, mid)
    return "sent" if ok else note


def _reply_numbers(mid: int) -> set:
    """The numbers in the supplier message a follow-up was drafted from (so a person can correct a misreading)."""
    r = store.replies()
    for x in (r.to_dict("records") if len(r) else []):
        if int(mid) in json.loads(x.get("actions") or "[]"):
            return emails.numbers(x.get("body") or "")
    return set()


def redraft(user, mid, instruction: str) -> dict:
    """A reviewer tells the agent what to change; the wording is rewritten, numbers stay locked."""
    require(user, "review")
    m = store.message(mid)
    if m["status"] not in ("draft", "returned"):
        raise NotAllowed(f"message is {m['status']}")
    d = {**m, "facts": json.loads(m["facts"])}
    new, note = emails.redraft(d, instruction)
    trace.log(m["run_id"], "writer", "redraft", f"{m['ref']}: \"{instruction[:80]}\" -> {note}",
              status="ok" if new else "warn", actor=user["username"])
    if new:
        store.update_message(mid, **new, llm_used=1, check_note="LLM rewrite on request; every number matches the plan")
        store.log(user, "asked the agent to rewrite", message_id=mid, run_id=m["run_id"], detail=instruction[:200])
    return {"ok": bool(new), "note": note}


def gate(m: dict, s: dict) -> dict:
    """In plain words: why this item waits for a person, who that is, and what approving does."""
    k, st = m["kind"], m["status"]
    f = json.loads(m["facts"]) if isinstance(m.get("facts"), str) else (m.get("facts") or {})
    if st in ("draft", "returned") and not m.get("to_addr"):
        return {"why": f"No email address for {m.get('to_name') or 'this recipient'} in the contacts sheet: add it and "
                       "upload again, or reject this item.", "who": "Operator", "next": "It can't be sent without an address."}
    held = str(m.get("comment") or "")
    if st == "draft" and held.startswith(("Read by keyword rules", "Held:", "Changes ")):
        return {"why": held, "who": "Operator",
                "next": "Goes to the line manager; it sends once they approve." if needs_mgr(m, s) else
                        f"Sends to {m.get('to_name') or m.get('to_addr')} right away."}
    lim = min(float(s.get("auto_po_limit") or 0), float(s["approval_threshold"]))
    thr = float(s["approval_threshold"])
    if st == "pending_manager":
        why, who = "Signed off by the operator; it needs the line manager too.", "Line manager"
    elif not s.get("auto_enabled", 1) and k not in ("transfer", "overstock_plan", "supplier_answer"):
        why, who = "Automatic sending is switched off in Settings.", "Operator"
    elif k == "supplier_po":
        total = float(f.get("total", 0))
        why = (f"${total:,.2f} is over the ${thr:,.0f} limit: the operator, then the line manager, approve it."
               if total > thr else
               "Planned when the approval limit was lower: the operator, then the line manager, approve it."
               if needs_mgr(m, s) else
               f"${total:,.2f} is over your ${lim:,.0f} limit for orders I send on my own." if lim > 0 else
               "Automatic orders are switched off in Settings.")
        who = "Operator"
    elif k in ("transfer", "overstock_plan"):
        why, who = "Store transfers and overstock plans always need the operator, then the line manager.", "Operator"
    elif k == "supplier_answer":
        why, who = "Only a person may answer a supplier for the company.", "Operator"
    elif k in ("store_arrival", "store_update"):
        why, who = "Automatic store notices are switched off in Settings.", "Operator"
    elif k in ("escalation", "supplier_issue"):
        why, who = "Automatic notes to the line manager are switched off in Settings.", "Operator"
    elif k == "doc_request":
        why, who = "Automatic requests for documents are switched off in Settings.", "Operator"
    else:
        why, who = "No rule lets me send this on my own.", "Operator"
    if st == "pending_manager" or not needs_mgr(m, s):
        nxt = (f"Goes out with {m['depends_on']}." if m.get("depends_on") and not _po_sent(m["run_id"], m["depends_on"])
               else f"Sends to {m.get('to_name') or m.get('to_addr')} right away.")
    else:
        nxt = "Goes to the line manager; it sends once they approve."
    return {"why": why, "who": who, "next": nxt}


def operator_reject(user, mid, comment=""):
    require(user, "review")
    m = store.message(mid)
    if m["status"] not in ("draft", "returned", "send_failed"):
        raise NotAllowed(f"this item is already {STATUS_WORD.get(m['status'], m['status'])}")
    store.update_message(mid, status="rejected", comment=comment)
    store.log(user, "rejected draft", message_id=mid, run_id=m["run_id"], detail=comment)
    if m["kind"] == "supplier_po":                    # its store notices will never go out
        w = store.messages(run_id=m["run_id"], status=["draft", "approved_waiting"])
        for wid in w[w.depends_on == m["ref"]].id.astype(int):
            store.update_message(int(wid), status="rejected", comment=f"{m['ref']} was rejected")
            store.log(user, "rejected with its order", message_id=int(wid), run_id=m["run_id"])


def manager_approve(user, mid, comment=""):
    require(user, "approve")
    m = store.message(mid)
    if m["status"] != "pending_manager":
        raise NotAllowed(f"this item is already {STATUS_WORD.get(m['status'], m['status'])}")
    if sent_before(m):
        raise NotAllowed(f"{m['ref']} already went out on {sent_before(m)}; this copy is not sent again")
    if m["submitted_by"] == user["username"]:
        raise NotAllowed("you submitted this item; another approver must sign it off")
    if not store.claim(mid, "pending_manager"):
        raise NotAllowed("someone else just acted on this item")
    store.update_message(mid, approved_by=user["username"], comment=comment)
    store.log(user, "manager approved", message_id=mid, run_id=m["run_id"], detail=comment)
    ok, note = _send(user, mid)
    return "sent" if ok else note


def manager_return(user, mid, comment):
    require(user, "approve")
    m = store.message(mid)
    if m["status"] != "pending_manager":
        raise NotAllowed(f"this item is already {STATUS_WORD.get(m['status'], m['status'])}")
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
    if source in ("simulated", "pasted"):
        require(user, "review")
    s = store.settings()
    atts = reply.get("attachments") or []
    read = [files.read_text(n, t, d) if s.get("read_attachments") else (None, "kept (reading attachments is off)")
            for n, t, d in atts]
    extra = "".join(f"\n\n[Attached file {n}]\n{txt}" for (n, _, _), (txt, _) in zip(atts, read) if txt)
    reading = {**reply, "body": inbox.strip_quoted(reply.get("body") or "") + extra}   # attachments count; quotes don't
    msgs = store.messages(status="sent")
    m = inbox.match(reading, msgs[msgs.kind == "supplier_po"])
    if m is None:
        rid = store.add_reply(source=source, from_addr=reply.get("from_addr"), subject=reply.get("subject"),
                              body=reply.get("body"), email_message_id=reply.get("email_message_id"),
                              intent="unmatched", summary="no purchase order found in headers, subject, body or files",
                              method="-", actions="[]", changes="[]")
        _keep_reply(reply, source, rid, None, atts, read)
        store.log(user, "reply not matched", detail=f"reply {rid}: {reply.get('subject', '')[:80]}")
        return {"reply_id": rid, "intent": "unmatched", "actions": []}
    run_id, facts = int(m["run_id"]), json.loads(m["facts"])
    frm = (reply.get("from_addr") or "").strip().lower()
    po_addr = str(m.get("to_addr") or "").strip().lower()
    known = {po_addr, (mailer.config().get("redirect") or "").strip().lower()} - {""}
    if source == "imap" and (not frm or (frm not in known and frm.split("@")[-1] != po_addr.split("@")[-1])):
        # e.g. a store answering a delivery notice that quotes the PO number: not the supplier speaking
        rid = store.add_reply(source=source, from_addr=reply.get("from_addr"), subject=reply.get("subject"),
                              body=reply.get("body"), email_message_id=reply.get("email_message_id"),
                              matched_message=int(m["id"]), intent="other",
                              summary=f"From {frm}, not {facts.get('supplier', 'the supplier')}: kept for a person to read",
                              method="-", actions="[]", changes="[]")
        _keep_reply(reply, source, rid, int(m["id"]), atts, read)
        store.log(user, "reply from someone other than the supplier", message_id=int(m["id"]), detail=f"reply {rid}")
        return {"reply_id": rid, "po": m["ref"], "intent": "other", "actions": []}
    pos_ = store.run_table(run_id, "purchase_orders")
    row_ = pos_[(pos_.po_id == m["ref"]) | pd.Series([m["ref"].startswith(f"{x}-") for x in pos_.po_id], index=pos_.index)]
    sup_id = row_.supplier_id.iloc[0]
    lines = store.run_table(run_id, "order_lines")
    lines = lines[lines.supplier_id == sup_id]
    trace.log(run_id, "reply", "match_order", f"{source} reply from {reply.get('from_addr', '')} matched to {m['ref']}")
    for (n, _, _), (_, note) in zip(atts, read):
        trace.log(run_id, "reply", "read_file", f"{n}: {note}")
    with trace.timed() as t_read:
        cls, method = inbox.classify(reading["body"], facts, sorted(lines.item_id.unique()), use_llm)
    # code check: only a quantity below what we ordered is a change ("confirmed 48 of 48" is not)
    ordered = lines.groupby("item_id").order_units.sum()
    cls["changes"] = [c for c in cls["changes"] if int(c["units"]) < int(ordered.get(c["item_id"], 10**9))]
    reliable = method == "llm"                    # keyword rules miss quantities: nothing goes out on their reading
    if cls["intent"] == "confirmed" and cls["new_date"] and cls["new_date"] <= str(facts["delivery_by"])[:10]:
        cls["new_date"] = None                    # "delivery by 2016-04-09 confirmed" is not a new date
    if reliable and cls["intent"] == "quantity_change" and not cls["changes"]:
        cls["intent"] = "delay" if cls["new_date"] else "confirmed"
    trace.log(run_id, "reply", "read_reply", f"{method}: {cls['intent']}"
              + (f", new date {cls['new_date']}" if cls["new_date"] else "")
              + (f", {len(cls['changes'])} quantity change(s)" if cls["changes"] else "")
              + (", asks a question" if cls.get("question") else ""), ms=t_read["ms"])
    note = cls["summary"] + (f" New date {cls['new_date']}." if cls["new_date"] else "")
    status = STATUS_TEXT[cls["intent"]]
    asked = store.messages(status=["draft", "approved_waiting", "pending_manager", "sent"])
    asked = bool(len(asked) and (asked.ref == f"{m['ref']}/document").any())       # ask for the file once per order
    no_doc = (reliable and cls["intent"] == "confirmed" and not atts and s.get("ask_for_document") and not asked
              and float(facts.get("total", 0)) > float(s.get("ask_document_over") or 0))
    if no_doc:
        status = "confirmed, no document"
    elif atts and m.get("supplier_status") == "confirmed, no document" and cls["intent"] in ("confirmed", "other"):
        status, note = "confirmed", f"Confirmation document received ({', '.join(n for n, _, _ in atts)})."
    if not reliable:
        status = "replied (check)"                # the keyword reading is a guess; a person reads the reply
    store.update_message(int(m["id"]), supplier_status=status, supplier_note=note)
    contacts = store.run_table(run_id, "input_contacts")
    actions = []
    supplier = facts["supplier"]
    # one reply can carry a new date, a shortfall and a question: each gets its own follow-up
    told = facts.get("store_dates") or {}          # the date each store was last told (by a store update that went out)
    run_msgs = store.messages(run_id=run_id)
    arrival = {str(_facts(x).get("store")): str(_facts(x).get("arrival") or "")[:10]
               for x in run_msgs[(run_msgs.kind == "store_arrival") & (run_msgs.depends_on == m["ref"])].to_dict("records")} \
        if len(run_msgs) else {}
    last_told = lambda st: str(told.get(st) or arrival.get(st) or facts["delivery_by"])[:10]
    date_moved = bool(cls["new_date"]) and any(cls["new_date"] != last_told(st) for st in lines.store_id.unique())
    can_ship = {c["item_id"]: c["units"] for c in cls["changes"]}
    covers = _cover_shortfall(run_id, int(m["id"]), m["ref"], supplier, lines, can_ship, contacts, use_llm)
    for i in covers:
        f_ = json.loads(store.message(i)["facts"])
        trace.log(run_id, "planner", "cover_shortfall", f"{f_['reason']}: drafted {f_['units']} units from "
                  f"{f_['from_store']} to {f_['to_stores'][0]} (needs approval)")
    if can_ship and not covers:
        trace.log(run_id, "planner", "cover_shortfall", "no store has spare stock; the next run re-plans the gap",
                  status="warn")
    cover_facts = [json.loads(store.message(i)["facts"]) for i in covers]
    cover_by = {(f_["item"], f_["to_stores"][0]): f_ for f_ in cover_facts}
    alloc = {}                                    # a shortfall is shared out, the store that runs out first first
    for item, total in can_ship.items():
        left = int(total)
        for r in lines[lines.item_id == item].sort_values("stockout_date", na_position="last").itertuples():
            alloc[(item, r.store_id)] = min(int(r.order_units), left)
            left -= alloc[(item, r.store_id)]
    hold = set()                                  # store updates a person should look at before they go out
    if date_moved or can_ship:
        for st_id, g in lines.groupby("store_id"):
            g = g.copy()
            g["order_units"] = g.order_units.astype(int)
            g["units"] = [alloc.get((i, st_id), u) for i, u in zip(g.item_id, g.order_units)]
            store_date = last_told(st_id)
            moved_here = bool(cls["new_date"]) and cls["new_date"] != store_date
            if not moved_here and (g.units == g.order_units).all():
                continue                          # nothing changes for this store
            notes = []
            for i, u, o in zip(g.item_id, g.units, g.order_units):
                n = "" if u == o else ("not coming" if u == 0 else f"short: {u} of {o}")
                cv = cover_by.get((i, st_id))
                if cv:
                    n += f"; we are asking {cv['from_store']} to send {cv['units']}"
                notes.append(n.strip("; "))
            tbl = pd.DataFrame({"Item": g.item_id, "Units": g.units})
            if any(notes):
                tbl["Note"] = notes
            h, t = emails.table(tbl)
            when = cls["new_date"] if moved_here else store_date
            f = {"store": st_id, "po_id": m["ref"], "supplier": supplier, "old_date": store_date,
                 "new_date": when, "units": int(g.units.sum()), "ordered_units": int(g.order_units.sum()),
                 "changes": cls["changes"]}
            subject = (f"{st_id}: {supplier} delivery moved to {when} ({m['ref']})" if moved_here else
                       f"{st_id}: {supplier} is delivering less on {m['ref']}")
            addr, name = emails.find_contact(contacts, "store_team", st_id)
            opening = (f"Hi {name},\n\n"
                       + (f"Nothing on {m['ref']} is coming to {st_id} now; see the note for each item. " if f["units"] == 0 else
                          f"{supplier} now expects to deliver {m['ref']} on {when} instead of {store_date}. " if moved_here else
                          f"{supplier} cannot ship everything on {m['ref']} (due {when}). ")
                       + ("" if f["units"] == 0 else f"Please plan receiving for the {f['units']} units below."))
            ref_ = f"{m['ref']}/{st_id}/update"         # an older update for this store that hasn't gone out is replaced
            for old in run_msgs[(run_msgs.ref == ref_) & run_msgs.status.isin(["draft", "returned"])].id.astype(int) \
                    if len(run_msgs) else []:
                store.update_message(int(old), status="superseded", comment="replaced by a newer update from the supplier")
            mid_ = _draft(run_id, int(m["id"]), dict(
                kind="store_update", ref=f"{m['ref']}/{st_id}/update", recipient_role="store_team", to_addr=addr,
                to_name=name, facts=f, table_html=h, table_text=t, subject=subject, opening=opening,
                closing="Thanks,\nReplenishment team"), use_llm)
            actions.append(mid_)
            if cls.get("question") or (can_ship and date_moved) or cls["intent"] == "confirmed":
                hold.add(mid_)
    cover_text = "; ".join(f"{f_['units']} units of {f_['item']} from {f_['from_store']}" for f_ in cover_facts)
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
        open_ = run_msgs[(run_msgs.ref == f"{m['ref']}/issue") & run_msgs.status.isin(["draft", "returned"])] \
            if len(run_msgs) else run_msgs
        for old in open_.id.astype(int):          # the newest reply's note replaces an unsent older one
            store.update_message(int(old), status="superseded", comment="replaced by a note on a newer reply")
        actions.append(_draft(run_id, int(m["id"]), dict(
            kind="supplier_issue", ref=f"{m['ref']}/issue", recipient_role="manager", to_addr=addr, to_name=name,
            facts=f, table_html=h, table_text=t,
            subject=f"{m['ref']}: {supplier} {STATUS_TEXT[cls['intent']]}",
            opening=(f"Hi {name},\n\n{supplier} replied to {m['ref']}: {cls['summary']}"
                     + (f" The new delivery date is {cls['new_date']}." if cls["new_date"] else "")
                     + " The affected items are below."
                     + ((f" To cover the gap I drafted a store-to-store transfer ({cover_text}); it waits for your "
                         f"approval." if covers else " No other store has spare stock; the next agent run re-plans the gap.")
                        if can_ship else "")),
            closing="Replenishment agent"), use_llm))
    actions += covers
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
    if no_doc:
        f = {"po_id": m["ref"], "supplier": supplier, "total": facts.get("total", 0)}
        actions.append(_draft(run_id, int(m["id"]), dict(
            kind="doc_request", ref=f"{m['ref']}/document", recipient_role="supplier", to_addr=m["to_addr"],
            to_name=m["to_name"], facts=f, table_html="", table_text="", subject=f"Re: {m['subject']}",
            opening=(f"Dear {m['to_name']},\n\nThank you for confirming {m['ref']}. For our records, could you please "
                     "reply to this email with your order confirmation attached (PDF or Excel)?"),
            closing="Kind regards,\nReplenishment team"), use_llm))
        trace.log(run_id, "reply", "ask_for_document", f"{m['ref']} confirmed without a file; asked for one")
    trace.log(run_id, "reply", "draft_follow_ups", f"{len(actions)} follow-up draft(s)")
    if not reliable:
        if not actions:                           # nothing drafted: an answer draft keeps the reply in front of a person
            actions.append(_draft(run_id, int(m["id"]), dict(
                kind="supplier_answer", ref=f"{m['ref']}/answer", recipient_role="supplier", to_addr=m["to_addr"],
                to_name=m["to_name"], facts={"po_id": m["ref"], "supplier": supplier, "question": reply["body"][:300],
                                             "delivery_by": facts["delivery_by"], "units": facts["units"],
                                             "total": facts["total"]},
                table_html="", table_text="", subject=f"Re: {m['subject']}",
                opening=(f"Dear {m['to_name']},\n\nThank you for your reply about {m['ref']}.\n\n"
                         "[ANSWER: read the supplier's message and write the reply here, or reject this draft if no reply "
                         "is needed]"),
                closing="Kind regards,\nReplenishment team"), use_llm))
        for a_ in actions:
            store.update_message(int(a_), comment="Read by keyword rules while the language model is off: check the dates "
                                                  "and quantities against the supplier's own words before sending.")
        trace.log(run_id, "reply", "hold_follow_ups", "read by keyword rules (language model unavailable): "
                  "every follow-up waits for a person", status="hold")
    else:
        for a_ in hold:
            store.update_message(int(a_), comment="Held: the supplier also asked a question or changed both quantity and "
                                                  "date; check this update before it goes out.")
    auto = autopilot(ids=[a_ for a_ in actions if a_ not in hold]) if reliable else []
    rid = store.add_reply(source=source, from_addr=reply.get("from_addr"), subject=reply.get("subject"),
                          body=reply.get("body"), email_message_id=reply.get("email_message_id"),
                          matched_message=int(m["id"]), intent=cls["intent"], new_date=cls["new_date"],
                          changes=json.dumps(cls["changes"]), summary=cls["summary"], method=method,
                          actions=json.dumps(actions))
    _keep_reply(reply, source, rid, int(m["id"]), atts, read)
    store.log(user, f"supplier reply: {cls['intent']}", message_id=int(m["id"]), run_id=run_id,
              detail=f"reply {rid}; drafts {actions}")
    return {"reply_id": rid, "po": m["ref"], **cls, "method": method, "actions": actions, "auto": auto}


def _keep_reply(reply: dict, source: str, rid: int, po_id: int | None, atts: list, read: list):
    """File the supplier's original: the raw email (or the pasted text) and each attachment as received."""
    if reply.get("raw"):
        files.save(reply["raw"], "supplier_email.eml", "message/rfc822", "in", "email", po_message_id=po_id,
                   reply_id=rid, read_note="original email with headers")
    else:
        how = {"pasted": "added by hand", "simulated": "simulated for the demo"}.get(source, source)
        text = f"From: {reply.get('from_addr', '')}\nSubject: {reply.get('subject', '')}\nAdded: {store.now()} ({how})\n\n{reply.get('body', '')}"
        files.save(text.encode("utf-8"), "supplier_message.txt", "text/plain", "in", "email", po_message_id=po_id,
                   reply_id=rid, read_note=f"message text, {how}")
    for (n, t, d), (_, note) in zip(atts, read):
        files.save(d, n, t, "in", "attachment", po_message_id=po_id, reply_id=rid, read_note=note)


def _cover_shortfall(run_id, parent_id, po_ref, supplier, lines, can_ship, contacts, use_llm) -> list[int]:
    """When a supplier ships less, look for another store holding spare stock of the item and draft a transfer."""
    if not can_ship:
        return []
    params = json.loads(store.runs().set_index("id").loc[run_id, "params"])
    healthy = float(params.get("overstock_weeks", 26)) * 7
    pos = store.run_table(run_id, "positions")
    planned = store.run_table(run_id, "transfers")
    routes = _routes(store.run_table(run_id, "input_transport"))
    stores_ = set(pos.store_id.astype(str))
    store_routes = {k: v for k, v in routes.items() if k[0] in stores_}
    out = []
    for item, ships in can_ship.items():
        need = lines[lines.item_id == item].sort_values("stockout_date")
        short = int(need.order_units.sum()) - int(ships)
        if short < 2 or need.empty:
            continue
        dest = need.iloc[0].store_id
        p = pos[(pos.item_id == item) & (pos.store_id != dest)].copy()
        if p.empty:
            continue
        sent_out = planned[planned.item_id == item].groupby("from_store").units.sum() if len(planned) else pd.Series(dtype=float)
        mine = store.messages(run_id=run_id)
        mine = mine[mine.ref == f"{po_ref}/cover/{item}"] if len(mine) else mine
        for old in mine[mine.status.isin(["draft", "returned"])].id.astype(int):
            store.update_message(int(old), status="superseded", comment="replaced by a newer reading of the supplier's reply")
        for x in mine[mine.status.isin(["sent", "pending_manager", "approved_waiting"])].to_dict("records"):
            fx_ = _facts(x)                         # what earlier cover transfers already take from that store
            sent_out = sent_out.add(pd.Series({fx_.get("from_store"): float(fx_.get("units", 0))}), fill_value=0)
        # spare = what sits on the shelf above the overstock line, minus what this plan already moves out
        p["spare"] = (p.on_hand - p.avg_daily_forecast * healthy - p.store_id.map(sent_out).fillna(0)) \
            .clip(lower=0).astype(int)
        buy = float(need.iloc[0].buy_unit_cost) if "buy_unit_cost" in need else float("inf")
        p["route"] = [store_routes.get((str(x), str(dest))) for x in p.store_id]
        p = p[p.route.notna() & (p.route < buy)] if store_routes else p.iloc[0:0]    # no costs, no transfer
        if p.empty:
            continue
        src = p.sort_values("spare", ascending=False).iloc[0]
        qty = int(min(short, src.spare))
        if qty < 2:
            continue
        addr, name = emails.find_contact(contacts, "store_team", src.store_id)
        value = round(qty * float(src.unit_cost), 2)
        h, t = emails.table(pd.DataFrame({"Item": [item], "Send to": [dest], "Units": [qty],
                                          "Value": [f"${value:,.2f}"]}))
        f = {"from_store": src.store_id, "to_stores": [dest], "units": qty, "value": value, "lines": 1, "item": item,
             "cc": [x for x in [emails.find_contact(contacts, "store_team", dest)[0]] if x and x != addr],
             "transport_cost": round(qty * float(src.route), 2), "buy_cost": round(qty * buy, 2),
             "po_id": po_ref, "supplier": supplier, "ordered": int(need.order_units.sum()), "can_ship": int(ships),
             "reason": f"{supplier} can ship only {int(ships)} of {int(need.order_units.sum())} units of {item}"}
        d = dict(kind="transfer", ref=f"{po_ref}/cover/{item}", recipient_role="store_team", to_addr=addr,
                 to_name=name, facts=f, table_html=h, table_text=t,
                 subject=f"{src.store_id}: please send {qty} units of {item} to {dest}",
                 opening=(f"Hi {name},\n\n{f['reason']} on {po_ref}. {src.store_id} holds more than "
                          f"{int(healthy // 7)} weeks of it, so please send {qty} units to {dest}."),
                 closing="Thanks,\nReplenishment team")
        if use_llm:
            d = emails.polish(d)
        out.append(store.add_message(run_id=run_id, kind="transfer", ref=d["ref"], recipient_role="store_team",
                                     to_addr=addr, to_name=name, subject=d["subject"], opening=d["opening"],
                                     table_html=h, table_text=t, closing=d["closing"],
                                     facts=json.dumps(f, default=str), needs_manager=1, status="draft",
                                     drafted_by="agent (reply)", llm_used=int(d.get("llm_used", 0)),
                                     check_note=d.get("check_note", "template"), parent_message=parent_id))
    return out


_SKIPPED: set[str] = set()     # mail already looked at and left alone (Google notices, newsletters)
AUTO_REPLY = re.compile(r"out of (the )?office|automatic reply|auto-?reply|autoreply|vacation|自动回复", re.I)


def check_mailbox(user) -> list[dict]:
    """Read new mail in the agent inbox (live mode only) and process each supplier reply.

    Mail that neither points at a purchase order we sent nor comes from an address we wrote to is skipped,
    so a fresh Gmail account's welcome and security notices don't show up as supplier messages.
    """
    if mailer.dry_run():
        return []
    sent = store.messages(status="sent")
    pos = sent[sent.kind == "supplier_po"] if len(sent) else sent
    ours = {str(a).strip().lower() for a in sent.to_addr.dropna()} if len(sent) else set()
    if mailer.config()["redirect"]:
        ours.add(mailer.config()["redirect"].strip().lower())
    out = []
    for r in inbox.fetch_imap(store.known_reply_ids() | _SKIPPED):
        frm = (r.get("from_addr") or "").strip().lower()
        bounce = frm.split("@")[0] in ("mailer-daemon", "postmaster") or frm == mailer.config()["user"].lower()
        auto_reply = bool(AUTO_REPLY.search(f"{r.get('subject', '')} {(r.get('body') or '')[:200]}"))
        if bounce or auto_reply or (inbox.match(r, pos) is None and frm not in ours):
            if r.get("email_message_id"):
                _SKIPPED.add(r["email_message_id"])
            continue
        out.append(process_reply(user, r, "imap"))
    return out


def draft_transfer(user, run_id: int, item_id: str, from_store: str, to_store: str, units: int, reason: str = "",
                   use_llm: bool = True) -> int:
    """A transfer a person asked for (through the chat agent). It is a draft that needs the usual approvals."""
    require(user, "review")
    pos = store.run_table(run_id, "positions")
    src = pos[(pos.item_id == item_id) & (pos.store_id == from_store)]
    if src.empty or units < 1:
        raise NotAllowed(f"{item_id} is not stocked at {from_store}")
    contacts = store.run_table(run_id, "input_contacts")
    addr, name = emails.find_contact(contacts, "store_team", from_store)
    value = round(units * float(src.unit_cost.iloc[0]), 2)
    h, t = emails.table(pd.DataFrame({"Item": [item_id], "Send to": [to_store], "Units": [units],
                                      "Value": [f"${value:,.2f}"]}))
    f = {"from_store": from_store, "to_stores": [to_store], "units": units, "value": value, "lines": 1,
         "item": item_id, "reason": reason or f"requested by {user['display_name'].split(' (')[0]}"}
    d = dict(kind="transfer", ref=f"TR-{run_id}-{item_id}-{from_store}-{to_store}", recipient_role="store_team",
             to_addr=addr, to_name=name, facts=f, table_html=h, table_text=t,
             subject=f"{from_store}: please send {units} units of {item_id} to {to_store}",
             opening=(f"Hi {name},\n\nPlease send {units} units of {item_id} to {to_store}."
                      + (f" Reason: {reason}." if reason else "")),
             closing="Thanks,\nReplenishment team")
    if use_llm:
        d = emails.polish(d)
    mid = store.add_message(run_id=run_id, kind="transfer", ref=d["ref"], recipient_role="store_team", to_addr=addr,
                            to_name=name, subject=d["subject"], opening=d["opening"], table_html=h, table_text=t,
                            closing=d["closing"], facts=json.dumps(f, default=str), needs_manager=1, status="draft",
                            drafted_by=f"agent (asked by {user['username']})", llm_used=int(d.get("llm_used", 0)),
                            check_note=d.get("check_note", "template"))
    store.log(user, "confirmed agent proposal: draft transfer", message_id=mid, run_id=run_id,
              detail=f"{units} {item_id} {from_store}->{to_store}")
    trace.log(run_id, "planner", "draft_transfer", f"{units} units of {item_id} {from_store} → {to_store}, confirmed "
              f"by {user['username']}; needs line-manager approval", status="hold", actor=user["username"])
    return mid
