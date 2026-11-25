"""Look and feel: theme-aware colours, page layout, the workflow step bar and the activity feed."""
import html
from datetime import datetime

import streamlit as st

LIGHT = {"page": "#f4f0fa", "panel": "#e5dcee", "active": "#d9c9eb", "drawing": "#e9e1f2", "text": "#2f2342",
         "muted": "#60506f", "border": "#c7b9d4", "accent": "#70478f",
         "status": {"CRITICAL": "#c62f35", "REORDER": "#b7791f", "OK": "#a99bb8", "OVERSTOCK": "#70478f",
                    "NO DATA": "#d9c9eb"}}
DARK = {"page": "#17181c", "panel": "#25272d", "active": "#30323a", "drawing": "#202229", "text": "#f0f0f2",
        "muted": "#b9bbc5", "border": "#454750", "accent": "#c4a3ee",
        "status": {"CRITICAL": "#e5484d", "REORDER": "#e8a33d", "OK": "#8f929e", "OVERSTOCK": "#c4a3ee",
                   "NO DATA": "#454750"}}
STATUS_TEXT = {"CRITICAL": "Runs out before delivery", "REORDER": "Reorder", "OK": "Healthy",
               "OVERSTOCK": "Overstocked", "NO DATA": "No forecast"}

# the workflow, in order: (page, short name, what happens)
STEPS = [("Upload & match", "Match fields", "Read the workbook"),
         ("Plan & alerts", "Plan", "Stock-outs, orders, transfers"),
         ("Review drafts", "Review", "Operator checks every email"),
         ("Approvals", "Approve", "Line manager signs off"),
         ("Supplier inbox", "Replies", "Answers come back as drafts")]


def pal() -> dict:
    try:
        return DARK if st.context.theme.type == "dark" else LIGHT
    except Exception:
        return DARK


def css():
    p = pal()
    st.markdown(f"""<style>
h1, h2, h3 {{ letter-spacing: -0.01em; }}
[data-testid="stMetricValue"] {{ font-weight: 400; }}
.st-key-steps [data-testid="stHorizontalBlock"] {{ gap: 0; border-bottom: 1px solid {p['border']}; }}
.st-key-steps [data-testid="stButton"], .st-key-steps .stButton {{ width: 100%; }}
.st-key-steps button {{ width: 100%; min-height: 64px; border: none !important; border-radius: 0 !important;
  background: transparent; justify-content: flex-start; text-align: left; padding: 10px 14px;
  border-bottom: 2px solid transparent !important; box-shadow: none !important; }}
.st-key-steps button p {{ font-size: 0.95rem; }}
.st-key-steps button:hover:not(:disabled) {{ background: {p['panel']}; }}
.st-key-steps [class*="st-key-step_on"] button {{ background: {p['active']};
  border-bottom: 2px solid {p['accent']} !important; }}
.st-key-steps button:disabled {{ opacity: 0.45; }}
.step-note {{ color: {p['muted']}; font-size: 0.8rem; margin: -6px 0 0 14px; }}
[data-testid="stMainBlockContainer"] {{ padding: 2.2rem 3rem 3rem 3rem; max-width: none; }}
.st-key-home [data-testid="stHorizontalBlock"], .st-key-landing [data-testid="stHorizontalBlock"] {{ flex-wrap: wrap; row-gap: 1rem; }}
.st-key-home [data-testid="stColumn"], .st-key-landing [data-testid="stColumn"] {{ min-width: 220px; }}
.st-key-home [data-testid="stColumn"]:has(.st-key-wide) {{ min-width: 420px; }}
.st-key-home [data-testid="stColumn"]:has(.st-key-hello) {{ min-width: 380px; }}
@media (max-width: 900px) {{ [data-testid="stMainBlockContainer"] {{ padding: 1.5rem 1rem 2rem 1rem; }} }}
.hero {{ font-size: clamp(34px, 3.6vw, 54px); line-height: 1.06; font-weight: 400; letter-spacing: -0.02em;
  margin: 4vh 0 14px 0; }}
.hero-sub {{ color: {p['muted']}; font-size: 1.1rem; max-width: 40rem; margin-bottom: 22px; }}
.proof {{ display: flex; gap: 12px; flex-wrap: wrap; margin-bottom: 8px; }}
.proof div {{ border: 1px solid {p['border']}; padding: 10px 14px; min-width: 150px; flex: 1; }}
.proof b {{ display: block; font-size: 1.5rem; font-weight: 400; }}
.proof span {{ color: {p['muted']}; font-size: 0.85rem; }}
.stepcard {{ border-top: 2px solid {p['accent']}; background: {p['panel']}; padding: 14px 16px; min-height: 150px; }}
.stepcard .n {{ color: {p['accent']}; font-size: 0.8rem; letter-spacing: 0.08em; }}
.stepcard .t {{ font-size: 1.05rem; margin: 2px 0 4px 0; }}
.stepcard .d {{ color: {p['muted']}; font-size: 0.85rem; line-height: 1.4; }}
.feed {{ display: flex; gap: 10px; padding: 9px 0; border-bottom: 1px solid {p['border']}; }}
.feed:last-child {{ border-bottom: none; }}
.feed .dot {{ width: 8px; height: 8px; margin-top: 7px; flex: none; background: {p['accent']}; border-radius: 50%; }}
.feed .m {{ color: {p['muted']}; font-size: 0.8rem; }}
</style>""", unsafe_allow_html=True)


def steps(current: str, allowed: list[str], go):
    """Clickable step bar; steps another role owns are shown but disabled."""
    with st.container(key="steps"):
        cols = st.columns(len(STEPS))
        for i, (col, (page, name, note)) in enumerate(zip(cols, STEPS)):
            on = page == current
            with col:
                st.button(f"**{i + 1:02d}**  {name}", key=f"step_on_{i}" if on else f"step_{i}",
                          disabled=page not in allowed, on_click=go, args=(page,),
                          help=None if page in allowed else "Done by another role")
                st.markdown(f"<div class='step-note'>{note}</div>", unsafe_allow_html=True)


STEP_TEXT = {"Upload & match": "Upload the stock workbook. Columns are matched to the data contract; unsure ones wait for "
                                 "one click, and a confirmed layout is remembered.",
             "Plan & alerts": "Code projects stock day by day, flags stock-outs and overstock, and sizes orders and "
                              "store-to-store transfers.",
             "Review drafts": "The LLM words the emails; code writes every number. The operator approves, edits the "
                              "wording or rejects.",
             "Approvals": "Orders over the threshold, transfers and the overstock plan need the line manager.",
             "Supplier inbox": "Replies are read and turned into status updates and follow-up drafts, never actions."}


def step_cards():
    cols = st.columns(len(STEPS))
    for i, (col, (page, name, _)) in enumerate(zip(cols, STEPS)):
        col.markdown(f"<div class='stepcard'><div class='n'>{i + 1:02d}</div><div class='t'>{name}</div>"
                     f"<div class='d'>{STEP_TEXT[page]}</div></div>", unsafe_allow_html=True)


def ago(ts: str) -> str:
    try:
        s = (datetime.now() - datetime.strptime(str(ts)[:19], "%Y-%m-%d %H:%M:%S")).total_seconds()
    except ValueError:
        return str(ts)
    if s < 60:
        return "just now"
    if s < 3600:
        return f"{int(s // 60)} min ago"
    if s < 86400:
        return f"{int(s // 3600)} h ago"
    return f"{int(s // 86400)} d ago"


def feed(rows):
    """rows: dicts with username, action, detail, at."""
    out = []
    for r in rows:
        det = html.escape(str(r.get("detail") or ""))[:90]
        out.append(f"<div class='feed'><div class='dot'></div><div><b>{html.escape(str(r['username']))}</b> "
                   f"{html.escape(str(r['action']))}<div class='m'>{det + ' · ' if det else ''}{ago(r['at'])}</div></div></div>")
    st.markdown("".join(out) or "<div class='feed'>No activity yet.</div>", unsafe_allow_html=True)
