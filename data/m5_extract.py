"""M5 history for the demo SKUs and stores, for the Data pages (SKU, store and supplier views).

    python data/m5_extract.py <M5 folder>

Reads sales_train_evaluation.csv, calendar.csv and sell_prices.csv for the items of the demo workbook and the
sample data (dummy_data_filled.xlsx) in the 10 M5 stores and writes
data/m5/sales.csv.gz: one row per item, store and day for the 365 days up to the snapshot (2016-03-31, d_1889)
and the 28 days after it (actual sales, kept for a later replay of the plan), with the shelf price.
"""
import sys
from pathlib import Path

import pandas as pd

M5 = Path(sys.argv[1])
OUT = Path(__file__).resolve().parent / "m5"
OUT.mkdir(exist_ok=True)
ORIGIN, BACK, AHEAD = 1889, 365, 28
STORES = ["CA_1", "CA_2", "CA_3", "CA_4", "TX_1", "TX_2", "TX_3", "WI_1", "WI_2", "WI_3"]

HERE = Path(__file__).resolve().parent
items = sorted({i for f in ("demo_clean.xlsx", "dummy_data_filled.xlsx")
                for i in pd.read_excel(HERE / f, sheet_name="items").item_id})
ids = {f"{i}_{s}_evaluation" for i in items for s in STORES}
days = [f"d_{d}" for d in range(ORIGIN - BACK + 1, ORIGIN + AHEAD + 1)]

rows = []
for chunk in pd.read_csv(M5 / "sales_train_evaluation.csv", chunksize=5000,
                         usecols=["id", "item_id", "dept_id", "cat_id", "store_id"] + days):
    rows.append(chunk[chunk.id.isin(ids)])
wide = pd.concat(rows)
long = wide.melt(id_vars=["item_id", "dept_id", "cat_id", "store_id"], value_vars=days, var_name="d", value_name="units")

cal = pd.read_csv(M5 / "calendar.csv", usecols=["d", "date", "wm_yr_wk", "event_name_1"])
long = long.merge(cal, on="d")
prices = pd.read_csv(M5 / "sell_prices.csv")
prices = prices[prices.item_id.isin(items) & prices.store_id.isin(STORES)]
long = long.merge(prices, on=["store_id", "item_id", "wm_yr_wk"], how="left")
long["after_snapshot"] = long.d.str[2:].astype(int) > ORIGIN
long = long[["item_id", "dept_id", "cat_id", "store_id", "date", "units", "sell_price", "event_name_1", "after_snapshot"]]
long.to_csv(OUT / "sales.csv.gz", index=False)
print(len(long), "rows,", long.item_id.nunique(), "items,", long.store_id.nunique(), "stores ->", OUT / "sales.csv.gz")
