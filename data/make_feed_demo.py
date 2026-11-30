"""Split the sample workbook the way a real company would: the forecast goes to the shared forecast feed (sent once
through the API by the forecasting side), and the planner's weekly file holds only the stock count and master data.

    python data/make_feed_demo.py
writes data/sample_forecast.parquet (the sample's forecast sheet) and data/sample_stock_only.xlsx (the sample
without its forecast sheet). Send the first with scripts/push_forecast.py, then upload the second in the app.
"""
from pathlib import Path

import pandas as pd

HERE = Path(__file__).resolve().parent
src = HERE / "dummy_data_filled.xlsx"
sheets = pd.read_excel(src, sheet_name=None)
fc = sheets["forecast"]
fc.to_parquet(HERE / "sample_forecast.parquet", index=False)

# keep every other sheet (README included) exactly as it is in the sample
with pd.ExcelWriter(HERE / "sample_stock_only.xlsx", engine="openpyxl") as w:
    for name, df in sheets.items():
        if name != "forecast":
            df.to_excel(w, sheet_name=name, index=False)
print(f"sample_forecast.parquet: {len(fc):,} rows, {fc[['item_id', 'store_id']].drop_duplicates().shape[0]} series, "
      f"models {sorted(fc.model.unique())}")
print(f"sample_stock_only.xlsx: sheets {[n for n in sheets if n != 'forecast']}")
