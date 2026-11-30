"""Start the demo from an empty Home: clear plans, emails, supplier replies and filed originals.

    python reset_demo.py            # keeps users, settings and saved column layouts
    python reset_demo.py --audit    # also clears the activity log, so the first run is Run 1 again (Demo Day)

The database is copied to data/app.backup-<time>.db and the original files are moved to
data/files/_backup-<time>/ first, so nothing is lost. Stop the API before running it.
"""
import shutil
import sqlite3
import sys
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from agent import files, store  # noqa: E402

stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
db = Path(store.DB)
if not db.exists():
    sys.exit(f"No database at {db}")
backup = db.with_name(f"app.backup-{stamp}.db")
shutil.copy(db, backup)
moved = 0
if files.DIR.exists():
    keep = files.DIR / f"_backup-{stamp}"
    for d in [x for x in files.DIR.iterdir() if not x.name.startswith("_backup")]:
        keep.mkdir(parents=True, exist_ok=True)
        shutil.move(str(d), keep / d.name)
        moved += 1
tables = ["runs", "run_tables", "messages", "replies", "trace", "files"] + (["audit"] if "--audit" in sys.argv else [])
with sqlite3.connect(db) as c:
    for t in tables:
        c.execute(f"delete from {t}")
    # with the activity log cleared too, nothing points at the old numbers: the first run is Run 1 again
    if "--audit" in sys.argv and c.execute("select 1 from sqlite_master where name='sqlite_sequence'").fetchone():
        c.execute(f"delete from sqlite_sequence where name in ({','.join('?' * len(tables))})", tables)
print(f"Backed up the database to {backup.name}; moved {moved} folder(s) of originals aside; cleared {', '.join(tables)}.")
print("Users, settings and saved column layouts are kept. Start the API and click 'Try it with the sample data'.")
print("Replies already in the mailbox are older than the new orders, so the agent leaves them alone.")
