"""Tools the chat agent can call. Read tools look things up or re-run the plan on a copy (what-if); action tools
only PROPOSE: the person confirms in the UI and the API runs the action with the usual role checks.

Every tool returns {"summary": str, ...}; an optional "table" ({"title", "columns", "rows"}) is shown to the person.
"""
import json
from functools import lru_cache
from pathlib import Path

import numpy as np
import pandas as pd

from . import brief, forecasts, store
from .emails import KIND_LABEL
from .engine import _routes, plan as make_plan

TABLES = ("inventory", "forecast", "items", "suppliers", "contacts", "transport")


def _run(run_id=None) -> int:
    if run_id:
        return int(run_id)
    r = store.runs()
    if r.empty:
        raise ValueError("no run yet: upload a stock count first")
    return int(r.iloc[0].id)


def _params(rid) -> dict:
    return json.loads(store.runs().set_index("id").loc[rid, "params"])


def _pos(rid) -> pd.DataFrame:
    return brief.cols_days(store.run_table(rid, "positions"))      # plans saved in weeks read in days


def _d(x):
    return str(x)[:10] if pd.notna(x) and str(x) not in ("None", "NaT") else None


def _table(title, cols, rows):
    return {"title": title, "columns": cols, "rows": rows}


# ---------------- read tools ----------------
def plan_overview(run_id=None) -> dict:
    rid = _run(run_id)
    sm = brief.summary(rid)
    pos = _pos(rid)
    pos = pos.assign(risk_now=pos.get("risk_after_transfers", pos.lost_sales_risk))
    by_store = pos.groupby("store_id").agg(risk=("risk_now", "sum"),
                                           critical=("status", lambda s: int((s == "CRITICAL").sum())),
                                           excess=("excess_value", "sum")).round(0).reset_index()
    run = store.runs().set_index("id").loc[rid]
    fc = (json.loads(run.summary or "{}") if isinstance(run.get("summary"), str) else {}).get("forecast") or {}
    rp = brief.run_params(rid)
    sd, od = brief.run_days(rid)
    rules = (f" Rules (days of stock = units / average daily forecast): reorder when stock at delivery is below {sd:g} "
             f"days of stock; overstock above {od:g} days; an order line is the largest of EOQ, the "
             "supplier's minimum (MOQ) and the gap to safety stock, rounded up to whole cases, unless a transfer from a "
             f"store with more than {brief.keep_days(rid):g} days of stock covers it more cheaply; orders over "
             f"${float(rp.get('approval_threshold', 1000)):,.0f} "
             "need the line manager" + (f"; orders up to ${float(rp.get('auto_po_limit', 0)):,.0f} go out on their own"
                                        if rp.get("auto_enabled", 1) and float(rp.get("auto_po_limit", 0) or 0) > 0 else "")
             + ".")
    return {"summary": f"Run {rid}: {sm['positions']} positions, {sm['critical']} run out before delivery "
                       f"(${sm.get('risk_after', sm['risk']):,.0f} still at risk after the plan's transfers), {sm['pos']} orders (${sm['po_total']:,.0f}), "
                       f"{sm['transfers']} stores sending stock, {sm['auto']} messages sent automatically."
                       + (f" Forecast used: {fc['used']}" + (f", from {fc['source']}" if fc.get("source") else "")
                          + f" ({fc.get('why', '')})." if fc.get("used") else "") + rules
                       + _replay(run, sm),
            "run": rid, "status_counts": pos.status.value_counts().to_dict(),
            "table": _table("By store", ["Store", "Run out first", "Sales at risk after transfers",
                                         f"Above {od:g} days"],
                            [[r.store_id, int(r.critical), f"${r.risk:,.0f}", f"${r.excess:,.0f}"] for r in by_store.itertuples()])}


REPLAY = Path(__file__).resolve().parents[1] / "eval" / "results_replay.csv"


def _replay(run, sm) -> str:
    """The replay on what really sold (eval/replay.py), but only when this plan is the one it replayed: the sample
    workbook, the same stock count and the same order total (other rules or another file would give other numbers)."""
    try:
        if str(run.get("source_name")) != "dummy_data_filled.xlsx" or str(run.get("snapshot_date"))[:10] != "2016-03-31":
            return ""
        df = pd.read_csv(REPLAY)
        app = df[df.plan.str.contains("the app's choice", regex=False)].iloc[0]
        if abs(float(app.ordered) - float(sm["po_total"])) > 1:
            return ""
        none = df[df.plan == "Do nothing"].iloc[0]
        base = df[df.plan.str.contains("28-day", regex=False)].iloc[0]
    except (OSError, IndexError, KeyError, ValueError):
        return ""
    return (f" Replay of this plan on what really sold in the 4 weeks after the stock count (M5 sales, eval/replay.md): "
            f"doing nothing loses {int(none.lost_units):,} units (${none.lost_sales:,.0f}); this plan loses "
            f"{int(app.lost_units):,} units (${app.lost_sales:,.0f}) ordering ${app.ordered:,.0f} plus ${app.transport:,.0f} "
            f"of transport; the 28-day-average baseline loses {int(base.lost_units):,} units (${base.lost_sales:,.0f}) "
            f"and orders ${base.ordered:,.0f}.")


def _order_math(r, rid) -> str:
    """How the plan set this line, step by step, from the plan's own numbers."""
    sd = brief.run_days(rid)[0]
    f = lambda x, n=0: f"{float(x):,.{n}f}" if pd.notna(x) else "?"   # noqa: E731
    rest = max(0.0, float(r.need_units or 0) - float(r.transfer_in or 0))
    out = [f"{r.item_id} at {r.store_id}, supplier {r.supplier_id}: {f(r.on_hand)} on hand + {f(r.on_order)} on order; "
           f"forecast {f(r.avg_daily_forecast, 2)} a day.",
           f"Lead time {f(r.lead_time_days)} days, so stock when a new delivery can arrive is {f(r.stock_at_delivery)} units "
           f"({f(r.days_at_delivery, 1)} days of stock)" + (f"; it runs out on {_d(r.stockout_date)}" if _d(r.stockout_date) else "") + ".",
           f"Safety stock is {sd:g} days x {f(r.avg_daily_forecast, 2)} a day = {f(r.safety_stock)} units, so the gap is "
           f"{f(r.need_units)} units" + (f"; a transfer brings {f(r.transfer_in)} of them, leaving {f(rest)}"
                                         if float(r.transfer_in or 0) > 0 else "") + "."]
    if int(r.order_units or 0) > 0:
        out.append(f"EOQ is {f(r.eoq)} units (its share of the ${f(r.order_fee)} order fee: ${f(r.order_cost_share, 2)}; "
                   f"holding ${f(r.holding_cost, 3)} a unit a year"
                   + ("; capped so the store stays under the overstock line" if bool(r.eoq_capped) else "")
                   + f"). The order is the largest of EOQ {f(r.eoq)}, the supplier's minimum {f(r.moq)} and the gap {f(rest)}"
                   f" (here: {r.order_basis}), rounded up to whole cases of {f(r.case_pack)}: {int(r.order_units)} units = "
                   f"{int(r.order_units) // max(int(r.case_pack or 1), 1)} cases, ${f(r.order_value, 2)} at ${f(r.unit_cost, 2)}.")
    else:
        out.append("Nothing is ordered for this line" + (" (the transfer covers the gap)." if float(r.transfer_in or 0) > 0 else "."))
    return " ".join(out)


SORTS = {"sales_at_risk": ("risk_now", False), "days_left": ("days_of_supply", True),
         "excess": ("excess_value", False), "order": ("order_units", False)}


def find_positions(status=None, store_id=None, item_id=None, sort_by="sales_at_risk", limit=8, run_id=None) -> dict:
    rid = _run(run_id)
    p = _pos(rid)
    p = p.assign(risk_now=p.get("risk_after_transfers", p.lost_sales_risk))
    if status:
        p = p[p.status == status.upper()]
    if store_id:
        p = p[p.store_id == store_id.upper()]
    if item_id:
        p = p[p.item_id == item_id.upper()]
    col, asc = SORTS.get(sort_by, SORTS["sales_at_risk"])
    p = p.sort_values(col, ascending=asc).head(int(limit or 8))
    rows = [[r.item_id, r.store_id, r.status.lower().replace("critical", "runs out first"), int(r.on_hand),
             round(float(r.avg_daily_forecast), 1),
             round(float(r.days_of_supply), 1) if pd.notna(r.days_of_supply) else None, _d(r.stockout_date),
             int(r.transfer_in), int(r.order_units), round(float(r.risk_now), 2)] for r in p.itertuples()]
    detail = _order_math(p.iloc[0], rid) if item_id and store_id and len(p) == 1 else None
    return {"summary": f"{len(rows)} position(s)" + (f" with status {status}" if status else "")
                       + (f" in {store_id}" if store_id else "") + (f" for {item_id}" if item_id else ""),
            **({"how_the_quantity_was_set": detail} if detail else {}),
            "rows": rows,
            "table": _table("Positions", ["Item", "Store", "Status", "On hand", "Sells/day", "Days left", "Runs out",
                                          "Moved in", "Ordered", "Sales at risk $"], rows)}


def what_if(supplier_id=None, extra_lead_days=0, demand_change_pct=0, safety_days=None, store_id=None,
            run_id=None) -> dict:
    """Re-run the plan on a copy of the run's inputs with one change; nothing is saved or sent."""
    rid = _run(run_id)
    t = {k: store.run_table(rid, f"input_{k}") for k in TABLES}
    used = store.run_table(rid, "forecast_used")
    if len(used):                                      # the model the plan used, not every model in the sheet
        t["forecast"] = used
    params = _params(rid)
    changes = []
    if supplier_id and extra_lead_days:
        sup = supplier_id.upper()
        if sup not in set(t["items"].supplier_id):
            return {"summary": f"No supplier {supplier_id} in this run; suppliers are {sorted(set(t['items'].supplier_id))}."}
        mine = t["items"].supplier_id == sup
        t["items"].loc[mine, "lead_time_days"] = t["items"].loc[mine, "lead_time_days"].fillna(7) + int(extra_lead_days)
        inv = t["inventory"]
        if "lead_time_days" in inv:                      # store-level lead times override the item's
            m2 = inv.item_id.isin(set(t["items"].loc[mine, "item_id"])) & inv.lead_time_days.notna()
            inv.loc[m2, "lead_time_days"] += int(extra_lead_days)
        changes.append(f"{sup} lead time +{int(extra_lead_days)} days")
    if demand_change_pct:
        m = t["forecast"].store_id == store_id.upper() if store_id else slice(None)
        t["forecast"].loc[m, "forecast_units"] *= 1 + float(demand_change_pct) / 100
        changes.append(f"demand {float(demand_change_pct):+g}%" + (f" in {store_id}" if store_id else ""))
    if safety_days:
        params["safety_days"] = float(safety_days)
        changes.append(f"safety stock {float(safety_days):g} days")
    if not changes:
        return {"summary": "Say what to change: a supplier delay, a demand change or the safety stock in days."}
    risk = lambda d: d.assign(lost_sales_risk=d.get("risk_after_transfers", d.lost_sales_risk))   # as on Home  # noqa: E731
    base = risk(_pos(rid)).set_index(["item_id", "store_id"])
    new = risk(make_plan(t, params)["positions"]).set_index(["item_id", "store_id"])
    j = new.join(base[["status", "lost_sales_risk", "order_units", "stockout_date"]], rsuffix="_base")
    worse = j[(j.status == "CRITICAL") & (j.status_base != "CRITICAL")]
    delta = j.lost_sales_risk - j.lost_sales_risk_base
    hit = j.assign(delta=delta)[delta > 0.5].sort_values("delta", ascending=False)   # assign first: an empty
    # frame given a Series column takes the Series' index
    rows = [[i, s, r.status_base.lower(), r.status.lower(), _d(r.stockout_date), round(float(r.delta), 2)]
            for (i, s), r in hit.head(8).iterrows()]
    order_delta = int(new.order_units.sum() - base.order_units.sum())
    return {"summary": f"With {', '.join(changes)}: {len(worse)} more position(s) run out before delivery; "
                       f"sales at risk after transfers ${float(new.lost_sales_risk.sum()):,.0f} vs ${float(base.lost_sales_risk.sum()):,.0f} "
                       f"now; units ordered {order_delta:+d}.",
            "changes": changes, "newly_critical": [f"{i}·{s}" for (i, s) in worse.index],
            "extra_risk": round(float(new.lost_sales_risk.sum() - base.lost_sales_risk.sum()), 2),
            "table": _table("Positions hit by the change", ["Item", "Store", "Now", "With the change", "Runs out",
                                                            "Extra at risk $"], rows)}


def _store_routes(rid) -> dict[tuple[str, str], float]:
    """Store-to-store transport costs listed in the run's transport sheet (stock can only move along these)."""
    stores_ = set(_pos(rid).store_id.astype(str))
    return {k: v for k, v in _routes(store.run_table(rid, "input_transport")).items() if k[0] in stores_}


def find_spare_stock(item_id, to_store=None, run_id=None) -> dict:
    rid = _run(run_id)
    p = _pos(rid)
    p = p[p.item_id == item_id.upper()]
    if p.empty:
        return {"summary": f"{item_id} is not in this run."}
    keep = float(_params(rid).get("transfer_keep_days", 10))      # the team's fixed line, in days of stock
    tr = store.run_table(rid, "transfers")
    out_ = tr[tr.item_id == item_id.upper()].groupby("from_store").units.sum() if len(tr) else pd.Series(dtype=float)
    p = p.assign(spare=(p.on_hand - p.avg_daily_forecast * keep - p.store_id.map(out_).fillna(0))
                 .clip(lower=0).astype(int))
    dest = (to_store or "").upper()
    routes = _store_routes(rid)
    p = p[p.store_id != dest]
    if dest:                                     # only stores that can actually send to it (routes stay inside a state)
        p = p.assign(route=[routes.get((str(s), dest)) for s in p.store_id])
        cut = p[p.route.isna() & (p.spare > 0)]
        p = p[p.route.notna()]
    rows = [[r.store_id, int(r.on_hand), round(float(r.avg_daily_forecast), 1),
             round(float(r.days_of_supply)) if pd.notna(r.days_of_supply) and np.isfinite(r.days_of_supply) else None,
             int(r.spare)]
            + ([round(float(r.route), 2)] if dest else [])
            for r in p.sort_values("spare", ascending=False).itertuples()]
    head = f"Spare stock of {item_id} (on the shelf above {keep:g} days of stock, after planned transfers)"
    if dest:
        head += f" in stores with a transport route to {dest}"
        if not rows:
            head = f"No store has a transport route to {dest} in the file"
    summary = head + (": " + ", ".join(f"{r[0]} {r[4]}" for r in rows) + "." if rows else ".")
    if dest and len(cut):
        summary += (" Not reachable (no route, e.g. another state): "
                    + ", ".join(f"{r.store_id} {int(r.spare)}" for r in cut.sort_values("spare", ascending=False).itertuples())
                    + ".")
    cols = ["Store", "On hand", "Sells/day", "Days of stock", "Spare units"] + (["Transport $/unit"] if dest else [])
    return {"summary": summary, "table": _table(f"Spare {item_id}", cols, rows)}


@lru_cache(maxsize=4)
def _sales(rid, created_at: str) -> pd.DataFrame:
    """Daily units sold per item and store from the run's own file (actual_units up to the stock count)."""
    fc = store.run_table(rid, "input_forecast")
    r = store.runs().set_index("id")
    snap = pd.Timestamp(r.loc[rid, "snapshot_date"]).normalize() if rid in r.index else None
    if fc is None or not len(fc) or "actual_units" not in fc or snap is None:
        return pd.DataFrame(columns=["item_id", "store_id", "date", "units"])
    fc = fc.assign(actual_units=pd.to_numeric(fc.actual_units, errors="coerce"))
    if fc.actual_units.isna().all():
        return pd.DataFrame(columns=["item_id", "store_id", "date", "units"])
    return forecasts._actuals(forecasts._clean(fc), snap).rename("units").reset_index()


def sales_history(item_id, weeks=8, run_id=None) -> dict:
    rid = _run(run_id)
    r = store.runs().set_index("id")
    s = _sales(rid, str(r.loc[rid, "created_at"]))
    h = s[s.item_id.astype(str) == item_id.upper()] if len(s) else s
    if h.empty:
        return {"summary": f"The uploaded file has no past sales (actual_units) for {item_id}."}
    h = h.assign(date=pd.to_datetime(h.date))
    h = h[h.date > h.date.max() - pd.Timedelta(weeks=int(weeks or 8))]
    w = h.assign(week=h.date.dt.to_period("W").dt.start_time).pivot_table(index="week", columns="store_id",
                                                                          values="units", aggfunc="sum").fillna(0)
    rows = [[str(i.date())] + [int(v) for v in r_] for i, r_ in w.iterrows()]
    return {"summary": f"Weekly units sold of {item_id} over the last {weeks} weeks (from the uploaded file): "
                       + ", ".join(f"{c} avg {w[c].mean():.0f}/week" for c in w.columns),
            "table": _table(f"{item_id} weekly sales", ["Week"] + list(w.columns), rows)}


def waiting_for_people(run_id=None) -> dict:
    rid = _run(run_id)
    cards = brief.decide("admin", rid)
    s = store.settings()
    msgs = store.messages(run_id=rid)
    by_id = {int(r["id"]): r for r in msgs.to_dict("records")} if len(msgs) else {}

    def route(c) -> str:                          # who signs it off, in order, and why
        if c["status"] == "pending_manager":
            return "the line manager now (the operator already approved it)"
        r = by_id.get(int(c["id"]))
        if r is not None and brief.needs_mgr(r, s):
            why = (f"over the ${float(s['approval_threshold']):,.0f} limit" if r.get("kind") == "supplier_po"
                   else "transfers and overstock plans always need both")
            return f"the operator, then the line manager ({why})"
        return "the operator only"
    rows = [[c["id"], c["title"], c["value"], "line manager" if c["status"] == "pending_manager" else "operator", c["why"][:90]]
            for c in cards]
    tot: dict[str, list] = {}                     # totals worked out here, so the model never adds amounts itself
    for c in cards:
        r = by_id.get(int(c["id"]))
        f = json.loads(r["facts"]) if r is not None and isinstance(r.get("facts"), str) else {}
        t = tot.setdefault(c["kind"], [0, 0.0])
        t[0] += 1
        t[1] += float((f.get("transport_cost") if c["kind"] == "transfer" else f.get("total")) or 0)
    parts = [f"{n} order(s), ${v:,.0f} in total" if k == "supplier_po" else
             f"{n} transfer(s), ${v:,.0f} in transport" if k == "transfer" else f"{n} {k.replace('_', ' ')}(s)"
             for k, (n, v) in tot.items()]
    return {"summary": f"{len(cards)} item(s) wait for a person in run {rid}" + (f": {'; '.join(parts)}" if parts else "")
                       + ". Quote these totals; don't add up the amounts yourself.",
            "items": [{**{k: c[k] for k in ("id", "title", "value", "status", "kind", "why")}, "sign_off": route(c)}
                      for c in cards],
            "table": _table("Waiting for a person", ["#", "What", "Amount", "Who", "Why"], rows)}


def supplier_status(run_id=None) -> dict:
    rid = _run(run_id)
    m = store.messages(run_id=rid)
    m = m[m.kind == "supplier_po"]
    txt = lambda v: str(v) if isinstance(v, str) and v else ""   # noqa: E731  (blank cells come back as NaN)
    allm = store.messages(run_id=rid)
    how = lambda r: (f"automatically: {txt(r.auto_reason)}" if txt(r.auto_reason) else          # noqa: E731
                     f"approved by {txt(r.approved_by) or txt(r.submitted_by)}" if r.status == "sent" else "–")
    fx = lambda r: json.loads(r.facts or "{}")                                                  # noqa: E731
    rows = [[r.ref, fx(r).get("supplier"), fx(r).get("units"), f"${float(fx(r).get('total', 0)):,.0f}",
             r.status.replace("_", " "), how(r), txt(r.supplier_status) or "–", txt(r.supplier_note)[:80]]
            for r in m.itertuples()]
    auto = allm[(allm.status == "sent") & allm.auto_reason.fillna("").astype(str).str.len().gt(0)] if len(allm) else allm
    by_kind = "; ".join(f"{n} {KIND_LABEL.get(k, k).lower()}{'' if n == 1 else 's'} ({txt(g.auto_reason.iloc[0])})"
                        for k, g in auto.groupby("kind") for n in [len(g)]) if len(auto) else "nothing"
    return {"summary": f"{len(rows)} purchase order(s) in run {rid}. Sent automatically by the admin's rules: {by_kind}.",
            "table": _table("Purchase orders", ["Order", "Supplier", "Units", "Value", "Status", "How it went out",
                                               "Supplier says", "Note"], rows)}


# ---------------- action tools: proposals only ----------------
def propose_transfer(item_id, from_store, to_store, units, reason="", run_id=None) -> dict:
    rid = _run(run_id)
    spare_info = find_spare_stock(item_id, to_store, rid)
    p = _pos(rid)
    src = p[(p.item_id == item_id.upper()) & (p.store_id == from_store.upper())]
    if src.empty:
        return {"summary": f"{item_id} is not stocked at {from_store}."}
    if from_store.upper() == to_store.upper():
        return {"summary": f"{from_store.upper()} can't send stock to itself."}
    route = _store_routes(rid).get((from_store.upper(), to_store.upper()))
    if route is None:
        return {"summary": f"No transfer route from {from_store.upper()} to {to_store.upper()} in the transport sheet "
                           "(stock only moves between stores with a listed route, which are inside one state). "
                           "Nothing was proposed.", "spare_check": spare_info["summary"]}
    units = int(units)
    s = src.iloc[0]
    value = round(units * float(route), 2)                 # what moving them costs, as the drafted transfer records
    tr = store.run_table(rid, "transfers")
    planned_out = int(tr[(tr.item_id == item_id.upper()) & (tr.from_store == from_store.upper())].units.sum()) if len(tr) else 0
    left = float(s.on_hand - planned_out - units)
    days_left = left / max(float(s.avg_daily_forecast), 0.01)
    keep = float(_params(rid).get("transfer_keep_days", 10))
    spare = max(0, int(s.on_hand - planned_out - float(s.avg_daily_forecast) * keep))
    check = (f"{from_store.upper()} keeps {days_left:.0f} days of stock afterwards"
             + (f"; this is {units - spare} units more than its spare stock ({spare}), so it would dip below "
                f"{keep:g} days" if units > spare else "; within its spare stock"))
    return {"summary": f"Proposal ready (not done): move {units} units of {item_id} from {from_store} to {to_store} "
                       f"(${value:,.2f} in transport). {check}. The person must confirm; then the line manager approves.",
            "proposal": {"action": "draft_transfer", "title": f"Draft a transfer: {units} units of {item_id.upper()} "
                                                              f"from {from_store.upper()} to {to_store.upper()}",
                         "detail": (reason.rstrip(". ") + ". " if reason else "") + check + ". It goes to your Inbox "
                                   "and then to the line manager; nothing is sent until both approve.",
                         "warning": units > spare,
                         "args": {"run_id": rid, "item_id": item_id.upper(), "from_store": from_store.upper(),
                                  "to_store": to_store.upper(), "units": units, "reason": reason},
                         "confirm": "Draft it", "value": f"${value:,.0f}"},
            "spare_check": spare_info["summary"]}


def propose_approval(message_id) -> dict:
    try:
        m = store.message(int(message_id))
    except (TypeError, ValueError):
        return {"summary": f"No message {message_id}."}
    c = brief.describe(m)
    nxt = ("send it" if m["status"] == "pending_manager" else
           "submit it to the line manager" if m["needs_manager"] else "send it")
    return {"summary": f"Proposed: approve '{c['title']}' ({c['value']}) and {nxt}. Waiting for the person to confirm.",
            "proposal": {"action": "approve", "title": f"Approve: {c['title']}", "value": c["value"],
                         "detail": f"I will {nxt}. {c['why']}", "args": {"message_id": int(message_id)},
                         "confirm": "Approve"}}


REGISTRY = {
    "plan_overview": (plan_overview, "Totals of the latest plan, the forecast model used and its backtest error, "
                                     "the planning and approval rules in force, and a by-store breakdown.", {}),
    "find_positions": (find_positions, "List item-store positions, filtered and sorted. With both item_id and "
                                       "store_id: also how the plan set that line's quantity, step by step.", {
        "status": {"type": "string", "enum": ["CRITICAL", "REORDER", "OK", "OVERSTOCK"],
                   "description": "CRITICAL = runs out before any delivery can arrive"},
        "store_id": {"type": "string", "description": "e.g. CA_3"}, "item_id": {"type": "string"},
        "sort_by": {"type": "string", "enum": list(SORTS)}, "limit": {"type": "integer"}}),
    "what_if": (what_if, "Re-plan on a copy with one change (supplier delay, demand change, safety stock in days) and "
                         "compare with the current plan. Nothing is saved.", {
        "supplier_id": {"type": "string", "description": "a supplier ID from the items sheet"},
        "extra_lead_days": {"type": "integer"}, "demand_change_pct": {"type": "number"},
        "safety_days": {"type": "number", "description": "safety stock in days of stock, e.g. 28 or 56"},
        "store_id": {"type": "string"}}),
    "find_spare_stock": (find_spare_stock, "Which stores have spare stock of an item; with to_store, only the "
                                           "stores that have a transport route to it.", {
        "item_id": {"type": "string"}, "to_store": {"type": "string"}}),
    "sales_history": (sales_history, "Weekly units sold of an item by store, from the uploaded file's past sales.", {
        "item_id": {"type": "string"}, "weeks": {"type": "integer"}}),
    "waiting_for_people": (waiting_for_people, "Items waiting for the operator or line manager, with message ids.", {}),
    "supplier_status": (supplier_status, "Purchase orders, how each went out (the rule or the person who "
                                         "approved it), what suppliers replied, and what was sent automatically.", {}),
    "propose_transfer": (propose_transfer, "PROPOSE a store-to-store transfer draft. Does not act; the person "
                                           "confirms. Check spare stock first.", {
        "item_id": {"type": "string"}, "from_store": {"type": "string"}, "to_store": {"type": "string"},
        "units": {"type": "integer"}, "reason": {"type": "string"}}),
    "propose_approval": (propose_approval, "PROPOSE approving a waiting message (get ids from waiting_for_people). "
                                           "Does not act; the person confirms.", {"message_id": {"type": "integer"}}),
}
REQUIRED = {"find_spare_stock": ["item_id"], "sales_history": ["item_id"], "propose_approval": ["message_id"],
            "propose_transfer": ["item_id", "from_store", "to_store", "units"]}


def schemas() -> list[dict]:
    return [{"type": "function", "function": {"name": n, "description": d, "parameters": {
        "type": "object", "properties": props, "required": REQUIRED.get(n, [])}}}
            for n, (_, d, props) in REGISTRY.items()]


def call(name: str, args: dict) -> dict:
    if name not in REGISTRY:
        return {"summary": f"Unknown tool {name}."}
    fn = REGISTRY[name][0]
    allowed = set(REGISTRY[name][2]) | {"run_id"}
    try:
        return fn(**{k: v for k, v in (args or {}).items() if k in allowed and v not in (None, "")})
    except Exception as e:                                       # tools never crash the conversation
        return {"summary": f"{name} failed: {str(e)[:120]}"}
