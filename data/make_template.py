"""Blank workbook for the team's dummy data, built from the schema so it always matches what the agent reads.

    python data/make_template.py [output.xlsx]

One sheet per table with the column headers and one grey example row, plus a README sheet that
explains every column. Required columns have dark headers; optional ones light headers.
"""
import sys
from pathlib import Path

import pandas as pd
from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from agent.schema import DEFAULTS, OPTIONAL_TABLES, TABLES  # noqa: E402

HERE = Path(__file__).resolve().parent
OUT = Path(sys.argv[1]) if len(sys.argv) > 1 else HERE / "dummy_data_template.xlsx"
DEMO = pd.read_excel(HERE / "demo_clean.xlsx", sheet_name=None)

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


def example(table: str) -> dict:
    """A realistic example row from the demo workbook (transport: one store-to-store route)."""
    df = DEMO.get(table)
    if df is None or df.empty:
        return {}
    row = df[df.from_id.str.startswith("CA_")].iloc[0] if table == "transport" else df.iloc[0]
    out = {}
    for f in TABLES[table]:
        v = row.get(f.name)
        if pd.isna(v):
            continue
        out[f.name] = (pd.Timestamp(v).strftime("%Y-%m-%d") if f.dtype == "date"
                       else v.item() if hasattr(v, "item") else v)
    return out


wb = Workbook()
rd = wb.active
rd.title = "README"
lines = [
    ("Dummy data template: replenishment agent", BOLD),
    ("", TEXT),
    ("How to fill it", BOLD),
    ("1. Keep the sheet names and the column headers. Dark headers are required columns; light headers are optional.", TEXT),
    ("2. Row 2 on each sheet is a grey example. Overwrite it with real rows and add yours below.", TEXT),
    ("3. IDs must match across sheets: the same item_id, store_id and supplier_id everywhere. Dates as YYYY-MM-DD.", TEXT),
    ("4. M5 has 10 stores: CA_1 to CA_4, TX_1 to TX_3, WI_1 to WI_3. Each item has one supplier.", TEXT),
    ("5. Transport: rows from a supplier to a store set the freight on orders. Rows from one store to another set the "
     "cost of moving stock. Once any store-to-store row exists, only the listed pairs can transfer, so list "
     "same-state pairs only (4 x 3 in CA, 3 x 2 in TX, 3 x 2 in WI = 24 rows).", TEXT),
    ("", TEXT),
    ("Set in the app, not in this file (Settings, Planning)", BOLD),
    (f"Safety stock {DEFAULTS['safety_weeks']} weeks of supply; overstock above {DEFAULTS['overstock_weeks']} weeks; "
     f"holding cost {DEFAULTS['holding_rate']:.0%} of unit cost a year when items.holding_cost is blank.", TEXT),
    ("", TEXT),
    ("Columns", BOLD),
]
for text, font in lines:
    rd.append([text])
    rd.cell(rd.max_row, 1).font = font
rd.append(["Sheet", "Column", "Required", "Meaning", "Example"])
for c in rd[rd.max_row]:
    c.font, c.fill = Font(name=FONT, size=10, bold=True, color="FFFFFF"), DARK
for table, fields in TABLES.items():
    ex = example(table)
    rd.append([f"{table}: {ROWS[table]}"])
    rd.cell(rd.max_row, 1).font = Font(name=FONT, size=10, italic=True, color="1F3A5F")
    for f in fields:
        rd.append([table + (" (optional sheet)" if table in OPTIONAL_TABLES else ""), f.name,
                   "yes" if f.required else "no", f.description, ex.get(f.name, "")])
        for c in rd[rd.max_row]:
            c.font, c.alignment = TEXT, WRAP
for col, w in zip("ABCDE", (22, 18, 10, 70, 20)):
    rd.column_dimensions[col].width = w

for table, fields in TABLES.items():
    ws = wb.create_sheet(table)
    ws.append([f.name for f in fields])
    for c, f in zip(ws[1], fields):
        c.font = Font(name=FONT, size=10, bold=True, color="FFFFFF" if f.required else "1F3A5F")
        c.fill = DARK if f.required else LIGHT
    ex = example(table)
    ws.append([ex.get(f.name) for f in fields])
    for c in ws[2]:
        c.font = EXAMPLE
    for i, f in enumerate(fields, start=1):
        ws.cell(1, i).alignment = Alignment(horizontal="center")
        ws.column_dimensions[ws.cell(1, i).column_letter].width = max(14, len(f.name) + 4)
    ws.freeze_panes = "A2"

wb.save(OUT)
print(f"wrote {OUT}")
