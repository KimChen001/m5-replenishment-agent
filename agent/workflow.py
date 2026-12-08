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
import os
import re
import threading

import pandas as pd

from . import emails, feed, files, forecasts, inbox, llm, mailer, store, trace
from . import brief
from .brief import needs_mgr
from .engine import _routes, plan as make_plan
from .llm import model_name as llm_name
from .schema import rule_days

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


ROLE_WORD = {"operator": "an operator", "line_manager": "the line manager", "admin": "an admin"}
DENIED = {"run": "Only an operator or an admin uploads the stock count and runs the plan.",
          "review": "The operator reviews this first; the line manager signs off after them.",
          "approve": "Only the line manager (or an admin) signs this off.",
          "admin": "Only an admin can change this."}


def require(user: dict, action: str):
    if user["role"] not in CAN[action]:
        raise NotAllowed(f"{DENIED.get(action, 'Not allowed for this role.')} You are signed in as "
                         f"{ROLE_WORD.get(user['role'], user['role'])}.")


_RUN_LOCK = threading.Lock()


def run_agent(*args, **kwargs) -> int:
    """One plan at a time: two runs at once would both compare against the same sent orders."""
    if not _RUN_LOCK.acquire(blocking=False):
        raise ValueError("A plan is being made right now; try again in a minute.")
    try:
        return _run_agent(*args, **kwargs)
    finally:
        _RUN_LOCK.release()


def _run_agent(user, source_name: str, tables: dict[str, pd.DataFrame], params: dict, use_llm=True,
              mapping_stats: dict | None = None, intake: dict | None = None) -> int:
    require(user, "run")
    source_fc = "the workbook"
    if tables.get("forecast") is None or not len(tables["forecast"]):
        # stock count only: take the shared forecast's rows for these items and stores
        fi = feed.info()
        keys0 = set(zip(tables["inventory"].item_id.astype(str), tables["inventory"].store_id.astype(str)))
        rows = feed.rows_for(keys0) if fi else None
        if rows is None or not len(rows):
            raise ValueError("No forecast for this stock count: the workbook has no forecast sheet and "
                             + ("the shared forecast has no rows for its items and stores." if fi else
                                "no shared forecast has been sent. Add a forecast sheet, or send the forecast first."))
        tables = {**tables, "forecast": rows}
        source_fc = f"the shared forecast sent {fi['uploaded_at']} by {fi['uploaded_by']}"
    tables, moved, file_day = forecasts.move_to_today(tables)
    snap0 = forecasts.snapshot_of(tables)
    day0, sups = str(pd.Timestamp(snap0).date()), set(tables["suppliers"].supplier_id.astype(str))
    later = [(str(r.snapshot_date)[:10], int(r.id)) for r in store.runs().itertuples()
             if str(r.snapshot_date)[:10] > day0 and _suppliers_of(int(r.id)) & sups]
    if later:                                     # only plans for the same suppliers: other dummy data doesn't count
        raise ValueError(f"This stock count is from {day0}, older than the plan already made from {max(later)[0]} "
                         "for the same suppliers. Upload the latest stock count; an older one would replace newer orders.")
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
               "mapping": mapping_stats or {}, "moved_days": moved, "file_date": file_day,
               "forecast": {"used": fx.used, "why": fx.why, "models": int(len(fx.scores)) or 1, "source": source_fc,
                            "disagree": int(pos.get("models_disagree", pd.Series(dtype=bool)).fillna(False).sum())}}
    snap = out["snapshot"].snapshot_date.iloc[0]
    # the run keeps the forecast rows it planned with (forecast_used) and, from the forecast input, only the past
    # sales: storing every model's backtest rows again on every run grew the database by ~0.5 GB per 14,000 series
    kept = {**tables, "forecast": _past_sales(tables["forecast"], snap0)}
    rid = store.save_run(user["username"], source_name, snap, params, summary,
                         {**{k: v for k, v in out.items()}, **{f"input_{k}": v for k, v in kept.items()}})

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
        if moved:
            trace.log(rid, "intake", "move_dates", f"stock count dated {file_day}: every date moved {moved} days "
                      "forward so the plan starts today")
        sc = fx.scores
        trace.log(rid, "stock", "choose_forecast", f"{len(sc) or 1} forecasts compared"
                  + (f" on {sc.weeks.max():g} weeks of past sales: " + ", ".join(f"{r.model} WAPE {r.wape:.0%}"
                     for r in sc.sort_values('wape').itertuples() if pd.notna(r.wape)) if len(sc) else "")
                  + f"; the plan uses {fx.used} ({fx.why})", ms=t_fc["ms"])
        trace.log(rid, "stock", "project_stock", f"{len(pos)} item-store positions projected day by day over "
                  f"{params.get('horizon_days', 28)} days with the forecast, to the day a new order would arrive")
        trace.log(rid, "stock", "classify", f"{summary['critical']} run out before delivery, {summary['reorder']} below "
                  f"{rule_days(params)[0]:g} days of stock at delivery, "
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
            trace.log(rid, "planner", "flag_overstock", f"{len(ov)} positions above {rule_days(params)[1]:g} days of stock "
                      f"after transfers, ${float(ov.excess_value.sum()):,.0f} at cost")

        with trace.timed() as t_build:
            drafts = emails.build(out, tables["contacts"], tables["suppliers"], params)
        trace.log(rid, "writer", "build_emails", f"{len(drafts)} drafts; every table and number written by code",
                  ms=t_build["ms"])
        if use_llm:
            with trace.timed() as t_llm:
                drafts = emails.polish_all(drafts)
            worded = [d for d in drafts if d["kind"] not in emails.TEMPLATE_ONLY]   # routine notices keep the template
            ok = sum(1 for d in worded if d.get("llm_used"))
            n_tpl = len(drafts) - len(worded)
            trace.log(rid, "writer", "llm.word_emails", f"{llm_name()} worded {len(worded)} drafts in parallel",
                      ms=t_llm["ms"])
            for d in worded:                          # one line per worded draft; routine notices are counted below
                note = d.get("check_note", "template")
                trace.log(rid, "writer", "check_numbers", f"{d['ref']}: {note}",
                          status="ok" if d.get("llm_used") else "warn")
            trace.log(rid, "writer", "summary", f"{ok} of {len(worded)} LLM drafts passed the number check"
                      + (f"; {len(worded) - ok} kept the template" if len(worded) > ok else "")
                      + (f"; {n_tpl} store notices use the template" if n_tpl else ""))
        for d in drafts:
            store.add_message(run_id=rid, kind=d["kind"], ref=d["ref"], recipient_role=d["recipient_role"],
                              to_addr=d["to_addr"], to_name=d["to_name"], subject=d["subject"], opening=d["opening"],
                              table_html=d["table_html"], table_text=d["table_text"], closing=d["closing"],
                              facts=json.dumps(d["facts"], default=str), attachment_name=d.get("attachment_name"),
                              attachment=d.get("attachment"), needs_manager=int(d["needs_manager"]),
                              depends_on=d.get("depends_on"), status="draft", drafted_by="agent",
                              llm_used=int(d.get("llm_used", 0)), check_note=d.get("check_note", "template"))
        keep = _keep_pending(rid)
        n_old = store.supersede(rid, keep=keep)
        if n_old:
            trace.log(rid, "policy", "supersede", f"{n_old} open drafts of earlier runs closed: this plan replaces them")
            store.log(AGENT, "closed earlier drafts", run_id=rid, detail=f"{n_old} open drafts replaced by run {rid}")
        store.log(user, "run agent", run_id=rid, detail=json.dumps(summary))
        autopilot(run_id=rid, skip={"escalation"})
        n_cancel = len(_cancel_missing(rid))
        if n_cancel:
            trace.log(rid, "policy", "cancel_missing", f"{n_cancel} order(s) or request(s) sent earlier for this stock "
                      "count are no longer needed: cancellations drafted for a person", status="hold")
        esc = _refresh_escalation(rid)              # the manager hears about what is still open, after the auto-sends
        if esc:
            autopilot(ids=[esc])
        msgs = store.messages(run_id=rid)
        summary["already_sent"] = int(msgs.comment.fillna("").str.startswith("already sent").sum())
        store.update_run_summary(rid, summary)
    except Exception:
        store.delete_run(rid)                      # no half-built plan on Home
        raise
    return rid


def _suppliers_of(rid: int) -> set:
    try:
        return set(store.run_table(rid, "input_suppliers").supplier_id.astype(str))
    except Exception:
        return set()


def _keep_pending(rid: int) -> list[int]:
    """A new draft identical to one already waiting for the line manager: the waiting one stays, the draft goes."""
    allm = store.messages()
    pend = allm[allm.status.isin(["pending_manager", "returned"]) & (allm.run_id < rid)]
    if not len(pend):
        return []
    pend = pend.assign(_b=pend.ref.map(base_ref))
    keep = []
    for d in allm[(allm.run_id == rid) & (allm.status == "draft") & (allm.drafted_by == "agent")].to_dict("records"):
        same = [x for x in pend[(pend.kind == d["kind"]) & (pend._b == base_ref(d["ref"]))].to_dict("records")
                if same_content(x, d)]
        if not same:
            continue
        old = same[-1]
        keep.append(int(old["id"]))
        where = "waits for the line manager" if old["status"] == "pending_manager" else "was returned to the operator"
        store.update_message(int(d["id"]), status="superseded", comment=f"the same {old['ref']} already {where}")
        deps_old = allm[(allm.run_id == old["run_id"]) & (allm.depends_on == old["ref"])
                        & allm.status.isin(["draft", "approved_waiting"])]
        keep += deps_old.id.astype(int).tolist()  # its store notices stay with it; this run's copies go
        for x in allm[(allm.run_id == rid) & (allm.depends_on == d["ref"])].id.astype(int):
            store.update_message(int(x), status="superseded", comment=f"waits with {old['ref']}")
    return keep


def _cancel_missing(rid: int) -> list[int]:
    """Orders, transfer requests and overstock lists sent for the same stock count that the new plan no longer has:
    draft a cancellation (and 'nothing to receive' notices to the stores) for a person to send."""
    runs = store.runs().set_index("id")
    snap = str(runs.loc[rid, "snapshot_date"])[:10]
    mine = _suppliers_of(rid)
    same = [int(i) for i in runs.index if int(i) != rid and str(runs.loc[i, "snapshot_date"])[:10] == snap
            and _suppliers_of(int(i)) & mine]
    if not same:
        return []
    allm = store.messages()
    sent = allm[allm.run_id.isin(same) & (allm.status == "sent") & allm.kind.isin(["supplier_po", "transfer", "overstock_plan"])
                & (allm.drafted_by == "agent")]
    if not len(sent):
        return []
    base = base_ref
    now = allm[allm.run_id == rid]
    here = {(k, base(r)) for k, r in zip(now.kind, now.ref)}
    live = ["draft", "returned", "pending_manager", "approved_waiting", "sending", "sent"]
    s = store.settings()
    out = []
    for (k, b), g in sent.assign(_b=sent.ref.map(base)).groupby(["kind", "_b"]):
        if (k, b) in here:
            continue
        last = g.sort_values("sent_at").iloc[-1].to_dict()
        if str(last.get("supplier_status") or "").startswith("cancelled"):
            continue
        cref = f"{last['ref']}/cancel"
        if ((allm.ref == cref) & allm.status.isin(live + ["rejected"])).any():
            continue                               # already drafted, sent, or a person said no for this stock count
        f0 = _facts(last)
        if k == "supplier_po":
            subject = f"Please cancel purchase order {last['ref']}"
            opening = (f"Dear {last['to_name']},\n\nPlease cancel purchase order {last['ref']}: our latest stock count "
                       "shows we no longer need it. Please don't ship it, and reply to confirm. If anything has already "
                       "left, reply with what is on its way.")
        elif k == "transfer":
            subject = f"{f0.get('from_store')}: please don't send the transfer we asked for"
            opening = (f"Hi {last['to_name']},\n\nOur latest stock count no longer needs the transfer we asked you for. "
                       "Please don't send it; if some already left, reply with what went out.")
        else:
            subject = "The overstock list we sent no longer applies"
            opening = (f"Hi {last['to_name']},\n\nOur latest stock count changed the overstock positions. Please don't "
                       "act on the list we sent earlier.")
        fc = {"cancels": last["ref"], "kind_cancelled": k, "supplier": f0.get("supplier"), "units": f0.get("units"),
              "replaces_message_id": last.get("email_message_id"), **({"cc": f0["cc"]} if f0.get("cc") else {})}
        cid = store.add_message(run_id=rid, kind="cancel_order", ref=cref, recipient_role=last["recipient_role"],
                                to_addr=last["to_addr"], to_name=last["to_name"], subject=subject, opening=opening,
                                table_html="", table_text="", closing="Thanks,\nReplenishment team",
                                facts=json.dumps(fc, default=str), needs_manager=0, status="draft",
                                drafted_by="agent (cancel)", llm_used=0, check_note="template")
        store.update_message(cid, comment=f"Held: the new stock count no longer needs {last['ref']}. Send this "
                                          "cancellation, or reject it to leave the order as it is.")
        out.append(cid)
        if k != "supplier_po":
            continue
        told = allm[(allm.kind == "store_arrival") & (allm.status == "sent")
                    & allm.ref.str.match(re.escape(b) + r"(-R\d+)?/").fillna(False)]
        for st, before in {str(_facts(x).get("store")): x for x in told.sort_values("sent_at").to_dict("records")}.items():
            nid = store.add_message(
                run_id=rid, kind="store_update", ref=f"{last['ref']}/{st}/cancel", recipient_role="store_team",
                to_addr=before["to_addr"], to_name=before["to_name"],
                subject=f"{st}: nothing to receive on {last['ref']}",
                opening=(f"Hi {before['to_name']},\n\n{last['ref']} was cancelled; nothing from "
                         f"{f0.get('supplier', 'the supplier')} is coming to {st} on it. Please ignore our earlier "
                         "delivery notice."),
                table_html="", table_text="", closing="Thanks,\nReplenishment team",
                facts=json.dumps({"store": st, "po_id": last["ref"], "units": 0, "supplier": f0.get("supplier"),
                                  "cancel": True}, default=str),
                needs_manager=0, depends_on=cref, status="draft", drafted_by="agent (cancel)", llm_used=0,
                check_note="template")
            why = auto_reason(store.message(nid), s)
            if why and store.claim(nid, "draft", "approved_waiting"):
                store.update_message(nid, submitted_by=AGENT["username"], auto_reason=why)
            else:
                store.update_message(nid, comment=f"Goes with the cancellation of {last['ref']}.")
    return out


def _refresh_escalation(rid: int) -> int | None:
    """Recount the run summary from the run's messages once the automatic sends are done."""
    m = store.messages(run_id=rid)
    e = m[(m.kind == "escalation") & (m.status == "draft")] if len(m) else m
    if not len(e):
        return None
    msg = e.iloc[0].to_dict()
    f = _facts(msg)
    s = store.settings()
    live = ("draft", "returned", "pending_manager", "approved_waiting")
    po = m[(m.kind == "supplier_po") & m.status.isin(live)]
    pf = [_facts(x) for x in po.to_dict("records")]
    auto = m[(m.kind == "supplier_po") & (m.status == "sent") & (m.approved_by == AGENT["username"])]
    tr = m[(m.kind == "transfer") & m.status.isin(live)]
    over = m[(m.kind == "overstock_plan") & m.status.isin(live)]
    over_limit = sum(1 for x in po.to_dict("records") if needs_mgr(x, s))
    already = int((m.status.eq("superseded") & m.comment.fillna("").str.startswith("already sent")).sum())
    f.update(pos=len(po), po_total=round(sum(float(x.get("total", 0)) for x in pf), 2), orders_over=over_limit,
             transfer_mails=len(tr), overstock_plan=int(len(over) > 0),
             need_approval=over_limit + len(tr) + int(len(over) > 0), auto_orders=auto.ref.tolist(),
             auto_limit=min(float(s.get("auto_po_limit") or 0), float(s["approval_threshold"])), already_sent=already)
    copy = sent_copy(msg)
    if copy and not len(po) and not len(tr) and not len(over):
        store.update_message(int(msg["id"]), status="superseded",
                             comment=f"already sent on {str(copy['sent_at'])[:16]}; nothing new in this run")
        return None
    subject, opening = emails.escalation_text(msg["to_name"] or "", f)
    store.update_message(int(msg["id"]), subject=subject, opening=opening, facts=json.dumps(f, default=str),
                         llm_used=0, check_note="template: counts taken after the automatic sends")
    return int(msg["id"])


def _po_sent(run_id, po_ref) -> bool:
    m = store.messages(status="sent")
    return bool(len(m) and (m.kind.isin(["supplier_po", "cancel_order"]) & (m.ref == po_ref)).any())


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


def _still_true(comment) -> str | None:
    """A note telling a person what to check before sending is done once the message has gone out."""
    c = str(comment or "")
    return None if not c or c.startswith(brief.HOLD_PREFIXES) or any(
        x in c for x in (": check it", "nothing changes on its own")) else c


def _send(user, mid):
    m = store.message(mid)
    try:
        ok, note = mailer.send(m)
    except Exception as e:                        # never left in 'sending': it lands in Problems with the reason
        ok, note = False, f"sending failed: {str(e)[:160]}"
    store.update_message(mid, status="sent" if ok else "send_failed", sent_at=store.now() if ok else None,
                         comment=(_still_true(m.get("comment")) or note) if ok else note, email_message_id=m.get("_message_id"),
                         supplier_status="awaiting reply" if ok and m["kind"] == "supplier_po" else m.get("supplier_status"))
    store.log(user, "sent" if ok else "send failed", message_id=mid, run_id=m["run_id"], detail=note)
    if ok:
        try:
            _keep_sent(m)
        except Exception as e:
            store.log(user, "could not file the sent email", message_id=mid, detail=str(e)[:200])
    if ok and m["kind"] == "store_update" and m.get("parent_message") == m.get("parent_message") and m.get("parent_message"):
        po = store.message(int(m["parent_message"]))          # what this store has now been told
        f, fu = _facts(po), _facts(m)
        f.setdefault("store_dates", {})[str(fu.get("store"))] = fu.get("new_date")
        store.update_message(int(po["id"]), facts=json.dumps(f, default=str))
    if ok and m["kind"] == "supplier_po" and _facts(m).get("replaces"):
        prev_ = store.messages(status="sent")
        base_ = base_ref(m["ref"])
        gone = prev_[(prev_.kind == "supplier_po") & (prev_.id != int(mid)) & ((prev_.ref == base_)
                     | prev_.ref.str.fullmatch(re.escape(base_) + r"-R\d+").fillna(False))]
        for x in prev_[(prev_.kind == "supplier_po") & (prev_.ref == _facts(m)["replaces"])].id.astype(int):
            store.update_message(int(x), supplier_status=f"cancelled (replaced by {m['ref']})")
        allm = store.messages()                   # the old order's open follow-ups: questions and manager notes move
        for x in allm[allm.parent_message.isin(gone.id.astype(int).tolist())      # to the new order, the rest close
                      & allm.status.isin(["draft", "returned", "pending_manager", "approved_waiting"])].to_dict("records"):
            if x["kind"] in ("supplier_answer", "supplier_issue"):
                store.update_message(int(x["id"]), parent_message=int(mid))
            else:
                store.update_message(int(x["id"]), status="superseded", comment=f"Closed: order replaced by {m['ref']}")
    if ok and m["kind"] == "cancel_order":         # the cancelled message is marked, its store notices follow
        fc = _facts(m)
        prev_ = store.messages(status="sent")
        dead = prev_[(prev_.kind == fc.get("kind_cancelled")) & (prev_.ref == fc.get("cancels"))].id.astype(int).tolist()
        for x in dead:
            store.update_message(int(x), supplier_status="cancelled (no longer needed)")
        allm = store.messages()                   # its open follow-ups (a delay notice, a cover transfer) close too
        for x in allm[allm.parent_message.isin(dead) & allm.status.isin(["draft", "returned", "pending_manager",
                                                                           "approved_waiting"])].id.astype(int):
            store.update_message(int(x), status="superseded", comment=f"Closed: {fc.get('cancels')} was cancelled")
        waiting = store.messages(status="approved_waiting")
        for wid in waiting[waiting.depends_on == m["ref"]].id:
            _release(user, int(wid))
    if ok and m["kind"] == "supplier_po":                     # release the store notices for this PO (any run)
        waiting = store.messages(status="approved_waiting")
        for wid in waiting[waiting.depends_on == m["ref"]].id:
            _release(user, int(wid))
    return ok, note


def _release(user, wid: int):
    """Send a notice that waited for its order. One the agent approved by a rule the admin has switched off since
    (e.g. automatic store notices) goes back to a person instead of out."""
    w = store.message(int(wid))
    if w.get("submitted_by") == AGENT["username"] and not auto_reason(w, store.settings()):
        if store.claim(int(wid), "approved_waiting", "draft"):
            store.update_message(int(wid), submitted_by=None, auto_reason=None,
                                 comment="Held: the rule that approved it was switched off in Settings before its "
                                         "order went out; approve it to send.")
        return
    if not store.claim(int(wid), "approved_waiting"):
        return
    store.update_message(int(wid), approved_by=w.get("submitted_by") or user["username"])
    _send(user, int(wid))


SAME_KEYS = ("units", "total", "lines", "value", "rows", "excess_value", "po_total", "critical")
REV = re.compile(r"-R\d+$")                     # PO-20160331-SUP-A-R2: a supplier ID can't end in -R<n>


def base_ref(ref) -> str:
    """The reference without its revision: PO-…-A-R3 -> PO-…-A (never strips digits a supplier ID ends with)."""
    return REV.sub("", str(ref))


def _facts(m: dict) -> dict:
    return json.loads(m["facts"]) if isinstance(m.get("facts"), str) else (m.get("facts") or {})


def sent_copy(m: dict, include_cancelled: bool = False) -> dict | None:
    """The plan message with the same reference that already went out (a re-run of the same week), if any.
    Reply follow-ups are never compared: a second delay or question on an order is a new message."""
    if m.get("drafted_by") != "agent":
        return None
    s = store.messages(status=["sent", "sending"])          # one being sent right now counts as sent
    if not len(s):
        return None
    ref = str(m["ref"])
    if m["kind"] == "store_arrival" and "/" in ref:          # PO-X/CA_1 also matches PO-X-2/CA_1
        po_, st_ = ref.split("/", 1)
        same_ref = s.ref.str.fullmatch(re.escape(base_ref(po_)) + r"(-R\d+)?/" + re.escape(st_)).fillna(False)
    else:
        same_ref = (s.ref == ref) | s.ref.str.fullmatch(re.escape(ref) + r"-R\d+").fillna(False)
    s = s[same_ref & (s.kind == m["kind"]) & (s.id != int(m["id"]))]
    if not include_cancelled:                      # a cancelled order no longer stands for what the supplier will ship
        s = s[~s.supplier_status.fillna("").astype(str).str.startswith("cancelled")]
    s = s.sort_values("sent_at", na_position="last")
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


def _next_ref(old: str, kind: str) -> str:
    taken = store.messages(status=["sent", "sending"])      # a draft that never went out gives its number back
    n = 2
    while ((taken.ref == f"{old}-R{n}") & (taken.kind == kind)).any():
        n += 1
    return f"{old}-R{n}"


def _renumber(m: dict, copy: dict, again: bool = False) -> str:
    """A changed message for a week whose earlier version already went out gets its own number, says plainly what it
    replaces, threads under it, and (for an order) brings its store notices and open follow-ups along."""
    old, prev, kind = m["ref"], copy["ref"], m["kind"]
    new = _next_ref(old, kind)
    f = {**_facts(m), ("reorders" if again else "replaces"): prev, "replaces_message_id": copy.get("email_message_id")}
    fo = _facts(copy)
    f["replaced_units"] = fo.get("units")
    by = lambda sig: {st: sum(int(u) for s2, _, u, *_ in sig if s2 == st) for st in {r[0] for r in sig}}   # noqa: E731
    o_, n_ = by(fo.get("line_sig") or []), by(f.get("line_sig") or [])
    diff = [f"{st} dropped ({o_[st]})" for st in sorted(o_) if st not in n_] + \
           [f"{st} {o_[st]}→{n_[st]}" for st in sorted(o_) if st in n_ and o_[st] != n_[st]] + \
           [f"{st} new ({n_[st]})" for st in sorted(n_) if st not in o_]
    if diff:
        f["change"] = "; ".join(diff[:6]) + (f"; {len(diff) - 6} more" if len(diff) > 6 else "")
    greet, _, rest = m["opening"].partition("\n\n")
    rest = rest.replace(old, new)
    if kind == "supplier_po" and again:
        f["po_id"] = new
        note = (f"Orders again what {prev} cancelled: {f.get('units')} units, ${float(f.get('total', 0)):,.2f}. "
                f"Send it as {new}, or reject it.")
        subject = f"Purchase order {new}: {f.get('units')} units, delivery by {f.get('delivery_by')}"
        opening = (f"{greet}\n\nWe cancelled {prev} earlier, but our latest stock count needs these lines after all. "
                   f"Please ship purchase order {new} below.\n\n{rest}")
    elif again:
        note = "Asks again for what we cancelled earlier. Send it, or reject it."
        subject = f"{m['subject']} (after our cancellation)"
        opening = (f"{greet}\n\nWe asked you earlier not to act on this; our latest stock count needs it after all."
                   f"\n\n{rest}")
    elif kind == "supplier_po":
        f["po_id"] = new
        note = (f"Changes {prev} sent on {str(copy['sent_at'])[:16]}: {fo.get('units')} → {f.get('units')} units, "
                f"${float(fo.get('total', 0)):,.2f} → ${float(f.get('total', 0)):,.2f}. Send it as {new}, or reject it.")
        subject = f"Purchase order {new} (replaces {prev}): {f.get('units')} units, delivery by {f.get('delivery_by')}"
        opening = f"{greet}\n\nPurchase order {new} replaces {prev}. Please cancel {prev}; the lines below replace it.\n\n{rest}"
    elif kind == "transfer":
        note = (f"Changes the transfer request sent on {str(copy['sent_at'])[:16]}: {fo.get('units')} → {f.get('units')} "
                "units. Send it as an update, or reject it.")
        subject = f"{f.get('from_store')}: updated transfer request (replaces our earlier request)"
        opening = (f"{greet}\n\nThis replaces our earlier transfer request. Don't send both: ship the lines below. If you "
                   f"already shipped some, reply with what went out.\n\n{rest}")
    else:
        note = f"Changes the overstock list sent on {str(copy['sent_at'])[:16]}. Send it as an update, or reject it."
        subject = f"Updated: {m['subject']}"
        opening = f"{greet}\n\nThis replaces the overstock list we sent earlier.\n\n{rest}"
    store.update_message(int(m["id"]), ref=new, subject=subject, opening=opening,
                         attachment_name=(m.get("attachment_name") or "").replace(old, new),
                         **({"attachment": emails.retitle(m.get("attachment"), old, new)}
                            if kind == "supplier_po" and m.get("attachment") is not None else {}),
                         facts=json.dumps(f, default=str), comment=note)
    if kind != "supplier_po":
        return note
    sent = store.messages(status="sent")
    base = base_ref(prev)
    deps = store.messages(run_id=m["run_id"])
    told = sent[sent.kind.isin(["store_arrival", "store_update"])                 # the latest a store heard, a
                & sent.ref.str.match(re.escape(base) + r"(-R\d+)?/").fillna(False)] \
        if len(sent) else sent                                                     # cancel counting as 0 units
    told_by_store = {str(_facts(x).get("store")): x for x in told.sort_values("sent_at").to_dict("records")}
    kept = set()
    for d in deps[deps.depends_on == old].to_dict("records"):
        st = str(_facts(d).get("store"))
        kept.add(st)
        before = told_by_store.get(st)
        if before is not None and same_content(before, d):
            store.update_message(int(d["id"]), status="superseded", comment=f"this store was already told on "
                                 f"{str(before['sent_at'])[:16]}; its lines didn't change")
            continue
        fd = {**_facts(d), "po_id": new}
        op = d["opening"].replace(old, new)
        if before is not None and str(before["ref"]).endswith("/cancel"):
            g2, _, r2 = op.partition("\n\n")
            op = (f"{g2}\n\nWe told you earlier that nothing was coming on {before['ref'].split('/')[0]}; this order "
                  f"brings the units below after all.\n\n{r2}")
        elif before is not None:
            g2, _, r2 = op.partition("\n\n")
            op = (f"{g2}\n\nThis replaces our notice for {before['ref'].split('/')[0]} ({_facts(before).get('units')} "
                  f"units): expect only the units below.\n\n{r2}")
        store.update_message(int(d["id"]), depends_on=new, ref=d["ref"].replace(old, new),
                             subject=(d["subject"].replace(old, new).replace(f"{st}: ", f"{st} (updated): ", 1)
                                      if before is not None else d["subject"].replace(old, new)),
                             opening=op, facts=json.dumps(fd, default=str))
    for st, before in told_by_store.items():          # a store told before that is no longer on the order
        if st in kept or str(before["ref"]).endswith("/cancel"):
            continue
        fb = _facts(before)
        store.add_message(run_id=m["run_id"], kind="store_update", ref=f"{new}/{st}/cancel", recipient_role="store_team",
                          to_addr=before["to_addr"], to_name=before["to_name"],
                          subject=f"{st}: nothing to receive on {before['ref'].split('/')[0]}",
                          opening=(f"Hi {before['to_name']},\n\n{before['ref'].split('/')[0]} was replaced by {new}; "
                                   f"nothing from {fb.get('supplier', 'the supplier')} is coming to {st} on it. Please "
                                   f"ignore our earlier delivery notice for {before['ref'].split('/')[0]}."),
                          table_html="", table_text="", closing="Thanks,\nReplenishment team",
                          facts=json.dumps({"store": st, "po_id": new, "units": 0, "supplier": fb.get("supplier"),
                                            "old_date": fb.get("arrival"), "new_date": fb.get("arrival")}, default=str),
                          needs_manager=0, depends_on=new, status="draft", drafted_by="agent (change)",
                          llm_used=0, check_note="template")
    s_ = store.settings()
    now = store.messages(run_id=m["run_id"], status="draft")
    for x in now[now.depends_on == new].to_dict("records"):
        why = auto_reason(x, s_)
        if why and store.claim(int(x["id"]), "draft", "approved_waiting"):
            store.update_message(int(x["id"]), submitted_by=AGENT["username"], auto_reason=why)
        elif not why:
            store.update_message(int(x["id"]), comment=f"Goes with {new}: check it with the order.")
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
        f = json.loads(m["facts"]) if isinstance(m["facts"], str) else (m["facts"] or {})
        total, goods = float(f.get("total", 1e18)), float(f.get("merchandise", f.get("total", 0)) or 0)
        if limit > 0 and 0 < total <= limit and goods > 0:
            return f"orders up to ${limit:,.0f} go out automatically"
    return None


def autopilot(run_id=None, ids=None, skip=()) -> list[dict]:
    """Approve and send the drafts the admin's rules allow; everything else stays for a person."""
    s = store.settings()
    m = store.messages(run_id=run_id, status="draft")
    if ids is not None:
        m = m[m.id.isin(list(ids))]
    if skip:
        m = m[~m.kind.isin(list(skip))]
    m = m.assign(_o=(m.kind != "supplier_po").astype(int)).sort_values(["_o", "id"])   # orders first
    done = []
    for mid in m.id.astype(int):
        msg = store.message(mid)
        if msg["status"] != "draft":
            continue                                   # moved on meanwhile (e.g. waits for a renumbered order)
        why = auto_reason(msg, s)
        copy = sent_copy(msg)
        if copy and msg["status"] == "draft":
            if same_content(copy, msg):                # a re-run of the same week: the very same message already went out
                store.update_message(mid, status="superseded", comment=f"already sent on {str(copy['sent_at'])[:16]}")
                trace.log(msg["run_id"], "policy", "already_sent", f"{msg['ref']}: already went out; not sent again")
                continue
            if msg["kind"] in ("supplier_po", "transfer", "overstock_plan"):   # changed for the same week: a person decides
                note = _renumber(msg, copy)
                trace.log(msg["run_id"], "policy", "changed_" + msg["kind"], note, status="hold")
                continue
            if msg["kind"] == "escalation":
                store.update_message(mid, subject=f"Updated: {msg['subject']}")
                msg = store.message(mid)
            elif msg["kind"] == "store_arrival":
                store.update_message(mid, comment=f"Changes what was sent on {str(copy['sent_at'])[:16]}: check it before it goes out.")
                continue
        dead = sent_copy(msg, include_cancelled=True) if not copy and msg["kind"] in (
            "supplier_po", "transfer", "overstock_plan") else None
        if dead:                                   # needed again after we cancelled it: a person sends it as -R<n>
            note = _renumber(msg, dead, again=True)
            trace.log(msg["run_id"], "policy", "reorder_" + msg["kind"], note, status="hold")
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
    answer_adds = []
    if edits:
        old = {k: m[k] for k in ("subject", "opening", "closing")}
        extra = _reply_numbers(mid) if str(m.get("comment") or "").startswith("Read by keyword rules") else None
        if m["kind"] == "supplier_answer":         # a person's own answer may contain new facts: the manager checks them
            po_ = store.message(int(m["parent_message"])) if m.get("parent_message") == m.get("parent_message") \
                and m.get("parent_message") else {}
            known = (emails.numbers(" ".join(old.values())) | emails.allowed_numbers(_facts(m))
                     | emails.numbers((po_ or {}).get("table_text") or "") | (extra or set()))
            new_txt = " ".join(str(v) for v in edits.values())
            answer_adds = sorted(emails.numbers(new_txt) - known) + emails.words_added(" ".join(old.values()), new_txt)
        else:
            ok, why = emails.edited_numbers_ok(old, edits, m.get("table_text") or "", extra, _facts(m))
            if not ok:
                raise NotAllowed(f"edit rejected: {why}")

    def save_edit():                                  # only once this person has won the item
        if edits:
            who = user["display_name"].split(" (")[0]
            store.update_message(mid, **edits, check_note=(f"answer written by {who}" if m["kind"] == "supplier_answer"
                                                            else f"wording edited by {who}"))
            store.log(user, "edited draft", message_id=mid, run_id=m["run_id"])
    if answer_adds or needs_mgr(m, store.settings()):
        if not store.claim(mid, ("draft", "returned"), "pending_manager"):
            raise NotAllowed("someone else just acted on this item")
        save_edit()
        store.update_message(mid, submitted_by=user["username"], needs_manager=1,
                             **({"comment": f"The answer adds {', '.join(answer_adds[:4])}: the line manager signs it off."}
                                if answer_adds else {}))
        store.log(user, "submitted for manager approval", message_id=mid, run_id=m["run_id"])
        _queue_manager_notice(user)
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
    if new:                                           # only if nobody approved it while the LLM was writing
        with store.conn() as c:
            cur = c.execute("update messages set subject=?, opening=?, closing=?, llm_used=1, check_note=?, updated_at=? "
                            "where id=? and status in ('draft','returned')",
                            (new["subject"], new["opening"], new["closing"], "LLM rewrite on request", store.now(), mid))
        if cur.rowcount != 1:
            return {"ok": False, "note": "Someone approved it while I was rewriting, so nothing was changed."}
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
        u_ = store.users()
        nm_ = dict(zip(u_.username, u_.display_name.str.split(" (", regex=False).str[0])) if len(u_) else {}
        sb_ = m.get("submitted_by")
        signed = (f"Signed off by {'the agent' if sb_ == 'agent' else nm_.get(sb_, sb_ or 'the operator')}; "
                  "it needs the line manager too.")
        why, who = signed, "Line manager"
        if held.startswith(("Changes ", "The answer adds")):
            why = f"{held} {signed}"
        back = store.audit_for(int(m["id"]))
        if back is not None and len(back) and (back.action == "returned to operator").any():
            r_ = back[back.action == "returned to operator"].iloc[-1]
            why += (f" Returned by {nm_.get(r_['username'], r_['username'])} on {str(r_['at'])[:10]}: "
                    f"\u201c{r_['detail'] or ''}\u201d; resubmitted for a decision.")
        if f.get("replaces"):
            o_ = store.messages(status="sent")
            o_ = o_[(o_.kind == m["kind"]) & (o_.ref == f["replaces"])] if len(o_) else o_
            if len(o_) and o_.iloc[-1].get("supplier_status"):
                why += f" {f['replaces']}: supplier {o_.iloc[-1].supplier_status}."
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
    elif k == "supplier_reminder":
        why, who = "A reminder to a supplier waits for the operator.", "Operator"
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
    if not store.claim(mid, ("draft", "returned", "send_failed"), "rejected"):
        cur = store.message(mid)["status"]
        raise NotAllowed(f"someone else just acted on this item: it is now {STATUS_WORD.get(cur, cur)}")
    store.update_message(mid, comment=comment)
    store.log(user, "rejected draft", message_id=mid, run_id=m["run_id"], detail=comment)
    w = store.messages(status=["draft", "approved_waiting"])   # what waits on it (store notices of an order or a
    for wid in w[w.depends_on == m["ref"]].id.astype(int) if len(w) else []:   # cancellation) will never go out
        if store.claim(int(wid), ("draft", "approved_waiting"), "rejected"):
            store.update_message(int(wid), comment=f"{m['ref']} was rejected")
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
    if not store.claim(mid, "pending_manager", "returned"):
        cur = store.message(mid)["status"]
        raise NotAllowed(f"someone else just acted on this item: it is now {STATUS_WORD.get(cur, cur)}")
    store.update_message(mid, comment=comment)
    store.log(user, "returned to operator", message_id=mid, run_id=m["run_id"], detail=comment)


# The line manager hears by email when the operator passes items on: one notice a short while after the last hand-off
# (so "Approve all 8" is one email, not 8), about the items not in an earlier notice. Signing off stays in the app.
_NOTICE = {"timer": None, "told": set(), "by": "The operator"}
_NOTICE_LOCK = threading.Lock()


def _queue_manager_notice(user):
    with _NOTICE_LOCK:
        if _NOTICE["timer"]:
            _NOTICE["timer"].cancel()
        _NOTICE["by"] = str(user.get("display_name") or "The operator").split(" (")[0]
        t = threading.Timer(float(os.getenv("MANAGER_NOTICE_DELAY_S", "30")), _send_manager_notice)
        t.daemon = True
        _NOTICE["timer"] = t
        t.start()


def _send_manager_notice():
    try:
        m = store.messages(status="pending_manager")
        new = m[~m.id.isin(list(_NOTICE["told"]))] if len(m) else m
        if len(new):
            _NOTICE["told"].update(int(x) for x in new.id)
            notify_managers(AGENT, new, _NOTICE["by"])
    except Exception as e:                        # a notice that fails never touches the items themselves
        store.log(AGENT, "could not notify the line manager", detail=str(e)[:200])


def notify_managers(user, items: pd.DataFrame, by: str = "The operator"):
    """One email to every line manager with an address: what waits for them, and where to sign it off."""
    s = store.settings()
    cards = [brief.describe(r, s) for r in items.to_dict("records")]
    lines = [f"- {c['title']}" + (f" ({c['value']}{' transport' if c['kind'] == 'transfer' else ''})"
                                  if c.get("value") else "") for c in cards[:15]]
    if len(cards) > 15:
        lines.append(f"- and {len(cards) - 15} more")
    url = os.getenv("APP_URL", "http://localhost:3000") + "/inbox"
    for mgr in store.users_with_role("line_manager"):
        if not mgr.get("email"):
            continue
        first = str(mgr["display_name"]).split(" (")[0]
        note = {"to_addr": mgr["email"], "to_name": first, "kind": "approval_request", "id": "notify",
                "subject": f"{len(cards)} item(s) wait for your approval",
                "opening": (f"Hi {first},\n\n{by} approved {len(cards)} item(s) that also need your sign-off. "
                            "Nothing goes out until you approve it in the app:\n\n" + "\n".join(lines)),
                "table_text": "", "table_html": "",
                "closing": f"Open the Inbox to review them: {url}\n\nReplenishment agent"}
        ok, msg = mailer.send(note)
        store.log(user, "notified line manager" if ok else "could not notify the line manager",
                  detail=f"{mgr['username']}: {len(cards)} item(s); {msg}")


# ---------- supplier replies ----------
STATUS_TEXT = {"confirmed": "confirmed", "delay": "delayed", "quantity_change": "quantities changed",
               "cannot_supply": "cannot supply", "question": "question from supplier", "other": "replied"}


def _draft(run_id, parent_id, d: dict, use_llm: bool) -> int:
    if use_llm and d["kind"] not in emails.TEMPLATE_ONLY:
        d = emails.polish(d)
    return store.add_message(run_id=run_id, kind=d["kind"], ref=d["ref"], recipient_role=d["recipient_role"],
                             to_addr=d["to_addr"], to_name=d["to_name"], subject=d["subject"], opening=d["opening"],
                             table_html=d["table_html"], table_text=d["table_text"], closing=d["closing"],
                             facts=json.dumps(d["facts"], default=str), needs_manager=0, status="draft",
                             drafted_by="agent (reply)", llm_used=int(d.get("llm_used", 0)),
                             check_note=d.get("check_note", "template"), parent_message=parent_id)


def process_reply(user, reply: dict, source: str = "imap", use_llm: bool = True, po_ref: str | None = None) -> dict:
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
    pos_sent = msgs[msgs.kind == "supplier_po"] if len(msgs) else msgs
    if not po_ref and len(msgs):                  # an answer to a store notice or transfer request we sent
        others = msgs[(msgs.kind != "supplier_po") & (msgs.recipient_role.fillna("") != "supplier")]
        notice = inbox.match(reading, others, headers_only=True,
                             also_from={(mailer.config().get("redirect") or "").strip().lower()} - {""})
        if notice is not None:
            return _answer_to_notice(user, reply, reading, source, notice, pos_sent, atts, read, use_llm)
    mentions = None
    if po_ref:                                    # a person chose the order: the text doesn't move it elsewhere
        hit = pos_sent[pos_sent.ref == po_ref] if len(pos_sent) else pos_sent
        m = hit.sort_values("sent_at").iloc[-1].to_dict() if len(hit) else None
        base_ = base_ref(po_ref)
        others = sorted({x for x in inbox.PO_RE.findall(reading.get("body") or "")
                         if x != po_ref and base_ref(x) != base_ and not po_ref.startswith(x)})
        mentions = others[0] if others else None
    else:
        m = inbox.match(reading, pos_sent)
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
    mid_ = str(m.get("email_message_id") or "")
    exact = source != "imap" or frm in known or bool(mid_ and mid_ in (reply.get("in_reply_to") or ""))
    st0 = str(m.get("supplier_status") or "")
    if st0.startswith("cancelled"):               # the supplier writes about an order we replaced or cancelled
        nr = re.search(r"replaced by ([^)\s]+)", st0)
        new_ref = nr.group(1) if nr else None
        gone = f"replaced by {new_ref}" if new_ref else "cancelled"
        aid = _draft(run_id, int(m["id"]), dict(
            kind="supplier_answer", ref=f"{m['ref']}/answer", recipient_role="supplier", to_addr=m["to_addr"],
            to_name=m["to_name"], table_html="", table_text="", subject=f"Re: {m['subject']}",
            facts={"po_id": m["ref"], "supplier": facts.get("supplier"), "question": (reply.get("body") or "")[:300],
                   "check_only": True, **({"replaced_by": new_ref} if new_ref else {})},
            opening=(f"Dear {m['to_name']},\n\nThank you for your reply about {m['ref']}"
                     + (f", which was replaced by {new_ref}" if new_ref else ", which we cancelled") + ".\n\n"
                     "[ANSWER: read what the supplier said and write the reply here, or choose No reply needed]"),
            closing="Kind regards,\nReplenishment team"), False)
        _thread(aid, m)
        shipped = bool(re.search(r"shipped|dispatched|on (?:its|the) way|already (?:left|sent)|in transit|已发|发货了",
                                 reply.get("body") or "", re.I))
        store.update_message(aid, comment=f"Held: this reply is about {m['ref']}, which was {gone}. "
                                          + ("They say goods may already be on the way: check with them. " if shipped else "")
                                          + "Nothing else was changed.")
        older = store.messages(status=["draft", "returned"])
        for x in older[(older.ref == f"{m['ref']}/answer") & (older.id != aid)].id.astype(int) if len(older) else []:
            store.update_message(int(x), status="superseded", comment="replaced by an answer to a newer reply")
        rid = store.add_reply(source=source, from_addr=reply.get("from_addr"), subject=reply.get("subject"),
                              body=reply.get("body"), email_message_id=reply.get("email_message_id"),
                              matched_message=int(m["id"]), intent="other",
                              summary=f"About {m['ref']}, which was {gone}: kept for a person to read",
                              method="about a cancelled order", actions=json.dumps([aid]), changes="[]")
        _keep_reply(reply, source, rid, int(m["id"]), atts, read)
        store.log(user, "reply about a replaced order", message_id=int(m["id"]), detail=f"reply {rid}")
        return {"reply_id": rid, "po": m["ref"], "intent": "other", "actions": [aid], "auto": []}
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
    uncounted = cls["intent"] == "quantity_change" and not cls["changes"]      # a cut the reader couldn't count
    said, said_date = list(cls["changes"]), cls["new_date"]     # what this reply itself says (kept on the reply row)
    builds = cls["intent"] in ("quantity_change", "delay", "cannot_supply")
    carried = _earlier_cuts(int(m["id"]), {c["item_id"] for c in said}) if builds else []
    cls["changes"] = said + carried
    date_carried = None
    unreadable = any(t is None for t, _ in read) if atts else False
    no_date = "without a date" in method          # late, but no day given: the stores can't be told anything yet
    at_agent = "instructions to the agent" in method
    reliable = method.split(";")[0] == "llm" and not no_date and exact and not mentions and not uncounted and not unreadable \
        and not at_agent
    told = facts.get("store_dates") or {}          # the date each store was last told (by a store update that went out)
    run_msgs = store.messages(run_id=run_id)
    arrival = {str(_facts(x).get("store")): str(_facts(x).get("arrival") or "")[:10]
               for x in run_msgs[(run_msgs.kind == "store_arrival") & (run_msgs.depends_on == m["ref"])].to_dict("records")} \
        if len(run_msgs) else {}
    last_told = lambda st: str(told.get(st) or arrival.get(st) or facts["delivery_by"])[:10]   # noqa: E731
    stores_ = [str(x) for x in lines.store_id.unique()]
    if builds and not cls["new_date"]:            # "one more change: ..." keeps the date their earlier reply gave
        d_ = _earlier_date(int(m["id"]))
        if d_ and any(d_ != last_told(st) for st in stores_):
            cls["new_date"] = date_carried = d_
    # compare with the dates first planned, not with later updates: a supplier who pulls a delayed date back in
    # (12 April, then 7 April) still moves the stores, while their original date is never "new"
    planned = lambda st: str(arrival.get(st) or facts["delivery_by"])[:10]   # noqa: E731
    earliest = min([planned(st) for st in stores_] or [str(facts["delivery_by"])[:10]])
    if (cls["intent"] in ("confirmed", "delay", "cannot_supply") and cls["new_date"]
            and cls["new_date"] <= earliest and all(last_told(st) <= earliest for st in stores_)):
        cls["new_date"] = None                    # no store is told anything later than this: not a new date
    was_confirm = cls["intent"] == "confirmed"
    if was_confirm and cls["new_date"] and cls["new_date"] > str(facts["delivery_by"])[:10]:
        cls["intent"] = "delay"                   # later than the order's last date: a delay, whatever the words
    named = set(re.findall(r"(?<![A-Za-z0-9_])[A-Z]{2}_\d+(?![0-9_])", reading["body"])) & set(stores_)
    applies = cls.get("applies_to") or "all"       # stores count as named only when the reply itself names them
    items_named = set(re.findall(r"(?<![A-Za-z0-9_])[A-Z]+_\d+_\d+(?![0-9_])", reading["body"])) & set(lines.item_id)
    partial = (bool(named) and len(named) < len(stores_)) or applies == "partial" or (
        cls["intent"] in ("delay", "confirmed") and bool(items_named) and len(items_named) < lines.item_id.nunique())
    trace.log(run_id, "reply", "read_reply", f"{method}: {cls['intent']}"
              + (f", new date {cls['new_date']}" if cls["new_date"] else "")
              + (f", {len(cls['changes'])} quantity change(s)" if cls["changes"] else "")
              + (", asks a question" if cls.get("question") else ""), ms=t_read["ms"])
    note = cls["summary"] + (f" New date {cls['new_date']}." if cls["new_date"] else "")
    status = STATUS_TEXT[cls["intent"]]
    asked = store.messages(status=["draft", "approved_waiting", "pending_manager", "sent"])
    asked = bool(len(asked) and (asked.ref == f"{m['ref']}/document").any())       # ask for the file once per order
    no_doc = (cls["intent"] == "confirmed" and not cls.get("question") and not atts and s.get("ask_for_document")
              and not asked and float(facts.get("total", 0)) > float(s.get("ask_document_over") or 0))
    if no_doc:
        status = "confirmed, no document"
    elif atts and m.get("supplier_status") == "confirmed, no document" and cls["intent"] in ("confirmed", "other"):
        status, note = "confirmed", f"Confirmation document received ({', '.join(n for n, _, _ in atts)})."
    if not reliable:
        status = "replied (check)"                # the keyword reading is a guess; a person reads the reply
    gone_now = str(store.message(int(m["id"])).get("supplier_status") or "").startswith("cancelled")
    if gone_now:                                  # cancelled while this reply was being read: keep it cancelled
        reliable = False
    else:
        store.update_message(int(m["id"]), supplier_status=status, supplier_note=note)
    contacts = store.run_table(run_id, "input_contacts")
    actions = []
    supplier = facts["supplier"]
    # one reply can carry a new date, a shortfall and a question: each gets its own follow-up
    # a split delivery that doesn't say which lines come when ("half on 04-05, the rest on 04-12"): no store can be
    # told a date yet, so nothing moves and a draft asks the supplier which lines arrive when
    vague_split = (cls["intent"] == "delay" and applies == "partial" and not named and not items_named
                   and not cls["changes"])
    # "CA_1's delivery moves": the other stores keep their date. A store named only to keep its date ("TX_1 is
    # confirmed for the 14th") doesn't move; when every store they name keeps its date, the new date is for the others.
    stays = inbox.kept_stores(reading["body"], named, cls["new_date"], {st: {last_told(st), planned(st)} for st in named}) \
        if cls["new_date"] and named else set()
    move_only = ((named - stays) or (set(stores_) - stays)) if partial and named else None
    rest = {c["item_id"]: c["rest_date"] for c in cls["changes"] if c.get("rest_date")}   # lines whose rest comes later
    rest_case = bool(cls["new_date"]) and cls["new_date"] in rest.values()
    if rest_case:                                 # "200 now, the remaining 166 on the 19th": the new date is for the rest
        tied_ = {str(c.get("store_id")) for c in cls["changes"]
                 if c.get("rest_date") and str(c.get("store_id") or "") in stores_}
        loose_ = [c["item_id"] for c in cls["changes"] if c.get("rest_date") and str(c.get("store_id") or "") not in stores_]
        move_only = named - stays - tied_ - set(lines[lines.item_id.isin(loose_)].store_id.astype(str))
    date_moved = (bool(cls["new_date"]) and not vague_split
                  and any(cls["new_date"] != last_told(st) for st in (stores_ if move_only is None else move_only)))
    if cls["intent"] == "delay" and cls["new_date"] and not date_moved and not cls["changes"] and not vague_split:
        cls["intent"] = "confirmed"               # the date every store already has: nothing moves
    can_ship = {c["item_id"]: c["units"] for c in cls["changes"]}
    alloc = {}                                    # a cut the supplier tied to a store applies to that line only;
    for c in cls["changes"]:                      # otherwise it is shared out, the store that runs out first first
        st_c = str(c.get("store_id") or "")
        if st_c in stores_:
            row = lines[(lines.item_id == c["item_id"]) & (lines.store_id == st_c)]
            if len(row):
                alloc[(c["item_id"], st_c)] = min(int(row.order_units.iloc[0]), int(c["units"]))
            continue
        left = int(c["units"])
        for r in lines[lines.item_id == c["item_id"]].sort_values("stockout_date", na_position="last").itertuples():
            alloc[(c["item_id"], r.store_id)] = min(int(r.order_units), left)
            left -= alloc[(c["item_id"], r.store_id)]
    pos_ = store.run_table(run_id, "positions").set_index(["item_id", "store_id"])
    short = {}                                    # what a store still lacks to reach its safety stock, not the
    for (i, st), got in alloc.items():            # unshipped part of an order line EOQ made large
        o = int(lines[(lines.item_id == i) & (lines.store_id == st)].order_units.sum())
        if got >= o:
            continue
        need = float(pos_.loc[(i, st), "need_units"]) if (i, st) in pos_.index and "need_units" in pos_ else o
        tin = float(pos_.loc[(i, st), "transfer_in"]) if (i, st) in pos_.index and "transfer_in" in pos_ else 0
        if int(round(max(0.0, need - tin - got))) > 0:
            short[(i, st)] = int(round(max(0.0, need - tin - got)))
    tied = {c["item_id"] for c in cls["changes"] if str(c.get("store_id") or "") in stores_}
    said_items = {c["item_id"] for c in said}
    split_guessed = [i for i in can_ship if i in said_items and i not in tied and lines[lines.item_id == i].store_id.nunique() > 1
                     and not set(lines[lines.item_id == i].store_id) <= named]
    covers, no_cover = _cover_shortfall(run_id, int(m["id"]), m["ref"], supplier, lines, short, contacts, use_llm)
    for i in covers:
        f_ = json.loads(store.message(i)["facts"])
        trace.log(run_id, "planner", "cover_shortfall", f"{f_['reason']}: drafted {f_['units']} units from "
                  f"{f_['from_store']} to {f_['to_stores'][0]} (needs approval)")
    for why_ in no_cover:
        trace.log(run_id, "planner", "cover_shortfall", why_, status="warn")
    cover_facts = [json.loads(store.message(i)["facts"]) for i in covers]
    cover_by = {(f_["item"], f_["to_stores"][0]): f_ for f_ in cover_facts}
    hold = set()                                  # store updates a person should look at before they go out
    late_days = ((pd.Timestamp(cls["new_date"]) - pd.Timestamp(str(facts["delivery_by"])[:10])).days
                 if cls["new_date"] else 0)
    kept = "; ".join(([_cut_text(carried)] if carried else []) + ([f"delivery on {date_carried}"] if date_carried else []))
    unmentioned = sorted({c["item_id"] for c in carried}) + (["the delivery date"] if date_carried else [])
    unmentioned = " or ".join([", ".join(unmentioned[:-1])] + unmentioned[-1:]) if len(unmentioned) > 1 else \
        "".join(unmentioned)
    store_hold = (f"Held: the new date {cls['new_date']} is {late_days} days after the order's date; check it with the "
                  "supplier before the stores are told."
                  if late_days > FAR_DAYS else
                  f"Held: this reply doesn't mention {unmentioned}, so I kept what they wrote before ({kept}). "
                  "Check that still holds before the stores are told."
                  if kept else
                  "Held: the supplier didn't say which stores get the units of " + ", ".join(split_guessed)
                  + "; I split them by which store runs out first. Check the split before the stores are told."
                  if split_guessed else
                  f"Held: part of {', '.join(rest)} ships now and the rest on {', '.join(sorted(set(rest.values())))}; "
                  "check the split before the stores are told."
                  if rest else
                  f"Held: the reply is about part of the order ({', '.join(sorted(named | items_named)) or 'part'}); "
                  "check which stores and lines move before they are told."
                  if partial else
                  "Held: they confirmed the order's last date; check the earlier lines before the stores are told."
                  if was_confirm and date_moved else None)
    if date_moved or can_ship:
        for st_id, g in lines.groupby("store_id"):
            g = g.copy()
            g["order_units"] = g.order_units.astype(int)
            g["units"] = [alloc.get((i, st_id), u) for i, u in zip(g.item_id, g.order_units)]
            store_date = last_told(st_id)
            moved_here = (bool(cls["new_date"]) and cls["new_date"] != store_date
                          and (move_only is None or st_id in move_only))
            if not moved_here and (g.units == g.order_units).all():
                continue                          # nothing changes for this store
            notes = []
            rest_here = {i: rest[i] for i, u, o in zip(g.item_id, g.units, g.order_units) if u < o and rest.get(i)}
            for i, u, o in zip(g.item_id, g.units, g.order_units):
                n = "" if u == o else (f"{u} now, {o - u} on {rest_here[i]}" if u and i in rest_here else
                                         f"all {o} on {rest_here[i]}" if i in rest_here else
                                         "not coming" if u == 0 else f"short: {u} of {o}")
                cv = None                         # the approved transfer's Cc tells the store; no promise here
                notes.append(n.strip("; "))
            tbl = pd.DataFrame({"Item": g.item_id, "Units": g.units})
            if any(notes):
                tbl["Note"] = notes
            h, t = emails.table(tbl)
            when = cls["new_date"] if moved_here else store_date
            f = {"store": st_id, "po_id": m["ref"], "supplier": supplier, "old_date": store_date,
                 "new_date": when, "units": int(g.units.sum()), "ordered_units": int(g.order_units.sum()),
                 "changes": cls["changes"],
                 "lines": [{"item_id": i, "ordered": int(o), "units": int(u),
                            **({"later": int(o) - int(u), "later_date": rest_here[i]} if i in rest_here else {})}
                           for i, u, o in zip(g.item_id, g.units, g.order_units) if int(u) != int(o)]}
            subject = (f"{st_id}: part of {m['ref']} from {supplier} comes later" if rest_here and not moved_here else
                       f"{st_id}: nothing to receive on {m['ref']}" if int(g.units.sum()) == 0 else
                       f"{st_id}: {supplier} delivery moved to {when} ({m['ref']})" if moved_here else
                       f"{st_id}: {supplier} is delivering less on {m['ref']}")
            addr, name = emails.find_contact(contacts, "store_team", st_id)
            opening = (f"Hi {name},\n\n"
                       + (f"{supplier} ships part of {m['ref']} on {when} and the rest later; the note on each item says "
                          "when. " if rest_here and not moved_here else
                          f"Nothing on {m['ref']} is coming to {st_id} now; see the note for each item. " if f["units"] == 0 else
                          f"{supplier} now expects to deliver {m['ref']} on {when} instead of {store_date}. " if moved_here else
                          f"{supplier} cannot ship everything on {m['ref']} (due {when}). ")
                       + ("" if f["units"] == 0 else f"Please plan receiving for the {f['units']} units below. "
                          "If you can't take all of them, reply to this email."))
            ref_ = f"{m['ref']}/{st_id}/update"         # an older update for this store that hasn't gone out is replaced
            for old in run_msgs[(run_msgs.ref == ref_) & run_msgs.status.isin(["draft", "returned"])].id.astype(int) \
                    if len(run_msgs) else []:
                store.update_message(int(old), status="superseded", comment="replaced by a newer update from the supplier")
            mid_ = _draft(run_id, int(m["id"]), dict(
                kind="store_update", ref=f"{m['ref']}/{st_id}/update", recipient_role="store_team", to_addr=addr,
                to_name=name, facts=f, table_html=h, table_text=t, subject=subject, opening=opening,
                closing="Thanks,\nReplenishment team"), use_llm)
            actions.append(mid_)
            if cls.get("question") or (can_ship and date_moved) or cls["intent"] == "confirmed" or store_hold:
                hold.add(mid_)
    cover_text = "; ".join(f"{f_['units']} units of {f_['item']} from {f_['from_store']} to {f_['to_stores'][0]}"
                           for f_ in cover_facts)
    covered = {}
    for f_ in cover_facts:
        covered[(f_["item"], f_["to_stores"][0])] = covered.get((f_["item"], f_["to_stores"][0]), 0) + int(f_["units"])
    uncovered = ", ".join(f"{st} {u - covered.get((i, st), 0)} of {i}" for (i, st), u in sorted(short.items())
                          if u - covered.get((i, st), 0) > 0)
    if cls["intent"] in ("delay", "quantity_change", "cannot_supply"):
        addr, name = emails.find_contact(contacts, "manager")
        ordered = lines.groupby("item_id").order_units.sum()
        ch, where = {}, {}                        # a cut tied to one store leaves the item's other stores whole
        for i in dict.fromkeys(c["item_id"] for c in cls["changes"]):
            rows = list(lines[lines.item_id == i].itertuples())
            ch[i] = int(sum(alloc.get((i, r.store_id), int(r.order_units)) for r in rows))
            where[i] = ", ".join(f"{r.store_id} {alloc[(i, r.store_id)]} of {int(r.order_units)}"
                                 + (f" now, the rest on {rest[i]}" if rest.get(i) else "") for r in rows
                                 if alloc.get((i, r.store_id), int(r.order_units)) < int(r.order_units))
        tbl = pd.DataFrame({"Item": ordered.index, "Ordered": ordered.astype(int).values})
        if ch:                                    # only the lines that change
            tbl = tbl[tbl.Item.isin(ch)]
            tbl = tbl.assign(**{"Supplier can ship": [ch[i] for i in tbl.Item], "Short at": [where[i] for i in tbl.Item]})
        h, t = emails.table(tbl)
        which = ("" if ch or cls["intent"] == "delay" else
                 " Which lines: not stated in the reply, so every line is listed; check the supplier's words.")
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
            opening=(f"Hi {name},\n\n{supplier} replied to {m['ref']}: \u201c{cls['summary']}\u201d"
                     + ((f" The rest follows on {cls['new_date']}." if rest_case else
                         f" The new delivery date is {cls['new_date']}.") if cls["new_date"] else "")
                     + (" The lines on the order are below." if cls["intent"] == "delay" else " The affected items are below.")
                     + (f" Still in force from what they wrote before: {kept}." if kept else "")
                     + which
                     + ((f" To cover part of the gap I drafted store-to-store transfers ({cover_text}); they wait for "
                         "your approval." if covers else "")
                        + (f" Still uncovered: {uncovered}." if uncovered else
                           " Nothing is left uncovered." if covers else "")
                        + (f" ({'; '.join(no_cover)})" if no_cover else "")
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
        _thread(actions[-1], m)
    if (no_date or vague_split) and not (cls["intent"] == "question" or cls.get("question")):
        f = {"po_id": m["ref"], "supplier": supplier, "ask_date": True, "split": vague_split,
             "delivery_by": facts["delivery_by"], "units": facts["units"], "total": facts["total"]}
        actions.append(_draft(run_id, int(m["id"]), dict(
            kind="supplier_answer", ref=f"{m['ref']}/answer", recipient_role="supplier", to_addr=m["to_addr"],
            to_name=m["to_name"], facts=f, table_html="", table_text="", subject=f"Re: {m['subject']}",
            opening=(f"Dear {m['to_name']},\n\nThank you for letting us know that part of {m['ref']} will come later. "
                     "Could you please reply with which lines (item and store) arrive on which date, so we can tell "
                     "our stores?" if vague_split else
                     f"Dear {m['to_name']},\n\nThank you for letting us know that {m['ref']} will be late. Could you "
                     "please reply with the new delivery date (by store, if they differ), so we can tell our stores?"),
            closing="Kind regards,\nReplenishment team"), use_llm))
        _thread(actions[-1], m)
        if vague_split:
            store.update_message(int(actions[-1]), comment="Held: they split the delivery without saying which lines "
                                                           "come when; this asks them before any store is told.")
    if no_doc:
        f = {"po_id": m["ref"], "supplier": supplier, "total": facts.get("total", 0)}
        actions.append(_draft(run_id, int(m["id"]), dict(
            kind="doc_request", ref=f"{m['ref']}/document", recipient_role="supplier", to_addr=m["to_addr"],
            to_name=m["to_name"], facts=f, table_html="", table_text="", subject=f"Re: {m['subject']}",
            opening=(f"Dear {m['to_name']},\n\nThank you for confirming {m['ref']}. For our records, could you please "
                     "reply to this email with your order confirmation attached (PDF or Excel)?"),
            closing="Kind regards,\nReplenishment team"), use_llm))
        _thread(actions[-1], m)
        trace.log(run_id, "reply", "ask_for_document", f"{m['ref']} confirmed without a file; asked for one")
    # two answers that change the deal but draft nothing for the operator would show as "Handled": a new price, and a
    # whole order the supplier can't supply. One answer draft keeps each in front of a person.
    price = PRICE_RE.search(reading["body"]) if cls["intent"] in ("other", "confirmed") else None
    gone_all = cls["intent"] == "cannot_supply" and not cls["changes"]
    if reliable and (price or gone_all) and not any(store.message(int(a_))["kind"] == "supplier_answer" for a_ in actions):
        aid = _draft(run_id, int(m["id"]), dict(
            kind="supplier_answer", ref=f"{m['ref']}/answer", recipient_role="supplier", to_addr=m["to_addr"],
            to_name=m["to_name"], table_html="", table_text="", subject=f"Re: {m['subject']}",
            facts={"po_id": m["ref"], "supplier": supplier, "question": (reply.get("body") or "")[:300], "check_only": True},
            opening=(f"Dear {m['to_name']},\n\nThank you for your reply about {m['ref']}.\n\n"
                     "[ANSWER: read what the supplier said and write the reply here, or choose No reply needed]"),
            closing="Kind regards,\nReplenishment team"), False)
        _thread(aid, m)
        store.update_message(aid, comment=(
            f"Held: they mention a price (“{inbox.short(price.group(0), 90)}”); the order went out at the prices "
            "in its table. Check it before you answer or accept their invoice." if price else
            "Held: they can't supply this order and name no lines. Nothing was changed: decide whether to cancel it "
            "and order elsewhere, tell the stores, then answer."))
        actions.append(aid)
    trace.log(run_id, "reply", "draft_follow_ups", f"{len(actions)} follow-up draft(s)")
    why_held = ("Held: the reply contains instructions addressed to the agent; none were followed. Read the whole "
                "reply before anything goes out." if at_agent else
                "Read by keyword rules while the language model is off: check the dates and quantities against the "
                "supplier's own words before sending." if method.split(";")[0] != "llm" else
                "Held: they say the delivery is late but give no new date; ask them for it (the draft does) before "
                "anyone is told a date." if no_date else
                f"Held: {m['ref']} was cancelled while this reply was being read; check it before anything goes out."
                if gone_now else
                "Held: the supplier changed a quantity I couldn't count; check their words before anything goes out."
                if uncounted else
                "Held: an attached file couldn't be read; open it before anything goes out." if unreadable else
                f"Held: this came from {frm}, not the address the order went to; check it is really the supplier "
                "before anything goes out." if not exact else
                f"Held: the message was filed under {m['ref']} but mentions {mentions}; check which order it is about."
                if mentions else "")
    if not reliable:
        if not actions:                           # nothing drafted: an answer draft keeps the reply in front of a person
            actions.append(_draft(run_id, int(m["id"]), dict(
                kind="supplier_answer", ref=f"{m['ref']}/answer", recipient_role="supplier", to_addr=m["to_addr"],
                to_name=m["to_name"], facts={"po_id": m["ref"], "supplier": supplier, "question": reply["body"][:300],
                                             "delivery_by": facts["delivery_by"], "units": facts["units"],
                                             "total": facts["total"]},
                table_html="", table_text="", subject=f"Re: {m['subject']}",
                opening=(f"Dear {m['to_name']},\n\nThank you for your reply about {m['ref']}.\n\n"
                         "[ANSWER: read the supplier's message and write the reply here, or choose No reply needed]"),
                closing="Kind regards,\nReplenishment team"), use_llm))
            _thread(actions[-1], m)
            store.update_message(int(actions[-1]), facts=json.dumps({**_facts(store.message(int(actions[-1]))),
                                                                     "check_only": True}, default=str))
        for a_ in actions:
            store.update_message(int(a_), comment=why_held)
        trace.log(run_id, "reply", "hold_follow_ups", f"{why_held.split(':')[0]}: every follow-up waits for a person",
                  status="hold")
    else:
        for a_ in hold:
            store.update_message(int(a_), comment=store_hold or "Held: the supplier also asked a question or changed both "
                                                  "quantity and date; check this update before it goes out.")
    auto = autopilot(ids=[a_ for a_ in actions if a_ not in hold]) if reliable else []
    rid = store.add_reply(source=source, from_addr=reply.get("from_addr"), subject=reply.get("subject"),
                          body=reply.get("body"), email_message_id=reply.get("email_message_id"),
                          matched_message=int(m["id"]), intent=cls["intent"], new_date=said_date,
                          changes=json.dumps(said), summary=cls["summary"], method=method,
                          actions=json.dumps(actions))
    _keep_reply(reply, source, rid, int(m["id"]), atts, read)
    store.log(user, f"supplier reply: {cls['intent']}", message_id=int(m["id"]), run_id=run_id,
              detail=f"reply {rid}; drafts {actions}")
    return {"reply_id": rid, "po": m["ref"], **cls, "carried": carried, "date_carried": date_carried,
            "method": method, "actions": actions,
            "auto": auto}


def _earlier_cuts(po_msg_id: int, now_items: set) -> list[dict]:
    """The quantity cuts from the supplier's earlier replies to this order that this reply doesn't touch. A second
    email ("one more change: ... everything else as in my last email") builds on the first; read alone it would tell
    the stores they get the full quantity of a line the supplier already cut. What a later reply says about an item
    replaces what an earlier one said about it."""
    reps = store.replies()
    if not len(reps):
        return []
    mine = reps[(pd.to_numeric(reps.matched_message, errors="coerce") == po_msg_id)
                & reps.intent.isin(["quantity_change", "delay", "cannot_supply"])].sort_values("id")
    held = []
    for raw in mine.changes:
        try:
            ch = json.loads(raw) if isinstance(raw, str) and raw else []
        except ValueError:
            ch = []
        ch = [c for c in ch if isinstance(c, dict) and c.get("item_id")]
        items = {c["item_id"] for c in ch}
        held = [c for c in held if c["item_id"] not in items] + ch
    return [c for c in held if c["item_id"] not in now_items]


def _earlier_date(po_msg_id: int) -> str | None:
    """The newest delivery date the supplier gave in an earlier reply to this order (None if none did)."""
    reps = store.replies()
    if not len(reps) or "new_date" not in reps:
        return None
    mine = reps[(pd.to_numeric(reps.matched_message, errors="coerce") == po_msg_id)
                & reps.intent.isin(["quantity_change", "delay", "cannot_supply"])].sort_values("id")
    dates = [str(d)[:10] for d in mine.new_date if str(d or "").strip() not in ("", "nan", "None", "NaT")]
    return dates[-1] if dates else None


def _cut_text(cuts: list[dict]) -> str:
    """'FOODS_1_218: 300 units; FOODS_1_085 at CA_1: 200 units'."""
    return "; ".join(f"{c['item_id']}" + (f" at {c['store_id']}" if c.get("store_id") else "") + f": {int(c['units'])} units"
                     for c in cuts)


def _past_sales(fc: pd.DataFrame, snap) -> pd.DataFrame:
    """One row per item, store and day with the units actually sold, up to the stock count (the history the
    Data page and the chat read); the forecasts themselves are kept in forecast_used and model_scores."""
    if "actual_units" not in fc or not len(fc):
        return fc.iloc[0:0]
    a = fc[pd.to_numeric(fc.actual_units, errors="coerce").notna()].copy()
    a["date"] = pd.to_datetime(a["date"]).dt.normalize()
    a = a[a.date <= pd.Timestamp(snap)].drop_duplicates(["item_id", "store_id", "date"])
    cols = [c for c in ("item_id", "store_id", "date", "model", "forecast_units", "actual_units") if c in a]
    return a[cols].reset_index(drop=True)


def _summarise_answer(body: str, notice: dict, who: str) -> str | None:
    """One plain English line on what the recipient of a notice wrote back (any language). Every number in it must
    come from their reply or our notice, else None and the caller quotes them instead."""
    if not body or not llm.available():
        return None
    system = ("You read a short email reply from a store team (or another internal recipient) to a notice we sent "
              "them; it may be in any language. Return JSON {\"summary\": \"...\"}: ONE plain English sentence that "
              "starts with the sender's name and says what they told us. Keep every number as they wrote it; you may "
              "also use numbers from our notice. Read an obvious typo after a number as the unit. No advice.")
    try:
        out = llm.chat_json(system, f"Sender: {who}\nOur notice: {notice.get('subject', '')}\n\nTheir reply:\n{body[:1500]}")
    except Exception:
        return None
    text = " ".join(str(out.get("summary") or "").split())
    allowed = set(re.findall(r"\d+", f"{body} {notice.get('subject', '')} {who}".replace(",", "")))
    if not text or not set(re.findall(r"\d+", text.replace(",", ""))) <= allowed:
        return None                               # a number they didn't write: quote them instead
    return text[:300]


_SENT = r"(?:[^.!?\n。]|\.(?=\d))*"              # within one sentence ("$0.80" doesn't end it)
PRICE_RE = re.compile(_SENT + r"(?:price|cost|priced|单价|价格|涨价|降价)" + _SENT + r"?\d" + _SENT,
                      re.I)                       # a sentence that names a price and a number


NOTICE_NOUN = {"store_update": "delivery notice", "store_arrival": "delivery notice", "supplier_issue": "note on {po}",
               "escalation": "daily summary", "transfer": "transfer request", "overstock_plan": "overstock plan"}


ACK = re.compile(r"^\W*(ok(ay)?|noted|thanks?|thank you|got it|received|will do|all good|perfect|great|confirmed|"
                 r"收到|好的|谢谢|明白|了解|没问题)", re.I)
NOT_ACK = re.compile(r"\?|？|can'?t|cannot|\bnot\b|\bno\b|unable|problem|issue|but\b|however|不|无法|没法|问题|但", re.I)


GREET_LINE = re.compile(r"^(hi|hello|hey|dear|good (morning|afternoon|evening)|您好|你好)( [\w&.'-]+){0,3}\W*$", re.I)
GREET_WORD = re.compile(r"^(hi|hello|hey|您好|你好)\W+", re.I)
SIGN_OFF = re.compile(r"^((best|kind|warm)\s*)?(regards|wishes)\W*$|^(best|cheers|br|thanks|thank you|many thanks|此致|谢谢)\W*$",
                      re.I)


def _acknowledges(body: str) -> bool:
    """A short "Noted, thanks" / "收到，谢谢" with no question, no "can't" and no "but": nothing to answer. The greeting
    line ("Hi,") and the sign-off ("Best regards, / TX_3 receiving team") are not counted, as Gmail's own suggested
    reply has both."""
    lines = [x.strip() for x in (body or "").splitlines() if x.strip()]
    if lines and GREET_LINE.match(lines[0]):
        lines = lines[1:]
    for i, x in enumerate(lines):
        if SIGN_OFF.match(x):                     # the sign-off and the name under it
            lines = lines[:i] or [x]              # "Thanks," on its own is the whole message
            break
    core = GREET_WORD.sub("", " ".join(lines))
    return bool(core) and len(core) <= 100 and bool(ACK.search(core)) and not NOT_ACK.search(core)


def _answer_to_notice(user, reply: dict, reading: dict, source: str, n: dict, pos_sent, atts: list, read: list,
                      use_llm: bool = True) -> dict:
    """Someone we notified (usually a store) answers the notice. It is not the supplier speaking, so nothing in the
    order changes by itself: the agent says in one line what they wrote and drafts an answer for a person to finish."""
    f = _facts(n)
    role = str(n.get("recipient_role") or "store_team")
    who = str(f.get("store") or n.get("to_name") or n.get("to_addr") or "The recipient")
    to_addr, to_name = n["to_addr"], n["to_name"]
    frm = str(reply.get("from_addr") or "").strip().lower()
    if frm and frm != str(to_addr or "").strip().lower():   # someone copied on it answered (a receiving store)
        ct = store.run_table(int(n["run_id"]), "input_contacts")
        hit = ct[ct.email.astype(str).str.strip().str.lower() == frm] if len(ct) and "email" in ct else ct.iloc[0:0]
        if len(hit):                              # the answer goes back to them, under their own name
            to_addr = str(hit.iloc[0].email)
            to_name = str(hit.iloc[0].get("name") or to_addr)
            who = to_name
    dep = n.get("depends_on")                     # "PO-…-SUP-A/issue" is about that order
    dep = dep if isinstance(dep, str) and dep else str(n.get("ref") or "").split("/")[0]
    po = pos_sent[pos_sent.ref == dep] if dep and len(pos_sent) else pos_sent.iloc[0:0]
    link = po.sort_values("sent_at").iloc[-1].to_dict() if len(po) else n
    noun = NOTICE_NOUN.get(str(n.get("kind")), "email").format(po=link.get("ref") or "the order")
    by_mail = (" An approval by email doesn't send anything: the manager approves in the app."
               if role == "manager" else "")
    body = " ".join((reading.get("body") or "").split())
    # "Noted, thanks" from a store, or from the manager about a note on a supplier change: filed, nothing to answer.
    # A manager's "OK, go ahead" is not filed: it gets the draft that says an email approval doesn't send anything.
    if (_acknowledges(reading.get("body") or "") and (role == "store_team" or (role == "manager" and n.get("kind") == "supplier_issue"))
            and not re.search(r"approv|go ahead|proceed|send it|批准|同意|发吧", body, re.I)):
        rid = store.add_reply(source=source, from_addr=reply.get("from_addr"), subject=reply.get("subject"),
                              body=reply.get("body"), email_message_id=reply.get("email_message_id"),
                              matched_message=int(link["id"]), intent="store_reply",
                              summary=f"{who} acknowledged our {noun}: “{body[:120]}”",
                              method="acknowledgement", actions="[]", changes="[]")
        _keep_reply(reply, source, rid, int(link["id"]), atts, read, sender="store")
        store.log(user, "store acknowledged a notice", message_id=int(n["id"]), run_id=int(n["run_id"]),
                  detail=f"reply {rid} from {who}")
        return {"reply_id": rid, "po": link.get("ref"), "intent": "store_reply", "summary": body[:120], "actions": []}
    summary = _summarise_answer(body, n, who) if use_llm else None
    method = "llm" if summary else "rules"
    summary = summary or f"{who} answered our notice: \u201c{body[:160]}\u201d"
    aid = _draft(int(n["run_id"]), int(n["id"]), dict(
        kind="supplier_answer", ref=f"{n['ref']}/answer", recipient_role=n.get("recipient_role") or "store_team",
        to_addr=to_addr, to_name=to_name, subject=f"Re: {n['subject']}", table_html="", table_text="",
        facts={"po_id": link.get("ref"), "store": who, "notice_reply": True, "check_only": True, "summary": summary,
               "question": body[:300], "notice": noun, "role": role},
        opening=(f"Dear {to_name},\n\nThank you for your reply about the {noun}.\n\n"
                 "[ANSWER: read what they wrote and write the reply here, or choose No reply needed]"),
        closing="Kind regards,\nReplenishment team"), False)
    _thread(aid, n)
    store.update_message(aid, comment=f"From {who}, answering our {noun} (not the supplier): nothing changes on its "
                                      "own." + (by_mail or " Decide whether the order or a transfer should change, "
                                                    "then answer."))
    rid = store.add_reply(source=source, from_addr=reply.get("from_addr"), subject=reply.get("subject"),
                          body=reply.get("body"), email_message_id=reply.get("email_message_id"),
                          matched_message=int(link["id"]), intent="store_reply", summary=summary, method=method,
                          actions=json.dumps([aid]), changes="[]")
    _keep_reply(reply, source, rid, int(link["id"]), atts, read, sender="store")
    store.log(user, "reply to a notice", message_id=int(n["id"]), run_id=int(n["run_id"]),
              detail=f"reply {rid} from {who}; answer draft {aid}")
    return {"reply_id": rid, "po": link.get("ref"), "intent": "store_reply", "summary": summary, "actions": [aid]}


def _keep_reply(reply: dict, source: str, rid: int, po_id: int | None, atts: list, read: list, sender: str = "supplier"):
    """File the sender's original: the raw email (or the pasted text) and each attachment as received."""
    if reply.get("raw"):
        files.save(reply["raw"], f"{sender}_email.eml", "message/rfc822", "in", "email", po_message_id=po_id,
                   reply_id=rid, read_note="original email with headers")
    else:
        how = {"pasted": "added by hand", "simulated": "simulated for the demo"}.get(source, source)
        text = f"From: {reply.get('from_addr', '')}\nSubject: {reply.get('subject', '')}\nAdded: {store.now()} ({how})\n\n{reply.get('body', '')}"
        files.save(text.encode("utf-8"), "supplier_message.txt", "text/plain", "in", "email", po_message_id=po_id,
                   reply_id=rid, read_note=f"message text, {how}")
    for (n, t, d), (_, note) in zip(atts, read):
        files.save(d, n, t, "in", "attachment", po_message_id=po_id, reply_id=rid, read_note=note)


def _thread(mid: int, po: dict):
    """A follow-up to a supplier threads under the order it is about."""
    if po.get("email_message_id"):
        store.update_message(int(mid), facts=json.dumps({**_facts(store.message(int(mid))),
                                                         "replaces_message_id": po["email_message_id"]}, default=str))


def _cover_shortfall(run_id, parent_id, po_ref, supplier, lines, short, contacts, use_llm) -> tuple[list[int], list[str]]:
    """When a supplier ships less, look for a store with a route to each store left short and spare stock of the item,
    and draft a transfer for approval. short: {(item, store): units short}. Returns the transfers and, for gaps left
    open, why."""
    if not short:
        return [], []
    params = json.loads(store.runs().set_index("id").loc[run_id, "params"])
    keep = float(params.get("transfer_keep_days", 10))   # a store gives only what it holds above this many days
    pos = store.run_table(run_id, "positions")
    planned = store.run_table(run_id, "transfers")
    routes = _routes(store.run_table(run_id, "input_transport"))
    stores_ = set(pos.store_id.astype(str))
    store_routes = {k: v for k, v in routes.items() if k[0] in stores_}
    out, why = [], []
    if not store_routes:
        return [], ["no store-to-store transport costs in the file"]
    tm = store.messages(run_id=run_id)
    if len(planned):                              # a planned transfer someone rejected leaves the stock where it is
        pt = tm[(tm.kind == "transfer") & (tm.drafted_by == "agent")] if len(tm) else tm
        live = {str(_facts(x).get("from_store")) for x in pt.to_dict("records")
                if x["status"] not in ("rejected", "superseded", "send_failed")}
        planned = planned[planned.from_store.astype(str).isin(live)]
    mine = tm[tm.ref.str.startswith(f"{po_ref}/cover/").fillna(False)] if len(tm) else tm
    for old in mine[mine.status.isin(["draft", "returned"])].id.astype(int) if len(mine) else []:
        store.update_message(int(old), status="superseded", comment="replaced by a newer reading of the supplier's reply")
    taken, given = {}, {}                         # (item, store) -> units already asked of / sent to that store
    for x in mine[mine.status.isin(["sent", "pending_manager", "approved_waiting"])].to_dict("records") if len(mine) else []:
        fx_ = _facts(x)
        k = (fx_.get("item"), fx_.get("from_store"))
        taken[k] = taken.get(k, 0) + float(fx_.get("units", 0))
        g_ = (fx_.get("item"), (fx_.get("to_stores") or [None])[0])
        given[g_] = given.get(g_, 0) + float(fx_.get("units", 0))
    short = {k: v - given.get(k, 0) for k, v in short.items()}
    order = lines.set_index(["item_id", "store_id"]).stockout_date.to_dict() if "stockout_date" in lines else {}
    for (item, dest), gap in sorted(short.items(), key=lambda kv: str(order.get(kv[0]) or "9999")):
        if gap < 2:
            continue
        p = pos[(pos.item_id == item) & (pos.store_id != dest)].copy()
        if p.empty:
            why.append(f"{item} at {dest}: no other store stocks it")
            continue
        out_plan = planned[planned.item_id == item].groupby("from_store").units.sum() if len(planned) else pd.Series(dtype=float)
        p["spare"] = (p.on_hand - p.avg_daily_forecast * keep - p.store_id.map(out_plan).fillna(0)
                      - [taken.get((item, x), 0) for x in p.store_id]).clip(lower=0).astype(int)
        p["route"] = [store_routes.get((str(x), str(dest))) for x in p.store_id]
        need_ = lines[(lines.item_id == item) & (lines.store_id == dest)]
        buy_u = float(need_.iloc[0].buy_unit_cost) if len(need_) and "buy_unit_cost" in need_ else float("inf")
        dear = p[p.route.notna() & (p.spare >= 2) & (p.route >= buy_u)]
        reach = p[p.route.notna() & (p.spare >= 2) & (p.route < buy_u)]
        if reach.empty and len(dear):
            why.append(f"{item} at {dest}: {dear.iloc[0].store_id} has spare, but moving it costs more than buying")
            continue
        if reach.empty:
            far = p[p.route.isna() & (p.spare >= 2)].sort_values("spare", ascending=False)
            why.append(f"{item} at {dest}: no store with a route to {dest} has spare stock"
                       + (f" ({far.iloc[0].store_id} has {int(far.iloc[0].spare)}, with no route)" if len(far) else ""))
            continue
        src = reach.sort_values(["spare", "route"], ascending=[False, True]).iloc[0]
        qty = int(min(gap, src.spare))
        taken[(item, src.store_id)] = taken.get((item, src.store_id), 0) + qty
        need = lines[(lines.item_id == item) & (lines.store_id == dest)]
        buy = float(need.iloc[0].buy_unit_cost) if len(need) and "buy_unit_cost" in need else float("nan")
        addr, name = emails.find_contact(contacts, "store_team", src.store_id)
        h, t = emails.table(pd.DataFrame({"Item": [item], "Send to": [dest], "Units": [qty]}))
        f = {"from_store": src.store_id, "to_stores": [dest], "units": qty, "value": round(qty * float(src.route), 2),
             "lines": 1, "item": item,
             "cc": [x for x in [emails.find_contact(contacts, "store_team", dest)[0]] if x and x != addr],
             "transport_cost": round(qty * float(src.route), 2),
             **({"buy_cost": round(qty * buy, 2)} if buy == buy else {}),
             "po_id": po_ref, "supplier": supplier, "short": int(gap),
             "reason": f"{supplier} can't ship {int(gap)} of the units of {item} ordered for {dest}"}
        d = dict(kind="transfer", ref=f"{po_ref}/cover/{item}/{dest}", recipient_role="store_team", to_addr=addr,
                 to_name=name, facts=f, table_html=h, table_text=t,
                 subject=f"{src.store_id}: please send {qty} units of {item} to {dest}",
                 opening=(f"Hi {name},\n\n{f['reason']} on {po_ref}. {src.store_id} has more than "
                          f"{keep:g} days of stock of it, so please send {qty} units to {dest}."),
                 closing="Thanks,\nReplenishment team")
        if use_llm:
            d = emails.polish(d)
        out.append(store.add_message(run_id=run_id, kind="transfer", ref=d["ref"], recipient_role="store_team",
                                     to_addr=addr, to_name=name, subject=d["subject"], opening=d["opening"],
                                     table_html=h, table_text=t, closing=d["closing"],
                                     facts=json.dumps(f, default=str), needs_manager=1, status="draft",
                                     drafted_by="agent (reply)", llm_used=int(d.get("llm_used", 0)),
                                     check_note=d.get("check_note", "template"), parent_message=parent_id))
    return out, why


_SKIPPED: set[str] = set()     # mail already looked at and left alone (Google notices, newsletters)
FAR_DAYS = 60                  # a new delivery date further than this after the order's date is checked by a person
REMIND_HOURS = float(os.getenv("REMIND_HOURS", "24"))   # a supplier silent this long after the order gets one reminder


def remind_silent_suppliers(hours: float | None = None) -> list[int]:
    """Every purchase order that went out more than `hours` ago with no reply from the supplier gets ONE reminder
    draft, threaded under the order; it waits for the operator like any email. It also asks them to look in their
    spam folder: in the first real test the order (a new sender, with an Excel attachment) landed there."""
    hours = REMIND_HOURS if hours is None else float(hours)
    msgs = store.messages()
    if not len(msgs) or "sent_at" not in msgs:
        return []
    pos = msgs[(msgs.kind == "supplier_po") & (msgs.status == "sent") & msgs.sent_at.notna()]
    reps = store.replies()
    answered, received = set(), set()
    if len(reps):                                   # a store answering its notice is not the supplier answering
        sup = reps[reps.matched_message.notna() & ~reps.intent.isin(["store_reply", "unmatched"])]
        # "Thanks, we received your order, we'll confirm tomorrow" (read as other, nothing to do) is not an answer:
        # if they never confirm, the reminder still comes
        ack = (sup.intent == "other") & sup.actions.fillna("[]").isin(["[]", ""])
        answered = set(sup[~ack].matched_message.astype(int))
        received = set(sup[ack].matched_message.astype(int))
    have = set(msgs[msgs.kind == "supplier_reminder"].ref.astype(str))
    cutoff = pd.Timestamp(store.now()) - pd.Timedelta(hours=hours)
    made = []
    for po in pos.to_dict("records"):
        if int(po["id"]) in answered or f"{po['ref']}/reminder" in have:
            continue
        got_it = int(po["id"]) in received
        if str(po.get("supplier_status") or "").strip().lower() not in ("", "nan", "none", "awaiting reply") \
                and not (got_it and str(po.get("supplier_status")).strip().lower() == "replied"):
            continue                                # the supplier answered in a way recorded on the order
        sent = pd.to_datetime(po["sent_at"], errors="coerce")
        if pd.isna(sent) or sent > cutoff:
            continue
        f0 = _facts(po)
        sent_day = str(po["sent_at"])[:10]
        f = {"po_id": po["ref"], "supplier": f0.get("supplier") or po.get("to_name"), "total": f0.get("total", 0),
             "sent_on": sent_day, "hours": round(hours)}
        if str(po.get("supplier_note") or "").startswith("Automatic reply"):
            f["auto_note"] = str(po["supplier_note"])
        if got_it:
            f["received"] = True
        aid = _draft(int(po["run_id"]), int(po["id"]), dict(
            kind="supplier_reminder", ref=f"{po['ref']}/reminder", recipient_role="supplier", to_addr=po["to_addr"],
            to_name=po["to_name"], facts=f, table_html="", table_text="", subject=f"Re: {po['subject']}",
            opening=(f"Dear {po['to_name']},\n\nThank you for letting us know you received purchase order {po['ref']}. "
                     "Could you please confirm the quantities and the delivery date by replying to this email?"
                     if got_it else
                     f"Dear {po['to_name']},\n\nWe sent you purchase order {po['ref']} on {sent_day} and have not "
                     "heard back yet. Could you please confirm the quantities and the delivery date by replying to "
                     "this email?\n\nIf our order did not reach you, please look in your spam or junk folder: it came "
                     "from this address, with the order attached as an Excel file."),
            closing="Kind regards,\nReplenishment team"), False)
        _thread(aid, po)
        trace.log(int(po["run_id"]), "reply", "remind_supplier",
                  f"{po['ref']}: no reply {round(hours)} h after it went out; drafted a reminder (needs the operator)")
        store.log(AGENT, "drafted a reminder", message_id=aid, run_id=int(po["run_id"]), detail=po["ref"])
        made.append(aid)
    return made
# without the headers: subjects mail systems give automatic replies, and words a person wouldn't write. "Vacation" or
# "out of office" in a reply's text is not enough: "closed for vacation until 04-12, delivery moves to 2016-04-12" is
# a real answer and was being dropped.
AUTO_SUBJECT = re.compile(r"^\s*(automatic reply|auto(?:matic)?[- ]?(?:reply|response)|out of (?:the )?office|"
                          r"autoreply|自动回复)\b", re.I)
AUTO_BODY = re.compile(r"automatic reply|auto-?reply|autoreply|this is an automated|自动回复", re.I)


def note_auto_reply(r: dict, pos) -> int | None:
    """An automatic reply to an order we sent ("I'm away until Monday") is not an answer: nothing changes and the
    reminder still comes. It is noted on the order so the planner sees why the supplier is quiet."""
    po = inbox.match(r, pos, headers_only=True) if len(pos) else None
    if po is None or str(po.get("supplier_status") or "").strip().lower() not in ("", "nan", "none", "awaiting reply"):
        return None                               # the supplier has really answered: keep their answer
    note = f"Automatic reply on {str(store.now())[:10]}: \u201c{inbox.short(r.get('body') or r.get('subject') or '', 140)}\u201d"
    store.update_message(int(po["id"]), supplier_note=note)
    trace.log(int(po["run_id"]), "reply", "auto_reply", f"{po['ref']}: an automatic reply, kept as a note; the order "
                                                        "still counts as unanswered")
    return int(po["id"])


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
    # mail written before the first email we still hold went out can't answer us (after a demo reset the inbox still
    # holds the last test's replies): with nothing sent, nothing in the inbox is a reply
    first = pd.to_datetime(sent.sent_at, errors="coerce").min() if len(sent) else pd.NaT
    mine = store.our_message_ids()
    out = []
    for r in inbox.fetch_imap(store.known_reply_ids() | _SKIPPED):
        if r.get("date") and (pd.isna(first) or pd.Timestamp(r["date"]) < first - pd.Timedelta(minutes=5)):
            if r.get("email_message_id"):
                _SKIPPED.add(r["email_message_id"])
            continue
        # a reply to an email this copy never sent: another copy of the app (the website and the demo laptop share
        # one mailbox) sent it and handles the answer. Same-day order numbers match across copies, so the PO-number
        # fallback in inbox.match must not get the chance to claim it.
        cited = set(re.findall(r"<[^>]+>", r.get("in_reply_to") or ""))
        if cited and not cited & mine:
            if r.get("email_message_id"):
                _SKIPPED.add(r["email_message_id"])
            continue
        frm = (r.get("from_addr") or "").strip().lower()
        bounce = frm.split("@")[0] in ("mailer-daemon", "postmaster") or frm == mailer.config()["user"].lower()
        auto_reply = bool(r.get("auto") or AUTO_SUBJECT.search(r.get("subject") or "")
                          or AUTO_BODY.search((r.get("body") or "")[:200]))
        hit = inbox.match(r, pos) if len(pos) else None
        if hit is not None and r.get("date") and str(hit.get("sent_at") or "") not in ("", "nan", "None") \
                and pd.Timestamp(r["date"]) < pd.Timestamp(str(hit["sent_at"])) - pd.Timedelta(minutes=5):
            # written before this order went out: an answer to an older email with the same order number (before a
            # demo reset, a restored backup or an earlier run of the same day), not to this order
            if r.get("email_message_id"):
                _SKIPPED.add(r["email_message_id"])
            continue
        if bounce or auto_reply or (hit is None and frm not in ours):
            if r.get("email_message_id"):
                _SKIPPED.add(r["email_message_id"])
            if auto_reply and not bounce:
                note_auto_reply(r, pos)
            continue
        out.append(process_reply(user, r, "imap"))
    return out


def draft_transfer(user, run_id: int, item_id: str, from_store: str, to_store: str, units: int, reason: str = "",
                   use_llm: bool = True) -> int:
    """A transfer a person asked for (through the chat agent). It is a draft that needs the usual approvals."""
    require(user, "review")
    latest = store.runs()
    if len(latest) and int(latest.id.max()) != int(run_id):
        raise NotAllowed("that plan has been replaced by a newer one: ask again about the latest plan")
    item_id, from_store, to_store = str(item_id).upper(), str(from_store).upper(), str(to_store).upper()
    pos = store.run_table(run_id, "positions")
    src = pos[(pos.item_id == item_id) & (pos.store_id == from_store)]
    if src.empty:
        raise NotAllowed(f"{item_id} is not stocked at {from_store}")
    if from_store == to_store or to_store not in set(pos.store_id.astype(str)):
        raise NotAllowed(f"{to_store} is not another store in this plan")
    if int(units) != units or units < 1:
        raise NotAllowed("the number of units must be a whole number above zero")
    units = int(units)
    moving = store.messages(run_id=run_id)
    moving = moving[(moving.kind == "transfer") & moving.status.isin(["draft", "returned", "pending_manager",
                                                                      "approved_waiting", "sent"])] if len(moving) else moving
    out_now = sum(int(_facts(x).get("units", 0)) for x in moving.to_dict("records")
                  if _facts(x).get("from_store") == from_store and _facts(x).get("item") == item_id)
    planned = store.run_table(run_id, "transfers")
    if len(planned):
        out_now += int(planned[(planned.item_id == item_id) & (planned.from_store == from_store)].units.sum())
    r0 = src.iloc[0]
    spare = int(max(0, float(r0.on_hand) - float(r0.avg_daily_forecast) * brief.keep_days(run_id)) - out_now)
    if units > spare:
        raise NotAllowed(f"{from_store} can spare at most {max(spare, 0)} units of {item_id} after what is already moving")
    routes = _routes(store.run_table(run_id, "input_transport"))
    route = routes.get((from_store, to_store))
    if route is None:
        raise NotAllowed(f"there is no transport cost from {from_store} to {to_store} in the file")
    if len(moving) and (moving.ref == f"TR-{run_id}-{item_id}-{from_store}-{to_store}").any():
        raise NotAllowed("the same transfer is already drafted: open it in Inbox")
    buy = float(r0.get("buy_unit_cost", r0.unit_cost) or r0.unit_cost)
    contacts = store.run_table(run_id, "input_contacts")
    addr, name = emails.find_contact(contacts, "store_team", from_store)
    value = round(units * float(route), 2)                 # what moving them costs, as for planned transfers
    h, t = emails.table(pd.DataFrame({"Item": [item_id], "Send to": [to_store], "Units": [units]}))
    f = {"from_store": from_store, "to_stores": [to_store], "units": units, "value": value, "lines": 1,
         "item": item_id, "transport_cost": value, "buy_cost": round(units * buy, 2),
         "cc": [x for x in [emails.find_contact(contacts, "store_team", to_store)[0]] if x and x != addr],
         "reason": reason or f"requested by {user['display_name'].split(' (')[0]}"}
    d = dict(kind="transfer", ref=f"TR-{run_id}-{item_id}-{from_store}-{to_store}", recipient_role="store_team",
             to_addr=addr, to_name=name, facts=f, table_html=h, table_text=t,
             subject=f"{from_store}: please send {units} units of {item_id} to {to_store}",
             opening=f"Hi {name},\n\nPlease send {units} units of {item_id} to {to_store}.",   # the reason stays inside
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
