"""Replay the plan on what really sold: April 1-28, 2016, after the 2016-03-31 stock count.

    python eval/replay.py            # writes eval/replay.md and eval/results_replay.csv

For each forecast the app can plan with (every model in the sample's forecast sheet and the two baselines), plan as the
app does, then run the four weeks day by day on the ACTUAL M5 sales: stock on hand + deliveries already on
order + the plan's orders (arriving after their lead time) + its transfers (arriving the next day) - actual
sales, where a sale the shelf cannot cover is lost. Also: doing nothing, and the same rules fed the actual
sales as their forecast (not an optimum: the rules, e.g. which stores may give stock, still apply).

This is a decision-level check ("what would each forecast have cost"), not a forecast-accuracy table.
"""
import sys
from math import ceil
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from agent import forecasts  # noqa: E402
from agent.engine import plan  # noqa: E402
from agent.mapping import map_workbook  # noqa: E402
from agent.schema import DEFAULTS  # noqa: E402

OUT = ROOT / "eval"
H = 28


def simulate(t: dict, actual: pd.DataFrame, snap, out: dict | None) -> dict:
    """Four weeks of actual sales against stock, deliveries on order, and the plan's orders and transfers."""
    days = pd.date_range(snap + pd.Timedelta(days=1), periods=H)
    inv = t["inventory"].copy()
    items = t["items"].set_index("item_id")
    act = actual.pivot_table(index=["item_id", "store_id"], columns="date", values="units", aggfunc="sum") \
        .reindex(columns=days).fillna(0.0)
    price = actual.groupby("item_id").sell_price.median()
    orders = {} if out is None or out["order_lines"].empty else \
        {(r.item_id, r.store_id): (int(r.order_units), float(r.lead_time_days)) for r in out["order_lines"].itertuples()}
    moves = {}
    if out is not None and len(out["transfers"]):
        for r in out["transfers"].itertuples():
            moves[(r.item_id, r.to_store)] = moves.get((r.item_id, r.to_store), 0) + r.units
            moves[(r.item_id, r.from_store)] = moves.get((r.item_id, r.from_store), 0) - r.units
    lost_units = lost_value = end_value = 0.0
    for r in inv.itertuples():
        key = (r.item_id, r.store_id)
        if key not in act.index or r.item_id not in items.index:
            continue
        demand = act.loc[key].to_numpy()
        arrive = np.zeros(H)
        lt = r.lead_time_days if pd.notna(getattr(r, "lead_time_days", np.nan)) else items.loc[r.item_id].lead_time_days
        if pd.notna(r.on_order) and r.on_order:
            eta = pd.Timestamp(r.on_order_eta) if pd.notna(r.on_order_eta) else snap + pd.Timedelta(days=float(lt))
            i = max(0, (eta.normalize() - days[0]).days)
            if i < H:
                arrive[i] += r.on_order
        if key in orders:
            q, olt = orders[key]
            i = ceil(olt) - 1
            if i < H:
                arrive[i] += q
        if moves.get(key):                         # transfers: out of the donor and into the store the next day
            arrive[0] += moves[key]
        s, cost = float(r.on_hand), float(items.loc[r.item_id].unit_cost)
        for d in range(H):
            s += arrive[d]
            sold = min(max(s, 0.0), demand[d])
            lost_units += demand[d] - sold
            lost_value += (demand[d] - sold) * float(price.get(r.item_id, cost / 0.754))
            s -= sold
        end_value += max(s, 0.0) * cost
    bought = float(out["purchase_orders"].total.sum()) if out is not None and len(out["purchase_orders"]) else 0.0
    moved = float(out["transfers"].transport_cost.sum()) if out is not None and len(out["transfers"]) else 0.0
    return {"lost_units": round(lost_units), "lost_sales": round(lost_value, 2), "ordered": round(bought, 2),
            "transport": round(moved, 2), "stock_at_end": round(end_value, 2)}


def main():
    maps = map_workbook(ROOT / "data" / "dummy_data_filled.xlsx", use_llm=False)
    t = {k: v.data for k, v in maps.items()}
    snap = forecasts.snapshot_of(t)
    s = pd.read_csv(ROOT / "data" / "m5" / "sales.csv.gz", parse_dates=["date"], dtype={"event_name_1": str})
    actual = s[s.after_snapshot & s.item_id.isin(set(t["items"].item_id))]
    rows = [{"plan": "Do nothing", **simulate(t, actual, snap, None)}]
    fx = forecasts.prepare(t["forecast"], snap, H, "auto")
    for m in fx.scores.model:
        f = forecasts.prepare(t["forecast"], snap, H, m)
        rows.append({"plan": f"Plan with {m}" + (" (the app's choice)" if m == fx.used else ""),
                     **simulate(t, actual, snap, plan({**t, "forecast": f.plan_rows}, DEFAULTS))})
    oracle = actual.rename(columns={"units": "forecast_units"})[["item_id", "store_id", "date", "forecast_units"]]
    rows.append({"plan": "Same rules, fed the actual sales as the forecast",
                 **simulate(t, actual, snap, plan({**t, "forecast": oracle}, DEFAULTS))})
    df = pd.DataFrame(rows)
    df.to_csv(OUT / "results_replay.csv", index=False)
    money = lambda x: f"${x:,.0f}"   # noqa: E731
    stores = sorted(set(t["inventory"].store_id.astype(str)))
    states = sorted({x.split("_")[0] for x in stores})
    lines = ["# Replay on actual sales, April 1-28, 2016", "",
             f"Sample data ({t['items'].item_id.nunique()} FOODS items x {len(stores)} stores in {', '.join(states)}; "
             f"forecasts in the file: {', '.join(m for m in fx.scores.model if m not in forecasts.BASELINES)}), stock "
             f"count of {snap.date()}. Each plan is run day by day on the sales that really happened (M5); a sale the "
             "shelf cannot cover is lost. Orders arrive after their lead time, transfers the next day. Rules: "
             f"safety stock {DEFAULTS['safety_days']:g} days of stock, overstock above {DEFAULTS['overstock_days']:g} days, EOQ. "
             "This is a business replay, not a forecast-accuracy table.", "",
             "| Plan | Sales lost (units) | Sales lost ($) | Ordered ($) | Transport ($) | Stock left on Apr 28 (at cost) |",
             "|---|---:|---:|---:|---:|---:|"]
    for r in df.itertuples():
        lines.append(f"| {r.plan} | {r.lost_units:,} | {money(r.lost_sales)} | {money(r.ordered)} | {money(r.transport)} | "
                     f"{money(r.stock_at_end)} |")
    nothing = df.iloc[0]
    chosen = df[df.plan.str.endswith("(the app's choice)")].iloc[0]
    base = df[df.plan.isin([f"Plan with {m}" for m in forecasts.BASELINES])]
    cheap = base.sort_values("ordered").iloc[0] if len(base) else None
    name = chosen.plan.replace("Plan with ", "").replace(" (the app's choice)", "")
    lines += ["", "Reading it: sales lost before any delivery can arrive can only be saved by a transfer (next day), so "
              "the rules matter as much as the forecast in four weeks; feeding the rules the actual sales is not an "
              f"optimum. Planning with {name} (the app's choice) loses {chosen.lost_units:,} units "
              f"({money(chosen.lost_sales)}) against {nothing.lost_units:,} ({money(nothing.lost_sales)}) when doing "
              f"nothing, and orders {money(chosen.ordered)}"
              + (f", {1 - chosen.ordered / cheap.ordered:.0%} less than the cheaper baseline "
                 f"({cheap.plan.replace('Plan with ', '')}: {money(cheap.ordered)}, {cheap.lost_units:,} units lost)"
                 if cheap is not None and cheap.ordered > 0 else "") + ".", ""]
    (OUT / "replay.md").write_text("\n".join(lines), encoding="utf-8")
    print("\n".join(lines))


if __name__ == "__main__":
    main()
