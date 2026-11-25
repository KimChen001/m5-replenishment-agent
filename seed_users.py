"""Create the demo accounts. Passwords come from the command line, never from the repository.

    python seed_users.py <operator password> <line manager password> <admin password> [line manager email]
"""
import sys

from agent import store

if len(sys.argv) < 4:
    sys.exit(__doc__)
op_pw, mgr_pw, admin_pw = sys.argv[1:4]
mgr_email = sys.argv[4] if len(sys.argv) > 4 else ""
store.upsert_user("operator", "Olivia (operator)", "operator", "", op_pw)
store.upsert_user("manager", "Max (line manager)", "line_manager", mgr_email, mgr_pw)
store.upsert_user("admin", "Ada (admin)", "admin", "", admin_pw)
print(store.users().to_string(index=False))
