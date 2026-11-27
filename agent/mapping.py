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
    s = re.sub(r"\(.*?\)", " ", str(s))                    # drop "(weeks)" etc. from the core name
    s = re.sub(r"[^0-9a-z一-鿿]+", " ", s.lower())
    return " ".join(s.split())


def unit_hint(header) -> str | None:
    h = str(header).lower()
    if re.search(r"\bweeks?\b|\bwks?\b|周", h):
        return "weeks"
    return None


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


SUSPICIOUS = re.compile(r"\b(?:ignore|disregard|instruction|system|prompt|assistant)\b|[\n\r]|https?://", re.I)


def _text_guard(f: Field, col: pd.Series) -> str:
    """Names and addresses end up inside emails; reject long sentences and instructions at upload."""
    vals = col.dropna().astype(str)
    if f.name.endswith("email"):
        bad = vals[~vals.str.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+")]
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
        ok = pd.to_numeric(s, errors="coerce").notna().mean()
    elif f.dtype == "date":
        ok = pd.to_datetime(s, errors="coerce").notna().mean()
    elif f.name.endswith("email"):
        ok = s.astype(str).str.contains(r"^[^@\s]+@[^@\s]+\.[^@\s]+$").mean()
    else:
        ok = 1.0
    return float(ok), "" if ok >= 0.95 else f"only {ok:.0%} of values parse as {f.dtype}"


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
    sheets = pd.read_excel(source, sheet_name=None)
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
                continue
            ok, why = _check_type(df[m.column], f)
            if why:
                m.confidence = round(m.confidence * ok, 2)
                m.note = (m.note + "; " if m.note else "") + why
            col = df[m.column]
            if f.dtype in ("float", "int"):
                col = pd.to_numeric(col, errors="coerce")
                if f.name == "lead_time_days" and unit_hint(m.column) == "weeks":
                    col = (col * 7).round(2)
                    m.note = (m.note + "; " if m.note else "") + "converted weeks to days"
                if (col < 0).any():
                    tm.warnings.append(f"'{m.column}' has {(col < 0).sum()} negative values")
            elif f.dtype == "date":
                col = pd.to_datetime(col, errors="coerce")
            else:
                col = col.astype("string").str.strip()
                bad = _text_guard(f, col)
                if bad:
                    tm.errors.append(f"'{m.column}' has values that do not look like {f.description.lower()}: {bad}")
            out[f.name] = col
            tm.matches.append(m)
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
