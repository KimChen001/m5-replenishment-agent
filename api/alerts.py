"""Stock alerts, in the team's format (board, 2026-11-30): one sentence for the alarm (which item, which store,
which day it runs out), one sentence for the action (order how much from which supplier on which day and what it
costs, or move how much from which store), and the details behind them on a click (days of stock, the projected
stock day by day, the other stores that could give, the supplier order)."""
import json
from math import ceil, floor

import numpy as np
import pandas as pd

from agent import brief, store
from agent.schema import rule_days
from agent.engine import _simulate
from agent.workflow import base_ref

NEEDS = ("CRITICAL", "REORDER")
STATUS = {"draft": "Waits for approval", "returned": "Sent back for changes", "pending_manager": "Waits for the line manager",
          "approved_waiting": "Approved: goes out with its order", "sending": "Sending", "send_failed": "Sending failed",
          "rejected": "Rejected", "cancelled": "Cancelled"}


# what each forecast is, in one line (the uploaded model comes from Project 1; the baselines are computed here)
XGBOOST = ("the team's Project 1 model: calendar, price, SNAP and event features plus lagged sales "
           "and 7- to 180-day averages, trained on 2011-2015 M5 Walmart sales")
MODEL_ABOUT = {
    "XGBoost": XGBOOST,
    "XGBoost M3": XGBOOST,                 # the same model under its Project 1 name, in runs made before Dec 7, 2026
    "XGBoost M1": "Project 1 XGBoost with calendar and item/store features only",
    "28-day average": "the average daily sale over the last 28 days",
    "Same weekday 4 weeks ago": "the sale on the same weekday 4 weeks earlier",
}


def about(model: str) -> str:
    return MODEL_ABOUT.get(model, "a forecast from the uploaded file")


def day(d) -> str:
    d = pd.Timestamp(d)
    return f"{d:%a} {d:%b} {d.day}"


def _num(x, default=0.0) -> float:
    try:
        x = float(x)
    except (TypeError, ValueError):
        return default
    return default if np.isnan(x) else x


def _run(rid: int):
    runs = store.runs()
    run = runs[runs.id == rid].iloc[0]
    params = json.loads(run.params or "{}")
    keep = _num(params.get("transfer_keep_days"), _num(store.settings().get("transfer_keep_days"), 10.0))
    return run, pd.Timestamp(run.snapshot_date).normalize(), params, keep


def _names(rid: int) -> dict:
    sup = store.run_table(rid, "input_suppliers")
    if not len(sup) or "supplier_name" not in sup:
        return {}
    return dict(zip(sup.supplier_id.astype(str), sup.supplier_name.astype(str)))


def _status(msgs: pd.DataFrame, kind: str, ref: str, card=None) -> dict | None:
    """Where the message carrying this action is now; with card, also what the whole email is (see _email)."""
    if not len(msgs):
        return None
    m = msgs[(msgs.kind == kind) & (msgs.ref.astype(str).map(base_ref) == ref)]
    if not len(m):
        return None
    live = m[m.status != "superseded"]
    r = (live if len(live) else m).sort_values("id").iloc[-1]
    st = str(r.status)
    if st == "sent":
        label = "Sent automatically" if r.get("approved_by") == "agent" else "Sent"
    elif st == "superseded":
        label = "Sent earlier" if str(r.get("comment") or "").startswith("already sent") else "Replaced by a newer plan"
    else:
        label = STATUS.get(st, st)
    out = {"id": int(r.id), "status": st, "label": label}
    if card is not None:
        out.update(card(r))
    return out


def _email(settings: dict):
    """The whole email an action goes out in, as the Home decision bar names it: its title and value (the Inbox card,
    brief.describe), how many lines it carries and whether the line manager signs after the operator. Cached per message."""
    seen: dict[int, dict] = {}

    def card(r) -> dict:
        mid = int(r.id)
        if mid not in seen:
            row = r.to_dict()
            try:
                c = brief.describe(row, settings)
            except Exception:                       # an odd row never breaks the alert list
                c = {}
            try:
                f = json.loads(row.get("facts") or "{}")
            except (TypeError, ValueError):
                f = {}
            seen[mid] = {"kind": str(row.get("kind") or ""), "title": c.get("title") or str(row.get("subject") or ""),
                         "value": c.get("value") or "", "lines": int(_num(f.get("lines") or f.get("rows"), 1)),
                         "needs_manager": bool(row.get("needs_manager"))}
        return seen[mid]

    return card


def _can_give(p: pd.DataFrame, keep: float) -> np.ndarray:
    if "can_give" in p:
        return p.can_give.fillna(0.0).to_numpy(dtype=float)
    avg = p.avg_daily_forecast.fillna(0.0)
    return np.floor(np.where(avg > 0, (p.on_hand - keep * avg).clip(lower=0), p.on_hand))


def _runs_out(r, snap) -> tuple[pd.Timestamp | None, bool]:
    """The day the shelf empties: from the day-by-day projection when it happens within the forecast, otherwise
    an estimate at the average daily forecast (marked as approximate)."""
    so = pd.to_datetime(r.get("stockout_date"), errors="coerce")
    if pd.notna(so):
        return so, True
    avg = _num(r.get("avg_daily_forecast"))
    if avg <= 0:
        return None, False
    return snap + pd.Timedelta(days=int(ceil((_num(r.get("on_hand")) + _num(r.get("on_order"))) / avg))), False


def alerts(rid: int) -> dict:
    run, snap, params, keep = _run(rid)
    pos = store.run_table(rid, "positions")
    tr = store.run_table(rid, "transfers")
    lines = store.run_table(rid, "order_lines")
    pos_ = store.run_table(rid, "purchase_orders")
    msgs = store.messages(run_id=rid)
    card = _email(store.settings())
    names = _names(rid)
    po_of = {str(r.supplier_id): str(r.po_id) for r in pos_.itertuples()} if len(pos_) else {}
    tag = f"{snap:%Y%m%d}"
    safety_days, over_days = rule_days(params)          # plans saved in weeks convert (a week is 7 days)
    counts = {k: int((pos.status == s).sum()) for k, s in
              (("run_out", "CRITICAL"), ("below_safety", "REORDER"), ("healthy", "OK"), ("overstock", "OVERSTOCK"),
               ("no_data", "NO DATA"))} if len(pos) else {}
    out = []
    for r in pos[pos.status.isin([*NEEDS, "OVERSTOCK"])].to_dict("records") if len(pos) else []:
        item, st, status = str(r["item_id"]), str(r["store_id"]), r["status"]
        avg, dos = _num(r.get("avg_daily_forecast")), _num(r.get("days_of_supply"), np.inf)
        when, exact = _runs_out(r, snap)
        below = pd.to_datetime(r.get("below_safety_date"), errors="coerce")
        if status == "OVERSTOCK":
            alarm = f"{item} at {st} has {dos:,.0f} days of stock, above the {over_days:g}-day overstock line."
        elif when is not None:
            alarm = f"{item} at {st} will run out {'on' if exact else 'around'} {day(when)}."
        else:
            alarm = f"{item} at {st} drops below safety stock on {day(below)}." if pd.notna(below) else f"{item} at {st} is below safety stock."
        actions = []
        ins = tr[(tr.item_id.astype(str) == item) & (tr.to_store.astype(str) == st)] if len(tr) else tr
        if len(ins):
            u = int(ins.units.sum())
            src = " and ".join(f"{f} ({int(x)})" for f, x in zip(ins.from_store, ins.units)) if len(ins) > 1 else str(ins.from_store.iloc[0])
            actions.append({"kind": "transfer", "text": f"Move {u:,} units from {src} today, ${float(ins.transport_cost.sum()):,.0f} transport.",
                            "status": _status(msgs, "transfer", f"TR-{tag}-{ins.from_store.iloc[0]}", card)})
        ln = lines[(lines.item_id.astype(str) == item) & (lines.store_id.astype(str) == st)] if len(lines) else lines
        if len(ln):
            l0 = ln.iloc[0]
            sid = str(l0.supplier_id)
            units = int(l0.order_units)
            cost = units * (_num(l0.unit_cost) + _num(l0.get("freight_unit")))
            arrive = snap + pd.Timedelta(days=int(ceil(_num(l0.lead_time_days, 7))))
            actions.append({"kind": "order", "po": po_of.get(sid),
                            "text": f"Order {units:,} units from {names.get(sid, sid)} today, about ${cost:,.0f}; arrives {day(arrive)}.",
                            "status": _status(msgs, "supplier_po", po_of.get(sid, ""), card)})
        if status == "OVERSTOCK":
            outs = tr[(tr.item_id.astype(str) == item) & (tr.from_store.astype(str) == st)] if len(tr) else tr
            if len(outs):
                actions.append({"kind": "transfer", "text": f"Give {int(outs.units.sum()):,} units to {', '.join(sorted(set(outs.to_store.astype(str))))} today.",
                                "status": _status(msgs, "transfer", f"TR-{tag}-{st}", card)})
            left = _num(r.get("excess_after_transfers"))
            if left >= 1:
                actions.append({"kind": "overstock", "text": f"{left:,.0f} spare units go to merchandising in the overstock plan (discount, promotion or other stores).",
                                "status": _status(msgs, "overstock_plan", f"OS-{tag}", card)})
        if not actions and status in NEEDS:
            text = (f"Not ordered: {names.get(str(r.get('supplier_id')), r.get('supplier_id'))} has no route to {st} in the transport sheet."
                    if str(r.get("supplier_serves")) in ("False", "0") else "No new order: stock already on order covers it.")
            actions.append({"kind": "none", "text": text, "status": None})
        out.append({"item": item, "store": st, "status": status, "alarm": alarm, "actions": actions,
                    "dos": None if not np.isfinite(dos) else round(dos, 1),
                    "runs_out": None if when is None else str(when.date()), "exact": exact,
                    "risk": round(_num(r.get("lost_sales_risk")), 2)})
    rank = {"CRITICAL": 0, "REORDER": 1, "OVERSTOCK": 2}
    out.sort(key=lambda a: (rank[a["status"]], a["runs_out"] or "9999", -a["risk"]) if a["status"] != "OVERSTOCK"
             else (2, "", -(a["dos"] or 0)))
    return {"run": rid, "snapshot": str(snap.date()), "keep_days": keep, "safety_days": safety_days,
            "overstock_days": over_days, "counts": counts, "alerts": out}


def detail(rid: int, item: str, st: str) -> dict | None:
    run, snap, params, keep = _run(rid)
    pos = store.run_table(rid, "positions")
    me = pos[(pos.item_id.astype(str) == item) & (pos.store_id.astype(str) == st)]
    if not len(me):
        return None
    r = me.iloc[0].to_dict()
    tr = store.run_table(rid, "transfers")
    names = _names(rid)
    avg = _num(r.get("avg_daily_forecast"))
    lt = _num(r.get("lead_time_days"), 7)
    # projected stock, day by day: as it stands, and with this plan's transfer (next day) and order (lead time)
    fc = store.run_table(rid, "forecast_used")
    fc = fc[(fc.item_id.astype(str) == item) & (fc.store_id.astype(str) == st)].copy() if len(fc) else fc
    horizon = int(_num(params.get("horizon_days"), 28))
    days = pd.date_range(snap + pd.Timedelta(days=1), periods=horizon)
    daily = np.full(horizon, avg)
    if len(fc):
        s = fc.assign(date=pd.to_datetime(fc.date)).groupby("date").forecast_units.sum().reindex(days)
        daily = np.where(s.notna(), s.to_numpy(dtype=float), avg)
    inv = store.run_table(rid, "input_inventory")
    inv = inv[(inv.item_id.astype(str) == item) & (inv.store_id.astype(str) == st)] if len(inv) else inv
    on_hand, on_order = _num(r.get("on_hand")), _num(r.get("on_order"))
    eta = pd.to_datetime(inv.on_order_eta.iloc[0], errors="coerce") if len(inv) and "on_order_eta" in inv else pd.NaT
    base = np.zeros(horizon)
    i_eta = int((eta.normalize() - days[0]).days) if pd.notna(eta) else int(ceil(lt)) - 1
    if on_order and 0 <= i_eta < horizon:
        base[i_eta] += on_order
    ins = tr[(tr.item_id.astype(str) == item) & (tr.to_store.astype(str) == st)] if len(tr) else tr
    t_in = float(ins.units.sum()) if len(ins) else 0.0
    order_units = _num(r.get("order_units"))
    planned = base.copy()
    planned[0] += t_in
    i_ord = int(ceil(lt)) - 1
    if order_units and 0 <= i_ord < horizon:
        planned[i_ord] += order_units
    now, _ = _simulate(on_hand, base, daily)
    plan_, _ = _simulate(on_hand, planned, daily)
    chart = [{"date": str(d.date()), "forecast": round(float(f), 1), "stock": round(float(a), 1), "with_plan": round(float(b), 1)}
             for d, f, a, b in zip(days, daily, now, plan_)]

    # the other stores, against the fixed line
    route = {}
    tt = store.run_table(rid, "input_transport")
    if len(tt) and {"from_id", "to_store", "cost_per_unit"} <= set(tt):
        route = {str(a).strip(): _num(c, np.nan) for a, b, c in zip(tt.from_id, tt.to_store, tt.cost_per_unit) if str(b).strip() == st}
    others = pos[(pos.item_id.astype(str) == item) & (pos.store_id.astype(str) != st) & (pos.status != "NO DATA")].copy()
    others["give"] = _can_give(others, keep)
    moved = dict(zip(ins.from_store.astype(str), ins.units)) if len(ins) else {}
    stores = []
    for o in others.sort_values("days_of_supply", ascending=False).to_dict("records"):
        cost = route.get(str(o["store_id"]))
        stores.append({"store": str(o["store_id"]), "dos": None if not np.isfinite(_num(o.get("days_of_supply"), np.inf)) else round(_num(o["days_of_supply"]), 1),
                       "on_hand": _num(o.get("on_hand")), "can_give": int(o["give"]) if o["give"] >= 2 else 0,
                       "daily": round(_num(o.get("avg_daily_forecast")), 2),
                       "cost": None if cost is None or np.isnan(cost) else cost, "moved": int(moved.get(str(o["store_id"]), 0))})
    sid = str(r.get("supplier_id"))
    unit, freight = _num(r.get("unit_cost")), _num(r.get("freight_unit"))
    supplier = {"name": names.get(sid, sid), "id": sid, "units": int(order_units), "basis": r.get("order_basis") or "",
                "order_fee_share": _num(r.get("order_cost_share")), "holding_cost": _num(r.get("holding_cost")),
                "yearly": round(avg * 365, 1),
                "eoq": _num(r.get("eoq")), "moq": int(_num(r.get("moq"), 1)), "case_pack": int(_num(r.get("case_pack"), 1)),
                "gap": max(0.0, round(_num(r.get("need_units")) - t_in, 1)), "unit_cost": unit, "freight": freight,
                "total": round(order_units * (unit + freight), 2), "lead_time": lt,
                "arrives": str((snap + pd.Timedelta(days=int(ceil(lt)))).date()), "serves": str(r.get("supplier_serves")) not in ("False", "0")}
    gave = [s for s in stores if s["moved"]]
    if r["status"] not in NEEDS:
        why = ""
    elif gave and order_units:
        why = f"Stores above {keep:g} days cover part of the gap at ${min(s['cost'] for s in gave):.2f}+ a unit instead of ${unit + freight:.2f} to buy; the supplier order covers the rest."
    elif gave:
        why = f"Moving is cheaper: ${max(s['cost'] for s in gave):.2f} a unit or less in transport, against ${unit + freight:.2f} a unit to buy."
    elif not any(s["can_give"] for s in stores):
        why = f"No other store has more than {keep:g} days of this item, so it is ordered from the supplier."
    elif not any(s["can_give"] and s["cost"] is not None for s in stores):
        why = "The stores that have spare stock have no transport cost to this store in the file, so it is ordered."
    else:
        why = "Buying is cheaper than moving it from the stores with spare stock, or they cannot cover the whole gap."
    # the forecast: which model, why, what it says for this item and store, and what the store sold lately
    fsum = json.loads(run.summary or "{}").get("forecast") or {}
    used = fsum.get("used") or ""
    past = store.run_table(rid, "input_forecast")
    demand = []
    if len(past) and "actual_units" in past:
        a = past[(past.item_id.astype(str) == item) & (past.store_id.astype(str) == st)]
        a = a.assign(date=pd.to_datetime(a.date)).dropna(subset=["actual_units"]).drop_duplicates("date")
        a = a[a.date <= snap].sort_values("date").tail(28)
        demand = [{"date": str(x.date.date()), "sold": round(float(x.actual_units), 1)} for x in a.itertuples()]
    sc = store.run_table(rid, "model_scores")
    # 4 decimals: the page shows whole percents, and 0.8046 rounded to 0.805 first would show 81% instead of 80%
    scores = [{"model": str(x.model), "wape": None if pd.isna(x.wape) else round(float(x.wape), 4), "weeks": _num(x.weeks),
               "kind": str(x.kind), "used": bool(x.used)} for x in sc.itertuples()] if len(sc) else []
    fw = store.run_table(rid, "forecast_weekly")        # each model's average demand over the horizon (x 7)
    others = [{"model": str(x.model), "daily": round(float(x.weekly) / 7, 2)} for x in
              fw[(fw.item_id.astype(str) == item) & (fw.store_id.astype(str) == st)].itertuples() if str(x.model) != used] if len(fw) else []
    demand += [{"date": c["date"], "forecast": c["forecast"]} for c in chart]
    forecast = {"used": used, "about": about(used), "demand": demand, "why": fsum.get("why") or "", "daily": round(avg, 2),
                "days": horizon, "scores": scores, "others": others}
    when, exact = _runs_out(r, snap)
    safety_days, over_days = rule_days(params)          # plans saved in weeks convert (a week is 7 days)
    over_units = _num(r.get("overstock_line"), over_days * avg)
    return {"item": item, "store": st, "status": r["status"], "snapshot": str(snap.date()), "keep_days": keep,
            "forecast": forecast, "safety_days": safety_days,
            "overstock_days": over_days, "over_units": round(over_units, 1),
            "stock_at_delivery": _num(r.get("stock_at_delivery")), "gap": round(_num(r.get("need_units")), 1),
            "moved_out": _num(r.get("moved_out")), "excess_left": _num(r.get("excess_after_transfers")),
            "on_hand": on_hand, "on_order": on_order, "avg_daily": avg,
            "dos": None if not np.isfinite(_num(r.get("days_of_supply"), np.inf)) else round(_num(r["days_of_supply"]), 1),
            "safety_units": _num(r.get("safety_stock")),
            "lead_time": lt, "runs_out": None if when is None else str(when.date()), "exact": exact,
            "below_safety": None if pd.isna(pd.to_datetime(r.get("below_safety_date"), errors="coerce"))
            else str(pd.to_datetime(r["below_safety_date"]).date()),
            "short_before_delivery": _num(r.get("short_units_before_order")), "transfer_in": t_in,
            "chart": chart, "stores": stores, "supplier": supplier, "why": why}
