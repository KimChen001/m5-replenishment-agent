"""Bulk load: match an uploaded workbook's sheets and columns to the data contract.

Three layers, cheapest first: exact names and synonyms, word containment and fuzzy
similarity, then the LLM for whatever is left (it sees the header and five sample
values). Every match is type-checked on the data; low-confidence matches are flagged
for a one-click confirmation instead of being trusted silently.
"""
import json
import hashlib
import io
from pathlib import Path
import re
from dataclasses import dataclass, field
from difflib import SequenceMatcher

import pandas as pd

from . import llm
from .schema import OPTIONAL_TABLES, SHEET_SYNONYMS, TABLES, Field

CONFIRM_BELOW = 0.8          # matches under this confidence are shown for confirmation
STAT_WORDS = {"deviation", "dev", "std", "sd", "sigma", "error", "variance", "var", "min", "max", "avg", "mean",
              "change", "pct", "percent", "ratio", "rate", "lag"}


OTHER_WORDS = {"lead", "time", "cost", "price", "date", "qty", "quantity", "units", "days", "weeks", "fee", "freight",
               "count", "eta", "hand", "order", "sales", "forecast", "email", "name", "contact", "pack", "moq"}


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


_DMY = re.compile(r"^\s*(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})\s*$")


def date_order(col: pd.Series) -> str | None:
    """How a column writes dates like 04/01/2016, decided once for the whole column: 'dmy' when some first part is
    over 12, 'mdy' when some second part is, 'ambiguous' when every value could be either, None when there are none."""
    parts = [m.groups() for m in (_DMY.match(str(v)) for v in col.dropna() if isinstance(v, str)) if m]
    if not parts:
        return None
    if any(int(a) > 12 for a, _, _ in parts):
        return "dmy"
    if any(int(b) > 12 for _, b, _ in parts):
        return "mdy"
    return "ambiguous"


def to_date(col: pd.Series) -> pd.Series:
    """Dates as exports write them: real dates, 2016-03-31, 31/03/2016, 03/31/2016, 2016年3月31日, 20160331, Excel
    serials. Day-first or month-first is decided for the whole column (date_order); an ambiguous column reads
    day-first, and map_workbook blocks it."""
    if pd.api.types.is_datetime64_any_dtype(col):
        return col
    order = date_order(col)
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
        m = re.fullmatch(r"(\d{1,2})-(\d{1,2})-(\d{4})", t)        # 31-03-2016 or 03-31-2016: the column decides
        if m:
            d, mo, y = (int(x) for x in m.groups())
            if order == "mdy":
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
        extra = ht - nt
        if f.name.endswith("_id") and extra & OTHER_WORDS:
            continue                    # "Store Lead Time" names a lead time, not the store
        if nt and nt <= ht and len(n) >= 2 and not (extra & STAT_WORDS - set(f.name.split("_"))):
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


_SHEETS: dict[str, dict[str, pd.DataFrame]] = {}


def read_sheets(source) -> dict[str, pd.DataFrame]:
    """Every sheet as text-preserving cells, blank rows dropped. The same bytes are read once per process:
    reading a 100k-row forecast sheet takes seconds, and the sample or a corrected file is often run again."""
    data = source.getvalue() if hasattr(source, "getvalue") else Path(source).read_bytes()         if isinstance(source, (str, Path)) else None
    key = hashlib.sha256(data).hexdigest() if data is not None else None
    if key and key in _SHEETS:
        return {k: v.copy() for k, v in _SHEETS[key].items()}
    sheets = pd.read_excel(io.BytesIO(data) if data is not None else source, sheet_name=None, dtype=object)
    sheets = {k: v.dropna(how="all") for k, v in sheets.items()}         # blank rows (and merged-cell padding) out
    if key:
        if len(_SHEETS) >= 4:
            _SHEETS.pop(next(iter(_SHEETS)))
        _SHEETS[key] = {k: v.copy() for k, v in sheets.items()}
    return sheets


def map_workbook(source, use_llm: bool = True, overrides: dict | None = None, memory=None,
                 optional: set | None = None) -> dict[str, TableMap]:
    """overrides: {table: {field: column or None}} confirmed by the reviewer; they win over every layer.
    memory: optional callable (table, headers) -> (profile_id, {field: column or None}) for a file layout
    seen and confirmed before; its mapping is reused before any rule or LLM runs."""
    overrides = overrides or {}
    sheets = read_sheets(source)
    result, taken = {}, set()
    for table in TABLES:
        sheet, s = _sheet_for(table, {k: v for k, v in sheets.items() if k not in taken})
        tm = TableMap(table, sheet if s >= 0.5 else None)
        if tm.sheet is None:
            if table in OPTIONAL_TABLES or table in (optional or set()):
                tm.data = pd.DataFrame(columns=[f.name for f in TABLES[table]])
                tm.warnings.append("no forecast sheet: the shared forecast is used" if table == "forecast"
                                   else f"no {table} sheet; it is optional")
            else:
                need = [x.name for x in TABLES[table] if x.required] or [x.name for x in TABLES[table]]
                tm.errors.append(f"no {table} sheet found: add one with the columns {', '.join(need)}")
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
            raw_col = col                          # as typed, before numbers and dates are read
            if f.dtype in ("float", "int"):
                if f.name == "holding_cost":        # "25%" typed as text: a rate, read as 0.25
                    vals = col.astype("string").str.strip()
                    pct = vals.str.fullmatch(r"\d+(?:\.\d+)?\s*%").fillna(False).astype(bool)
                    if pct.any():
                        col = col.astype(object).copy()
                        col[pct] = vals[pct].str.rstrip("% ").astype(float) / 100
                        m.note = (m.note + "; " if m.note else "") + "percentages"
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
                if date_order(col) == "ambiguous":     # 4/1/2016: April 1 or January 4? Never guess
                    eg = next(str(v).strip() for v in col.dropna() if isinstance(v, str) and _DMY.match(str(v)))
                    tm.errors.append(f"'{m.column}': dates like {eg} are ambiguous (day or month first?): write them "
                                     "as YYYY-MM-DD")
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
                    tm.errors.append(f"'{m.column}' has values that don't look right for {f.name} "
                                     f"({f.description.lower()}): {bad}")
            if f.required and f.name != "forecast_units":     # a missing forecast day is allowed (not zero)
                # blank as typed: a cell like "about 40" is reported once, as not a number, not also as blank
                blank = raw_col.isna() | raw_col.astype("string").str.strip().eq("")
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
    _cross_check(result)
    return result


STATE_STORE = re.compile(r"^([A-Z]+)_\d+$", re.I)          # CA_1, TX_3: the M5 store IDs carry their state


def _ids(df: pd.DataFrame | None, col: str) -> set[str]:
    if df is None or col not in df:
        return set()
    return {str(x).strip() for x in df[col].dropna() if str(x).strip()}


def _cross_check(result: dict[str, TableMap]) -> None:
    """Checks that need two sheets. Each goes on the sheet a person has to fix: supplier IDs on items that the
    suppliers sheet doesn't have, stores without a store team to tell, store-to-store rows between states, and a
    holding cost given as a rate of the unit cost instead of dollars."""
    data = {t: (tm.data if tm.data is not None else None) for t, tm in result.items()}
    inv, items, sup, con, tr = (data.get(t) for t in ("inventory", "items", "suppliers", "contacts", "transport"))
    stores, sups = _ids(inv, "store_id"), _ids(sup, "supplier_id")

    if items is not None and sups and "supplier_id" in items:
        sid = items.supplier_id.astype("string").str.strip()
        bad = sid.notna() & (sid != "") & ~sid.isin(sups)
        if bad.any():
            rows = ", ".join(str(i + 2) for i in items.index[bad][:4])
            ids = ", ".join(sorted(set(sid[bad]))[:4])
            result["items"].errors.append(f"supplier_id {ids} (row(s) {rows}) is not in the suppliers sheet: fix the ID "
                                          f"or add the supplier there ({', '.join(sorted(sups)[:5])})")

    if con is not None and "role" in con and stores and "contacts" in result:
        teams = con[con.role == "store_team"]
        sid = teams.store_id.astype("string").str.strip() if "store_id" in teams else pd.Series(pd.NA, index=teams.index)
        covers_all = bool((sid.isna() | (sid == "")).any())          # one team with a blank store gets every store
        if not covers_all:
            have = {str(x).upper() for x in sid.dropna()}
            missing = sorted(s for s in stores if s.upper() not in have)
            if missing:
                odd = sorted(have - {s.upper() for s in stores})
                result["contacts"].errors.append(
                    f"no store_team contact for {', '.join(missing[:6])}" + (f" and {len(missing) - 6} more" if
                                                                             len(missing) > 6 else "")
                    + ": their delivery notices would have no address. Add one row per store, or one row with a blank "
                    "store_id for every store" + (f" (store_id must be a store ID such as {missing[0]}, not "
                                                   f"{', '.join(odd[:3])})" if odd else ""))
        for role, what in (("manager", "the run summary and supplier problems"), ("merchandising", "the overstock list")):
            if not (con.role == role).any():
                result["contacts"].warnings.append(f"no {role} contact: {what} can't be emailed")

    if tr is not None and len(tr) and {"from_id", "to_store"} <= set(tr) and "transport" in result:
        cross = []
        for i, a, b in zip(tr.index, tr.from_id, tr.to_store):
            if pd.isna(a) or pd.isna(b):
                continue
            a, b = str(a).strip(), str(b).strip()
            ma, mb = STATE_STORE.match(a), STATE_STORE.match(b)
            if ma and mb and a not in sups and (a in stores or not stores) and ma.group(1).upper() != mb.group(1).upper():
                cross.append(f"row {i + 2}: {a} → {b}")
        if cross:
            result["transport"].errors.append(
                f"transport {'; '.join(cross[:4])}" + (f" and {len(cross) - 4} more" if len(cross) > 4 else "")
                + f" cross{'es' if len(cross) == 1 else ''} states: stock only moves between stores of the same state, "
                "so delete these rows")

    if items is not None and {"holding_cost", "unit_cost"} <= set(items) and "items" in result:
        m = next((x for x in result["items"].matches if x.field == "holding_cost" and x.column), None)
        h = pd.to_numeric(items.holding_cost, errors="coerce").astype(float)
        uc = pd.to_numeric(items.unit_cost, errors="coerce").astype(float)
        hv, ucv = h.dropna(), uc.dropna()
        if m is not None and len(hv) and len(ucv):
            named_rate = bool(re.search(r"%|\brate\b|pct|percent|比例|率", m.column, re.I)) or "percentages" in (m.note or "")
            looks_rate = bool((hv > 0).all() and (hv <= 1).all() and hv.nunique() <= 3
                              and ((hv * 100).round(6) % 1 == 0).all()            # 0.25, 0.2: whole percents
                              and ucv.nunique() >= 2 * hv.nunique() and ucv.median() >= 2 * hv.max())
            if named_rate:                         # the header or the cells say it: a yearly rate of the unit cost
                rate = h.where(h <= 1, h / 100)                                  # 25 under a % header is 25%
                items["holding_cost"] = (rate * uc).round(4)
                i0 = rate.first_valid_index()
                eg = (f" (e.g. {rate[i0]:.0%} of ${uc[i0]:,.2f} = ${rate[i0] * uc[i0]:,.2f} per unit a year)"
                      if i0 is not None and pd.notna(uc[i0]) else "")
                result["items"].warnings.append(
                    f"'{m.column}' read as a yearly rate of the unit cost{eg}, because the column says so.")
            elif looks_rate:                       # only looks like one: keep dollars, a person confirms
                m.confidence = min(m.confidence, 0.6)
                m.note = (m.note + "; " if m.note else "") + "values look like a rate; kept as dollars"
                result["items"].warnings.append(
                    f"'{m.column}' values look like a rate (e.g. {hv.iloc[0]:g}), but they are kept as dollars per unit "
                    "a year. If they are rates of the unit cost, name the column 'Holding cost %' and upload again.")
            hc = pd.to_numeric(items.holding_cost, errors="coerce").astype(float)
            over = hc.notna() & uc.notna() & (hc > uc)
            if over.any():                         # e.g. 25 meant as 25% under a dollars header
                rows = ", ".join(str(i + 2) for i in hc.index[over][:4])
                result["items"].warnings.append(
                    f"'{m.column}' is above the unit cost for {int(over.sum())} item(s) (row {rows}): holding cost is "
                    "dollars per unit a year, usually a fraction of the cost. Check these values.")


def summary(maps: dict[str, TableMap]) -> pd.DataFrame:
    rows = []
    for t, tm in maps.items():
        for m in tm.matches:
            rows.append({"table": t, "sheet": tm.sheet, "field": m.field, "column": m.column, "method": m.method,
                         "confidence": m.confidence, "review": m.needs_review or m.method == "missing", "note": m.note})
    return pd.DataFrame(rows)
