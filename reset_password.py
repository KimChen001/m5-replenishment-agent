"""Set a new password for one account, from a terminal. The password is typed (not shown) and stored only as a hash.

    python reset_password.py <username or email>
"""
import getpass
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from agent import store  # noqa: E402

if len(sys.argv) != 2:
    sys.exit(__doc__)
who = sys.argv[1].strip()
with store.conn() as c:
    row = c.execute("select * from users where lower(username)=lower(?) or lower(email)=lower(?)", (who, who)).fetchone()
if not row:
    with store.conn() as c:
        names = [r[0] for r in c.execute("select username from users where active=1")]
    sys.exit(f"No account '{who}'. Accounts: {', '.join(names)}")
pw = getpass.getpass(f"New password for {row['username']}: ")
if len(pw) < 8:
    sys.exit("Use at least 8 characters.")
if getpass.getpass("Type it again: ") != pw:
    sys.exit("The two didn't match; nothing changed.")
store.upsert_user(row["username"], row["display_name"], row["role"], row["email"], pw)
print(f"Done. Sign in as {row['username']} (or {row['email'] or row['username']}) with the new password.")
