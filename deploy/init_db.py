"""On a new server: create the three demo accounts and turn on one-click sign-in, so classmates need no password.

Run by deploy/setup.sh. Leaves an existing database alone, except that demo sign-in is switched on.
The line manager's email (Max's reminder goes there) comes from MANAGER_EMAIL, copied from the laptop.
"""
import os
import secrets

from agent import store

users = store.users()
names = set(users.username) if len(users) else set()
for username, display, role in (("operator", "Olivia (operator)", "operator"),
                                ("manager", "Max (line manager)", "line_manager"),
                                ("admin", "Ada (admin)", "admin")):
    if username not in names:
        email = os.getenv("MANAGER_EMAIL", "") if role == "line_manager" else ""
        store.upsert_user(username, display, role, email, secrets.token_urlsafe(16))
store.save_setting("demo_switch", 1)
print("demo accounts ready:", ", ".join(sorted(set(store.users().username) & {"operator", "manager", "admin"})))
