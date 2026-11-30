"""Several forecasts side by side: two baselines built from actual sales, a backtest of every model on the
weeks before the stock count (the "regret" check: how far each model was off when the sales came in), and
the forecast the plan uses.

The forecast sheet may hold several models (a `model` column) and past rows with `actual_units`. Rows dated
after the stock count drive the plan; rows on or before it, where actual sales are known, score each model.
Blocks of 28 days end on the stock-count date, so block 0 is the plan's horizon and blocks -1, -2, ... are
the backtest; with the M5 sample these are the same windows as Project 1.

To add a model (for example the team's V6 ensemble), append its rows to the forecast sheet with its own
model name: it is backtested and compared like the others.
"""
from dataclasses import dataclass

import numpy as np
import pandas as pd

UPLOADED = "Uploaded forecast"            # name when the sheet has no model column
NAIVE, MA = "Same weekday 4 weeks ago", "28-day average"
BASELINES = (NAIVE, MA)
BLOCK = 28
DISAGREE_SHARE, DISAGREE_UNITS = 0.5, 7.0  # chosen vs the other models' median weekly demand: >50% and >=7 units apart
KEY = ["item_id", "store_id", "date"]


@dataclass
class Forecasts:
    used: str                   # the model the plan uses
    why: str                    # one sentence: why that model
    plan_rows: pd.DataFrame     # its rows after the stock count: item_id, store_id, date, forecast_units
    scores: pd.DataFrame        # per model: kind, rows, weeks, mae, wape, r2, used
    weekly: pd.DataFrame        # per item, store and model: average weekly demand over the plan's horizon
    filled: dict | None = None  # model -> item-stores it fills where the chosen model has no forecast


def snapshot_of(tables: dict) -> pd.Timestamp:
    """The stock-count date, read the same way the engine reads it."""
    inv, fc = tables["inventory"], tables["forecast"]
    if "snapshot_date" in inv and inv["snapshot_date"].notna().any():
        return pd.Timestamp(pd.to_datetime(inv["snapshot_date"]).max()).normalize()
    d = pd.to_datetime(fc["date"])
    if "actual_units" in fc and fc["actual_units"].notna().any():
        return pd.Timestamp(d[fc["actual_units"].notna()].max()).normalize()
    return pd.Timestamp(d.min()).normalize() - pd.Timedelta(days=1)


OLD_DAYS = 30                               # a stock count older than this is sample or historical data


def move_to_today(tables: dict, today=None) -> tuple[dict, int, str | None]:
    """Sample and historical files (the M5 sample is from 2016) are planned as if the stock count were taken
    today: every date moves forward by the same number of days, so alerts, order dates and deliveries read as
    this week's. A recent stock count is left as it is. Returns the tables, the days moved and the file's date."""
    snap = snapshot_of(tables)
    today = pd.Timestamp(today or pd.Timestamp.now()).normalize()
    days = int((today - snap).days)
    if days <= OLD_DAYS:
        return tables, 0, None
    shift, out = pd.Timedelta(days=days), dict(tables)
    for name, cols in (("inventory", ("snapshot_date", "on_order_eta")), ("forecast", ("date",))):
        t = out.get(name)
        if t is None:
            continue
        t = t.copy()
        for c in cols:
            if c in t:
                t[c] = pd.to_datetime(t[c], errors="coerce") + shift
        out[name] = t
    return out, days, str(snap.date())


def _clean(fc: pd.DataFrame) -> pd.DataFrame:
    fc = fc.copy()
    fc["date"] = pd.to_datetime(fc["date"]).dt.normalize()
    if "model" not in fc or fc["model"].isna().all():
        fc["model"] = UPLOADED
    fc["model"] = fc["model"].astype("string").fillna(UPLOADED).str.strip()
    return fc


def _actuals(fc: pd.DataFrame, snap) -> pd.Series:
    if "actual_units" not in fc:
        return pd.Series(dtype=float, index=pd.MultiIndex.from_tuples([], names=KEY))
    a = fc[fc.actual_units.notna() & (fc.date <= snap)]
    return a.groupby(KEY).actual_units.first().astype(float)


def _baselines(act: pd.Series, snap, horizon: int) -> pd.DataFrame:
    """For the plan's block and every past block that has a full block of sales before it: the sale on the same
    day four weeks earlier, and the average of the 28 days before the block starts."""
    if act.empty:
        return pd.DataFrame(columns=[*KEY, "model", "forecast_units"])
    wide = act.unstack("date")
    first = min(wide.columns)
    n = int((snap - first).days + 1) // BLOCK          # whole blocks of sales up to the stock count
    out = []
    for k in range(-(n - 1), 1):
        o = snap + pd.Timedelta(days=BLOCK * k)          # the forecast is made on day o
        prev = pd.date_range(o - pd.Timedelta(days=BLOCK - 1), o)
        days = pd.date_range(o + pd.Timedelta(days=1), periods=horizon if k == 0 else BLOCK)
        h = wide.reindex(columns=prev)
        naive = h.to_numpy()[:, :len(days)] if len(days) <= BLOCK else np.tile(h.to_numpy(), 2)[:, :len(days)]
        ma = h.mean(axis=1).where(h.notna().sum(axis=1) >= BLOCK // 2)
        for name, vals in ((NAIVE, naive), (MA, np.repeat(ma.to_numpy()[:, None], len(days), axis=1))):
            f = pd.DataFrame(vals, index=wide.index, columns=days).stack(future_stack=True).rename("forecast_units")
            f = f.reset_index().rename(columns={"level_2": "date"})
            f.columns = [*KEY, "forecast_units"]
            out.append(f.dropna(subset=["forecast_units"]).assign(model=name))
    return pd.concat(out, ignore_index=True) if out else pd.DataFrame(columns=[*KEY, "model", "forecast_units"])


def _score(rows: pd.DataFrame, act: pd.Series, snap) -> pd.DataFrame:
    """Error of each model on past days with known sales, on the rows every model covers (a fair comparison)."""
    past = rows[rows.date <= snap].join(act.rename("actual"), on=KEY).dropna(subset=["actual", "forecast_units"])
    if past.empty:
        return pd.DataFrame(columns=["model", "rows", "weeks", "mae", "wape", "r2"])
    n = past.model.nunique()
    common = past[past.groupby(KEY).model.transform("nunique") == n]
    p = common if len(common) else past
    out = []
    for m, g in p.groupby("model", sort=False):
        e = g.forecast_units - g.actual
        sst = float(((g.actual - g.actual.mean()) ** 2).sum())
        out.append({"model": m, "rows": int(len(g)), "weeks": round(g.date.nunique() / 7, 1),
                    "mae": round(float(e.abs().mean()), 3),
                    "wape": round(float(e.abs().sum() / g.actual.sum()), 4) if g.actual.sum() > 0 else None,
                    "r2": round(1 - float((e ** 2).sum()) / sst, 3) if sst > 0 else None})
    return pd.DataFrame(out)


def _choose(scores: pd.DataFrame, setting, models: list[str], cover: dict[str, int]) -> tuple[str, str]:
    """auto: the lowest backtest WAPE among forecasts that cover every item-store; an uploaded forecast that could
    not be backtested still beats the baselines; a model named in Settings wins when the file has it."""
    full = max(cover.values()) if cover else 0
    whole = [m for m in models if cover.get(m, 0) >= 0.95 * full]
    pick, note = str(setting or "auto"), ""
    if pick != "auto":
        if pick in models:
            return pick, "chosen in Settings"
        note = f"Settings asks for {pick}, which isn't in this file; "
    every = scores.dropna(subset=["wape"]).sort_values("wape") if len(scores) else scores
    ranked = every[every.model.isin(whole)] if len(every) else every
    if len(every) and len(ranked) and every.iloc[0].model not in whole:  # the most accurate one can't cover the plan
        b, w = every.iloc[0], ranked.iloc[0]
        note += (f"{b.model} has the lowest error (WAPE {b.wape:.0%} vs {w.wape:.0%}) but covers only "
                 f"{cover.get(b.model, 0)} of {full} item-stores, so the plan uses the best one that covers them all; ")
    uploaded = [m for m in whole if m not in BASELINES]
    scored_up = set(ranked.model) & set(uploaded) if len(ranked) else set()
    if uploaded and not scored_up:
        return uploaded[0], note + ("not backtested: the file has no past forecasts with actual sales for it"
                                    if len(ranked) else "the only forecast in the file" if len(uploaded) == 1 else
                                    "no past sales in the file to compare the models: using the first one")
    if len(ranked):
        best = ranked.iloc[0]
        if len(ranked) > 1:
            nxt = ranked.iloc[1]
            why = (f"lowest error in the backtest: WAPE {best.wape:.0%} over {best.weeks:g} weeks, "
                   f"against {nxt.wape:.0%} for {nxt.model}")
        else:
            why = f"the only forecast with a backtest: WAPE {best.wape:.0%} over {best.weeks:g} weeks"
        return str(best.model), note + why
    return (whole or models)[0], note + "the only forecast in the file"


def prepare(fc_raw: pd.DataFrame, snap, horizon: int = 28, setting="auto", keys: set | None = None) -> Forecasts:
    """keys: the (item, store) pairs in the stock count; forecasts for other stores don't count toward coverage."""
    fc = _clean(fc_raw)
    if keys:
        k = pd.Series(list(zip(fc.item_id.astype(str), fc.store_id.astype(str))), index=fc.index).isin(keys)
        fc = fc[k]
    snap = pd.Timestamp(snap).normalize()
    act = _actuals(fc, snap)
    up = fc.dropna(subset=["forecast_units"])[[*KEY, "model", "forecast_units"]]
    base = _baselines(act, snap, horizon)
    rows = pd.concat([up, base], ignore_index=True)
    rows["date"] = pd.to_datetime(rows["date"]).dt.normalize()
    rows["forecast_units"] = pd.to_numeric(rows.forecast_units, errors="coerce")
    rows = rows.dropna(subset=["forecast_units"])
    future = rows[(rows.date > snap) & (rows.date <= snap + pd.Timedelta(days=horizon))]
    up_d = pd.to_datetime(up.date)
    if len(up) and not ((up_d > snap) & (up_d <= snap + pd.Timedelta(days=horizon))).any():
        raise ValueError(f"The forecast sheet runs from {up_d.min().date()} to {up_d.max().date()}, but the stock count "
                         f"is from {snap.date()}: there is no forecast for the days after it. Check the year in the "
                         "forecast dates or the snapshot_date.")
    models = list(dict.fromkeys(future.model))           # models that can drive the plan, in sheet order
    cover = future.groupby("model")[["item_id", "store_id"]].apply(lambda g: len(g.drop_duplicates())).to_dict() \
        if len(future) else {}
    scores = _score(rows[rows.model.isin(models)], act, snap)        # every model, on the rows they all share
    used, why = _choose(scores, setting, models or [UPLOADED], cover)
    full = max(cover.values()) if cover else 0
    listed = pd.DataFrame({"model": models}).merge(scores, on="model", how="left") if models else scores
    if len(listed):
        listed = listed.assign(kind=np.where(listed.model.isin(BASELINES), "baseline", "uploaded"),
                               used=listed.model == used, covers=[int(cover.get(m, 0)) for m in listed.model],
                               of=full)
    plan_rows, filled = _fill(future, used, scores, models)
    if filled:                                  # no item-store left unplanned because the chosen model skipped it
        parts = [f"{n} item-store{'s' if n > 1 else ''} use{'' if n > 1 else 's'} {m}" for m, n in filled.items()]
        why += f"; {' and '.join(parts)} (no forecast from {used})"
    weekly = (future.groupby(["item_id", "store_id", "model"]).forecast_units.mean() * 7).round(2) \
        .rename("weekly").reset_index()
    return Forecasts(used, why, plan_rows, listed.reset_index(drop=True), weekly, filled)


def _fill(future: pd.DataFrame, used: str, scores: pd.DataFrame, models: list[str]) -> tuple[pd.DataFrame, dict]:
    """The chosen model's rows, plus, for each item-store it has no forecast for, the rows of the next-ranked model
    that has one (lowest backtest error first, then unscored uploads, then the 28-day average, then the naive)."""
    cols = [*KEY[:2], "date", "forecast_units"]
    plan = future[future.model == used][cols]
    keys = lambda d: list(zip(d.item_id.astype(str), d.store_id.astype(str)))   # noqa: E731
    have, want = set(keys(plan)), set(keys(future))
    if not want - have:
        return plan.reset_index(drop=True), {}
    ranked = list(scores.dropna(subset=["wape"]).sort_values("wape").model) if len(scores) else []
    order = [m for m in dict.fromkeys(ranked + [m for m in models if m not in BASELINES] + [MA, NAIVE])
             if m != used and m in models]
    out, filled = [plan], {}
    for m in order:
        gap = want - have
        if not gap:
            break
        rows = future[future.model == m]
        rows = rows[pd.Series(keys(rows), index=rows.index, dtype=object).isin(gap)] if len(rows) else rows
        if len(rows):
            got = set(keys(rows))
            filled[m] = len(got)
            have |= got
            out.append(rows[cols])
    return pd.concat(out, ignore_index=True), filled


def annotate(df: pd.DataFrame, fx: Forecasts) -> pd.DataFrame:
    """Add the other models' median weekly demand to each position, and flag where it is far from the plan's."""
    if df is None or df.empty or "weekly_forecast" not in df:
        return df
    others = fx.weekly[fx.weekly.model != fx.used]
    if others.empty:
        return df.assign(ref_weekly=np.nan, models_disagree=False)
    ref = others.groupby(["item_id", "store_id"]).weekly.median().rename("ref_weekly").round(1)
    out = df.drop(columns=[c for c in ("ref_weekly", "models_disagree") if c in df]).join(ref, on=["item_id", "store_id"])
    gap = (out.weekly_forecast - out.ref_weekly).abs()
    out["models_disagree"] = (gap >= DISAGREE_UNITS) & (gap > DISAGREE_SHARE * out.ref_weekly.clip(lower=1)) \
        & out.ref_weekly.notna()
    return out
