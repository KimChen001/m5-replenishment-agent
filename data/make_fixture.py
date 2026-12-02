"""Development workbook built from M5 and the Project 1 XGBoost forecasts.

Until data prep delivers the team's dummy inventory, this gives the agent a realistic
input: 24 California FOODS items in 3 stores, the 28-day XGBoost M3 forecast made on
2016-03-31 (d_1889), and invented stock, supplier, cost and contact data. Stock levels are spread
around the team's thresholds (42 days of stock as safety stock, overstock above 182 days).

    python data/make_fixture.py <M5 folder> <test_predictions.csv.gz> [contact email]

Writes data/demo_clean.xlsx (canonical names) and data/demo_messy.xlsx (renamed sheets
and columns, lead times in weeks) for the field-matching tests.
"""
import sys
from pathlib import Path

import numpy as np
import pandas as pd

M5, PRED = Path(sys.argv[1]), Path(sys.argv[2])
EMAIL = sys.argv[3] if len(sys.argv) > 3 else None     # one inbox that plays every role in demos
OUT = Path(__file__).resolve().parent
ORIGIN, H = 1889, 28
STORES = ["CA_1", "CA_2", "CA_3"]
rng = np.random.default_rng(15071)

d1 = pd.Timestamp("2011-01-29")
day = lambda d: d1 + pd.Timedelta(days=int(d) - 1)
snapshot = day(ORIGIN)

pred = pd.read_csv(PRED, usecols=["id", "d_num", "y", "xgb_M3_full", "store", "dept"])
pred = pred[pred.store.isin(STORES)]
pred["item_id"] = pred.id.str.replace(r"_CA_\d_evaluation$", "", regex=True)
pred = pred.rename(columns={"store": "store_id"})

# 8 items per FOODS department that sell steadily in all three stores
fc = pred[(pred.d_num > ORIGIN) & (pred.d_num <= ORIGIN + H)]
mean_fc = fc.groupby(["item_id", "dept"]).xgb_M3_full.mean().reset_index()
mean_fc = mean_fc[mean_fc.xgb_M3_full.between(1.5, 25)]
items = mean_fc.groupby("dept").sample(8, random_state=7).item_id.tolist()

fc = fc[fc.item_id.isin(items)]
forecast = pd.DataFrame({"item_id": fc.item_id, "store_id": fc.store_id, "date": fc.d_num.map(day).dt.date,
                         "forecast_units": fc.xgb_M3_full.round(2)})

# daily forecast-error SD from the 90 days before the snapshot (backtest residuals)
hist = pred[(pred.d_num > ORIGIN - 90) & (pred.d_num <= ORIGIN) & pred.item_id.isin(items)]
sd = (hist.assign(err=hist.y - hist.xgb_M3_full).groupby(["item_id", "store_id"]).err.std()
      .round(2).rename("error_sd").reset_index())
forecast = forecast.merge(sd, on=["item_id", "store_id"])

# stock: a mix of positions that run out, fall below 42 days of stock, are healthy, or hold more than 182 days
avg = forecast.groupby(["item_id", "store_id"]).forecast_units.mean().reset_index()
scenario = rng.choice(["low", "healthy", "excess"], size=len(avg), p=[0.3, 0.45, 0.25])
low_dos = np.where(rng.random(len(avg)) < 0.4, rng.uniform(1, 4, len(avg)), rng.uniform(12, 35, len(avg)))
dos = np.where(scenario == "low", low_dos,
               np.where(scenario == "healthy", rng.uniform(50, 160, len(avg)), rng.uniform(200, 320, len(avg))))
inv = avg[["item_id", "store_id"]].copy()
inv["on_hand"] = np.round(avg.forecast_units * dos).astype(int)
has_po = rng.random(len(avg)) < 0.2
inv["on_order"] = np.where(has_po, np.round(avg.forecast_units * rng.uniform(5, 12, len(avg))), 0).astype(int)
inv["on_order_eta"] = [(snapshot + pd.Timedelta(days=int(k))).date() if p else None
                       for p, k in zip(has_po, rng.integers(2, 7, len(avg)))]
inv["snapshot_date"] = snapshot.date()

# items: price from M5 sell_prices in the snapshot week, cost at 75.4% of price (Walmart FY2016 margin)
cal = pd.read_csv(M5 / "calendar.csv", usecols=["d", "wm_yr_wk"])
wk = cal.loc[cal.d == f"d_{ORIGIN}", "wm_yr_wk"].item()
prices = pd.read_csv(M5 / "sell_prices.csv")
prices = prices[(prices.wm_yr_wk == wk) & prices.store_id.isin(STORES) & prices.item_id.isin(items)]
price = prices.groupby("item_id").sell_price.median()
dept_supplier = {"FOODS_1": "SUP-A", "FOODS_2": "SUP-B", "FOODS_3": "SUP-C"}
lead = {"SUP-A": 3, "SUP-B": 5, "SUP-C": 7}
it = pd.DataFrame({"item_id": items})
it["supplier_id"] = it.item_id.str[:7].map(dept_supplier)
it["unit_price"] = it.item_id.map(price).round(2)
it["unit_cost"] = (it.unit_price * 0.754).round(2)
it["case_pack"] = rng.choice([6, 12, 24], size=len(it))
it["moq"] = it.case_pack * rng.choice([1, 2, 4], size=len(it))
it["lead_time_days"] = it.supplier_id.map(lead)
# yearly holding cost per unit: chilled and fresh lines cost more to hold
it["holding_cost"] = (it.unit_cost * it.supplier_id.map({"SUP-A": 0.30, "SUP-B": 0.20, "SUP-C": 0.25})).round(3)
# lead time by item and store: farther stores take a day or two longer
inv["lead_time_days"] = inv.item_id.map(it.set_index("item_id").lead_time_days) + inv.store_id.map(
    {"CA_1": 0, "CA_2": 1, "CA_3": 2})

sup = pd.DataFrame({
    "supplier_id": ["SUP-A", "SUP-B", "SUP-C"],
    "supplier_name": ["Supplier A (demo)", "Supplier B (demo)", "Supplier C (demo)"],
    "supplier_email": [EMAIL or f"supplier-{c}@example.com" for c in "abc"],
    "contact_name": ["Order desk A", "Order desk B", "Order desk C"],
    "order_cost": [40.0, 35.0, 50.0],
    "freight_per_unit": [0.15, 0.10, 0.20],
})
con = pd.DataFrame({
    "role": ["store_team"] * 3 + ["manager", "merchandising"],
    "store_id": STORES + [None, None],
    "name": ["CA_1 receiving team", "CA_2 receiving team", "CA_3 receiving team",
             "Replenishment manager", "Merchandising team"],
    "email": [EMAIL or f"{n}@example.com" for n in ("store-ca1", "store-ca2", "store-ca3", "manager", "merch")],
})

# transport cost per unit: supplier to store (order freight) and store to store (transfers)
store_factor = {"CA_1": 1.0, "CA_2": 1.2, "CA_3": 0.9}
lanes = [{"from_id": r.supplier_id, "to_store": st, "cost_per_unit": round(r.freight_per_unit * f, 3)}
         for r in sup.itertuples() for st, f in store_factor.items()]
between = {("CA_1", "CA_2"): 0.25, ("CA_1", "CA_3"): 0.35, ("CA_2", "CA_3"): 0.30}
lanes += [{"from_id": a, "to_store": b, "cost_per_unit": c} for (x, y), c in between.items() for a, b in ((x, y), (y, x))]
transport = pd.DataFrame(lanes)

tables = {"inventory": inv, "forecast": forecast, "items": it, "suppliers": sup, "contacts": con,
          "transport": transport}
with pd.ExcelWriter(OUT / "demo_clean.xlsx") as xw:
    for name, df in tables.items():
        df.to_excel(xw, sheet_name=name, index=False)

# the same data as a different team might send it
messy = {
    "Stock Count": inv.assign(lead_time_days=inv.lead_time_days / 7).rename(columns={
        "item_id": "SKU", "store_id": "Store #", "on_hand": "Qty On Hand", "on_order": "Open PO Qty", "on_order_eta": "ETA",
        "snapshot_date": "As Of", "lead_time_days": "Store LT (weeks)"}),
    "Demand Fcst": forecast.rename(columns={"item_id": "Item", "store_id": "Location", "date": "Day",
                                            "forecast_units": "Fcst Units", "error_sd": "Forecast Std"}),
    "Item Master": it.assign(lead_time_days=it.lead_time_days / 7).rename(columns={
        "item_id": "Article", "supplier_id": "Vendor", "unit_cost": "Cost/Unit", "unit_price": "Retail Price",
        "moq": "Min Order Qty", "case_pack": "Pack Size", "lead_time_days": "LT (weeks)",
        "holding_cost": "Carrying Cost $/yr"}),
    "Vendors": sup.rename(columns={"supplier_id": "Vendor ID", "supplier_name": "Vendor Name",
                                   "supplier_email": "PO Email", "contact_name": "Attn", "order_cost": "PO Fee",
                                   "freight_per_unit": "Freight $/unit"}),
    "People": con.rename(columns={"role": "Team", "store_id": "Site", "name": "Full Name", "email": "E-mail"}),
    "Freight Lanes": transport.rename(columns={"from_id": "Ship From", "to_store": "Ship To", "cost_per_unit": "$/unit"}),
}
with pd.ExcelWriter(OUT / "demo_messy.xlsx") as xw:
    for name, df in messy.items():
        df.to_excel(xw, sheet_name=name, index=False)

print(f"{len(items)} items x {len(STORES)} stores; snapshot {snapshot.date()}; "
      f"forecast {forecast.date.min()} to {forecast.date.max()}")
print(pd.Series(scenario).value_counts().to_dict())
