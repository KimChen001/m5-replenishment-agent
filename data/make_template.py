"""The upload workbook layout, built from the schema so it always matches what the agent reads.

    python data/make_template.py [output.xlsx]

Writes a blank template: one sheet per table with the column headers and one grey example row,
plus a README sheet that explains every column. Required columns have dark headers; optional ones
light headers. data/make_sample.py uses build() to write the same layout filled with dummy data.
"""
import sys
from pathlib import Path

import pandas as pd
from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from agent.schema import DEFAULTS, OPTIONAL_TABLES, TABLES  # noqa: E402

HERE = Path(__file__).resolve().parent
FONT = "Arial"
DARK, LIGHT = PatternFill("solid", fgColor="1F3A5F"), PatternFill("solid", fgColor="D9E1EA")
EXAMPLE = Font(name=FONT, size=10, italic=True, color="7F7F7F")
TEXT, BOLD = Font(name=FONT, size=10), Font(name=FONT, size=10, bold=True)
WRAP = Alignment(wrap_text=True, vertical="top")

ROWS = {
    "inventory": "one row per item and store",
    "forecast": "one row per item, store and day: the next 28 days (Project 1 forecast)",
    "items": "one row per item",
    "suppliers": "one row per supplier",
    "contacts": "one row per person who gets emails",
    "transport": "one row per route: supplier to store, and store to store",
}
HOW = [
    "Keep the sheet names and the column headers. Dark headers are required columns; light headers are optional.",
    "IDs must match across sheets: the same item_id, store_id and supplier_id everywhere. Dates as YYYY-MM-DD.",
    "M5 has 10 stores: CA_1 to CA_4, TX_1 to TX_3, WI_1 to WI_3. Each item has one supplier.",
    "Forecast: one row per item, store and day for the next 28 days. Several models can share the sheet (model "
    "column, e.g. XGBoost M3, V6). Add past rows (dates up to the stock count) with actual_units, and the app scores "
    "every model and two baselines on them and plans with the most accurate one (or the one chosen in Settings).",
    "Transport: rows from a supplier to a store set the freight on orders. Rows from one store to another set the cost "
    "of moving stock. Once any store-to-store row exists, only the listed pairs can transfer, so list same-state pairs "
    "only (4 x 3 in CA, 3 x 2 in TX, 3 x 2 in WI = 24 rows).",
    "An item's supplier serves every store that stocks it, unless the transport sheet lists only some stores for that "
    "supplier: then the other stores are not ordered from it. Stock moves only between stores of the same state.",
    "Contacts: one store_team row per store (or one with a blank store_id for all stores), plus a manager and a "
    "merchandising contact.",
]


def _value(v, f):
    if v is None or (not isinstance(v, str) and pd.isna(v)):
        return None
    if f.dtype == "date":
        return pd.Timestamp(v).strftime("%Y-%m-%d")
    return v.item() if hasattr(v, "item") else v


def build(out: Path, data: dict[str, pd.DataFrame] | None = None, title: str = "Upload template: replenishment agent",
          about: list[str] | None = None) -> Path:
    """data=None: headers and one grey example row per sheet (from the demo workbook). With data: every row."""
    demo = pd.read_excel(HERE / "demo_clean.xlsx", sheet_name=None)
    wb = Workbook()
    rd = wb.active
    rd.title = "README"
    steps = HOW if data else [HOW[0], "Row 2 on each sheet is a grey example. Overwrite it with real rows and add "
                              "yours below.", *HOW[1:]]
    lines = [(title, BOLD), ("", TEXT)]
    if about:
        lines += [(a, TEXT) for a in about] + [("", TEXT)]
    lines += [("How to fill it", BOLD)] + [(f"{i}. {s}", TEXT) for i, s in enumerate(steps, 1)]
    lines += [("", TEXT), ("Set in the app, not in this file (Settings, Planning)", BOLD),
              (f"Safety stock {DEFAULTS['safety_weeks']} weeks of supply; overstock above {DEFAULTS['overstock_weeks']} "
               f"weeks; holding cost {DEFAULTS['holding_rate']:.0%} of unit cost a year when items.holding_cost is blank.",
               TEXT), ("", TEXT), ("Columns", BOLD)]
    for text, font in lines:
        rd.append([text])
        rd.cell(rd.max_row, 1).font = font
    rd.append(["Sheet", "Column", "Required", "Meaning", "Example"])
    for c in rd[rd.max_row]:
        c.font, c.fill = Font(name=FONT, size=10, bold=True, color="FFFFFF"), DARK

    src = data or demo
    inv0 = src["inventory"].iloc[0]                    # one item and store, the same on every sheet
    item, store_ = inv0.item_id, inv0.store_id
    sup0 = src["items"].set_index("item_id").supplier_id.get(item)

    def example(table):
        df = src.get(table)
        if df is None or df.empty:
            return {}
        rule = {"inventory": lambda: df.item_id.eq(item) & df.store_id.eq(store_),
                "forecast": lambda: df.item_id.eq(item) & df.store_id.eq(store_),
                "items": lambda: df.item_id.eq(item), "suppliers": lambda: df.supplier_id.eq(sup0),
                "contacts": lambda: df.store_id.eq(store_),
                "transport": lambda: df.from_id.astype(str).str.contains("_")}.get(table)
        pick = rule() if rule else None
        rows = df[pick] if pick is not None and pick.any() else df
        row = rows.iloc[0]
        return {f.name: _value(row.get(f.name), f) for f in TABLES[table]}

    for table, fields in TABLES.items():
        ex = example(table)
        n = f", {len(data[table])} rows" if data and table in data else ""
        rd.append([f"{table}: {ROWS[table]}{n}"])
        rd.cell(rd.max_row, 1).font = Font(name=FONT, size=10, italic=True, color="1F3A5F")
        for f in fields:
            rd.append([table + (" (optional sheet)" if table in OPTIONAL_TABLES else ""), f.name,
                       "yes" if f.required else "no", f.description, ex.get(f.name)])
            for c in rd[rd.max_row]:
                c.font, c.alignment = TEXT, WRAP
    for col, w in zip("ABCDE", (22, 18, 10, 70, 22)):
        rd.column_dimensions[col].width = w

    for table, fields in TABLES.items():
        ws = wb.create_sheet(table)
        ws.append([f.name for f in fields])
        for c, f in zip(ws[1], fields):
            c.font = Font(name=FONT, size=10, bold=True, color="FFFFFF" if f.required else "1F3A5F")
            c.fill = DARK if f.required else LIGHT
            c.alignment = Alignment(horizontal="center")
        if data is not None and table in data:
            df = data[table]
            for row in df.itertuples(index=False):
                ws.append([_value(getattr(row, f.name, None), f) for f in fields])
            font = TEXT
        else:
            ex = example(table)
            ws.append([ex.get(f.name) for f in fields])
            font = EXAMPLE
        for r in ws.iter_rows(min_row=2):
            for c in r:
                c.font = font
        for i, f in enumerate(fields, start=1):
            ws.column_dimensions[ws.cell(1, i).column_letter].width = max(14, len(f.name) + 4)
        ws.freeze_panes = "A2"
    wb.save(out)
    return out


if __name__ == "__main__":
    out = Path(sys.argv[1]) if len(sys.argv) > 1 else HERE / "dummy_data_template.xlsx"
    print(f"wrote {build(out)}")
