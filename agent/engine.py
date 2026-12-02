"""Replenishment logic, following the team's workflow drawing ("AI Agentic WorkFlow").
Deterministic on purpose: every number in a report or an email comes from here.

For each item and store:
  1. daily demand = average daily forecast over the next 28 days;
     days of stock = units / daily demand (every lead time is in days, so the rules are too);
  2. project stock day by day (on hand + deliveries already on order - forecast; a shelf cannot go
     below zero, so sales it cannot cover are lost) to the day an order placed today would arrive,
     using the lead time for this item at this store;
  3. CRITICAL if the shelf empties before that delivery; REORDER if the stock at delivery is below the
     safety stock (42 days of stock = 42 x daily demand); OVERSTOCK if stock on hand and on order is above
     the overstock line (182 days of stock); otherwise healthy, no action;
  4. close the gap back to safety stock in whichever way costs less per unit:
       a. move stock from another store (the team's board, 2026-11-30): a store holding more than a
          fixed number of days of stock (10 by default, Settings) can give the rest,
          (days of stock - 10) x average daily demand, when the transport cost between the two stores
          (transport sheet; without such costs there are no transfers) is below the cost of buying and
          the move covers the whole gap or replaces buying. The line is fixed on purpose: the giving
          store is not re-planned in the same run (a store never gives and receives in one plan), so
          there is no loop of stores feeding each other; it is reordered on the next stock count;
       b. order from the supplier: max(EOQ, MOQ, gap), rounded up to whole cases, where
          EOQ = sqrt(2 x annual demand x ordering cost / holding cost per unit per year) and the
          cost per unit is the unit cost + freight from the supplier to that store;
          one purchase order carries many lines, so each line's ordering cost is the supplier's
          order fee split across the lines that still need an order after transfers; EOQ never
          fills a store past the overstock line (a minimum order still may, and is flagged);
  5. group order lines into one purchase order per supplier.

Days of stock (DOS) = stock on hand / average daily forecast of the next 28 days, as in the drawing.
Outputs: days_of_supply (on hand), days_of_cover (on hand + on order) and days_at_delivery (the stock when an
order placed today would arrive), each divided by the average daily forecast.

Changes to the drawing: stock already on order counts, an order is never smaller than the gap back to
safety stock, and the order fee in EOQ is shared by the lines of one purchase order.
"""
from math import ceil, floor

import numpy as np
import pandas as pd

from .schema import DEFAULTS, rule_days

NEEDS = ("CRITICAL", "REORDER")


def _f(x, default=0.0):
    return default if x is None or (isinstance(x, float) and np.isnan(x)) or pd.isna(x) else float(x)


def _routes(transport: pd.DataFrame | None) -> dict[tuple[str, str], float]:
    """{(from, to_store): transport cost per unit}; from is a supplier or a store."""
    if transport is None or transport.empty or not {"from_id", "to_store", "cost_per_unit"} <= set(transport):
        return {}
    t = transport.dropna(subset=["from_id", "to_store", "cost_per_unit"])
    return {(str(a).strip(), str(b).strip()): float(c) for a, b, c in zip(t.from_id, t.to_store, t.cost_per_unit)}


def _simulate(on_hand: float, arrivals: np.ndarray, daily: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Stock at the end of each day, and sales lost because the shelf was empty (not back-ordered)."""
    s, end, lost = on_hand, np.zeros(len(daily)), np.zeros(len(daily))
    for i, (a, d) in enumerate(zip(arrivals, daily)):
        s += a
        sold = min(s, d)
        lost[i], s = d - sold, s - sold
        end[i] = s
    return end, lost


def _unplanned(pos: pd.DataFrame) -> list[str]:
    """A plain sentence for stock-count rows the plan could not cover, so they aren't silently left out."""
    nd = pos[pos.status == "NO DATA"]
    if nd.empty:
        return []
    no_fc = nd[nd.reason == "no forecast"]
    no_item = nd[nd.reason != "no forecast"]
    parts = ([f"{len(no_fc)} have no forecast (e.g. {', '.join(sorted(set(no_fc.store_id.astype(str)))[:3])})"]
             if len(no_fc) else []) + ([f"{len(no_item)} are not in the item list"] if len(no_item) else [])
    return [f"{len(nd)} of {len(pos)} stock-count rows were not planned: {'; '.join(parts)}."]


def plan(tables: dict[str, pd.DataFrame], params: dict | None = None) -> dict[str, pd.DataFrame]:
    p = {**DEFAULTS, **(params or {})}
    inv, fc, items, sup = (tables[k].copy() for k in ("inventory", "forecast", "items", "suppliers"))
    if "model" in fc and fc["model"].nunique(dropna=True) > 1:
        raise ValueError("The forecast holds several models: pick one first (agent.forecasts.prepare).")
    routes = _routes(tables.get("transport"))
    stores = set(inv.store_id.astype(str))
    store_routes = {k: v for k, v in routes.items() if k[0] in stores}
    safety_d, over_d = rule_days(params)            # days of stock (plans saved in weeks convert: 1 week = 7 days)
    rate = float(p["holding_rate"])
    keep_days = float(p.get("transfer_keep_days", 10))

    snap = pd.Timestamp(pd.to_datetime(inv["snapshot_date"]).max()) if "snapshot_date" in inv \
        and inv["snapshot_date"].notna().any() else pd.Timestamp(pd.to_datetime(fc["date"]).min()) - pd.Timedelta(days=1)
    snap = snap.normalize()
    fc["date"] = pd.to_datetime(fc["date"])
    fc = fc[(fc.date > snap) & (fc.date <= snap + pd.Timedelta(days=p["horizon_days"]))]
    days = pd.date_range(snap + pd.Timedelta(days=1), periods=p["horizon_days"])
    grid = fc.pivot_table(index=["item_id", "store_id"], columns="date", values="forecast_units", aggfunc="sum") \
        .reindex(columns=days)                       # a missing day is unknown demand, not zero demand
    notes = []
    items = items.set_index("item_id")
    sup = sup.set_index("supplier_id")
    # once a supplier has any supplier-to-store rows, it serves only the stores listed (a Texas wholesaler is not
    # ordered for Wisconsin at a blank freight); a supplier with no rows at all keeps its flat freight_per_unit
    sup_ids = {str(x) for x in sup.index}
    served: dict[str, set[str]] = {}
    for a, b in routes:
        if a in sup_ids and a not in stores:
            served.setdefault(a, set()).add(b)
    first = lambda mask: days[np.argmax(mask)] if mask.any() else pd.NaT

    rows, sims = [], {}
    for _, r in inv.iterrows():
        key = (r.item_id, r.store_id)
        if key not in grid.index or r.item_id not in items.index:
            rows.append({"item_id": r.item_id, "store_id": r.store_id, "status": "NO DATA", "on_hand": _f(r.on_hand),
                         "reason": "no forecast" if key not in grid.index else "item not in item master"})
            continue
        it = items.loc[r.item_id]
        sid = it.supplier_id
        s = sup.loc[sid] if sid in sup.index else pd.Series(dtype=object)
        raw = grid.loc[key].to_numpy(dtype=float)
        n_fc = int(np.isfinite(raw).sum())
        if n_fc == 0:
            rows.append({"item_id": r.item_id, "store_id": r.store_id, "status": "NO DATA", "on_hand": _f(r.on_hand),
                         "reason": "no forecast"})
            continue
        avg = float(np.nanmean(raw))
        daily = np.where(np.isfinite(raw), raw, avg)  # days without a forecast take the average of the days with one
        lt = _f(r.get("lead_time_days"), np.nan)
        lt = lt if lt > 0 else _f(it.get("lead_time_days"), 7.0)
        on_hand, on_order = _f(r.on_hand), _f(r.get("on_order"))
        eta = pd.Timestamp(r.get("on_order_eta")) if on_order and pd.notna(r.get("on_order_eta")) \
            else snap + pd.Timedelta(days=lt)
        idx = max(0, (eta.normalize() - days[0]).days)
        arrivals = np.zeros(len(days))
        if idx < len(days):
            arrivals[idx] = on_order
        end, lost = _simulate(on_hand, arrivals, daily)
        sims[key] = (on_hand, arrivals, daily)

        n = max(0, ceil(lt) - 1)                       # whole days of sales before a new order arrives
        if n < len(days):
            left = (end[n - 1] if n else on_hand) + arrivals[n]   # incl. a delivery landing the same day
            short = float(lost[:n].sum())
        else:                                          # lead time beyond the forecast: carry the average on
            extra = avg * (n - len(days))
            left, short = max(end[-1] - extra, 0.0), float(lost.sum()) + max(extra - end[-1], 0.0)
            if len(days) <= idx <= n:
                left += on_order
        safety, over_line = safety_d * avg, over_d * avg
        position = on_hand + on_order
        gap = max(0.0, safety - left)
        if avg <= 0:
            status = "OVERSTOCK" if position > 0 else "OK"   # no demand expected: all of it is spare
        elif short > 1e-6:
            status = "CRITICAL"
        elif left < safety:
            status = "REORDER"
        elif position > over_line:
            status = "OVERSTOCK"
        else:
            status = "OK"

        unit_cost = _f(it.unit_cost)
        hold = _f(it.get("holding_cost"), 0.0) or rate * unit_cost
        order_cost = _f(s.get("order_cost"))
        freight = routes.get((str(sid), str(r.store_id)), _f(s.get("freight_per_unit")))
        serves = not (str(sid) in served and str(r.store_id) not in served[str(sid)])
        price = _f(it.get("unit_price"), unit_cost / 0.754)
        rows.append({
            "item_id": r.item_id, "store_id": r.store_id, "supplier_id": sid, "status": status,
            "on_hand": on_hand, "on_order": on_order, "avg_daily_forecast": round(avg, 2),
            "weekly_forecast": round(avg * 7, 2),        # only for comparing forecasts (agent.forecasts.annotate)
            "days_of_supply": round(on_hand / avg, 1) if avg > 0 else np.inf,
            "days_of_cover": round(position / avg, 1) if avg > 0 else np.inf,
            "days_at_delivery": round(left / avg, 1) if avg > 0 else np.inf,
            "stock_at_delivery": round(left, 1),
            "open_after_delivery": float(on_order) if on_order and idx > n else 0.0,   # on order, lands later
            "safety_stock": round(safety, 1), "overstock_line": over_line, "lead_time_days": lt,
            "stockout_date": first(lost > 1e-6), "below_safety_date": first(end < safety) if avg > 0 else pd.NaT,
            "need_units": round(gap, 1) if status in NEEDS else 0.0,
            "excess_units": float(floor(max(0.0, position - over_line))) if status == "OVERSTOCK" else 0.0,
            # what this store could give another one: the stock on its shelf above the fixed line
            "can_give": float(floor(max(0.0, on_hand - keep_days * avg))) if avg > 0 else float(floor(on_hand)),
            "short_units_before_order": round(short, 1), "forecast_days": n_fc,
            "unit_cost": unit_cost, "unit_price": price, "holding_cost": round(hold, 4),
            "case_pack": int(_f(it.get("case_pack"), 1)) or 1, "moq": int(_f(it.moq, 1)),
            "order_fee": order_cost, "freight_unit": round(freight, 4), "buy_unit_cost": round(unit_cost + freight, 4),
            "lost_sales_risk": round(short * price, 2), "supplier_serves": serves,
        })
    pos = pd.DataFrame(rows)
    ok = pos[pos.status != "NO DATA"].copy()
    if ok.empty:                                     # nothing to plan: report the gaps, order nothing
        empty = pd.DataFrame()
        return {"snapshot": pd.DataFrame({"snapshot_date": [snap.date()]}), "positions": pos,
                "order_lines": empty, "purchase_orders": empty, "transfers": empty, "overstock": empty,
                "notes": pd.DataFrame({"note": ["No item-store position has both a forecast and an item record."]})}

    # EOQ per line: the supplier's order fee is shared by the lines that need an order
    ok["supplier_serves"] = ok.supplier_serves.fillna(True).astype(bool)
    lines_needing = ok[ok.status.isin(NEEDS) & ok.supplier_serves].groupby("supplier_id").size()
    ok["order_cost_share"] = (ok.order_fee / ok.supplier_id.map(lines_needing).fillna(1).clip(lower=1)).round(2)
    d = ok.avg_daily_forecast * 365
    ok["eoq"] = np.where((ok.holding_cost > 0) & (ok.order_cost_share > 0) & (d > 0),
                         np.sqrt(2 * d * ok.order_cost_share / ok.holding_cost.where(ok.holding_cost > 0, 1)), 0.0).round(1)

    # 4a. move stock from stores above the fixed line where it is cheaper than buying
    transfers = []
    ok["transfer_in"] = 0.0
    give = {(a, b): e for a, b, e in zip(ok.item_id, ok.store_id, ok.can_give) if e >= 2}
    got: set[tuple[str, str]] = set()               # a store that receives an item does not give it in this plan
    if not store_routes and ok.status.isin(NEEDS).any() and len(give):
        notes.append("No store-to-store transport costs in the file, so no transfers were planned.")
    order = ok[ok.status.isin(NEEDS)].assign(_rank=lambda d: (d.status != "CRITICAL").astype(int)) \
        .sort_values(["_rank", "lost_sales_risk", "need_units"], ascending=[True, False, False])
    for i, r in order.iterrows():
        gap = r.need_units
        if gap <= 0:
            continue
        if any(t["from_store"] == r.store_id and t["item_id"] == r.item_id for t in transfers):
            continue                                     # it already gave this item: it does not also receive it
        donors = []
        for (item, frm), spare in give.items():
            if item != r.item_id or frm == r.store_id or spare < 2 or (item, frm) in got:
                continue
            cost = store_routes.get((str(frm), str(r.store_id)))
            if cost is None or cost >= r.buy_unit_cost:        # no route (or no costs at all), or buying is cheaper
                continue
            donors.append((cost, -spare, frm))
        if not donors:
            continue
        avail = sum(floor(give[(r.item_id, frm)]) for _, _, frm in donors)
        smallest_order = max(r.eoq, r.moq)
        # covering the whole gap avoids an order; otherwise move only what an order would not cover anyway
        want = ceil(gap) if avail >= ceil(gap) else floor(max(0.0, gap - smallest_order))
        for cost, _, frm in sorted(donors):
            q = float(min(floor(give[(r.item_id, frm)]), want))
            if q < 2:                                    # not worth a truck stop
                continue
            got.add((r.item_id, r.store_id))
            transfers.append({"item_id": r.item_id, "from_store": frm, "to_store": r.store_id, "units": q,
                              "value": round(q * r.unit_cost, 2), "cost_per_unit": cost,
                              "transport_cost": round(q * cost, 2),
                              "buy_cost": round(q * r.buy_unit_cost, 2)})
            give[(r.item_id, frm)] -= q
            want -= q
            ok.loc[i, "transfer_in"] += q
            if want < 2:
                break
    # sales still at risk once this plan's transfers arrive (next day): what the manager really has to worry about
    risk_after = []
    for r in ok.itertuples():
        if r.transfer_in > 0 and (r.item_id, r.store_id) in sims and r.short_units_before_order > 0:
            oh, arr, dl = sims[(r.item_id, r.store_id)]
            arr = arr.copy()
            arr[0] += r.transfer_in
            _, lost2 = _simulate(oh, arr, dl)
            n2 = max(0, ceil(r.lead_time_days) - 1)
            risk_after.append(round(float(lost2[:n2].sum()) * r.unit_price, 2))
        else:
            risk_after.append(r.lost_sales_risk)
    ok["risk_after_transfers"] = risk_after
    moved = pd.DataFrame(transfers).groupby(["item_id", "from_store"]).units.sum().to_dict() if transfers else {}
    ok["moved_out"] = [float(moved.get((a, b), 0.0)) for a, b in zip(ok.item_id, ok.store_id)]
    ok["excess_after_transfers"] = [max(0.0, e - moved.get((a, b), 0.0)) for a, b, e in
                                    zip(ok.item_id, ok.store_id, ok.excess_units)]

    # EOQ again, now that transfers are known: the order fee is shared by the lines that still need an order
    rest_ = ok.need_units - ok.transfer_in
    still = ok[ok.status.isin(NEEDS) & (rest_ >= 1) & ok.supplier_serves].groupby("supplier_id").size()
    ok["order_cost_share"] = (ok.order_fee / ok.supplier_id.map(still).fillna(1).clip(lower=1)).round(2)
    ok["eoq"] = np.where((ok.holding_cost > 0) & (ok.order_cost_share > 0) & (d > 0),
                         np.sqrt(2 * d * ok.order_cost_share / ok.holding_cost.where(ok.holding_cost > 0, 1)), 0.0).round(1)
    # EOQ never fills a store past the overstock line (MOQ still may: that is flagged)
    room = (ok.overstock_line - ok.stock_at_delivery - ok.open_after_delivery - ok.transfer_in).clip(lower=0)
    ok["eoq_capped"] = ok.eoq > room
    ok["eoq"] = np.minimum(ok.eoq, room).round(1)

    # 4b. order quantities: max(EOQ, MOQ, gap), whole cases
    def qty(r):
        if r.status not in NEEDS or not r.supplier_serves:
            return 0, ""
        rest = r.need_units - r.transfer_in
        if rest <= 0 or (r.transfer_in > 0 and rest < 1):   # the transfer covered it
            return 0, ""
        basis = max((r.eoq, "EOQ"), (float(r.moq), "MOQ"), (rest, "gap"))
        return int(ceil(basis[0] / r.case_pack) * r.case_pack), basis[1]
    q = ok.apply(qty, axis=1, result_type="expand")
    ok["order_units"], ok["order_basis"] = q[0].astype(int), q[1]
    ok["order_value"] = (ok.order_units * ok.unit_cost).round(2)
    ok["moq_overstock"] = (ok.order_units > 0) & (ok.stock_at_delivery + ok.open_after_delivery + ok.transfer_in
                                                  + ok.order_units > ok.overstock_line)
    ok["overstock_line"] = ok.overstock_line.round(1)          # exact until here, shown to one decimal like safety stock
    rest = (ok.need_units - ok.transfer_in).clip(lower=0)
    ok["moq_note"] = np.where((ok.order_units > 0) & (ok.moq > 3 * rest) & (ok.order_basis == "MOQ"),
                              "MOQ " + ok.moq.astype(str) + " units vs need " + rest.round(0).astype(int).astype(str), "")
    ok["excess_value"] = (ok.excess_after_transfers * ok.unit_cost).round(2)
    unserved = ok[ok.status.isin(NEEDS) & ~ok.supplier_serves & ((ok.need_units - ok.transfer_in) >= 1)]
    groups = list(unserved.groupby(["supplier_id", "store_id"]).item_id)
    for (sid, st), its in groups[:4]:
        its = sorted(its.astype(str))
        notes.append(f"{sid} has no route to {st} in the transport sheet: {', '.join(its[:3])}"
                     + (f" and {len(its) - 3} more" if len(its) > 3 else "") + f" at {st} not ordered.")
    if len(groups) > 4:
        notes.append(f"{len(groups) - 4} more supplier-store pairs have no route and were not ordered.")

    # 5. one purchase order per supplier
    lines = ok[ok.order_units > 0]
    pos_rows = []
    for sid, g in lines.groupby("supplier_id"):
        s = sup.loc[sid] if sid in sup.index else pd.Series(dtype=object)
        units = int(g.order_units.sum())
        merch = round(float(g.order_value.sum()), 2)
        fee = _f(s.get("order_cost"))
        freight = round(float((g.order_units * g.freight_unit).sum()), 2)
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
            "overstock": ok[(ok.status == "OVERSTOCK") & (ok.excess_after_transfers >= 1)],
            "notes": pd.DataFrame({"note": notes + [
                f"{int((ok.forecast_days < 21).sum())} item-store positions have fewer than 21 forecast days; "
                "the missing days use the average of the others."] * bool((ok.forecast_days < 21).any()) + _unplanned(pos)})}
