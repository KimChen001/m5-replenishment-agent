"""Look and feel. All colours live here and in .streamlit/config.toml, so the UI can be re-skinned in one place.

Icons: 'Shipping and delivery Company Icons' (Figma Community), recoloured; see assets/icons.
"""
import html
from datetime import datetime
from functools import lru_cache
from pathlib import Path

import streamlit as st

# bright green theme (keep in step with .streamlit/config.toml)
P = {"page": "#f4f8f5", "panel": "#edf6f0", "active": "#d8efe0", "text": "#12291c", "muted": "#557062",
     "border": "#dbe9df", "accent": "#1e8a52", "icon_dark": "#1e8a52", "icon_light": "#a6e3be"}
SB = {"bg": "#14532d", "text": "#e6f4eb", "muted": "#9cc9ad", "hover": "#1c6a3c"}          # sidebar
STATUS = [("CRITICAL", "Runs out before delivery", "#e0644f"), ("REORDER", "Reorder now", "#e3a23a"),
          ("OK", "Healthy", "#1e8a52"), ("OVERSTOCK", "Overstocked", "#5b8bd9"), ("NO DATA", "No forecast", "#9aa8a0")]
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
def icon(name: str, size: int = 28, dark: str | None = None, light: str | None = None) -> str:
    """Inline SVG in two tones (the theme's by default)."""
    try:
        svg = (ICONS / f"{name}.svg").read_text(encoding="utf-8")
    except OSError:
        return ""
    svg = svg.replace("{DARK}", dark or P["icon_dark"]).replace("{LIGHT}", light or P["icon_light"])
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
[data-testid="stToolbar"] {{ display: none; }}
[data-testid="stHeader"] {{ background: transparent; height: 2.2rem; }}

/* ---------- sidebar: brand, icon nav with the selected item reaching into the page, sign-out at the bottom ---------- */
[data-testid="stSidebar"] {{ background: {SB['bg']}; border-right: none; }}
[data-testid="stSidebar"] p, [data-testid="stSidebar"] span, [data-testid="stSidebar"] small,
[data-testid="stSidebar"] [data-testid="stCaptionContainer"] {{ color: {SB['text']}; }}
[data-testid="stSidebarUserContent"] {{ padding: 0 0 1rem 1.1rem; }}
[data-testid="stSidebarUserContent"] > div > [data-testid="stVerticalBlock"] {{ min-height: calc(100vh - 4.5rem); }}
.brand {{ display: flex; align-items: center; gap: 10px; margin: 0 1.1rem 26px 4px; }}
.brand b {{ display: block; font-size: 1.3rem; color: #fff; letter-spacing: -0.01em; }}
.brand span {{ font-size: 0.78rem; color: {SB['muted']} !important; }}
[data-testid="stSidebar"] [data-testid="stRadio"], [data-testid="stSidebar"] [role="radiogroup"],
[data-testid="stSidebar"] [role="radiogroup"] > div {{ width: 100%; }}
[data-testid="stSidebar"] [role="radiogroup"] {{ gap: 4px; }}
[data-testid="stSidebar"] [data-testid="stRadioOption"] {{ width: 100%; padding: 11px 16px; margin: 0;
  border-radius: 14px 0 0 14px; position: relative; cursor: pointer; }}
[data-testid="stSidebar"] [data-testid="stRadioOption"] > div > div:first-child:not([data-testid]) {{ display: none; }}
[data-testid="stSidebar"] [data-testid="stRadioOption"]:hover {{ background: {SB['hover']}; }}
[data-testid="stSidebar"] [data-testid="stRadioOption"] p {{ font-size: 0.97rem; }}
[data-testid="stSidebar"] [data-testid="stRadioOption"][data-selected="true"] {{ background: {p['page']}; }}
[data-testid="stSidebar"] [data-testid="stRadioOption"][data-selected="true"] p,
[data-testid="stSidebar"] [data-testid="stRadioOption"][data-selected="true"] span {{ color: {p['accent']} !important; font-weight: 600; }}
[data-testid="stSidebar"] [data-testid="stRadioOption"][data-selected="true"]::before,
[data-testid="stSidebar"] [data-testid="stRadioOption"][data-selected="true"]::after {{ content: ""; position: absolute;
  right: 0; width: 16px; height: 16px; pointer-events: none; }}
[data-testid="stSidebar"] [data-testid="stRadioOption"][data-selected="true"]::before {{ top: -16px;
  background: radial-gradient(circle at 0 0, transparent 15.5px, {p['page']} 16px); }}
[data-testid="stSidebar"] [data-testid="stRadioOption"][data-selected="true"]::after {{ bottom: -16px;
  background: radial-gradient(circle at 0 100%, transparent 15.5px, {p['page']} 16px); }}
[data-testid="stLayoutWrapper"]:has(> .st-key-sidebottom), .st-key-sidebottom {{ margin-top: auto; }}
.st-key-sidebottom {{ padding-right: 1.1rem; }}
.st-key-sidebottom button {{ background: #fff !important; border: none !important; }}
.st-key-sidebottom button p, .st-key-sidebottom button span {{ color: {p['text']} !important; font-weight: 600; }}
.copy {{ font-size: 0.75rem; color: {SB['muted']}; margin-top: 6px; }}

/* ---------- top bar ---------- */
.ws b {{ font-size: 1.15rem; }}
.ws span {{ display: block; color: {p['muted']}; font-size: 0.82rem; }}
.userchip {{ display: flex; align-items: center; justify-content: flex-end; gap: 14px; }}
.userchip .bell {{ position: relative; display: flex; }}
.userchip .bell i {{ position: absolute; top: -6px; right: -8px; background: #e0644f; color: #fff; font-style: normal;
  font-size: 0.68rem; font-weight: 700; border-radius: 9px; padding: 1px 5px; }}
.userchip .avatar {{ width: 38px; height: 38px; border-radius: 50%; background: {p['accent']}; color: #fff;
  display: flex; align-items: center; justify-content: center; font-weight: 700; }}
.userchip b {{ display: block; line-height: 1.1; }}
.userchip small {{ color: {p['muted']}; }}

/* ---------- cards ---------- */
[class*="st-key-card_"] {{ background: #fff; border: 1px solid {p['border']}; border-radius: 18px; padding: 18px 20px;
  box-shadow: 0 1px 2px rgba(18, 41, 28, .04), 0 6px 20px rgba(18, 41, 28, .05); }}
.ct {{ display: flex; align-items: center; gap: 9px; font-weight: 700; font-size: 1.08rem; margin-bottom: 6px; }}
.greet {{ font-size: 1.9rem; font-weight: 700; letter-spacing: -0.01em; line-height: 1.15; }}
.greet-sub {{ color: {p['muted']}; margin: 2px 0 6px 0; }}
.tiles {{ display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 14px; }}
.tile {{ border-radius: 14px; padding: 14px 16px; }}
.tile .k {{ font-size: 0.9rem; }}
.tile .v {{ font-size: 1.9rem; font-weight: 700; line-height: 1.2; margin: 4px 0 2px 0; }}
.tile .s {{ font-size: 0.8rem; opacity: 0.8; }}
.tile.g {{ background: {p['accent']}; color: #fff; }}
.tile.l {{ background: #eef2ef; }}
.tile.m {{ background: #d6f2e2; }}
.bigq {{ font-size: 2.6rem; font-weight: 700; color: {p['accent']}; line-height: 1; }}
.bars .row {{ display: grid; grid-template-columns: 14px 1fr 64px; gap: 12px; align-items: center; padding: 7px 0; }}
.bars .sw {{ width: 14px; height: 14px; border-radius: 4px; }}
.bars .track {{ height: 8px; background: #eef2ef; border-radius: 8px; overflow: hidden; margin-top: 4px; }}
.bars .fill {{ height: 100%; border-radius: 8px; }}
.bars .lab {{ font-size: 0.88rem; }}
.bars .pc {{ text-align: right; font-size: 1.25rem; color: {p['muted']}; }}
.dl {{ display: flex; align-items: center; gap: 12px; padding: 9px 0; border-bottom: 1px solid {p['border']}; }}
.dl:last-child {{ border-bottom: none; }}
.dl .date {{ width: 46px; text-align: center; background: {p['panel']}; border-radius: 10px; padding: 4px 0; flex: none; }}
.dl .date b {{ display: block; font-size: 1.15rem; line-height: 1.1; color: {p['accent']}; }}
.dl .date span {{ font-size: 0.7rem; color: {p['muted']}; text-transform: uppercase; }}
.dl .who {{ flex: 1; }}
.dl .who small {{ display: block; color: {p['muted']}; }}
.pill {{ font-size: 0.75rem; padding: 3px 9px; border-radius: 999px; white-space: nowrap; }}
.pill.sent {{ background: #d6f2e2; color: #145c37; }}
.pill.wait {{ background: #fdf0d5; color: #7a5410; }}
.pill.draft {{ background: #eef2ef; color: {p['muted']}; }}
.pill.bad {{ background: #fbe1dc; color: #8a2c1c; }}
.agent-say {{ display: flex; gap: 14px; align-items: flex-start; background: #fff; border: 1px solid {p['border']};
  border-radius: 16px; padding: 14px 18px; font-size: 1.05rem; line-height: 1.55; margin: 8px 0 16px 0; }}
.agent-say b {{ color: {p['accent']}; }}
.dec {{ display: flex; gap: 12px; padding: 12px 0 6px 0; border-top: 1px solid {p['border']}; }}
.dec .ic {{ background: {p['panel']}; border-radius: 10px; padding: 7px; height: fit-content; display: flex; }}
.dec .t {{ font-weight: 600; display: flex; justify-content: space-between; gap: 10px; }}
.dec .t .val {{ color: {p['accent']}; font-weight: 700; white-space: nowrap; }}
.dec .w {{ color: {p['muted']}; font-size: 0.88rem; line-height: 1.45; margin-top: 2px; }}
.dec .tag {{ display: inline-block; margin-top: 5px; font-size: 0.72rem; padding: 2px 8px; border-radius: 999px;
  background: #fdf0d5; color: #7a5410; }}
.did, .seen {{ display: flex; gap: 10px; padding: 9px 0; border-bottom: 1px solid {p['border']}; }}
.did:last-child, .seen:last-child {{ border-bottom: none; }}
.did .x, .seen .x {{ font-size: 0.82rem; color: {p['muted']}; margin-top: 2px; }}
.seen .x {{ color: {p['accent']}; }}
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


def brand():
    st.markdown(f"<div class='brand'>{icon('truck', 38, '#ffffff', '#8fd9ad')}<div><b>Replenish</b>"
                "<span>Replenishment agent</span></div></div>", unsafe_allow_html=True)


def user_chip(name: str, role_label: str, waiting: int):
    initials = "".join(w[0] for w in name.split()[:2]).upper() or "?"
    badge = f"<i>{waiting}</i>" if waiting else ""
    st.markdown(f"<div class='userchip'><span class='bell' title='{waiting} waiting for you'>{icon('bell', 26)}{badge}"
                f"</span><span class='avatar'>{html.escape(initials)}</span><div><b>{html.escape(name)}</b>"
                f"<small>{html.escape(role_label)}</small></div></div>", unsafe_allow_html=True)


def card_title(ic: str, text: str):
    st.markdown(f"<div class='ct'>{icon(ic, 26)}<span>{html.escape(text)}</span></div>", unsafe_allow_html=True)


def tiles(items):
    """items: (style g|l|m, label, value, note)"""
    st.markdown("<div class='tiles'>" + "".join(
        f"<div class='tile {s}'><div class='k'>{html.escape(k)}</div><div class='v'>{v}</div>"
        f"<div class='s'>{html.escape(n)}</div></div>" for s, k, v, n in items) + "</div>", unsafe_allow_html=True)


def status_bars(counts: dict):
    total = sum(counts.values()) or 1
    rows = []
    for key, label, colour in STATUS:
        n = counts.get(key, 0)
        if not n and key == "NO DATA":
            continue
        pc = n / total
        rows.append(f"<div class='row'><span class='sw' style='background:{colour}'></span><div><div class='lab'>{label}"
                    f" · {n}</div><div class='track'><div class='fill' style='width:{pc:.0%};background:{colour}'>"
                    f"</div></div></div><div class='pc'>{pc:.0%}</div></div>")
    st.markdown("<div class='bars'>" + "".join(rows) + "</div>", unsafe_allow_html=True)


def deliveries(rows):
    """rows: dicts with date (YYYY-MM-DD), supplier, note, status, pill"""
    out = []
    for r in rows:
        try:
            d = datetime.strptime(str(r["date"])[:10], "%Y-%m-%d")
            day, mon = d.day, d.strftime("%b")
        except ValueError:
            day, mon = "–", ""
        out.append(f"<div class='dl'><div class='date'><b>{day}</b><span>{mon}</span></div><div class='who'>"
                   f"{html.escape(str(r['supplier']))}<small>{html.escape(str(r['note']))}</small></div>"
                   f"<span class='pill {r['pill']}'>{html.escape(str(r['status']))}</span></div>")
    st.markdown("".join(out) or "<div class='dl'>No purchase orders yet.</div>", unsafe_allow_html=True)


def say(text_html: str):
    st.markdown(f"<div class='agent-say'>{icon('truck', 34)}<div>{text_html}</div></div>", unsafe_allow_html=True)


def decision(c: dict):
    tag = "<span class='tag'>needs line-manager approval</span>" if c["needs_manager"] and c["status"] != "pending_manager" else ""
    st.markdown(f"<div class='dec'><div class='ic'>{icon(c['icon'], 24)}</div><div style='flex:1'><div class='t'>"
                f"<span>{html.escape(c['title'])}</span><span class='val'>{html.escape(c['value'])}</span></div>"
                f"<div class='w'>{html.escape(c['why'])}</div>{tag}</div></div>", unsafe_allow_html=True)


def did_list(items):
    st.markdown("".join(f"<div class='did'>{icon(i['icon'], 22)}<div>{html.escape(i.get('text') or (i['what'] + ' → ' + str(i['to']) + (' · ' + i['amount'] if i.get('amount') else '')))}"
                        f"<div class='x'>✓ {html.escape(str(i.get('why') or i.get('rule') or ''))}</div></div></div>" for i in items)
                or "<div class='did'>Nothing sent automatically in this run.</div>", unsafe_allow_html=True)


def seen_list(items):
    st.markdown("".join(f"<div class='seen'>{icon(i['icon'], 22)}<div>{html.escape(i['text'])}"
                        + (f"<div class='x'>→ {html.escape(i['done'])}</div>" if i.get("done") else "") + "</div></div>"
                        for i in items) or "<div class='seen'>Nothing unusual.</div>", unsafe_allow_html=True)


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
