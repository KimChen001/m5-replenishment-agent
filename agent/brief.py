"""The agent's briefing for the home page: what it did on its own, what needs a person, what it noticed.

Every sentence is built by code from the plan and the message records, so the numbers are the plan's numbers.
"""
import json
import re
from functools import lru_cache

import pandas as pd

from . import store
from .schema import has_stock_rules, rule_days


def money(x) -> str:
    return f"${float(x):,.0f}"


def _f(m) -> dict:
    try:
        return json.loads(m["facts"] or "{}")
    except (TypeError, ValueError):
        return {}


def summary(run_id: int) -> dict:
    pos = store.run_table(run_id, "positions")
    pos_ = store.run_table(run_id, "purchase_orders")
    tr = store.run_table(run_id, "transfers")
    m = store.messages(run_id=run_id)
    crit = pos[pos.status == "CRITICAL"].sort_values("lost_sales_risk", ascending=False)
    after = crit.risk_after_transfers if "risk_after_transfers" in crit else crit.lost_sales_risk
    covered = int(((crit.transfer_in > 0) & (after < 1)).sum()) if "transfer_in" in crit else 0
    return {"positions": len(pos), "critical": len(crit), "risk": float(crit.lost_sales_risk.sum()),
            "risk_after": float(after.sum()), "covered": covered,
            "top": crit.iloc[0].to_dict() if len(crit) else None, "pos": len(pos_),
            "po_total": float(pos_.total.sum()) if len(pos_) else 0.0, "transfers": int(tr.from_store.nunique()) if len(tr) else 0,
            "auto": int(((m.submitted_by == "agent") & (m.status == "sent")).sum()) if len(m) else 0,
            "auto_waiting": int(((m.submitted_by == "agent") & (m.status == "approved_waiting")).sum()) if len(m) else 0}


RULE = {"supplier_po": "orders under the limit", "store_arrival": "store notices", "store_update": "store notices",
        "escalation": "notes to the manager", "supplier_issue": "notes to the manager"}


def did(run_id: int) -> list[dict]:
    """What went out without a person, as table rows: what, to whom, amount, the rule that allowed it."""
    m = store.messages(run_id=run_id)
    a = m[m.submitted_by == "agent"] if len(m) else m
    s = store.settings()
    lim = min(float(s.get("auto_po_limit") or 0), float(s["approval_threshold"]))
    rule = {**RULE, "supplier_po": f"orders under {money(lim)}"}
    out = []
    for r in a[a.kind == "supplier_po"].itertuples():
        f = _f(r._asdict())
        out.append({"icon": "truck", "what": f"Purchase order · {f.get('units')} units", "to": f.get("supplier"),
                    "amount": money(f.get("total", 0)), "rule": rule["supplier_po"],
                    "status": "sent" if r.status == "sent" else r.status})
    sa = a[a.kind == "store_arrival"]
    if len(sa):
        stores = sorted({_f(x).get("store") for x in sa.to_dict("records")})
        n_sent, n_wait = int((sa.status == "sent").sum()), int((sa.status == "approved_waiting").sum())
        out.append({"icon": "store-pin", "what": f"Delivery notices · {n_sent} sent"
                    + (f", {n_wait} go out when their order is approved" if n_wait else ""),
                    "to": ", ".join(stores), "amount": "", "rule": rule["store_arrival"],
                    "status": "sent" if n_sent else "approved_waiting"})
    su = a[a.kind == "store_update"]
    if len(su):
        fs = [_f(x) for x in su.to_dict("records")]
        f = fs[0]
        moved = [x for x in fs if x.get("new_date") and str(x.get("new_date")) != str(x.get("old_date"))]
        n_sent, n_wait = int((su.status == "sent").sum()), int((su.status == "approved_waiting").sum())
        what = ("Cancellation notices" if su.ref.fillna("").str.endswith("/cancel").all() else
                f"Delivery date change · {f.get('po_id')} now {moved[0].get('new_date')}" if moved else
                f"Delivery change · {f.get('po_id')}: fewer units")
        out.append({"icon": "clock-and-home", "what": f"{what} · {n_sent} sent"
                    + (f", {n_wait} go out when their order is sent" if n_wait else ""),
                    "to": ", ".join(sorted({str(x.get("store")) for x in fs})), "amount": "",
                    "rule": rule["store_update"], "status": "sent" if n_sent else "approved_waiting"})
    for r in a[a.kind == "supplier_issue"].itertuples():
        f = _f(r._asdict())
        out.append({"icon": "bell", "what": f"Supplier problem · {f.get('supplier')} changed {f.get('po_id')}",
                    "to": "Line manager", "amount": "", "rule": rule["supplier_issue"], "status": "sent"})
    if len(a[a.kind == "escalation"]):
        out.append({"icon": "mail", "what": "Run summary", "to": "Line manager", "amount": "",
                    "rule": rule["escalation"], "status": "sent"})
    return out


def needs_mgr(r: dict, s: dict) -> bool:
    """The line manager signs off: as planned, or because the order is over today's approval limit."""
    if r.get("needs_manager") and int(r["needs_manager"]):
        return True
    if r.get("kind") == "supplier_po":
        f = _f(r)
        value = max(float(f.get("total", 0) or 0), float(f.get("merchandise", 0) or 0))
        return value > float(s.get("approval_threshold", 1000))
    return False


def _num(x, nd):
    """A finite number rounded for display, or None."""
    try:
        v = float(x)
    except (TypeError, ValueError):
        return None
    return round(v, nd) if pd.notna(v) and abs(v) != float("inf") else None


@lru_cache(maxsize=256)
def _params_json(run_id: int) -> str:
    runs = store.runs()
    row = runs[runs.id == run_id]
    return row.params.iloc[0] if len(row) and isinstance(row.params.iloc[0], str) else "{}"


def run_params(run_id: int) -> dict:
    """The settings a plan was made with (a run's rules do not change after it ran)."""
    return json.loads(_params_json(int(run_id)))


def keep_days(run_id: int) -> float:
    """A store gives another store only the stock above this many days (the team's fixed line)."""
    return float(run_params(run_id).get("transfer_keep_days", 10))


def run_days(run_id: int) -> tuple[float, float]:
    """(safety_days, overstock_days) a plan was made with; plans saved in weeks convert (a week is 7 days)."""
    return rule_days(run_params(run_id))


def _over_days(f: dict, run_id: int) -> float:
    """The overstock line an overstock email was written with: days, or weeks x 7 in emails written before."""
    if f.get("days") is not None:
        return float(f["days"])
    if f.get("weeks") is not None:
        return float(f["weeks"]) * 7
    return run_days(run_id)[1]


def cols_days(df: pd.DataFrame) -> pd.DataFrame:
    """Plans saved before the days unit have weeks_of_supply / weeks_at_delivery: the same numbers in days."""
    if "days_of_cover" not in df and "weeks_of_supply" in df:
        df = df.assign(days_of_cover=df.weeks_of_supply * 7)
    if "days_at_delivery" not in df and "weeks_at_delivery" in df:
        df = df.assign(days_at_delivery=df.weeks_at_delivery * 7)
    return df


def plan_po(po: pd.DataFrame, ref) -> pd.Series:
    """Rows of the plan's purchase_orders for an order reference, also when it was renumbered (…-2)."""
    ref = str(ref or "")
    hit = po.po_id == ref
    return hit if hit.any() else pd.Series([ref.startswith(f"{x}-") for x in po.po_id], index=po.index, dtype=bool)


def _po_reason(run_id, f) -> str:
    po = store.run_table(run_id, "purchase_orders")
    lines = store.run_table(run_id, "order_lines")
    sid = po.loc[plan_po(po, f.get("po_id")), "supplier_id"]
    g = lines[lines.supplier_id == sid.iloc[0]] if len(sid) else lines.iloc[0:0]
    g = g.sort_values("lost_sales_risk", ascending=False)
    if len(g) and g.iloc[0].lost_sales_risk > 0:
        t = g.iloc[0]
        why = f"{t.item_id} at {t.store_id} runs out on {str(t.stockout_date)[:10]}: {money(t.lost_sales_risk)} of sales at risk."
    elif not has_stock_rules(run_params(run_id)):     # plans made before the safety-stock rules
        why = f"Keeps {len(g)} item-store position{'s' if len(g) != 1 else ''} above safety stock."
    else:
        why = (f"Brings {len(g)} item-store position{'s' if len(g) != 1 else ''} back to {run_days(run_id)[0]:g} days of "
               "stock at delivery.")
    bad = g[g.models_disagree.fillna(False).astype(bool)] if "models_disagree" in g else g.iloc[0:0]
    if not len(bad):
        return why
    # name the lines, so a person in a hurry knows where to look (the plan's daily forecast vs the others')
    named = [f"{r.item_id} at {r.store_id}"
             + (f" ({float(r.avg_daily_forecast):.1f} vs {float(r.ref_weekly) / 7:.1f} a day)"
                if "ref_weekly" in bad and pd.notna(r.avg_daily_forecast) and pd.notna(r.ref_weekly) else "")
             for r in bad.head(3).itertuples()]
    more = f" and {len(bad) - 3} more" if len(bad) > 3 else ""
    return (f"Forecasts disagree on {len(bad)} of {len(g)} lines: {'; '.join(named)}{more}. Check those quantities. "
            + why)


TITLES = {"store_arrival": "Delivery notice to {store}", "store_update": "Delivery change for {store}",
          "escalation": "Run summary for the line manager", "supplier_issue": "Supplier change on {po_id}"}


def describe(r: dict, s: dict | None = None) -> dict:
    """One message as a card: title, amount, one-line reason, icon and urgency rank."""
    s = s or store.settings()
    f, k = _f(r), r["kind"]
    c = {"id": int(r["id"]), "run_id": int(r["run_id"]), "kind": k, "status": r["status"],
         "needs_manager": bool(r["needs_manager"]), "value": "", "rank": 0.0, "icon": "mail",
         "title": TITLES.get(k, "").format(**{x: f.get(x, "") for x in ("store", "po_id")}) or r["subject"],
         "why": "", "auto_reason": r.get("auto_reason") if isinstance(r.get("auto_reason"), str) else None,
         "updated_at": r.get("updated_at"), "to": r.get("to_name"), "has_address": bool(r.get("to_addr")) and pd.notna(r.get("to_addr"))}
    if k == "supplier_po":
        c.update(icon="truck", title=f"Order {f.get('units')} units from {f.get('supplier')}",
                 value=money(f.get("total", 0)), rank=float(f.get("total", 0)), why=_po_reason(int(r["run_id"]), f)
                 + ((f" Over the {money(s['approval_threshold'])} limit, so the line manager signs off."
                     if float(f.get("total", 0)) > float(s["approval_threshold"]) else
                     " The line manager signs off (it was over the limit in force when it was planned).")
                    if needs_mgr(r, s) else ""))
    elif k == "transfer":
        dest = ", ".join(f.get("to_stores", []))
        c.update(icon="transfer", title=f"Move {f.get('units')} units from {f.get('from_store')} to {dest}",
                 value=money(f["transport_cost"]) if f.get("buy_cost") else money(f.get("value", 0)),
                 rank=float(f.get("value", 0)) + 1,
                 why=(f"{f['reason']}; {f.get('from_store')} has spare stock." if f.get("reason") else
                      f"{f.get('from_store')} has more than {keep_days(int(r['run_id'])):g} days of stock of these items. "
                      + (f"Moving them costs {money(f['transport_cost'])} in transport; buying the same units would "
                         f"cost {money(f['buy_cost'])}." if f.get("buy_cost") else "So no new order is needed.")))
    elif k == "overstock_plan":
        c.update(icon="package", title=f"Ask merchandising to clear {f.get('rows')} overstocked positions",
                 value=money(f.get("excess_value", 0)), rank=float(f.get("excess_value", 0)) / 10,
                 why=f"Positions above {_over_days(f, int(r['run_id'])):g} days of stock tie up this much at cost.")
    elif k == "supplier_answer" and f.get("notice_reply"):
        c.update(icon="chat", title=f"{f.get('store')} replied to the {f.get('notice') or 'delivery notice'}", rank=1e9,
                 why=f"{f.get('summary', '')}"
                     + (" An approval by email doesn't send anything: the manager approves in the app."
                        if f.get("role") == "manager" else "")
                     + " Nothing changes on its own: decide, then answer or choose No reply needed.")
    elif k == "supplier_answer" and f.get("check_only"):
        c.update(icon="chat", title=f"Check {f.get('supplier')}'s reply", rank=1e9,
                 why=f"They wrote: “{' '.join(str(f.get('question', '')).split())[:160]}” I couldn't read it reliably. "
                     "Reply if it needs an answer, or choose No reply needed.")
    elif k == "supplier_answer" and f.get("ask_date"):
        c.update(icon="chat", title=f"Ask {f.get('supplier')} " + ("which lines arrive when" if f.get("split") else
                                                                   "for the new delivery date"), rank=1e9,
                 why=(f"They split {f.get('po_id')} without saying which lines come when" if f.get("split") else
                      f"They say {f.get('po_id')} will be late but gave no date") + ", so no store is told yet. "
                     "This draft asks them for it.")
    elif k == "supplier_answer":
        c.update(icon="chat", title=f"{f.get('supplier')} asked a question", rank=1e9,
                 why=f"“{f.get('question', '')[:160]}” I don't answer for the company: write the answer and I'll send it.")
    elif k in ("store_arrival", "store_update"):
        moved = f.get("new_date") and str(f.get("new_date")) != str(f.get("old_date"))
        rows_ = f.get("lines") if isinstance(f.get("lines"), list) else []     # a delivery notice keeps a count here
        later = sorted({str(x["later_date"]) for x in rows_ if isinstance(x, dict) and x.get("later_date")})
        c.update(icon="store", why=f"{f.get('units', '')} units from {f.get('supplier', '')}"
                                   + (f", now on {f.get('new_date')}" if moved else
                                      f", arriving {f.get('arrival') or f.get('new_date') or ''}")
                                   + (f", the rest on {', '.join(later)}" if later else ""))
    elif k == "supplier_issue":
        c.update(icon="alert", why=str(f.get("summary", "")))
    elif k == "supplier_reminder":
        c.update(icon="mail", title=f"Remind {f.get('supplier')} about {f.get('po_id')}",
                 why=(f"They said they received the order but haven't confirmed quantities or the date "
                      f"({money(f.get('total', 0))})." if f.get("received") else
                      f"No reply since the order went out on {f.get('sent_on')} ({money(f.get('total', 0))}). "
                      + (f"Their mailbox answered automatically: {str(f['auto_note']).split(': ', 1)[-1]}"
                        if f.get("auto_note") else "The reminder also asks them to check their spam folder.")))
    elif k == "doc_request":
        c.update(icon="mail", title=f"Ask {f.get('supplier')} for the confirmation document",
                 why=f"They confirmed {f.get('po_id')} ({money(f.get('total', 0))}) without a file.")
    elif k == "escalation":
        c.update(icon="mail", why=f"{f.get('critical', 0)} stock-outs before delivery, {f.get('pos', 0)} orders "
                                  f"({money(f.get('po_total', 0))})")
    ref = str(r.get("ref") or "")
    if k == "cancel_order":
        c.update(icon="alert", title=f"Cancel {f.get('cancels') or ref.rsplit('/', 1)[0]}", why=str(r.get("subject") or ""))
    elif k in ("store_arrival", "store_update") and ref.endswith("/cancel"):
        m_ = re.search(r"nothing to receive on (\S+)", str(r.get("subject") or ""))
        po_ = f.get("cancels") or (m_.group(1) if m_ else f.get("po_id"))
        c.update(icon="store", title=f"Cancellation to {f.get('store', '')}", why=f"Nothing coming on {po_}.")
    if r["status"] == "draft" and str(r.get("comment") or "").startswith(HOLD_PREFIXES):
        c["why"] = str(r["comment"])                  # why the agent held it back, in its own words
    if r["status"] == "returned":
        c["why"] = f"Returned by the line manager: {r.get('comment') or ''}" + (
            " Quantities come from the plan and can't be changed here: send it as it is, or reject it with a note."
            if k in ("supplier_po", "transfer", "overstock_plan") else "")
        c["rank"] += 1e8
    if f.get("replaces") and r["status"] in ("draft", "returned", "pending_manager", "approved_waiting") \
            and not c["why"].startswith("Changes "):
        c["why"] = f"{_replaces_line(r, f)} {c['why']}".strip()
    return c


def _replaces_line(r: dict, f: dict) -> str:
    """'Replaces PO-X: 1104 → 1122 units (TX_1 dropped (108))' from the facts _renumber keeps."""
    old = f.get("replaced_units")
    if old is None:                                   # older revisions: look the replaced copy up
        s_ = store.messages(status="sent")
        o_ = s_[(s_.kind == r["kind"]) & (s_.ref == f["replaces"])] if len(s_) else s_
        old = _f(o_.iloc[-1].to_dict()).get("units") if len(o_) else None
    units = f" {old} → {f.get('units')} units" if old is not None and f.get("units") is not None else ""
    change = f" ({f['change']})" if f.get("change") else ""
    return f"Replaces {f['replaces']}:{units}{change}." if units or change else f"Replaces {f['replaces']}."


HOLD_PREFIXES = ("Read by keyword rules", "Held:", "Changes ")
NEEDS = {"operator": ["draft", "returned"], "line_manager": ["pending_manager"],
         "admin": ["draft", "returned", "pending_manager"]}


def decide(role: str, run_id: int | None = None) -> list[dict]:
    """Items waiting for this role (in one run, or all runs), most urgent first."""
    m = store.messages(run_id=run_id)
    q = m[m.status.isin(NEEDS[role])] if len(m) else m
    s = store.settings()
    return sorted((describe(r, s) for r in q.to_dict("records")), key=lambda c: -c["rank"])


def explain(mid: int) -> dict:
    """Why the agent drafted this message, step by step from the plan's own numbers."""
    m = store.message(mid)
    f, k, rid = _f(m), m["kind"], int(m["run_id"])
    pos = cols_days(store.run_table(rid, "positions"))
    sd = run_days(rid)[0]
    rules = has_stock_rules(run_params(rid))
    steps = []
    if k == "supplier_po":
        po = store.run_table(rid, "purchase_orders")
        lines = cols_days(store.run_table(rid, "order_lines"))
        sid = po.loc[plan_po(po, f.get("po_id")), "supplier_id"]
        g = lines[lines.supplier_id == sid.iloc[0]] if len(sid) else lines.iloc[0:0]
        total = len(g)
        for t in g.sort_values(["lost_sales_risk", "need_units"], ascending=False).head(SHOW).itertuples():
            g_ = lambda c, d=None: getattr(t, c, d)
            steps.append({"item": t.item_id, "store": t.store_id, "on_hand": int(t.on_hand), "on_order": int(t.on_order),
                          "per_day": round(float(t.avg_daily_forecast), 1),
                          "days_left": round(float(t.days_of_supply), 1) if pd.notna(t.days_of_supply) else None,
                          "days_now": _num(g_("days_of_cover"), 1), "days_at_delivery": _num(g_("days_at_delivery"), 1),
                          "safety_days": sd if rules else None,
                          "lead_time": int(t.lead_time_days), "safety_stock": round(float(t.safety_stock), 1),
                          "gap": _num(g_("need_units"), 0), "eoq": _num(g_("eoq"), 0), "moq": int(t.moq),
                          "others_day": _num(g_("ref_weekly") / 7, 1) if pd.notna(g_("ref_weekly")) else None,
                          "disagree": bool(g_("models_disagree") or False),
                          "basis": g_("order_basis") or "",
                          "transfer_in": int(t.transfer_in), "order": int(t.order_units),
                          "risk": round(float(t.lost_sales_risk), 2), "note": t.moq_note if isinstance(t.moq_note, str) else ""})
    elif k == "transfer":
        dest = f.get("to_stores", [])
        tr = store.run_table(rid, "transfers")
        g = tr[tr.from_store == f.get("from_store")] if len(tr) else tr
        if f.get("item"):
            g = pd.DataFrame([{"item_id": f["item"], "to_store": dest[0], "units": f["units"]}])
        total = len(g)
        for t in g.head(SHOW).itertuples():
            src = pos[(pos.item_id == t.item_id) & (pos.store_id == f.get("from_store"))]
            dst = pos[(pos.item_id == t.item_id) & (pos.store_id == t.to_store)]
            col = lambda d, c: _num(d[c].iloc[0], 1) if len(d) and c in d else None
            first = lambda *v: next((x for x in v if x is not None), None)
            steps.append({"item": t.item_id, "from": f.get("from_store"), "to": t.to_store, "units": int(t.units),
                          "from_days": first(col(src, "days_of_cover"), col(src, "days_of_supply")),
                          "to_days": first(col(dst, "days_at_delivery"), col(dst, "days_of_supply")),
                          "transport_cost": _num(getattr(t, "transport_cost", None), 2),
                          "buy_cost": _num(getattr(t, "buy_cost", None), 2)})
    elif k == "overstock_plan":
        ov = cols_days(store.run_table(rid, "overstock")).sort_values("excess_value", ascending=False)
        total, ov = len(ov), ov.head(SHOW)
        steps = [{"item": t.item_id, "store": t.store_id,
                  "days": _num(getattr(t, "days_of_cover", None), 1) or round(float(t.days_of_supply), 1),
                  "excess": int(t.excess_after_transfers), "value": round(float(t.excess_value), 2)} for t in ov.itertuples()]
    else:
        total = 0
    rule = None
    if rules:                                            # plans made with the safety-stock rules (days, or weeks before)
        rule = {"supplier_po": f"Reorder when stock at delivery is below {sd:g} days of stock. Order the largest "
                               f"of three, rounded up to whole cases: Gap, the units short of {sd:g} days; EOQ, "
                               "the cheapest batch for the order fee and the cost of holding stock; Min, the supplier's "
                               "minimum order.",
                "transfer": f"Stores with more than {keep_days(rid):g} days of stock send the rest to stores below "
                            f"{sd:g} days of stock at delivery, when transport costs less than buying.",
                "overstock_plan": f"Positions above {_over_days(f, rid):g} days of stock after transfers, valued at cost."}.get(k)
    return {"kind": k, "steps": steps, "facts": f, "rule": rule, "more": max(0, total - len(steps))}


SHOW = 12        # rows in the "numbers behind this" table


def noticed(run_id: int) -> list[dict]:
    """Exceptions worth knowing about, with what the agent did about each."""
    out = []
    sm = summary(run_id)
    if sm["critical"]:
        t = sm["top"]
        out.append({"icon": "bell", "text": f"{sm['critical']} item-store positions would run out before an order can "
                                            f"arrive ({money(sm['risk'])} of sales). The biggest is "
                                            f"{t['item_id']} at {t['store_id']} ({money(t['lost_sales_risk'])}).",
                    "done": (f"Tomorrow's transfers cover {sm['covered']}; {money(sm['risk_after'])} stays at risk."
                             if sm["covered"] else "Ordered stock for each; the days before delivery can't be covered.")})
    m = store.messages(run_id=run_id)
    r = store.replies()
    if len(r) and len(m):
        r = r[r.matched_message.isin(m.id) & r.intent.isin(["delay", "quantity_change", "cannot_supply", "question"])]
        for x in r.head(4).to_dict("records"):
            acts = [store.message(i) for i in json.loads(x.get("actions") or "[]")]
            kinds = [a_["kind"] for a_ in acts]
            upd = [a_ for a_ in acts if a_["kind"] == "store_update"]
            told = sum(a_["status"] == "sent" for a_ in upd)
            held = sum(a_["status"] in ("draft", "returned", "pending_manager") for a_ in upd)
            waits = sum(a_["status"] == "approved_waiting" for a_ in upd)
            did_ = []
            if told:
                did_.append(f"told {told} store{'s' if told != 1 else ''}")
            if held:
                did_.append(f"{held} store update{'s' if held != 1 else ''} wait{'' if held != 1 else 's'} for you")
            if waits:
                did_.append(f"{waits} store update{'s' if waits != 1 else ''} go{'' if waits != 1 else 'es'} out with the order")
            if "transfer" in kinds:
                did_.append("drafted a transfer from a store with spare stock")
            if "supplier_issue" in kinds:
                did_.append("wrote to the line manager" if any(a_["kind"] == "supplier_issue" and a_["status"] == "sent"
                                                            for a_ in acts) else "a note to the line manager waits for you")
            if "supplier_answer" in kinds:
                did_.append("drafted a reply for you to finish")
            out.append({"icon": "chat", "text": f"Supplier reply: {x.get('summary')}",
                        "done": ("; ".join(did_)[:1].upper() + "; ".join(did_)[1:] + ".") if did_ else ""})
    ov = m[m.kind == "overstock_plan"] if len(m) else m
    if len(ov):
        f = _f(ov.iloc[0].to_dict())
        out.append({"icon": "package-up", "text": f"{f.get('rows')} positions hold more than {_over_days(f, run_id):g} days "
                                                  f"of stock ({money(f.get('excess_value', 0))} at cost).",
                    "done": "Drafted a plan for merchandising."})
    lines = store.run_table(run_id, "order_lines")
    moq = lines[lines.moq_note.fillna("").astype(str).str.len() > 0] if "moq_note" in lines else lines.iloc[0:0]
    if len(moq):
        out.append({"icon": "box-check", "text": f"{len(moq)} order lines are rounded up to the supplier's minimum "
                                                 "order, which adds stock beyond what the forecast needs.",
                    "done": "Kept the minimum; worth raising with the supplier."})
    return out
