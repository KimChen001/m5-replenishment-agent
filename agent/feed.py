"""The shared forecast feed: the forecasting side (a model job, or an admin) sends the forecast for every item and
store once, through the API; planners then upload only their stock count, and each run takes the feed's rows for
the items and stores in that stock count.

The feed is one Parquet file next to the database (data/forecast_feed/), replaced on every upload, with a small
JSON note on who sent it and what it holds. Columns: item_id, store_id, date, forecast_units, and optionally
model and actual_units (past sales, which let the app score each model), the same as the workbook's forecast sheet.
"""
import hashlib
import io
import json
import os
from datetime import datetime
from pathlib import Path

import pandas as pd
import pyarrow.dataset as ds

from . import store

REQUIRED = ("item_id", "store_id", "date", "forecast_units")
OPTIONAL = ("model", "actual_units")
ALIASES = {"sku": "item_id", "item": "item_id", "store": "store_id", "day": "date", "forecast": "forecast_units",
           "yhat": "forecast_units", "y_pred": "forecast_units", "actual": "actual_units", "y": "actual_units"}


def _dir() -> Path:
    return Path(os.getenv("FORECAST_DIR", Path(store.DB).resolve().parent / "forecast_feed"))


def _file() -> Path:
    return _dir() / "feed.parquet"


def _note() -> Path:
    return _dir() / "feed.json"


def info() -> dict | None:
    """What the current feed holds, or None when no feed was sent."""
    if not (_file().exists() and _note().exists()):
        return None
    return json.loads(_note().read_text(encoding="utf-8"))


def read_upload(data: bytes, name: str) -> pd.DataFrame:
    """A CSV (plain or .gz) or a Parquet file, in the feed's columns (a few common aliases accepted)."""
    low = name.lower()
    if low.endswith(".parquet"):
        df = pd.read_parquet(io.BytesIO(data))
    else:
        df = pd.read_csv(io.BytesIO(data), compression="gzip" if low.endswith(".gz") else None,
                         dtype=str, keep_default_na=False, na_values=[""])   # ids like "007" stay text
    df.columns = [ALIASES.get(str(c).strip().lower(), str(c).strip().lower()) for c in df.columns]
    return df


def save(df: pd.DataFrame, user: str, source_name: str) -> dict:
    """Check and store a new feed (it replaces the previous one). Raises ValueError in plain words."""
    missing = [c for c in REQUIRED if c not in df.columns]
    if missing:
        raise ValueError(f"The forecast needs the columns {', '.join(REQUIRED)}; missing: {', '.join(missing)}.")
    out = pd.DataFrame({"item_id": df["item_id"].astype(str).str.strip(),
                        "store_id": df["store_id"].astype(str).str.strip(),
                        "date": pd.to_datetime(df["date"], errors="coerce").dt.normalize(),
                        "forecast_units": pd.to_numeric(df["forecast_units"], errors="coerce")})
    out["model"] = "Uploaded forecast"
    if "model" in df:
        name = df["model"].astype("string").str.strip()
        out["model"] = name.where(name.notna() & (name != ""), "Uploaded forecast").astype(str)
    out["actual_units"] = pd.to_numeric(df["actual_units"], errors="coerce") if "actual_units" in df else float("nan")
    bad = out.date.isna() | out.forecast_units.isna() | (out.forecast_units < 0) | out.item_id.eq("") | out.store_id.eq("")
    if bad.mean() > 0.01:
        raise ValueError(f"{int(bad.sum()):,} of {len(out):,} rows have no date, no item or store, or a forecast that "
                         "is missing or negative. Fix the file and send it again.")
    out = out[~bad]
    if out.empty:
        raise ValueError("The file has no forecast rows.")
    _dir().mkdir(parents=True, exist_ok=True)
    tmp = _file().with_suffix(".tmp")
    out.to_parquet(tmp, index=False)
    digest = hashlib.sha256(tmp.read_bytes()).hexdigest()
    os.replace(tmp, _file())
    past = out[out.actual_units.notna()]
    note = {"uploaded_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"), "uploaded_by": user, "source": source_name,
            "rows": int(len(out)), "dropped_rows": int(bad.sum()),
            "series": int(out[["item_id", "store_id"]].drop_duplicates().shape[0]),
            "items": int(out.item_id.nunique()), "stores": sorted(out.store_id.unique().tolist()),
            "models": sorted(out.model.unique().tolist()),
            "first_date": str(out.date.min().date()), "last_date": str(out.date.max().date()),
            "last_actual": str(past.date.max().date()) if len(past) else None,
            "sha256": digest, "size_mb": round(_file().stat().st_size / 1e6, 1)}
    _note().write_text(json.dumps(note), encoding="utf-8")
    return note


def rows_for(keys: set[tuple[str, str]]) -> pd.DataFrame:
    """The feed's rows for these (item, store) pairs only: a planner's stock count reads its own slice."""
    if info() is None or not keys:
        return pd.DataFrame(columns=[*REQUIRED, *OPTIONAL])
    items = sorted({k[0] for k in keys})
    stores = sorted({k[1] for k in keys})
    t = ds.dataset(_file()).to_table(filter=ds.field("item_id").isin(items) & ds.field("store_id").isin(stores))
    df = t.to_pandas()
    pairs = pd.MultiIndex.from_frame(df[["item_id", "store_id"]])
    return df[pairs.isin(pd.MultiIndex.from_tuples(sorted(keys)))].reset_index(drop=True)


def clear() -> None:
    for p in (_file(), _note()):
        if p.exists():
            p.unlink()
