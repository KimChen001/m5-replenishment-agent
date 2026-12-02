"""SKU, store and supplier views of the latest plan. Every sales figure comes from the uploaded workbook: the
forecast sheet's actual_units on or before the stock count, for the plan's items and stores, priced with the items
sheet's unit_price (unit_cost where no price is given). A file without actual_units shows no sales history."""
import json
import re
from functools import lru_cache

import pandas as pd

from agent import forecasts, store
from agent.schema import rule_days

ORDER = {"CRITICAL": 0, "REORDER": 1, "NO DATA": 2, "OVERSTOCK": 3, "OK": 4}   # an unplanned row is never hidden at the end
STATES = {"CA": "California", "TX": "Texas", "WI": "Wisconsin"}


def _run(rid) -> dict:
    r = store.runs()
    r = r[r.id == rid]
    if not len(r):
        return {"snapshot": None, "params": {}, "summary": {}}
    r = r.iloc[0]
    snap = pd.to_datetime(r.snapshot_date, errors="coerce")
    return {"snapshot": snap.normalize() if pd.notna(snap) else None,
            "params": json.loads(r.params or "{}"), "summary": json.loads(r.summary or "{}")}


def _tables(rid):
    if rid is None:
        return None
    t = {k: store.run_table(rid, k) for k in ("input_items", "input_suppliers", "positions", "input_forecast",
                                               "order_lines", "transfers", "purchase_orders", "input_inventory",
                                               "forecast_used", "model_scores")}
    t["positions"]["status_order"] = t["positions"].status.map(ORDER)
    return t


def _dept(item_id: str):
    """M5-style IDs (FOODS_3_329) carry their department; other IDs don't."""
    m = re.fullmatch(r"([A-Za-z]+_\d+)_\d+", str(item_id))
    return m.group(1) if m else None


def _prices(items: pd.DataFrame) -> tuple[pd.Series, str]:
    """Price per item for sales value: unit_price, else unit_cost; and which of the two was used."""
    cost = pd.to_numeric(items.get("unit_cost"), errors="coerce")
    price = pd.to_numeric(items["unit_price"], errors="coerce") if "unit_price" in items else pd.Series(float("nan"), index=items.index)
    basis = "price" if price.notna().all() else "cost" if price.isna().all() else "mixed"
    return pd.Series(price.fillna(cost).values, index=items.item_id.astype(str)), basis


def _sales(rid) -> pd.DataFrame | None:
    """Daily units sold per item and store, from the file, up to the stock count; None when the file has none."""
    r = store.runs()
    r = r[r.id == rid]
    return _sales_of(rid, str(r.created_at.iloc[0])) if len(r) else None


@lru_cache(maxsize=4)
def _sales_of(rid, created_at: str) -> pd.DataFrame | None:
    """A run never changes, so this is cached per run (keyed with its time: a demo reset can reuse run ids)."""
    t = _tables(rid)
    snap = _run(rid)["snapshot"]
    fc = t["input_forecast"] if t is not None else None
    if fc is None or not len(fc) or "actual_units" not in fc or snap is None:
        return None
    fc = fc.assign(actual_units=pd.to_numeric(fc.actual_units, errors="coerce"))
    if fc.actual_units.isna().all():
        return None
    act = forecasts._actuals(forecasts._clean(fc), snap).rename("units").reset_index()
    pos = t["positions"]
    keys = pd.MultiIndex.from_arrays([pos.item_id.astype(str), pos.store_id.astype(str)])
    act = act[pd.MultiIndex.from_arrays([act.item_id.astype(str), act.store_id.astype(str)]).isin(keys)]
    if not len(act):
        return None
    price, _ = _prices(t["input_items"])
    act["price"] = act.item_id.astype(str).map(price).fillna(0.0)
    act["revenue"] = act.units * act.price
    act["ago"] = (snap - act.date).dt.days            # 0 = the stock-count day
    return act


def _window_days(s: pd.DataFrame, days: int) -> int:
    """How many of the last `days` days the file actually covers (a short history isn't divided by 28)."""
    return int(min(days, s.ago.max() + 1)) if len(s) else days


def skus(rid) -> dict:
    t = _tables(rid)
    if t is None:
        return {"items": []}
    run = _run(rid)
    s = _sales(rid)
    spark_of, store_spark_of, per_day, store_day = {}, {}, {}, {}
    if s is not None:                             # every total computed once, then looked up (fast at 10,000+ series)
        last28 = s[s.ago < 28]
        days = _window_days(s, 28)
        per_day = (last28.groupby("item_id").units.sum() / days).to_dict()
        store_day = (last28.groupby(["item_id", "store_id"]).units.sum() / days).to_dict()
        wk = s[s.ago < 84].assign(w=lambda d: 11 - d.ago // 7)      # 12 whole weeks ending on the stock count
        cols = list(range(12))
        w_item = wk.groupby(["item_id", "w"]).units.sum().unstack("w").reindex(columns=cols).fillna(0).astype(int)
        spark_of = {i: row.tolist() for i, row in zip(w_item.index, w_item.to_numpy())}
        w_store = wk.groupby(["item_id", "store_id", "w"]).units.sum().unstack("w").reindex(columns=cols).fillna(0).astype(int)
        store_spark_of = {k: row.tolist() for k, row in zip(w_store.index, w_store.to_numpy())}
    sup = t["input_suppliers"].set_index("supplier_id").supplier_name
    pos = t["positions"].sort_values(["item_id", "status_order", "store_id"])
    by_item = {i: g for i, g in pos.groupby("item_id", sort=False)}
    # the per-store cells, built once from a few plain columns (row-by-row over the full table was most of the time)
    cells = pos.sort_values(["item_id", "store_id"])[["item_id", "store_id", "status", "on_hand", "days_of_supply",
                                                     "avg_daily_forecast"]]
    stores_of: dict = {}
    for i, st, status, oh, dos, adf in zip(cells.item_id.tolist(), cells.store_id.tolist(), cells.status.tolist(),
                                          cells.on_hand.tolist(), cells.days_of_supply.tolist(),
                                          cells.avg_daily_forecast.tolist()):
        stores_of.setdefault(i, []).append({
            "store": st, "status": status, "on_hand": int(oh),
            "days": round(float(dos), 1) if pd.notna(dos) else None,
            "forecast_per_day": round(float(adf), 1),
            "sold_per_day": round(float(store_day.get((i, st), 0)), 1) if s is not None else None,
            "spark": store_spark_of.get((i, st), [0] * 12) if s is not None else []})
    empty = pos.iloc[0:0]
    out = []
    for it in t["input_items"].itertuples():
        p = by_item.get(it.item_id, empty)
        out.append({"item_id": it.item_id, "dept": _dept(it.item_id), "supplier_id": it.supplier_id,
                    "supplier": sup.get(it.supplier_id, it.supplier_id), "unit_cost": it.unit_cost,
                    "price": getattr(it, "unit_price", None),
                    "lead_time": _lead(p, getattr(it, "lead_time_days", None)), "moq": it.moq,
                    "case_pack": it.case_pack,
                    "sold_per_day": round(float(per_day.get(it.item_id, 0)), 1) if s is not None else None,
                    "forecast_per_day": round(float(p.avg_daily_forecast.sum()), 1), "on_hand": int(p.on_hand.sum()),
                    "worst": p.status.iloc[0] if len(p) else "NO DATA",
                    "stores": stores_of.get(it.item_id, []),
                    "spark": spark_of.get(it.item_id, []) if s is not None else []})
    out.sort(key=lambda x: (ORDER.get(x["worst"], 9), -x["forecast_per_day"]))
    snap = run["snapshot"]
    return {"items": out, "snapshot": str(snap.date()) if snap is not None else None, "has_sales": s is not None}


def sku(rid, item_id: str) -> dict:
    t = _tables(rid)
    run = _run(rid) if rid is not None else {"snapshot": None, "summary": {}}
    snap = run["snapshot"]
    s = _sales(rid) if rid is not None else None
    h = s[s.item_id == item_id] if s is not None else pd.DataFrame(columns=["store_id", "date", "units", "ago"])
    out = {"item_id": item_id, "dept": _dept(item_id), "weekly": [], "recent": [], "price": None,
           "forecast_name": (run["summary"].get("forecast") or {}).get("used"),
           "snapshot": str(snap.date()) if snap is not None else None, "has_sales": s is not None}
    if len(h):
        yr = h[h.ago < 364].assign(w=lambda d: d.ago // 7)            # weeks of 7 days ending on the stock count
        weekly = yr.groupby(["w", "store_id"]).units.sum().unstack(fill_value=0).sort_index(ascending=False)
        weekly.index = [str((snap - pd.Timedelta(days=7 * int(w) + 6)).date()) for w in weekly.index]
        out["weekly"] = weekly.rename_axis("week").reset_index().to_dict("records")
        recent = h[h.ago < 56].pivot_table(index="date", columns="store_id", values="units", aggfunc="sum").reset_index()
        recent["date"] = recent.date.dt.strftime("%Y-%m-%d")
        out["recent"] = recent.to_dict("records")
    if t is not None:
        fc = t["forecast_used"] if len(t["forecast_used"]) else t["input_forecast"]     # the model the plan used
        fc = fc[fc.item_id == item_id]
        if len(fc):
            fc = fc.pivot_table(index="date", columns="store_id", values="forecast_units").reset_index()
            fc["date"] = fc.date.astype(str).str[:10]
            out["forecast"] = fc.round(2).to_dict("records")
        else:
            out["forecast"] = []
        it = t["input_items"][t["input_items"].item_id == item_id]
        out["item"] = it.iloc[0].to_dict() if len(it) else {}
        if len(it) and "unit_price" in it and pd.notna(it.iloc[0].unit_price):
            out["price"] = float(it.iloc[0].unit_price)
        sp = t["input_suppliers"]
        out["supplier"] = sp[sp.supplier_id == out["item"].get("supplier_id")].iloc[0].to_dict() if len(it) else {}
        p = t["positions"][t["positions"].item_id == item_id].copy()
        for c in ("stockout_date", "below_safety_date"):
            p[c] = p[c].astype("string").str[:10]
        out["stores"] = sorted(p.store_id.astype(str).unique().tolist())
        out["positions"] = p.drop(columns=["status_order"]).round(2).to_dict("records")
        tr = t["transfers"]
        out["transfers"] = tr[tr.item_id == item_id].to_dict("records") if len(tr) else []
    return out


def forecast(rid) -> dict:
    """Every forecast in the run's file and the baselines, scored on past sales; which one the plan used and why."""
    if rid is None:
        return {"models": []}
    run = store.runs()
    run = run[run.id == rid].iloc[0]
    fx = json.loads(run.summary or "{}").get("forecast") or {}
    sc = store.run_table(rid, "model_scores")
    pos = store.run_table(rid, "positions")
    off = []
    if "models_disagree" in pos:
        d = pos[pos.models_disagree.fillna(False).astype(bool)]
        off = [{"item_id": r.item_id, "store_id": r.store_id, "status": r.status, "plan_daily": round(float(r.avg_daily_forecast), 2),
                "others_daily": round(float(r.ref_weekly) / 7, 2)} for r in d.itertuples()]
    return {"used": fx.get("used"), "why": fx.get("why"), "source": fx.get("source"), "setting": store.settings().get("forecast_model", "auto"),
            "models": sc.to_dict("records") if len(sc) else [], "disagree": off, "snapshot": str(run.snapshot_date)[:10]}


def stores(rid) -> dict:
    t = _tables(rid)
    if t is None:
        return {"stores": []}
    run = _run(rid)
    s = _sales(rid)
    if s is not None:
        last28 = s[s.ago < 28]
        rev = last28.groupby("store_id").revenue.sum()
        units = last28.groupby("store_id").units.sum()
    _, basis = _prices(t["input_items"])
    pos = t["positions"]
    after_col = "risk_after_transfers" if "risk_after_transfers" in pos else "lost_sales_risk"
    lines = t["order_lines"]
    tr = t["transfers"]
    out = []
    for sid, p in pos.groupby("store_id"):
        counts = p.status.value_counts().to_dict()
        crit = p[p.status == "CRITICAL"]                 # the same positions Home counts
        short = crit[crit[after_col].fillna(0) > 0].sort_values(after_col, ascending=False)
        st = str(sid).split("_")[0]
        out.append({"store": sid, "state": STATES.get(st, st), "positions": len(p), "counts": counts,
                    "stock_value": round(float((p.on_hand * p.unit_cost).sum()), 2),
                    "sold_28d": int(units.get(sid, 0)) if s is not None else None,
                    "revenue_28d": round(float(rev.get(sid, 0)), 2) if s is not None else None,
                    "forecast_28d": round(float(p.avg_daily_forecast.sum() * 28), 0),
                    "sales_at_risk": round(float(crit[after_col].fillna(0).sum()), 2),
                    "excess_value": round(float(p.excess_value.fillna(0).sum()), 2),
                    "incoming_units": int(lines[lines.store_id == sid].order_units.sum()) if len(lines) else 0,
                    "transfers_in": int(tr[tr.to_store == sid].units.sum()) if len(tr) else 0,
                    "transfers_out": int(tr[tr.from_store == sid].units.sum()) if len(tr) else 0,
                    "critical_items": short.item_id.head(5).tolist()})
    return {"stores": out, "overstock_days": rule_days(run["params"])[1], "price_basis": basis,
            "sales_days": _window_days(s, 28) if s is not None else None}


def _lead(p, fallback):
    """Typical lead time in days: the median over the stores (lead times can differ by store)."""
    if len(p) and "lead_time_days" in p and p.lead_time_days.notna().any():
        return int(round(float(p.lead_time_days.median())))
    return int(fallback) if fallback is not None and pd.notna(fallback) else None


STATUS_WORD = {"draft": "Waits for approval", "returned": "Returned", "pending_manager": "Waiting for line manager",
               "approved_waiting": "Approved, waits for its order", "sent": "Sent", "rejected": "Rejected",
               "send_failed": "Send failed", "superseded": "Replaced by a newer plan", "sending": "Sending"}


def suppliers(rid) -> dict:
    t = _tables(rid)
    if t is None:
        return {"suppliers": []}
    items = t["input_items"]
    po = t["purchase_orders"]
    m = store.messages()
    m = m[m.kind == "supplier_po"] if len(m) else m
    out = []
    for sp in t["input_suppliers"].itertuples():
        its = items[items.supplier_id == sp.supplier_id]
        p = po[po.supplier_id == sp.supplier_id] if len(po) else po
        msg = m.iloc[0:0]
        if len(p) and len(m):                 # this order in any run, also renumbered (…-2): the latest sent copy first
            base = str(p.iloc[0].po_id)
            msg = m[(m.ref == base) | m.ref.str.startswith(base + "-")]
            msg = msg.assign(_s=(msg.status == "sent").astype(int) * 2 + (msg.status != "superseded").astype(int),
                             _t=msg.sent_at.fillna(""), ).sort_values(["_s", "_t", "id"], ascending=False)
        out.append({"supplier_id": sp.supplier_id, "name": sp.supplier_name, "email": sp.supplier_email,
                    "contact": getattr(sp, "contact_name", None), "order_cost": getattr(sp, "order_cost", None),
                    "freight_per_unit": getattr(sp, "freight_per_unit", None), "items": its.item_id.tolist(),
                    "lead_time": _lead(t["positions"][t["positions"].supplier_id == sp.supplier_id], None),
                    "moq": [int(its.moq.min()), int(its.moq.max())] if len(its) else None,
                    "order": ({"po": msg.iloc[0].ref if len(msg) else p.iloc[0].po_id, "units": int(p.iloc[0].units),
                               "total": float(p.iloc[0].total), "delivery": str(p.iloc[0].delivery_date)[:10],
                               "status": msg.iloc[0].status if len(msg) else "draft",
                               "status_label": STATUS_WORD.get(msg.iloc[0].status, msg.iloc[0].status) if len(msg)
                               else "Waits for approval",
                               "supplier_status": msg.iloc[0].supplier_status if len(msg) else None,
                               "note": msg.iloc[0].supplier_note if len(msg) else None} if len(p) else None)})
    return {"suppliers": out}
