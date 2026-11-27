"""The upload template filled with dummy data, so the agent runs end to end and has something to talk about.

    python data/make_sample.py <M5 folder> <XGBoost test_predictions.csv.gz>

30 FOODS items in the 4 California stores (the stores with a local Project 1 XGBoost forecast; Texas and
Wisconsin need the full-panel predictions), 5 suppliers, transport costs for every supplier-to-store and
store-to-store route in California, and contacts. Forecasts: Project 1 XGBoost M1, M2 and M3, made on 2016-03-31
(d_1889) for the next 28 days, plus their forecasts for the 6 four-week windows before it with the sales that
actually happened (actual_units), so the app can backtest each model and build its two baselines.
Prices come from M5; stock, costs, suppliers and contacts are invented, and stock is spread so that every
path the agent handles shows up: run-outs before delivery, below 6 weeks, healthy, overstock, a transfer
that beats buying, a route where buying beats moving, a minimum order above the need, and purchase orders
below the auto-send limit, between the limits and above the line manager's threshold.

Writes data/dummy_data_filled.xlsx in the layout of data/dummy_data_template.xlsx.
"""
import sys
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
from make_template import build  # noqa: E402

M5, PRED = Path(sys.argv[1]), Path(sys.argv[2])
OUT = Path(__file__).resolve().parent / "dummy_data_filled.xlsx"
ORIGIN, H = 1889, 28
STORES = ["CA_1", "CA_2", "CA_3", "CA_4"]
rng = np.random.default_rng(20261127)
d1 = pd.Timestamp("2011-01-29")
day = lambda d: d1 + pd.Timedelta(days=int(d) - 1)
snapshot = day(ORIGIN)

MODELS = {"xgb_M3_full": "XGBoost M3", "xgb_M2_price_event": "XGBoost M2", "xgb_M1_calendar": "XGBoost M1"}
BACK = 6                                             # past four-week windows kept for the backtest
pred = pd.read_csv(PRED, usecols=["id", "d_num", "y", "store", "dept", *MODELS])
pred = pred[pred.store.isin(STORES)]
pred["item_id"] = pred.id.str.replace(r"_CA_\d_evaluation$", "", regex=True)
fc = pred[(pred.d_num > ORIGIN) & (pred.d_num <= ORIGIN + H)].rename(columns={"store": "store_id"})

# 10 items per FOODS department that sell steadily in all four stores
m = fc.groupby(["item_id", "dept", "store_id"]).xgb_M3_full.mean().unstack()
ok = m[(m.min(axis=1) >= 1.0) & (m.max(axis=1) <= 30)].reset_index()
items = sorted(ok.groupby("dept").sample(10, random_state=11).item_id)
fc = fc[fc.item_id.isin(items)]
forecast = pd.DataFrame({"item_id": fc.item_id, "store_id": fc.store_id, "date": fc.d_num.map(day).dt.date,
                         "forecast_units": fc.xgb_M3_full.round(2)}).sort_values(["item_id", "store_id", "date"])

# the forecast sheet: every model, the plan's 28 days and the past windows with what actually sold
w = pred[pred.item_id.isin(items) & (pred.d_num > ORIGIN - BACK * H) & (pred.d_num <= ORIGIN + H)]
sheet = []
for col, name in MODELS.items():
    sheet.append(pd.DataFrame({"item_id": w.item_id, "store_id": w.store, "date": w.d_num.map(day).dt.date,
                               "model": name, "forecast_units": w[col].round(2),
                               "actual_units": np.where(w.d_num <= ORIGIN, w.y, np.nan)}))
forecast_sheet = pd.concat(sheet).sort_values(["model", "item_id", "store_id", "date"], ascending=[False, True, True, True])

# suppliers: FOODS_1 from A; FOODS_2 split between B and D; FOODS_3 split between C and E
by_dept = {d: [i for i in items if i.startswith(d)] for d in ("FOODS_1", "FOODS_2", "FOODS_3")}
supplier_of = {i: "SUP-A" for i in by_dept["FOODS_1"]}
supplier_of |= {i: ("SUP-B" if k < 6 else "SUP-D") for k, i in enumerate(by_dept["FOODS_2"])}
supplier_of |= {i: ("SUP-C" if k < 7 else "SUP-E") for k, i in enumerate(by_dept["FOODS_3"])}
SUP = pd.DataFrame({
    "supplier_id": ["SUP-A", "SUP-B", "SUP-C", "SUP-D", "SUP-E"],
    "supplier_name": [f"Supplier {c} (demo)" for c in "ABCDE"],
    "supplier_email": [f"supplier-{c}@example.com" for c in "abcde"],
    "contact_name": [f"Order desk {c}" for c in "ABCDE"],
    "order_cost": [40.0, 35.0, 50.0, 15.0, 25.0],
    "freight_per_unit": [0.15, 0.10, 0.20, 0.12, 0.18],
})
lead = {"SUP-A": 3, "SUP-B": 5, "SUP-C": 7, "SUP-D": 4, "SUP-E": 6}
hold_rate = {"SUP-A": 0.30, "SUP-B": 0.20, "SUP-C": 0.25, "SUP-D": 0.20, "SUP-E": 0.25}

cal = pd.read_csv(M5 / "calendar.csv", usecols=["d", "wm_yr_wk"])
wk = cal.loc[cal.d == f"d_{ORIGIN}", "wm_yr_wk"].item()
prices = pd.read_csv(M5 / "sell_prices.csv")
price = prices[(prices.wm_yr_wk == wk) & prices.store_id.isin(STORES) & prices.item_id.isin(items)] \
    .groupby("item_id").sell_price.median()
it = pd.DataFrame({"item_id": items})
it["supplier_id"] = it.item_id.map(supplier_of)
it["unit_price"] = it.item_id.map(price).round(2)
it["unit_cost"] = (it.unit_price * 0.754).round(2)
it["case_pack"] = rng.choice([6, 12, 24], size=len(it))
it["moq"] = it.case_pack * rng.choice([1, 2, 4], size=len(it))
it.loc[it.supplier_id == "SUP-D", "moq"] = it.loc[it.supplier_id == "SUP-D", "case_pack"] * 6    # a large minimum
it["lead_time_days"] = it.supplier_id.map(lead)
it["holding_cost"] = (it.unit_cost * it.supplier_id.map(hold_rate)).round(3)

# stock per item and store, in days of supply: run out (1-3), below 6 weeks (12-35), healthy (50-160), overstock (200-320)
avg = forecast.groupby(["item_id", "store_id"]).forecast_units.mean().reset_index()
avg["supplier_id"] = avg.item_id.map(supplier_of)
scenario = rng.choice(["out", "low", "healthy", "over"], size=len(avg), p=[0.10, 0.25, 0.40, 0.25])
# shape a few suppliers so the purchase orders land in each approval band
scenario[avg.supplier_id.eq("SUP-E").to_numpy()] = "healthy"
scenario[np.flatnonzero(avg.supplier_id.eq("SUP-E").to_numpy())[:1]] = "low"
d_rows = np.flatnonzero(avg.supplier_id.eq("SUP-D").to_numpy())
scenario[d_rows] = "healthy"
scenario[d_rows[np.argsort(avg.forecast_units.to_numpy()[d_rows])[:2]]] = "low"   # the two slowest sellers
ranges = {"out": (1, 3), "low": (12, 35), "healthy": (50, 160), "over": (200, 320)}
dos = np.array([rng.uniform(*ranges[s]) for s in scenario])
inv = avg[["item_id", "store_id"]].copy()
inv["on_hand"] = np.round(avg.forecast_units * dos).astype(int)
has_po = (rng.random(len(avg)) < 0.15) & (scenario != "over")
inv["on_order"] = np.where(has_po, np.round(avg.forecast_units * rng.uniform(5, 12, len(avg))), 0).astype(int)
inv["on_order_eta"] = [(snapshot + pd.Timedelta(days=int(k))).date() if p else None
                       for p, k in zip(has_po, rng.integers(2, 7, len(avg)))]
inv["snapshot_date"] = snapshot.date()
inv["lead_time_days"] = inv.item_id.map(it.set_index("item_id").lead_time_days) + inv.store_id.map(
    {"CA_1": 0, "CA_2": 1, "CA_3": 1, "CA_4": 2})

# transport cost per unit: supplier to store, and store to store (CA_4 sits far from the other three)
factor = {"CA_1": 1.0, "CA_2": 1.15, "CA_3": 0.95, "CA_4": 1.4}
lanes = [{"from_id": s.supplier_id, "to_store": st, "cost_per_unit": round(s.freight_per_unit * f, 3)}
         for s in SUP.itertuples() for st, f in factor.items()]
pair = {("CA_1", "CA_2"): 0.25, ("CA_1", "CA_3"): 0.35, ("CA_2", "CA_3"): 0.30,
        ("CA_1", "CA_4"): 1.40, ("CA_2", "CA_4"): 1.20, ("CA_3", "CA_4"): 0.90}
lanes += [{"from_id": a, "to_store": b, "cost_per_unit": c} for (x, y), c in pair.items() for a, b in ((x, y), (y, x))]
transport = pd.DataFrame(lanes)

contacts = pd.DataFrame({
    "role": ["store_team"] * 4 + ["manager", "merchandising"],
    "store_id": STORES + [None, None],
    "name": [f"{s} receiving team" for s in STORES] + ["Replenishment manager", "Merchandising team"],
    "email": [f"store-{s.lower().replace('_', '')}@example.com" for s in STORES] + ["manager@example.com",
                                                                                 "merch@example.com"],
})

tables = {"inventory": inv[["item_id", "store_id", "on_hand", "on_order", "on_order_eta", "snapshot_date",
                            "lead_time_days"]],
          "forecast": forecast_sheet, "items": it, "suppliers": SUP, "contacts": contacts, "transport": transport}
build(OUT, tables, title="Sample data: replenishment agent (dummy data in the upload template)",
      about=["30 FOODS items x 4 California stores, 5 suppliers. Forecasts: Project 1 XGBoost M1, M2, M3, made on "
             "2016-03-31, with 24 weeks of past forecasts and actual sales for the backtest.",
             "Prices from M5; stock, costs, suppliers and contacts are invented. Upload this file as it is to try "
             "the agent, or replace the rows with your own."])
print(f"wrote {OUT}: {len(items)} items x {len(STORES)} stores, {len(forecast_sheet)} forecast rows; "
      f"scenarios {pd.Series(scenario).value_counts().to_dict()}")
