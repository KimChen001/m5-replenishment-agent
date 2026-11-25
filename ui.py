"""Look and feel. All colours live here and in .streamlit/config.toml, so the UI can be re-skinned in one place.

Icons: 'Shipping and delivery Company Icons' (Figma Community), recoloured; see assets/icons.
"""
import html
from datetime import datetime
from functools import lru_cache
from pathlib import Path

import streamlit as st

# bright green theme (keep in step with .streamlit/config.toml)
P = {"page": "#f7fbf8", "panel": "#edf6f0", "active": "#d8efe0", "text": "#12291c", "muted": "#557062",
     "border": "#cfe3d6", "accent": "#1e8a52", "icon_dark": "#1e8a52", "icon_light": "#a6e3be"}
ICONS = Path(__file__).resolve().parent / "assets" / "icons"

# the workflow, in order: (page, short name, what happens, icon)
STEPS = [("Upload & match", "Match fields", "Read the workbook", "search"),
         ("Plan & alerts", "Plan", "Stock-outs, orders, transfers", "clock-and-home"),
         ("Review drafts", "Review", "Operator checks every email", "mail"),
         ("Approvals", "Approve", "Line manager signs off", "box-check"),
         ("Supplier inbox", "Replies", "Answers come back as drafts", "chat")]


def pal() -> dict:
    return P


@lru_cache(maxsize=None)
def icon(name: str, size: int = 28) -> str:
    """Inline SVG in the theme's two tones."""
    try:
        svg = (ICONS / f"{name}.svg").read_text(encoding="utf-8")
    except OSError:
        return ""
    svg = svg.replace("{DARK}", P["icon_dark"]).replace("{LIGHT}", P["icon_light"])
    return svg.replace("<svg ", f'<svg width="{size}" height="{size}" style="flex:none" ', 1)


def css():
    p = P
    st.markdown(f"""<style>
h1, h2, h3 {{ letter-spacing: -0.01em; }}
[data-testid="stMetricValue"] {{ font-weight: 500; }}
.st-key-steps [data-testid="stHorizontalBlock"] {{ gap: 0; border-bottom: 1px solid {p['border']}; }}
.st-key-steps [data-testid="stButton"], .st-key-steps .stButton {{ width: 100%; }}
.st-key-steps button {{ width: 100%; min-height: 60px; border: none !important; border-radius: 0 !important;
  background: transparent; justify-content: flex-start; text-align: left; padding: 10px 14px;
  border-bottom: 3px solid transparent !important; box-shadow: none !important; }}
.st-key-steps button p {{ font-size: 0.95rem; }}
.st-key-steps button:hover:not(:disabled) {{ background: {p['panel']}; }}
.st-key-steps [class*="st-key-step_on"] button {{ background: {p['active']};
  border-bottom: 3px solid {p['accent']} !important; }}
.st-key-steps button:disabled {{ opacity: 0.45; }}
.step-note {{ color: {p['muted']}; font-size: 0.8rem; margin: -6px 0 0 14px; }}
[data-testid="stMainBlockContainer"] {{ padding: 2.2rem 3rem 3rem 3rem; max-width: none; }}
.st-key-home [data-testid="stHorizontalBlock"], .st-key-landing [data-testid="stHorizontalBlock"] {{ flex-wrap: wrap; row-gap: 1rem; }}
.st-key-home [data-testid="stColumn"], .st-key-landing [data-testid="stColumn"] {{ min-width: 220px; }}
.st-key-home [data-testid="stColumn"]:has(.st-key-wide) {{ min-width: 420px; }}
.st-key-home [data-testid="stColumn"]:has(.st-key-hello) {{ min-width: 380px; }}
.st-key-home .st-key-acts [data-testid="stColumn"] {{ min-width: 140px; }}
@media (max-width: 900px) {{ [data-testid="stMainBlockContainer"] {{ padding: 1.5rem 1rem 2rem 1rem; }} }}
.hero {{ font-size: clamp(34px, 3.6vw, 54px); line-height: 1.06; font-weight: 500; letter-spacing: -0.02em;
  margin: 3vh 0 14px 0; }}
.hero em {{ font-style: normal; color: {p['accent']}; }}
.hero-sub {{ color: {p['muted']}; font-size: 1.1rem; max-width: 40rem; margin-bottom: 22px; }}
.hero-icons {{ display: flex; gap: 10px; margin-top: 4vh; }}
.hero-icons span {{ background: {p['panel']}; border-radius: 12px; padding: 8px; display: flex; }}
.proof {{ display: flex; gap: 12px; flex-wrap: wrap; margin-bottom: 8px; }}
.proof div {{ border: 1px solid {p['border']}; border-radius: 10px; background: #fff; padding: 10px 14px; min-width: 150px; flex: 1; }}
.proof b {{ display: block; font-size: 1.5rem; font-weight: 600; color: {p['accent']}; }}
.proof span {{ color: {p['muted']}; font-size: 0.85rem; }}
.stepcard {{ background: #fff; border: 1px solid {p['border']}; border-radius: 12px; padding: 16px; min-height: 190px; }}
.stepcard .h {{ display: flex; align-items: center; gap: 10px; margin-bottom: 6px; }}
.stepcard .n {{ color: {p['accent']}; font-size: 0.8rem; font-weight: 600; letter-spacing: 0.08em; }}
.stepcard .t {{ font-size: 1.05rem; font-weight: 600; }}
.stepcard .d {{ color: {p['muted']}; font-size: 0.85rem; line-height: 1.45; }}
.kpi {{ display: flex; gap: 14px; align-items: center; background: #fff; border: 1px solid {p['border']};
  border-radius: 12px; padding: 14px 16px; }}
.kpi .v {{ font-size: 1.7rem; font-weight: 600; line-height: 1.1; }}
.kpi .l {{ color: {p['muted']}; font-size: 0.85rem; }}
.kpi .ic {{ background: {p['panel']}; border-radius: 10px; padding: 8px; display: flex; }}
.panel-h {{ display: flex; align-items: center; gap: 8px; font-weight: 600; margin-bottom: 4px; }}
.feed {{ display: flex; gap: 10px; padding: 9px 0; border-bottom: 1px solid {p['border']}; }}
.feed:last-child {{ border-bottom: none; }}
.feed .dot {{ width: 8px; height: 8px; margin-top: 7px; flex: none; background: {p['accent']}; border-radius: 50%; }}
.feed .m {{ color: {p['muted']}; font-size: 0.8rem; }}
</style>""", unsafe_allow_html=True)


def steps(current: str, allowed: list[str], go):
    """Clickable step bar; steps another role owns are shown but disabled."""
    with st.container(key="steps"):
        cols = st.columns(len(STEPS))
        for i, (col, (page, name, note, _)) in enumerate(zip(cols, STEPS)):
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
    for i, (col, (page, name, _, ic)) in enumerate(zip(cols, STEPS)):
        col.markdown(f"<div class='stepcard'><div class='h'>{icon(ic, 34)}<div><div class='n'>{i + 1:02d}</div>"
                     f"<div class='t'>{name}</div></div></div><div class='d'>{STEP_TEXT[page]}</div></div>",
                     unsafe_allow_html=True)


def hero_icons(names=("truck", "package-up", "clock-and-home", "mail", "box-check")):
    st.markdown("<div class='hero-icons'>" + "".join(f"<span>{icon(n, 30)}</span>" for n in names) + "</div>",
                unsafe_allow_html=True)


def kpi(col, ic: str, label: str, value, help_text: str | None = None):
    title = f" title='{html.escape(help_text)}'" if help_text else ""
    col.markdown(f"<div class='kpi'{title}><div class='ic'>{icon(ic, 30)}</div><div><div class='v'>{value}</div>"
                 f"<div class='l'>{html.escape(label)}</div></div></div>", unsafe_allow_html=True)


def panel_header(ic: str, text: str):
    st.markdown(f"<div class='panel-h'>{icon(ic, 22)}<span>{html.escape(text)}</span></div>", unsafe_allow_html=True)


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
