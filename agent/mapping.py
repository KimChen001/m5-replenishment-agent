"""Bulk load: match an uploaded workbook's sheets and columns to the data contract.

Three layers, cheapest first: exact names and synonyms, word containment and fuzzy
similarity, then the LLM for whatever is left (it sees the header and five sample
values). Every match is type-checked on the data; low-confidence matches are flagged
for a one-click confirmation instead of being trusted silently.
"""
import json
import re
from dataclasses import dataclass, field
from difflib import SequenceMatcher

import pandas as pd

from . import llm
from .schema import OPTIONAL_TABLES, SHEET_SYNONYMS, TABLES, Field

CONFIRM_BELOW = 0.8          # matches under this confidence are shown for confirmation
STAT_WORDS = {"deviation", "dev", "std", "sd", "sigma", "error", "variance", "var", "min", "max", "avg", "mean",
              "change", "pct", "percent", "ratio", "rate", "lag"}


def norm(s) -> str:
    s = str(s).replace("（", "(").replace("）", ")")         # full-width brackets, as Chinese Excel writes them
    s = re.sub(r"\(.*?\)", " ", s)                         # drop "(weeks)" etc. from the core name
    s = re.sub(r"[^0-9a-z一-鿿]+", " ", s.lower())
    return " ".join(s.split())


def unit_hint(header) -> str | None:
    h = str(header).lower()
    if re.search(r"\bdays?\b|天|日", h):                # "交货周期(天)" is in days although it contains 周
        return None
    if re.search(r"\bweeks?\b|\bwks?\b|周(?!期)", h):
        return "weeks"
    return None


NO_NEGATIVE = {"unit_cost", "unit_price", "moq", "case_pack", "lead_time_days", "holding_cost", "order_cost",
               "freight_per_unit", "cost_per_unit", "forecast_units", "actual_units", "on_order"}


def to_number(col: pd.Series) -> pd.Series:
    """Numbers as people type them in Excel: "$3.10", "1,200", " 48 ". A comma counts only as a thousands
    separator (exactly three digits after it); "1,5" is not a number and is reported."""
    if col.dtype != object and not pd.api.types.is_string_dtype(col):
        return pd.to_numeric(col, errors="coerce")
    t = col.astype("string").str.strip().str.replace(r"[$€£¥\s]", "", regex=True)
    t = t.str.replace(r",(?=\d{3}(?!\d))", "", regex=True)
    return pd.to_numeric(t, errors="coerce")


def to_date(col: pd.Series) -> pd.Series:
    """Dates as exports write them: real dates, 2016-03-31, 31/03/2016, 2016年3月31日, 20160331, Excel serials."""
    if pd.api.types.is_datetime64_any_dtype(col):
        return col
    s_ = col.dropna()
    if s_.map(lambda v: hasattr(v, "year")).all() or s_.astype(str).str.match(r"^\d{4}-\d{2}-\d{2}").all():
        return pd.to_datetime(col, errors="coerce")         # real dates or ISO text: the fast path
    out = pd.Series(pd.NaT, index=col.index, dtype="datetime64[ns]")
    for i, v in col.items():
        if v is None or (not isinstance(v, str) and pd.isna(v)):
            continue
        if isinstance(v, (pd.Timestamp,)) or hasattr(v, "year"):
            out[i] = pd.Timestamp(v)
            continue
        t = str(v).strip()
        if re.fullmatch(r"\d+(\.0)?", t):
            n = int(float(t))
            if 19000101 <= n <= 21001231:
                out[i] = pd.to_datetime(str(n), format="%Y%m%d", errors="coerce")
            elif 20000 <= n <= 80000:
                out[i] = pd.Timestamp("1899-12-30") + pd.Timedelta(days=n)
            continue
        t = re.sub(r"[年月]", "-", t).replace("日", "").replace("/", "-").replace(".", "-")
        m = re.fullmatch(r"(\d{1,2})-(\d{1,2})-(\d{4})", t)        # 31-03-2016: day first unless that can't be
        if m:
            d, mo, y = (int(x) for x in m.groups())
            if mo > 12 and d <= 12:
                d, mo = mo, d
            out[i] = pd.to_datetime(f"{y}-{mo:02d}-{d:02d}", errors="coerce")
            continue
        out[i] = pd.to_datetime(t, errors="coerce")
    return out


ROLES = {"store_team": ("store team", "store", "receiving", "store receiving", "门店"),
         "manager": ("line manager", "manager", "replenishment manager", "经理"),
         "merchandising": ("merch", "merchandiser", "merchandising team", "商品部")}
KEYS = {"inventory": ["item_id", "store_id"], "items": ["item_id"], "suppliers": ["supplier_id"],
        "forecast": ["item_id", "store_id", "date", "model"], "transport": ["from_id", "to_store"]}


def _role(v):
    t = re.sub(r"[_\-]+", " ", str(v)).strip().lower()
    for role, names in ROLES.items():
        if t == role.replace("_", " ") or t in names:
            return role
    return v


@dataclass
class Match:
    field: str
    column: str | None
    method: str            # exact | synonym | contains | fuzzy | llm | missing
    confidence: float
    note: str = ""

    @property
    def needs_review(self) -> bool:
        return self.column is not None and self.confidence < CONFIRM_BELOW


@dataclass
class TableMap:
    table: str
    sheet: str | None
    matches: list[Match] = field(default_factory=list)
    unused: list[str] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)       # block the run
    warnings: list[str] = field(default_factory=list)
    data: pd.DataFrame | None = None
    headers: list[str] = field(default_factory=list)
    profile_id: int | None = None                         # saved mapping reused for this sheet


def _score(header: str, f: Field) -> tuple[float, str]:
    h = norm(header)
    names = [norm(f.name), *[norm(s) for s in f.synonyms]]
    if h == names[0]:
        return 1.0, "exact"
    if h in names:
        return 0.97, "synonym"
    ht = set(h.split())
    for n in names:
        nt = set(n.split())
        # "Forecast Deviation" contains "forecast" but is a statistic of it, not the forecast itself
        if nt and nt <= ht and len(n) >= 2 and not ((ht - nt) & STAT_WORDS - set(f.name.split("_"))):
            return 0.88, "contains"
    best = max(SequenceMatcher(None, h, n).ratio() for n in names)
    return (best, "fuzzy") if best >= 0.85 else (0.0, "")


def _assign(headers: list[str], fields: list[Field]) -> dict[str, Match]:
    """Greedy one-to-one assignment, highest score first."""
    cands = []
    for f in fields:
        for h in headers:
            s, how = _score(h, f)
            if s > 0:
                cands.append((s, f.name, h, how))
    out, used = {}, set()
    for s, f, h, how in sorted(cands, reverse=True):
        if f not in out and h not in used:
            out[f] = Match(f, h, how, round(s, 2))
            used.add(h)
    return out


SUSPICIOUS = re.compile(r"\b(?:ignore|disregard|instruction|system|prompt|assistant)\b|[\n\r<>]|https?://|www\.", re.I)
ID_OK = re.compile(r"^[A-Za-z0-9_.\-]+$")
ID_FIELDS = {"item_id", "store_id", "supplier_id", "from_id", "to_store"}


def _text_guard(f: Field, col: pd.Series) -> str:
    """Names and addresses end up inside emails; reject long sentences and instructions at upload."""
    vals = col.dropna().astype(str)
    if f.name.endswith("email"):
        bad = vals[~vals.str.fullmatch(r"[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+")]
    elif f.name in ID_FIELDS:
        bad = vals[~vals.str.fullmatch(ID_OK)]
    elif f.name in ("supplier_name", "contact_name", "name"):
        bad = vals[(vals.str.len() > 60) | vals.str.contains(SUSPICIOUS)]
    else:
        return ""
    return "; ".join(f"row {i + 2}: '{v[:50]}'" for i, v in bad.head(3).items())


def _check_type(series: pd.Series, f: Field) -> tuple[float, str]:
    """Share of non-blank values that parse as the field's type."""
    s = series.dropna()
    if s.empty:
        return 1.0, ""
    if f.dtype in ("float", "int"):
        ok = to_number(s).notna().mean()
    elif f.dtype == "date":
        ok = to_date(s).notna().mean()
    elif f.name.endswith("email"):
        ok = s.astype(str).str.contains(r"^[^@\s]+@[^@\s]+\.[^@\s]+$").mean()
    else:
        ok = 1.0
    return float(ok), "" if ok >= 0.95 else f"only {ok:.0%} of values parse as {f.dtype}"


def _bad_rows(raw: pd.Series, parsed: pd.Series) -> str:
    bad = raw.notna() & raw.astype("string").str.strip().ne("") & parsed.isna()
    return "; ".join(f"row {i + 2}: '{str(raw[i])[:20]}'" for i in raw[bad].index[:3])


def _llm_fill(table: str, df: pd.DataFrame, missing: list[Field], free: list[str]) -> dict[str, Match]:
    if not (missing and free and llm.available()):
        return {}
    samples = {c: df[c].dropna().astype(str).head(5).tolist() for c in free}
    targets = [{"field": f.name, "type": f.dtype, "meaning": f.description} for f in missing]
    system = ("You match spreadsheet columns to a fixed data schema for a retail replenishment system. "
              "Answer in JSON only. Map a column only when the header and the sample values both support it; "
              "otherwise use null. Never map one column to two fields.")
    user = (f"Table: {table}\nTarget fields not yet matched:\n{json.dumps(targets, indent=1)}\n"
            f"Unmatched columns with sample values:\n{json.dumps(samples, indent=1, ensure_ascii=False)}\n"
            'Return {"mappings": [{"field": <target field>, "column": <column or null>, '
            '"confidence": <0 to 1>, "reason": <short reason>}]}')
    try:
        reply = llm.chat_json(system, user)
    except Exception as e:                                    # network, quota, bad JSON
        return {"__error__": Match("", None, "llm", 0, f"LLM call failed: {e}")}
    out = {}
    names = {f.name for f in missing}
    for m in reply.get("mappings", []):
        f, c = m.get("field"), m.get("column")
        if f in names and c in free and c not in {x.column for x in out.values()}:
            conf = float(m.get("confidence", 0))
            if conf >= 0.3:                       # below 0.8 it is shown as a suggestion to confirm
                out[f] = Match(f, c, "llm", round(min(conf, 0.95), 2), str(m.get("reason", ""))[:160])
    return out


def _sheet_for(table: str, sheets: dict[str, pd.DataFrame]) -> tuple[str | None, float]:
    best, best_s = None, 0.0
    req = [f for f in TABLES[table] if f.required]
    for name, df in sheets.items():
        n = norm(name)
        syn = [norm(s) for s in SHEET_SYNONYMS[table]]
        name_s = 1.0 if n in syn else 0.8 if any(set(s.split()) <= set(n.split()) for s in syn) else 0.0
        cover = len(_assign([str(c) for c in df.columns], req)) / len(req)
        s = 0.4 * name_s + 0.6 * cover
        if s > best_s:
            best, best_s = name, s
    return best, best_s


def map_workbook(source, use_llm: bool = True, overrides: dict | None = None, memory=None) -> dict[str, TableMap]:
    """overrides: {table: {field: column or None}} confirmed by the reviewer; they win over every layer.
    memory: optional callable (table, headers) -> (profile_id, {field: column or None}) for a file layout
    seen and confirmed before; its mapping is reused before any rule or LLM runs."""
    overrides = overrides or {}
    sheets = pd.read_excel(source, sheet_name=None, dtype=object)       # text stays text: "007" keeps its zeros
    sheets = {k: v.dropna(how="all") for k, v in sheets.items()}         # blank rows (and merged-cell padding) out
    result, taken = {}, set()
    for table in TABLES:
        sheet, s = _sheet_for(table, {k: v for k, v in sheets.items() if k not in taken})
        tm = TableMap(table, sheet if s >= 0.5 else None)
        if tm.sheet is None:
            if table in OPTIONAL_TABLES:
                tm.data = pd.DataFrame(columns=[f.name for f in TABLES[table]])
                tm.warnings.append(f"no {table} sheet; it is optional")
            else:
                tm.errors.append(f"no sheet looks like the {table} table")
            result[table] = tm
            continue
        taken.add(tm.sheet)
        df = sheets[tm.sheet]
        headers = [str(c) for c in df.columns]
        df.columns = headers
        tm.headers = headers
        fields = TABLES[table]
        mine = overrides.get(table, {})
        saved = memory(table, headers) if memory else None
        remembered = {}
        if saved:
            tm.profile_id, remembered = saved
            remembered = {f: c for f, c in remembered.items() if c is None or c in headers}
        forced = {**remembered, **mine}
        got = _assign([h for h in headers if h not in forced.values()], [f for f in fields if f.name not in forced])
        for fname, col in forced.items():
            if col in headers:
                got[fname] = (Match(fname, col, "confirmed", 1.0, "confirmed by reviewer") if fname in mine else
                              Match(fname, col, "remembered", 1.0, f"saved mapping #{tm.profile_id}"))
        missing = [f for f in fields if f.name not in got and f.name not in forced]
        free = [h for h in headers if h not in {m.column for m in got.values()}]
        if use_llm:
            extra = _llm_fill(table, df, missing, free)
            if "__error__" in extra:
                tm.warnings.append(extra.pop("__error__").note)
            got.update(extra)
        out = pd.DataFrame(index=df.index)
        for f in fields:
            m = got.get(f.name)
            if m is None:
                tm.matches.append(Match(f.name, None, "missing", 0.0))
                (tm.errors if f.required else tm.warnings).append(
                    f"{'required' if f.required else 'optional'} field '{f.name}' not found")
                out[f.name] = pd.Series([pd.NA] * len(df), index=df.index, dtype="object")   # blank, never a crash
                continue
            ok, why = _check_type(df[m.column], f)
            if why:
                m.confidence = round(m.confidence * ok, 2)
                m.note = (m.note + "; " if m.note else "") + why
            col = df[m.column]
            if f.dtype in ("float", "int"):
                raw_col, col = col, to_number(col)
                bad = _bad_rows(raw_col, col)
                if bad:
                    (tm.errors if f.required else tm.warnings).append(f"'{m.column}' has values that are not numbers: {bad}")
                if f.name == "lead_time_days" and unit_hint(m.column) == "weeks":
                    col = (col * 7).round(2)
                    m.note = (m.note + "; " if m.note else "") + "converted weeks to days"
                if (col < 0).any():
                    rows = ", ".join(str(i + 2) for i in col.index[col < 0][:5])
                    if f.name in NO_NEGATIVE:      # a negative price or cost would make money appear from nowhere
                        tm.errors.append(f"'{m.column}' has negative values (rows {rows}): costs, quantities and lead "
                                         "times can't be below zero")
                    else:
                        tm.warnings.append(f"'{m.column}' has {(col < 0).sum()} negative values (rows {rows})")
            elif f.dtype == "date":
                raw_col, col = col, to_date(col)
                bad = _bad_rows(raw_col, col)
                if bad:
                    (tm.errors if f.required else tm.warnings).append(f"'{m.column}' has values that are not dates: {bad}")
            else:
                col = col.astype("string").str.strip()
                if f.name in ID_FIELDS:
                    col = col.str.replace(r"\.0$", "", regex=True).str.upper()   # 100001.0 -> 100001, ca_4 -> CA_4
                bad = _text_guard(f, col)
                if bad:
                    tm.errors.append(f"'{m.column}' has values that do not look like {f.description.lower()}: {bad}")
            if f.required and f.name != "forecast_units":     # a missing forecast day is allowed (not zero)
                blank = col.isna() | col.astype("string").str.strip().eq("")
                if blank.any():
                    rows_ = ", ".join(str(i + 2) for i in col.index[blank][:4])
                    tm.errors.append(f"'{m.column}' is blank on row(s) {rows_}: fill it in")
            out[f.name] = col
            tm.matches.append(m)
        if table == "contacts" and "role" in out:
            out["role"] = out["role"].map(lambda v: _role(v) if pd.notna(v) else v)
            teams = out[out.role == "store_team"]
            if len(teams) > 1 and ("store_id" not in out or out.store_id.isna().all()):
                tm.errors.append("several store teams but no store column: I can't tell which team gets which store's "
                                 "notices (add a store_id column)")
        keys = [k for k in KEYS.get(table, []) if k in out and out[k].notna().any()]
        if table == "inventory" and len(out) == 0:
            tm.errors.append("the stock sheet has no rows")
        if keys and not tm.errors:
            dup = out.duplicated(subset=keys, keep=False) & out[keys].notna().all(axis=1)
            if dup.any():
                rows_ = ", ".join(str(i + 2) for i in out.index[dup][:4])
                tm.errors.append(f"the same {' + '.join(keys)} appears more than once (rows {rows_}): keep one row each")
        tm.unused = [h for h in headers if h not in {m.column for m in tm.matches}]
        tm.data = out
        result[table] = tm
    return result


def summary(maps: dict[str, TableMap]) -> pd.DataFrame:
    rows = []
    for t, tm in maps.items():
        for m in tm.matches:
            rows.append({"table": t, "sheet": tm.sheet, "field": m.field, "column": m.column, "method": m.method,
                         "confidence": m.confidence, "review": m.needs_review or m.method == "missing", "note": m.note})
    return pd.DataFrame(rows)
