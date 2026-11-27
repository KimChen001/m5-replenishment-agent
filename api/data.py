"""SKU, store and supplier views: M5 sales history and prices joined with the latest plan's stock and forecast."""
import json
from functools import lru_cache
from pathlib import Path

import pandas as pd

from agent import store

SALES = Path(__file__).resolve().parents[1] / "data" / "m5" / "sales.csv.gz"
ORDER = {"CRITICAL": 0, "REORDER": 1, "OVERSTOCK": 2, "OK": 3, "NO DATA": 4}


@lru_cache(maxsize=1)
def sales() -> pd.DataFrame:
    if not SALES.exists():
        return pd.DataFrame(columns=["item_id", "dept_id", "store_id", "date", "units", "sell_price", "after_snapshot"])
    s = pd.read_csv(SALES, parse_dates=["date"])
    return s[~s.after_snapshot]                         # only what was known on the snapshot date


def _tables(rid):
    if rid is None:
        return None
    t = {k: store.run_table(rid, k) for k in ("input_items", "input_suppliers", "positions", "input_forecast",
                                               "order_lines", "transfers", "purchase_orders", "input_inventory",
                                               "forecast_used", "model_scores")}
    t["positions"]["status_order"] = t["positions"].status.map(ORDER)
    return t


def skus(rid) -> dict:
    t = _tables(rid)
    if t is None:
        return {"items": []}
    s = sales()
    end = s.date.max()
    last28 = s[s.date > end - pd.Timedelta(days=28)]
    per_day = last28.groupby("item_id").units.sum() / 28
    price = s.sort_values("date").groupby("item_id").sell_price.last()
    dept = s.groupby("item_id").dept_id.first()
    weekly = (s[s.date > end - pd.Timedelta(weeks=12)].assign(w=lambda d: d.date.dt.to_period("W").dt.start_time)
              .groupby(["item_id", "w"]).units.sum())
    sup = t["input_suppliers"].set_index("supplier_id").supplier_name
    pos = t["positions"]
    out = []
    for it in t["input_items"].itertuples():
        p = pos[pos.item_id == it.item_id].sort_values("status_order")
        out.append({"item_id": it.item_id, "dept": dept.get(it.item_id), "supplier_id": it.supplier_id,
                    "supplier": sup.get(it.supplier_id, it.supplier_id), "unit_cost": it.unit_cost,
                    "price": price.get(it.item_id, getattr(it, "unit_price", None)),
                    "lead_time": _lead(p, getattr(it, "lead_time_days", None)), "moq": it.moq,
                    "case_pack": it.case_pack, "sold_per_day": round(float(per_day.get(it.item_id, 0)), 1),
                    "forecast_per_day": round(float(p.avg_daily_forecast.sum()), 1), "on_hand": int(p.on_hand.sum()),
                    "worst": p.status.iloc[0] if len(p) else "NO DATA",
                    "stores": [{"store": r.store_id, "status": r.status, "on_hand": int(r.on_hand),
                                "days": round(float(r.days_of_supply), 1) if pd.notna(r.days_of_supply) else None}
                               for r in p.sort_values("store_id").itertuples()],
                    "spark": [int(v) for v in weekly.get(it.item_id, pd.Series(dtype=float)).tolist()]})
    out.sort(key=lambda x: (ORDER.get(x["worst"], 9), -x["forecast_per_day"]))
    return {"items": out, "snapshot": str(end.date()) if pd.notna(end) else None}


def sku(rid, item_id: str) -> dict:
    t = _tables(rid)
    s = sales()
    h = s[s.item_id == item_id]
    weekly = (h.assign(week=h.date.dt.to_period("W").dt.start_time).groupby(["week", "store_id"]).units.sum()
              .unstack(fill_value=0).reset_index())
    weekly["week"] = weekly.week.dt.strftime("%Y-%m-%d")
    recent = h[h.date > h.date.max() - pd.Timedelta(days=56)].pivot_table(index="date", columns="store_id",
                                                                         values="units", aggfunc="sum").reset_index()
    recent["date"] = recent.date.dt.strftime("%Y-%m-%d")
    out = {"item_id": item_id, "dept": h.dept_id.iloc[0] if len(h) else None, "weekly": weekly.to_dict("records"),
           "recent": recent.to_dict("records"),
           "price": h.sort_values("date").groupby("store_id").sell_price.last().round(2).to_dict()}
    if t is not None:
        fc = t["forecast_used"] if len(t["forecast_used"]) else t["input_forecast"]     # the model the plan used
        fc = fc[fc.item_id == item_id].pivot_table(index="date", columns="store_id", values="forecast_units").reset_index()
        fc["date"] = fc.date.astype(str).str[:10]
        out["forecast"] = fc.round(2).to_dict("records")
        it = t["input_items"][t["input_items"].item_id == item_id]
        out["item"] = it.iloc[0].to_dict() if len(it) else {}
        sp = t["input_suppliers"]
        out["supplier"] = sp[sp.supplier_id == out["item"].get("supplier_id")].iloc[0].to_dict() if len(it) else {}
        p = t["positions"][t["positions"].item_id == item_id].copy()
        for c in ("stockout_date", "below_safety_date"):
            p[c] = p[c].astype("string").str[:10]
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
        off = [{"item_id": r.item_id, "store_id": r.store_id, "status": r.status, "plan_weekly": round(float(r.weekly_forecast), 1),
                "others_weekly": round(float(r.ref_weekly), 1)} for r in d.itertuples()]
    return {"used": fx.get("used"), "why": fx.get("why"), "setting": store.settings().get("forecast_model", "auto"),
            "models": sc.to_dict("records") if len(sc) else [], "disagree": off, "snapshot": str(run.snapshot_date)[:10]}


def stores(rid) -> dict:
    t = _tables(rid)
    if t is None:
        return {"stores": []}
    s = sales()
    end = s.date.max()
    last28 = s[s.date > end - pd.Timedelta(days=28)]
    rev = (last28.units * last28.sell_price.fillna(0)).groupby(last28.store_id).sum()
    units = last28.groupby("store_id").units.sum()
    pos = t["positions"]
    lines = t["order_lines"]
    tr = t["transfers"]
    out = []
    for sid, p in pos.groupby("store_id"):
        counts = p.status.value_counts().to_dict()
        out.append({"store": sid, "state": sid.split("_")[0], "positions": len(p), "counts": counts,
                    "stock_value": round(float((p.on_hand * p.unit_cost).sum()), 2),
                    "sold_28d": int(units.get(sid, 0)), "revenue_28d": round(float(rev.get(sid, 0)), 2),
                    "forecast_28d": round(float(p.avg_daily_forecast.sum() * 28), 0),
                    "sales_at_risk": round(float(p.lost_sales_risk.sum()), 2),
                    "excess_value": round(float(p.excess_value.fillna(0).sum()), 2),
                    "incoming_units": int(lines[lines.store_id == sid].order_units.sum()) if len(lines) else 0,
                    "transfers_in": int(tr[tr.to_store == sid].units.sum()) if len(tr) else 0,
                    "transfers_out": int(tr[tr.from_store == sid].units.sum()) if len(tr) else 0,
                    "critical_items": p[p.status == "CRITICAL"].sort_values("lost_sales_risk", ascending=False)
                                      .item_id.head(5).tolist()})
    return {"stores": out}


def _lead(p, fallback):
    """Typical lead time in days: the median over the stores (lead times can differ by store)."""
    if len(p) and "lead_time_days" in p and p.lead_time_days.notna().any():
        return int(round(float(p.lead_time_days.median())))
    return int(fallback) if fallback is not None and pd.notna(fallback) else None


def suppliers(rid) -> dict:
    t = _tables(rid)
    if t is None:
        return {"suppliers": []}
    items = t["input_items"]
    po = t["purchase_orders"]
    m = store.messages(run_id=rid)
    out = []
    for sp in t["input_suppliers"].itertuples():
        its = items[items.supplier_id == sp.supplier_id]
        p = po[po.supplier_id == sp.supplier_id] if len(po) else po
        msg = m[(m.kind == "supplier_po") & (m.ref.isin(p.po_id))] if len(p) and len(m) else m.iloc[0:0]
        out.append({"supplier_id": sp.supplier_id, "name": sp.supplier_name, "email": sp.supplier_email,
                    "contact": getattr(sp, "contact_name", None), "order_cost": getattr(sp, "order_cost", None),
                    "freight_per_unit": getattr(sp, "freight_per_unit", None), "items": its.item_id.tolist(),
                    "lead_time": _lead(t["positions"][t["positions"].supplier_id == sp.supplier_id], None),
                    "moq": [int(its.moq.min()), int(its.moq.max())] if len(its) else None,
                    "order": ({"po": p.iloc[0].po_id, "units": int(p.iloc[0].units), "total": float(p.iloc[0].total),
                               "delivery": str(p.iloc[0].delivery_date)[:10],
                               "status": msg.iloc[0].status if len(msg) else "draft",
                               "supplier_status": msg.iloc[0].supplier_status if len(msg) else None,
                               "note": msg.iloc[0].supplier_note if len(msg) else None} if len(p) else None)})
    return {"suppliers": out}
