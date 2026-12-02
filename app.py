"""Replenishment agent platform.  Run:  streamlit run app.py

Roles: operator (upload, run, review drafts), line_manager (approve or return), admin (users, settings).
"""
import hashlib
import io
import json
from pathlib import Path

import pandas as pd
import streamlit as st

import ui
from agent import llm, mailer, metrics, store, workflow
from agent.emails import KIND_LABEL
from agent.mapping import map_workbook, summary
from agent.schema import TABLES
from agent.workflow import NotAllowed

ROOT = Path(__file__).resolve().parent
st.set_page_config(page_title="Replenishment Agent", page_icon="📦", layout="wide")
ui.css()
STATUS_LABEL = {"draft": "Draft", "pending_manager": "Waiting for line manager", "approved_waiting": "Approved, waits for its PO",
                "returned": "Returned to operator", "rejected": "Rejected", "sent": "Sent", "send_failed": "Send failed"}


# ---------------- login ----------------
def login():
    with st.container(key="landing"):
        landing()


def landing():
    left, right = st.columns([1.4, 1], gap="large", vertical_alignment="center")
    with left:
        ui.hero_icons()
        st.markdown("<div class='hero'>Replenishment,<br>with <em>a person</em> on every decision.</div>",
                    unsafe_allow_html=True)
        st.markdown("<div class='hero-sub'>The agent reads the stock workbook, flags stock-outs and overstock, plans "
                    "orders and transfers, and drafts every email. Operators and line managers approve before anything "
                    "is sent.</div>", unsafe_allow_html=True)
        st.markdown("<div class='proof'><div><b>90%</b><span>of fields matched with no human step</span></div>"
                    "<div><b>0</b><span>silent wrong matches in testing</span></div>"
                    "<div><b>100%</b><span>of LLM drafts pass the number check</span></div></div>", unsafe_allow_html=True)
    with right:
        with st.container(border=True):
            st.subheader("Sign in")
            login_form()
    st.write("")
    ui.step_cards()


def login_form():
    with st.form("login", border=False):
        u = st.text_input("Email or username")
        p = st.text_input("Password", type="password")
        if st.form_submit_button("Sign in", type="primary"):
            user = store.check_login(u.strip(), p)
            if user:
                st.session_state.user = user
                store.log(user, "signed in")
                st.rerun()
            st.error("Wrong username or password.")


if "user" not in st.session_state:
    store.bootstrap_users()
    login()
    st.stop()
user = st.session_state.user
role = user["role"]

# ---------------- sidebar ----------------
PAGES = {"operator": ["Home", "Upload & match", "Plan & alerts", "Review drafts", "Supplier inbox", "Operations",
                      "Activity"],
         "line_manager": ["Home", "Approvals", "Plan & alerts", "Supplier inbox", "Operations", "Activity"],
         "admin": ["Home", "Operations", "Upload & match", "Plan & alerts", "Review drafts", "Approvals", "Supplier inbox",
                   "Activity", "Users & settings"]}
def go(p):
    st.session_state.nav = p


NAV_ICON = {"Home": ":material/home:", "Upload & match": ":material/upload_file:", "Plan & alerts": ":material/insights:",
            "Review drafts": ":material/edit_note:", "Approvals": ":material/task_alt:",
            "Supplier inbox": ":material/inbox:", "Operations": ":material/monitoring:",
            "Activity": ":material/history:", "Users & settings": ":material/settings:"}
ROLE_LABEL = {"operator": "Operator", "line_manager": "Line manager", "admin": "Admin"}
_all = store.messages()
waiting = int((_all.status == "pending_manager").sum()) if len(_all) else 0
to_review_all = int(_all.status.isin(["draft", "returned"]).sum()) if len(_all) else 0
mine = {"operator": to_review_all, "line_manager": waiting, "admin": to_review_all + waiting}[role]


def sign_out():
    store.log(user, "signed out")
    st.session_state.clear()


with st.sidebar:
    ui.brand()
    if st.session_state.get("nav") not in PAGES[role]:
        st.session_state.nav = PAGES[role][0]
    page = st.radio("Go to", PAGES[role], label_visibility="collapsed", key="nav",
                    format_func=lambda p: f"{NAV_ICON.get(p, '')}  {p}" + (f"  ({waiting})" if p == "Approvals" and waiting else ""))
    with st.container(key="sidebottom"):
        st.caption("Mail: " + ("dry run, saved to outbox/" if mailer.dry_run() else "live, from the agent mailbox"))
        st.caption("LLM: " + (llm.model_name() if llm.available() else "off, templates only"))
        st.button("Sign out", icon=":material/logout:", key="signout", on_click=sign_out, width="stretch")
        st.markdown("<div class='copy'>© 2026 Replenishment Agent · 15.071</div>", unsafe_allow_html=True)

# ---------------- top bar ----------------
_runs = store.runs()
tl, tr_ = st.columns([3, 2], vertical_alignment="center")
with tl:
    st.markdown(f"<div class='ws'><b>Replenishment workspace</b><span>" +
                (f"Latest run {_runs.iloc[0].id} · stock as of {_runs.iloc[0].snapshot_date} · {_runs.iloc[0].source_name}"
                 if len(_runs) else "No agent run yet") + "</span></div>", unsafe_allow_html=True)
with tr_:
    a_, b_ = st.columns([5, 1], vertical_alignment="center")
    with a_:
        ui.user_chip(str(user["display_name"]).split(" (")[0], ROLE_LABEL.get(role, role), mine)
    with b_.popover("", icon=":material/manage_accounts:"):
        st.markdown(f"**{user['display_name']}**  \n{user.get('email') or user['username']}")
        with st.form("pw"):
            old = st.text_input("Current password", type="password")
            new = st.text_input("New password", type="password")
            new2 = st.text_input("Repeat new password", type="password")
            if st.form_submit_button("Change"):
                if len(new) < 8:
                    st.error("Use at least 8 characters.")
                elif new != new2:
                    st.error("The new passwords differ.")
                elif store.change_password(user["username"], old, new):
                    store.log(user, "changed own password")
                    st.success("Password changed.")
                else:
                    st.error("Current password is wrong.")
        st.button("Sign out", icon=":material/logout:", key="signout2", on_click=sign_out)


def latest_run_picker(key):
    r = store.runs()
    if r.empty:
        st.info("No agent run yet. An operator uploads a workbook and runs the agent first.")
        st.stop()
    labels = {int(x.id): f"Run {x.id} · stock as of {x.snapshot_date} · {x.source_name} · by {x.created_by} · {x.created_at}"
              for x in r.itertuples()}
    return st.selectbox("Run", list(labels), format_func=labels.get, key=key)


def money(x):
    return f"${x:,.0f}"


# ---------------- operator: upload & match ----------------
def page_upload():
    st.header("Upload and match fields")
    st.caption("Upload one workbook with five sheets: inventory, forecast, items, suppliers and contacts. Sheet and "
               "column names can differ from ours; the agent matches them and asks you to confirm anything unsure.")
    c1, c2, c3 = st.columns([3, 1, 1])
    up = c1.file_uploader("Excel workbook", type=["xlsx"])
    if c2.button("Use demo (clean)"):
        st.session_state.wb = ("demo_clean.xlsx", (ROOT / "data/demo_clean.xlsx").read_bytes())
    if c3.button("Use demo (messy)"):
        st.session_state.wb = ("demo_messy.xlsx", (ROOT / "data/demo_messy.xlsx").read_bytes())
    if up is not None:
        st.session_state.wb = (up.name, up.getvalue())
    if "wb" not in st.session_state:
        return
    name, data = st.session_state.wb
    key = hashlib.md5(data).hexdigest()
    if st.session_state.get("map_key") != key:
        st.session_state.map_key, st.session_state.overrides = key, {}
        st.session_state.pop("maps", None)
    if "maps" not in st.session_state:
        with st.spinner("Matching sheets and columns…"):
            st.session_state.maps = map_workbook(io.BytesIO(data), use_llm=llm.available(),
                                                 overrides=st.session_state.overrides, memory=store.find_profile)
    maps = st.session_state.maps
    s = summary(maps)
    n_err = sum(len(t.errors) for t in maps.values())
    n_rev = int(s.review.sum())
    n_mem = int((s.method == "remembered").sum())
    if n_mem:
        st.info(f"Recognised this file layout: {n_mem} fields reused from a mapping confirmed earlier. "
                "Admins can review or delete saved mappings in Users & settings.")
    m1, m2, m3 = st.columns(3)
    m1.metric("Workbook", name)
    m2.metric("Fields matched", f"{int((s.method != 'missing').sum())} / {len(s)}")
    m3.metric("To confirm", n_rev, help="Low-confidence or missing fields")
    raw = pd.read_excel(io.BytesIO(data), sheet_name=None)
    for table, tm in maps.items():
        icon = "❌" if tm.errors else ("⚠️" if any(m.needs_review or m.method == "missing" for m in tm.matches) else "✅")
        with st.expander(f"{icon} {table}  ←  sheet '{tm.sheet}'", expanded=bool(tm.errors) or icon == "⚠️"):
            for e in tm.errors:
                st.error(e)
            for w in tm.warnings:
                st.warning(w)
            if tm.sheet is None:
                continue
            df = s[s.table == table][["field", "column", "method", "confidence", "note"]]
            st.dataframe(df, hide_index=True, width="stretch")
            unsure = [m for m in tm.matches if m.needs_review or m.method == "missing"]
            if unsure:
                cols = ["(none)"] + [str(c) for c in raw[tm.sheet].columns]
                with st.form(f"fix_{table}"):
                    picks = {}
                    for m in unsure:
                        f = next(x for x in TABLES[table] if x.name == m.field)
                        picks[m.field] = st.selectbox(
                            f"{m.field} — {f.description}{' (required)' if f.required else ''}", cols,
                            index=cols.index(m.column) if m.column in cols else 0, key=f"pick_{table}_{m.field}")
                    if st.form_submit_button("Confirm these fields"):
                        st.session_state.overrides.setdefault(table, {}).update(
                            {k: (None if v == "(none)" else v) for k, v in picks.items()})
                        store.log(user, "confirmed field mapping", detail=json.dumps({table: picks}))
                        st.session_state.pop("maps")
                        st.rerun()
            with st.popover("Preview data"):
                st.dataframe(tm.data.head(20) if tm.data is not None else pd.DataFrame(), width="stretch")
    st.divider()
    if n_err:
        st.error("Fix the errors above before running the agent.")
        return
    if st.button("Run agent", type="primary", disabled=role not in workflow.CAN["run"]):
        for t, tm in maps.items():                    # remember this layout for the next upload
            pid = store.save_profile(t, tm.sheet, tm.headers, {m.field: m.column for m in tm.matches}, user["username"])
            store.log(user, "saved field mapping", detail=f"{t} <- sheet '{tm.sheet}' (profile {pid})")
        stats = s.method.value_counts().to_dict()
        with st.spinner("Planning and drafting emails…"):
            rid = workflow.run_agent(user, name, {k: v.data for k, v in maps.items()}, store.settings(),
                                     use_llm=llm.available(), mapping_stats=stats)
        mm = store.messages(run_id=rid)
        n_auto = int((mm.submitted_by == "agent").sum())
        n_wait = int(mm.status.isin(["draft"]).sum())
        st.success(f"Run {rid} is done. I sent or approved {n_auto} routine messages on my own; {n_wait} wait for "
                   "a person. The Home page has the briefing.")
        st.button("Open the briefing", on_click=go, args=("Home",), type="primary", icon=":material/home:")


# ---------------- plan & alerts ----------------
def page_plan():
    st.header("Plan and alerts")
    rid = latest_run_picker("plan_run")
    def day(df):                                     # show dates as YYYY-MM-DD, not ISO timestamps
        for col in [c_ for c_ in df.columns if c_.endswith("_date") or c_ in ("delivery_by", "arrival")]:
            df[col] = df[col].astype("string").str[:10]
        return df
    pos = day(store.run_table(rid, "positions"))
    pos_ = day(store.run_table(rid, "purchase_orders"))
    tr = day(store.run_table(rid, "transfers"))
    ov = day(store.run_table(rid, "overstock"))
    lines = day(store.run_table(rid, "order_lines"))
    c = st.columns(3)
    c[0].metric("Run out before delivery", int((pos.status == "CRITICAL").sum()))
    c[1].metric("Need reorder", int((pos.status == "REORDER").sum()))
    c[2].metric("Overstocked", int((pos.status == "OVERSTOCK").sum()),
                help=f"Above {float(store.settings()['overstock_days']):g} days of stock. Store-to-store transfers use "
                     f"some of this stock; the overstock plan lists the {len(ov)} positions still over after transfers.")
    c = st.columns(3)
    c[0].metric("Purchase orders", len(pos_))
    c[1].metric("PO value", money(pos_.total.sum()) if len(pos_) else "$0")
    c[2].metric("Sales at risk", money(pos.lost_sales_risk.sum()))
    t1, t2, t3, t4, t5 = st.tabs(["Alerts", "Purchase orders", "Transfers", "Overstock", "All positions"])
    with t1:
        a = pos[pos.status.isin(["CRITICAL", "REORDER"])].sort_values(["status", "lost_sales_risk"], ascending=[True, False])
        st.dataframe(a[["status", "store_id", "item_id", "on_hand", "on_order", "avg_daily_forecast", "days_of_supply",
                        "safety_stock", "stockout_date", "transfer_in", "order_units", "lost_sales_risk", "moq_note"]],
                     hide_index=True, width="stretch")
    with t2:
        st.dataframe(pos_, hide_index=True, width="stretch")
        st.caption("Order lines")
        st.dataframe(lines[["supplier_id", "store_id", "item_id", "need_units", "transfer_in", "order_units", "case_pack",
                            "moq", "order_value", "moq_note"]], hide_index=True, width="stretch")
    with t3:
        st.dataframe(tr, hide_index=True, width="stretch")
    with t4:
        st.dataframe(ov[["store_id", "item_id", "on_hand", "days_of_supply", "excess_after_transfers", "excess_value"]],
                     hide_index=True, width="stretch")
    with t5:
        st.dataframe(pos, hide_index=True, width="stretch")
    buf = io.BytesIO()
    with pd.ExcelWriter(buf) as xw:
        for name, df in {"alerts": pos[pos.status != "OK"], "purchase_orders": pos_, "order_lines": lines,
                         "transfers": tr, "overstock": ov}.items():
            df.to_excel(xw, sheet_name=name, index=False)
    st.download_button("Download escalation report (Excel)", buf.getvalue(), f"replenishment_run_{rid}.xlsx")


def show_message(m, editable=False):
    st.markdown(f"**To:** {m['to_name']} &lt;{m['to_addr']}&gt;  ·  **Purpose:** {KIND_LABEL.get(m['kind'], m['kind'])}"
                f"  ·  **Ref:** `{m['ref']}`")
    badge = "🟢" if m["llm_used"] else "⚪"
    st.caption(f"{badge} {m['check_note']}" + (f"  ·  needs line-manager approval" if m["needs_manager"] else "")
               + (f"  ·  sent after {m['depends_on']}" if m["depends_on"] else ""))
    if m.get("parent_message") and m["parent_message"] == m["parent_message"]:
        st.caption(f"Follow-up to a supplier reply on message {int(m['parent_message'])}")
    if "[ANSWER" in (m.get("opening") or ""):
        st.info("Write your answer in place of the [ANSWER] placeholder. The agent does not answer suppliers' "
                "questions on the company's behalf.")
    if m.get("comment") and m["status"] in ("returned", "rejected", "send_failed"):
        st.warning(f"Comment: {m['comment']}")
    if editable:
        subj = st.text_input("Subject", m["subject"], key=f"s{m['id']}")
        op = st.text_area("Opening", m["opening"], key=f"o{m['id']}", height=120)
    else:
        subj, op = m["subject"], m["opening"]
        st.markdown(f"**Subject:** {subj}")
        st.markdown(op.replace("\n", "  \n"))
    st.markdown(m["table_html"] or "", unsafe_allow_html=True)
    if editable:
        cl = st.text_area("Closing", m["closing"], key=f"c{m['id']}", height=80)
    else:
        cl = m["closing"]
        st.markdown(cl.replace("\n", "  \n"))
    if m.get("attachment_name"):
        st.caption(f"📎 {m['attachment_name']}")
    return {"subject": subj, "opening": op, "closing": cl}


# ---------------- operator: review drafts ----------------
def page_review():
    st.header("Review drafts")
    st.caption("You can reword a draft, but numbers are locked to the plan. Purchase orders over the approval "
               "threshold, transfers and the overstock plan go on to the line manager; store delivery notices are "
               "sent only after their purchase order has gone out.")
    rid = latest_run_picker("review_run")
    m = store.messages(run_id=rid)
    counts = m.status.map(STATUS_LABEL).value_counts()
    st.write(" · ".join(f"{k}: **{v}**" for k, v in counts.items()))
    todo = m[m.status.isin(["draft", "returned"])]
    pending = int((m.status == "pending_manager").sum())
    if pending and st.button(f"Notify line manager ({pending} waiting)"):
        workflow.notify_managers(user, m[m.status == "pending_manager"], str(user.get("display_name") or "The operator"))
        st.success("Line manager notified.")
    if todo.empty:
        st.success("Nothing left to review in this run.")
    order = {"supplier_issue": 0, "supplier_answer": 0, "store_update": 0, "escalation": 1, "supplier_po": 2,
             "transfer": 3, "overstock_plan": 4, "store_arrival": 5}
    for _, row in todo.sort_values("kind", key=lambda s: s.map(order)).iterrows():
        msg = store.message(int(row.id))
        head = f"{'↩️ ' if msg['status'] == 'returned' else ''}{KIND_LABEL.get(msg['kind'])} · {msg['subject']}"
        with st.expander(head):
            edits = show_message(msg, editable=True)
            b1, b2, b3 = st.columns([2, 1, 3])
            label = "Approve → line manager" if msg["needs_manager"] else "Approve & send"
            if b1.button(label, key=f"a{msg['id']}", type="primary"):
                changed = {k: v for k, v in edits.items() if v != msg[k]}
                try:
                    res = workflow.operator_approve(user, msg["id"], edits if changed else None)
                    st.toast(f"{msg['ref']}: {STATUS_LABEL.get(res, res)}")
                    st.rerun()
                except NotAllowed as e:
                    st.error(str(e))
            reason = b3.text_input("Reason (for reject)", key=f"r{msg['id']}", label_visibility="collapsed",
                                   placeholder="Reason for rejecting")
            if b2.button("Reject", key=f"x{msg['id']}"):
                workflow.operator_reject(user, msg["id"], reason)
                st.rerun()


# ---------------- line manager: approvals ----------------
def page_approvals():
    st.header("Approvals")
    st.caption("Nothing in this list has been sent. Approve to send it, or return it to the operator with a comment.")
    m = store.messages(status="pending_manager")
    if m.empty:
        st.success("No items waiting for approval.")
        return
    for _, row in m.iterrows():
        msg = store.message(int(row.id))
        facts = json.loads(msg["facts"])
        value = facts.get("total") or facts.get("value") or facts.get("excess_value")
        with st.expander(f"Run {msg['run_id']} · {KIND_LABEL.get(msg['kind'])} · {msg['subject']}"
                         + (f" · ${value:,.2f}" if value else ""), expanded=True):
            st.caption(f"Submitted by {msg['submitted_by']} at {msg['updated_at']}")
            show_message(msg)
            c1, c2, c3 = st.columns([1, 1, 3])
            note = c3.text_input("Comment", key=f"mc{msg['id']}", label_visibility="collapsed", placeholder="Comment (required to return)")
            if c1.button("Approve & send", key=f"ma{msg['id']}", type="primary"):
                try:
                    res = workflow.manager_approve(user, msg["id"], note)
                    st.toast(f"{msg['ref']}: {STATUS_LABEL.get(res, res)}")
                    st.rerun()
                except NotAllowed as e:
                    st.error(str(e))
            if c2.button("Return", key=f"mr{msg['id']}"):
                if not note:
                    st.warning("Add a comment so the operator knows what to change.")
                else:
                    workflow.manager_return(user, msg["id"], note)
                    st.rerun()


# ---------------- supplier inbox ----------------
EXAMPLES = {
    "Confirms": "Hi, confirmed. All units will arrive on the requested date. Thanks!",
    "Delays": "Sorry, our truck is late this week. We can deliver on 2016-04-10 instead.",
    "Ships less": "We are short on one item. We can only ship 24 units of ITEM; the rest of the order is fine.",
    "Asks a question": "Can you take delivery before 10am? Our driver starts early.",
}


def page_inbox():
    st.header("Supplier inbox")
    st.caption("Replies to purchase orders are matched to their order, read by the agent, and turned into status "
               "updates and follow-up drafts. Follow-ups wait in Review drafts like every other email.")
    msgs = store.messages(status="sent")
    pos_ = msgs[msgs.kind == "supplier_po"]
    st.subheader("Purchase orders sent")
    if pos_.empty:
        st.info("No purchase order has been sent yet.")
    else:
        st.dataframe(pos_[["run_id", "ref", "to_addr", "sent_at", "supplier_status", "supplier_note"]]
                     .rename(columns={"ref": "PO", "supplier_status": "supplier status", "supplier_note": "what they said"}),
                     hide_index=True, width="stretch")
    can_act = role in workflow.CAN["review"]
    if can_act:
        c1, c2 = st.columns([1, 3])
        if c1.button("Check mailbox now", disabled=mailer.dry_run()):
            with st.spinner("Reading the agent mailbox…"):
                res = workflow.check_mailbox(user)
            st.success(f"{len(res)} new message(s) processed.")
        if mailer.dry_run():
            c2.caption("Dry-run mode: no mailbox connected. Use the simulator below to try replies.")
        else:
            @st.fragment(run_every="60s")
            def auto_poll():
                res = workflow.check_mailbox(user)
                st.caption(f"Mailbox checked automatically at {store.now()}; {len(res)} new.")
            auto_poll()
        if not pos_.empty:
            with st.expander("Simulate a supplier reply", expanded=mailer.dry_run()):
                po = st.selectbox("Reply to purchase order", pos_.ref.tolist(), key="sim_po")
                ex = st.radio("Example", list(EXAMPLES), horizontal=True, key="sim_ex")
                body = st.text_area("Reply text", EXAMPLES[ex], key=f"sim_body_{ex}", height=90)
                if st.button("Process reply", type="primary"):
                    with st.spinner("Reading the reply…"):
                        out = workflow.process_reply(user, {"subject": f"Re: {po}", "body": body,
                                                            "from_addr": pos_[pos_.ref == po].to_addr.iloc[0]},
                                                     "simulated", use_llm=llm.available())
                    st.success(f"Read as **{out['intent']}**"
                               + (f", new date {out['new_date']}" if out.get("new_date") else "")
                               + (f", changes {out['changes']}" if out.get("changes") else "")
                               + f". {len(out['actions'])} follow-up draft(s) added to Review drafts.")
    st.subheader("Replies")
    r = store.replies()
    if r.empty:
        st.caption("No replies yet.")
    else:
        st.dataframe(r[["received_at", "source", "from_addr", "intent", "new_date", "changes", "summary", "method",
                        "actions"]], hide_index=True, width="stretch")


# ---------------- operations dashboard ----------------
def page_ops():
    st.header("Operations")
    st.caption("How the agent and the team work together, from the platform's own records.")
    with st.expander("Time-saving assumptions (minutes per task done by hand today)"):
        c = st.columns(4)
        man = {k: c[i % 4].number_input(k.replace("_", " "), 0, 240, v, key=f"man_{k}")
               for i, (k, v) in enumerate(metrics.MANUAL_MIN.items())}
        c = st.columns(3)
        rev = {k: c[i].number_input(f"review per {k}", 0.0, 60.0, float(v), 0.5, key=f"rev_{k}")
               for i, (k, v) in enumerate(metrics.REVIEW_MIN.items())}
    k = metrics.compute(man, rev)
    if not k:
        st.info("No agent run yet.")
        return
    c = st.columns(4)
    c[0].metric("Straight-through", f"{k['straight_through']:.0%}" if k["straight_through"] is not None else "–",
                help="Share of decided drafts approved exactly as the agent wrote them")
    c[1].metric("Drafts decided", f"{k['decided']} / {k['drafts']}")
    c[2].metric("Waiting: operator · manager", f"{k['waiting']} · {k['waiting_manager']}")
    c[3].metric("Estimated hours saved", f"{k['hours_saved']:.1f}",
                help=f"{k['manual_minutes']:.0f} min by hand vs {k['review_minutes']:.0f} min of review, "
                     "from the assumptions above")
    c = st.columns(4)
    c[0].metric("Operator decision (median)", f"{k['operator_minutes']:.0f} min" if k["operator_minutes"] is not None else "–")
    c[1].metric("Manager decision (median)", f"{k['manager_minutes']:.0f} min" if k["manager_minutes"] is not None else "–")
    c[2].metric("Supplier reply (median)", f"{k['reply_hours']:.1f} h" if k.get("reply_hours") is not None else "–")
    c[3].metric("Send failures", k["send_failed"])
    a, b = st.columns(2)
    with a:
        st.subheader("Draft outcomes")
        st.bar_chart(k["outcomes"], horizontal=True)
        st.subheader("Emails sent")
        st.dataframe(k["sent_by_kind"].rename(index=KIND_LABEL).rename("sent"), width="stretch")
    with b:
        st.subheader("Supplier replies")
        if "reply_intents" in k:
            st.bar_chart(k["reply_intents"], horizontal=True)
        else:
            st.caption("No replies yet.")
        st.subheader("Field matching per run")
        if len(k["mapping"]):
            st.dataframe(k["mapping"], hide_index=True, width="stretch")
            st.caption("Automatic = rules, LLM or a remembered mapping; confirmed = a person picked the column.")
        else:
            st.caption("Recorded for runs from now on.")


# ---------------- home ----------------
def page_home():
    with st.container(key="home"):
        home()


def autonomy_text(st_: dict) -> str:
    parts = []
    if st_.get("auto_store_notices"):
        parts.append("store notices")
    if st_.get("auto_internal"):
        parts.append("notes to the line manager")
    lim = min(float(st_.get("auto_po_limit") or 0), float(st_["approval_threshold"]))
    if lim > 0:
        parts.append(f"purchase orders up to {money(lim)}")
    if not parts:
        return "I send nothing on my own: every email waits for a person."
    return ("I send " + ", ".join(parts[:-1]) + (" and " if len(parts) > 1 else "") + parts[-1]
            + " on my own. Everything else waits for a person.")


def home():
    from datetime import datetime
    from agent import brief
    h = datetime.now().hour
    greet = "Good morning" if h < 12 else "Good afternoon" if h < 18 else "Good evening"
    name = str(user["display_name"]).split(" (")[0].split()[0]
    st.markdown(f"<div class='greet'>{greet}, {name}</div>", unsafe_allow_html=True)
    if not len(_runs):
        ui.say("No run yet. Upload the stock workbook and I will check every item and store, plan orders and "
               "transfers, and draft the emails.")
        if role in workflow.CAN["run"]:
            st.button("Upload workbook", on_click=go, args=("Upload & match",), type="primary",
                      icon=":material/upload_file:")
        return
    rid = int(_runs.iloc[0].id)
    sm = brief.summary(rid)
    cards = brief.decide(role, rid)
    n = len(cards)
    ui.say(f"I checked <b>{sm['positions']}</b> item-store positions (stock as of {_runs.iloc[0].snapshot_date}). "
           f"<b>{sm['critical']}</b> will run out before a delivery can arrive. I planned <b>{sm['pos']}</b> purchase "
           f"orders ({money(sm['po_total'])}) and <b>{sm['transfers']}</b> transfers, and sent <b>{sm['auto']}</b> "
           f"messages myself. <b>{n}</b> {'thing needs' if n == 1 else 'things need'} you.")

    left, right = st.columns([3, 2], gap="medium")
    with left, st.container(key="card_decide"):
        ui.card_title("box-check", f"Needs your decision ({n})")
        if not n:
            st.caption("Nothing is waiting for you in this run.")
        for c in cards[:6]:
            ui.decision(c)
            b = st.columns([1.4, 0.8, 3])
            if c["kind"] == "supplier_answer":
                b[0].button("Write answer", key=f"wa{c['id']}", on_click=go, args=("Review drafts",), type="primary")
            elif c["status"] == "pending_manager":
                if b[0].button("Approve & send", key=f"ma{c['id']}", type="primary"):
                    try:
                        res = workflow.manager_approve(user, c["id"])
                        st.toast(f"{c['title']}: {STATUS_LABEL.get(res, res)}")
                        st.rerun()
                    except NotAllowed as e:
                        st.error(str(e))
                b[1].button("Open", key=f"mo{c['id']}", on_click=go, args=("Approvals",))
            else:
                if b[0].button("Approve → manager" if c["needs_manager"] else "Approve & send", key=f"oa{c['id']}",
                               type="primary"):
                    try:
                        res = workflow.operator_approve(user, c["id"])
                        st.toast(f"{c['title']}: {STATUS_LABEL.get(res, res)}")
                        st.rerun()
                    except NotAllowed as e:
                        st.error(str(e))
                b[1].button("Open", key=f"oo{c['id']}", on_click=go, args=("Review drafts",))
        if n > 6:
            st.caption(f"{n - 6} more on the Review drafts and Approvals pages.")
        older = _all[(_all.run_id != rid) & _all.status.isin(["draft", "returned", "pending_manager"])]
        if len(older):
            st.caption(f"{len(older)} older items from earlier runs are on the Review drafts and Approvals pages.")
    with right, st.container(key="card_did"):
        ui.card_title("truck", "What I did on my own")
        ui.did_list(brief.did(rid))
        st.caption(autonomy_text(store.settings()) + (" Change this in Users & settings." if role == "admin" else ""))

    left, right = st.columns([3, 2], gap="medium")
    with left, st.container(key="card_noticed"):
        ui.card_title("bell", "I noticed")
        ui.seen_list(brief.noticed(rid))
        st.button("See the full plan →", on_click=go, args=("Plan & alerts",), type="tertiary")
    with right, st.container(key="card_activity"):
        ui.card_title("chat", "Recent activity")
        au = store.audit(60)
        ui.feed(au[~au.action.isin(["signed in", "signed out"])].head(5).to_dict("records"))
        st.button("Full activity log →", on_click=go, args=("Activity",), type="tertiary")


# ---------------- activity ----------------
def page_activity():
    st.header("Activity")
    rid = latest_run_picker("act_run")
    m = store.messages(run_id=rid)
    v = m[["id", "kind", "ref", "to_addr", "status", "submitted_by", "approved_by", "sent_at", "check_note", "comment"]].copy()
    v["status"] = v.status.map(STATUS_LABEL)
    v["kind"] = v.kind.map(KIND_LABEL)
    st.subheader("Messages")
    st.dataframe(v, hide_index=True, width="stretch")
    st.subheader("Audit log")
    st.dataframe(store.audit(), hide_index=True, width="stretch")


# ---------------- admin ----------------
def page_admin():
    st.header("Users and settings")
    st.subheader("Users")
    st.dataframe(store.users(), hide_index=True, width="stretch")
    with st.form("user"):
        c = st.columns(5)
        un = c[0].text_input("Username")
        dn = c[1].text_input("Display name")
        rl = c[2].selectbox("Role", store.ROLES)
        em = c[3].text_input("Email")
        pw = c[4].text_input("New password", type="password")
        if st.form_submit_button("Add or update user") and un:
            store.upsert_user(un.strip(), dn or un, rl, em.strip(), pw or None)
            store.log(user, "updated user", detail=f"{un} as {rl}")
            st.rerun()
    with st.form("active"):
        c = st.columns([3, 1, 1])
        who = c[0].selectbox("Account", store.users().username.tolist())
        if c[1].form_submit_button("Deactivate") and who != user["username"]:
            store.set_active(who, False); store.log(user, "deactivated user", detail=who); st.rerun()
        if c[2].form_submit_button("Reactivate"):
            store.set_active(who, True); store.log(user, "reactivated user", detail=who); st.rerun()
    st.subheader("Saved field mappings")
    st.caption("Created when an operator runs the agent on a workbook; reused automatically for the same file layout.")
    pr = store.profiles()
    if pr.empty:
        st.caption("None yet.")
    else:
        st.dataframe(pr, hide_index=True, width="stretch")
        with st.form("del_profile"):
            pid = st.selectbox("Delete saved mapping", pr.id.tolist(),
                               format_func=lambda i: f"#{i} · {pr.set_index('id').loc[i, 'table_name']} · "
                                                     f"sheet '{pr.set_index('id').loc[i, 'sheet_name']}'")
            if st.form_submit_button("Delete"):
                store.delete_profile(int(pid)); store.log(user, "deleted saved mapping", detail=str(pid)); st.rerun()
    st.subheader("What the agent may send on its own")
    s = store.settings()
    with st.form("autonomy"):
        c = st.columns(3)
        a1 = c[0].checkbox("Store delivery notices and date changes", bool(s["auto_store_notices"]))
        a2 = c[1].checkbox("Run summary and supplier-issue notes to the line manager", bool(s["auto_internal"]))
        a3 = c[2].number_input("Purchase orders up to ($, 0 = never)", 0, 100000, int(s["auto_po_limit"]), 100,
                               help="Capped at the approval threshold: larger orders always go to the line manager.")
        st.caption("Transfers, the overstock plan and answers to suppliers always wait for a person.")
        if st.form_submit_button("Save autonomy rules"):
            for k, v in {"auto_store_notices": int(a1), "auto_internal": int(a2), "auto_po_limit": a3}.items():
                store.save_setting(k, v)
            store.log(user, "changed autonomy rules", detail=json.dumps({"store": a1, "internal": a2, "po_limit": a3}))
            st.success("Saved. New runs and replies follow these rules.")
    if st.button("Apply the rules to drafts waiting in the latest run"):
        r = store.runs()
        done = workflow.autopilot(run_id=int(r.iloc[0].id)) if len(r) else []
        st.success(f"The agent sent or approved {len(done)} drafts.")
    st.subheader("Planning and approval settings")
    s = store.settings()
    with st.form("settings"):
        c = st.columns(4)
        sl = c[0].number_input("Safety stock (days of stock)", 7, 182, int(s["safety_days"]))
        rd = c[1].number_input("Overstock above (days of stock)", 14, 728, int(s["overstock_days"]))
        hw = c[2].number_input("Holding cost (% of unit cost a year)", 1, 100, int(round(s["holding_rate"] * 100)))
        th = c[3].number_input("PO approval threshold ($)", 0, 100000, int(s["approval_threshold"]), 100)
        if st.form_submit_button("Save settings"):
            for k, v in {"safety_days": sl, "overstock_days": rd, "holding_rate": hw / 100, "approval_threshold": th}.items():
                store.save_setting(k, v)
            store.log(user, "changed settings", detail=json.dumps({"safety_days": sl, "overstock_days": rd,
                                                                   "holding_rate": hw / 100, "approval_threshold": th}))
            st.success("Saved. New runs use these settings.")


if page in [s_[0] for s_ in ui.STEPS]:
    ui.steps(page, PAGES[role], go)

{"Home": page_home, "Upload & match": page_upload, "Plan & alerts": page_plan, "Review drafts": page_review, "Approvals": page_approvals,
 "Supplier inbox": page_inbox, "Operations": page_ops, "Activity": page_activity, "Users & settings": page_admin}[page]()
