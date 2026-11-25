"""Replenishment logic. Deterministic on purpose: every number in a report or an email comes from here.

For each item and store:
  1. project stock day by day over the forecast horizon: stock + arrivals - forecast;
  2. safety stock = z * daily forecast-error SD * sqrt(lead time);
  3. CRITICAL if stock runs out before a new order could arrive, REORDER if it falls below
     safety stock within lead time + review period, OVERSTOCK if stock and pipeline exceed
     the healthy weeks of supply;
  4. move excess stock between stores before buying more of the same item;
  5. order up to (forecast over lead time + review period) + safety stock, rounded up to
     whole cases and at least the MOQ; then group lines into one purchase order per supplier.
"""
from math import ceil, sqrt
from statistics import NormalDist

import numpy as np
import pandas as pd

from .schema import DEFAULTS


def _f(x, default=0.0):
    return default if x is None or (isinstance(x, float) and np.isnan(x)) or pd.isna(x) else float(x)


def plan(tables: dict[str, pd.DataFrame], params: dict | None = None) -> dict[str, pd.DataFrame]:
    p = {**DEFAULTS, **(params or {})}
    inv, fc, items, sup = (tables[k].copy() for k in ("inventory", "forecast", "items", "suppliers"))
    z = NormalDist().inv_cdf(p["service_level"])
    snap = pd.Timestamp(inv["snapshot_date"].max()) if "snapshot_date" in inv and inv["snapshot_date"].notna().any() \
        else pd.Timestamp(fc["date"].min()) - pd.Timedelta(days=1)
    fc["date"] = pd.to_datetime(fc["date"])
    fc = fc[(fc.date > snap) & (fc.date <= snap + pd.Timedelta(days=p["horizon_days"]))]
    days = pd.date_range(snap + pd.Timedelta(days=1), periods=p["horizon_days"])
    grid = fc.pivot_table(index=["item_id", "store_id"], columns="date", values="forecast_units", aggfunc="sum") \
        .reindex(columns=days).fillna(0.0)
    sd = fc.groupby(["item_id", "store_id"])["error_sd"].first() if "error_sd" in fc else None
    items = items.set_index("item_id")
    rows = []
    for _, r in inv.iterrows():
        key = (r.item_id, r.store_id)
        if key not in grid.index or r.item_id not in items.index:
            rows.append({"item_id": r.item_id, "store_id": r.store_id, "status": "NO DATA",
                         "reason": "no forecast" if key not in grid.index else "item not in item master"})
            continue
        it = items.loc[r.item_id]
        daily = grid.loc[key].to_numpy()
        avg = daily.mean()
        lt = _f(it.lead_time_days, 7.0)
        sigma = _f(sd.get(key) if sd is not None else None, sqrt(max(avg, 0.25)))
        ss = z * sigma * sqrt(lt)
        on_hand, on_order = _f(r.on_hand), _f(r.get("on_order"))
        eta = pd.Timestamp(r.get("on_order_eta")) if on_order and pd.notna(r.get("on_order_eta")) \
            else snap + pd.Timedelta(days=lt)
        arrivals = np.where(days == eta.normalize(), on_order, 0.0)
        stock = on_hand + np.cumsum(arrivals - daily)
        first = lambda mask: days[np.argmax(mask)] if mask.any() else pd.NaT
        out_day, low_day = first(stock < 0), first(stock < ss)
        arrive_new = snap + pd.Timedelta(days=ceil(lt))
        protect = snap + pd.Timedelta(days=ceil(lt) + p["review_days"])
        n_cover = min(len(days), ceil(lt) + p["review_days"])
        target = daily[:n_cover].sum() + ss
        position = on_hand + on_order
        healthy = p["healthy_weeks"] * 7 * avg
        before_new = stock[days < arrive_new]
        short_units = max(0.0, -before_new.min()) if before_new.size else 0.0
        if pd.notna(out_day) and out_day < arrive_new:
            status = "CRITICAL"
        elif pd.notna(low_day) and low_day <= protect:
            status = "REORDER"
        elif position > healthy and avg > 0:
            status = "OVERSTOCK"
        else:
            status = "OK"
        rows.append({
            "item_id": r.item_id, "store_id": r.store_id, "supplier_id": it.supplier_id, "status": status,
            "on_hand": on_hand, "on_order": on_order, "avg_daily_forecast": round(avg, 2),
            "days_of_supply": round(on_hand / avg, 1) if avg > 0 else np.inf,
            "safety_stock": round(ss, 1), "lead_time_days": lt,
            "stockout_date": out_day, "below_safety_date": low_day,
            "need_units": round(max(0.0, target - position), 1),
            "excess_units": float(np.floor(max(0.0, position - healthy))),
            "short_units_before_order": round(short_units, 1),
            "unit_cost": _f(it.unit_cost), "unit_price": _f(it.get("unit_price"), _f(it.unit_cost) / 0.754),
            "case_pack": int(_f(it.get("case_pack"), 1)) or 1, "moq": int(_f(it.moq, 1)),
        })
    pos = pd.DataFrame(rows)
    ok = pos[pos.status != "NO DATA"].copy()
    if ok.empty:                                     # nothing to plan: report the gaps, order nothing
        empty = pd.DataFrame()
        return {"snapshot": pd.DataFrame({"snapshot_date": [snap.date()]}), "positions": pos,
                "order_lines": empty, "purchase_orders": empty, "transfers": empty, "overstock": empty}

    # 4. transfers: excess in one store covers need in another store for the same item
    transfers = []
    ok["transfer_in"] = 0.0
    give = ok[ok.excess_units > 0].set_index(["item_id", "store_id"]).excess_units.to_dict()
    for i, r in ok[ok.status.isin(["CRITICAL", "REORDER"])].sort_values("status").iterrows():
        need = r.need_units
        for (item, store), spare in list(give.items()):
            if item != r.item_id or store == r.store_id or spare <= 0 or need <= 0:
                continue
            q = float(np.floor(min(spare, need)))
            if q < 2:                                    # not worth a truck stop
                continue
            transfers.append({"item_id": item, "from_store": store, "to_store": r.store_id, "units": q,
                              "value": round(q * r.unit_cost, 2)})
            give[(item, store)] -= q
            need -= q
            ok.loc[i, "transfer_in"] += q
    ok["excess_after_transfers"] = [max(0.0, give.get((a, b), e)) if e > 0 else 0.0
                                    for a, b, e in zip(ok.item_id, ok.store_id, ok.excess_units)]

    # 5. order quantities
    def qty(r):
        if r.status not in ("CRITICAL", "REORDER"):
            return 0
        raw = r.need_units - r.transfer_in
        if raw < 1:                                      # transfers covered it
            return 0
        return int(max(ceil(raw / r.case_pack) * r.case_pack, r.moq))
    ok["order_units"] = ok.apply(qty, axis=1)
    ok["order_value"] = (ok.order_units * ok.unit_cost).round(2)
    healthy_units = DEFAULTS["healthy_weeks"] * 7 * ok.avg_daily_forecast
    ok["moq_overstock"] = (ok.order_units > 0) & (ok.on_hand + ok.on_order + ok.order_units > healthy_units)
    ok["moq_note"] = np.where((ok.order_units > 0) & (ok.moq > 3 * (ok.need_units - ok.transfer_in)),
                              "MOQ " + ok.moq.astype(str) + " units vs need "
                              + (ok.need_units - ok.transfer_in).round(0).astype(int).astype(str), "")
    ok["lost_sales_risk"] = (ok.short_units_before_order * ok.unit_price).round(2)
    ok["excess_value"] = (ok.excess_after_transfers * ok.unit_cost).round(2)

    lines = ok[ok.order_units > 0]
    sup = sup.set_index("supplier_id")
    pos_rows = []
    for sid, g in lines.groupby("supplier_id"):
        s = sup.loc[sid] if sid in sup.index else pd.Series(dtype=object)
        units = int(g.order_units.sum())
        merch = round(float(g.order_value.sum()), 2)
        fee = _f(s.get("order_cost"))
        freight = round(units * _f(s.get("freight_per_unit")), 2)
        total = round(merch + fee + freight, 2)
        pos_rows.append({"po_id": f"PO-{snap:%Y%m%d}-{sid}", "supplier_id": sid,
                         "supplier_name": s.get("supplier_name", sid), "supplier_email": s.get("supplier_email"),
                         "lines": len(g), "units": units, "merchandise": merch, "order_fee": fee,
                         "freight": freight, "total": total,
                         "needs_manager_approval": total > p["approval_threshold"],
                         "delivery_date": (snap + pd.Timedelta(days=ceil(g.lead_time_days.max()))).date()})
    return {"snapshot": pd.DataFrame({"snapshot_date": [snap.date()]}),
            "positions": pd.concat([ok, pos[pos.status == "NO DATA"]], ignore_index=True),
            "order_lines": lines, "purchase_orders": pd.DataFrame(pos_rows),
            "transfers": pd.DataFrame(transfers),
            "overstock": ok[(ok.status == "OVERSTOCK") & (ok.excess_after_transfers >= 1)]}
