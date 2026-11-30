"""Send the shared forecast to the app through its API: what a forecasting job runs after each new forecast.

    python scripts/push_forecast.py <forecast file> [--url http://127.0.0.1:8000] [--user admin]

The file may be CSV, CSV.gz or Parquet, with the columns item_id, store_id, date, forecast_units and optionally
model and actual_units (past sales, so the app can score each model). It replaces the previous shared forecast.
Planners then upload only their stock count; each run takes the forecast rows for its own items and stores.
The password is asked for and never shown or stored. Only an admin account may send the forecast.
"""
import argparse
import getpass
import sys
from pathlib import Path

import requests

ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
ap.add_argument("file", type=Path)
ap.add_argument("--url", default="http://127.0.0.1:8000")
ap.add_argument("--user", default="admin")
a = ap.parse_args()
if not a.file.exists():
    sys.exit(f"No such file: {a.file}")

s = requests.Session()
r = s.post(f"{a.url}/api/login", json={"username": a.user, "password": getpass.getpass(f"Password for {a.user}: ")},
           timeout=30)
if r.status_code != 200:
    sys.exit(f"Sign-in failed: {r.json().get('detail', r.text)}")
s.headers["Authorization"] = f"Bearer {r.json()['token']}"

print(f"Sending {a.file.name} ({a.file.stat().st_size / 1e6:.1f} MB) ...")
with a.file.open("rb") as f:
    r = s.post(f"{a.url}/api/forecasts", files={"file": (a.file.name, f)}, timeout=1800)
if r.status_code != 200:
    sys.exit(f"Refused: {r.json().get('detail', r.text)}")
n = r.json()["feed"]
print(f"Shared forecast replaced: {n['series']:,} item-store series ({n['items']:,} items x {len(n['stores'])} stores), "
      f"{n['rows']:,} rows, {n['first_date']} to {n['last_date']}, models: {', '.join(n['models'])}")
