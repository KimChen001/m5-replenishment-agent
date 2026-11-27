"""Turn a replenishment plan into email drafts, one per recipient and purpose.

Code writes every table and every number. The LLM writes only the subject, the opening
and the closing, from the same facts; any number in its text that is not in the facts
sends the draft back to the plain template, and the reason is kept for the reviewer.
"""
import html as html_lib
import io
import json
import re
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import pandas as pd

from . import llm

NUM = re.compile(r"\d{4}-\d{2}-\d{2}|\d[\d,]*(?:\.\d+)?")     # a date is one token, never 2016 + 3 + 31
KIND_LABEL = {"supplier_po": "Purchase order to supplier", "store_arrival": "Delivery notice to store",
              "transfer": "Store-to-store transfer", "overstock_plan": "Overstock plan to merchandising",
              "escalation": "Escalation summary to manager", "store_update": "Delivery change to store",
              "supplier_issue": "Supplier issue to manager", "supplier_answer": "Answer to supplier",
              "doc_request": "Request for a confirmation document"}


def find_contact(contacts: pd.DataFrame, role: str, store_id=None) -> tuple[str, str]:
    con = contacts.fillna("")
    c = con[(con.role == role) & ((con.store_id == store_id) if store_id else True)]
    if c.empty and store_id:
        c = con[(con.role == role) & (con.store_id == "")]
    return (c.iloc[0].email, c.iloc[0]["name"]) if not c.empty else ("", f"({role} not in contacts)")


def money(x) -> str:
    return f"${x:,.2f}"


def numbers(text: str) -> set[str]:
    return {n if "-" in n else (n.replace(",", "").rstrip(".").lstrip("0") or "0") for n in NUM.findall(text or "")}


def allowed_numbers(facts) -> set[str]:
    out = set()
    def walk(v):
        if isinstance(v, dict):
            for x in v.values():
                walk(x)
        elif isinstance(v, (list, tuple)):
            for x in v:
                walk(x)
        else:
            out.update(numbers(str(v)))
            if isinstance(v, float):
                out.update(numbers(f"{v:,.2f}") | numbers(f"{v:,.0f}") | numbers(f"{v:.1f}"))
    walk(facts)
    return out


def table(df: pd.DataFrame) -> tuple[str, str]:
    th = "".join(f"<th style='text-align:left;padding:4px 10px;border-bottom:1px solid #999'>{html_lib.escape(str(c))}</th>"
                 for c in df.columns)
    rows = "".join("<tr>" + "".join(f"<td style='padding:3px 10px;white-space:nowrap'>{html_lib.escape(str(v))}</td>" for v in r)
                   + "</tr>"
                   for r in df.astype(str).itertuples(index=False))
    html = f"<table style='border-collapse:collapse;font-family:Arial;font-size:13px'><tr>{th}</tr>{rows}</table>"
    return html, df.to_string(index=False)


def xlsx(df: pd.DataFrame) -> bytes:
    buf = io.BytesIO()
    safe = df.apply(lambda c: c.map(lambda v: "'" + v if isinstance(v, str) and v[:1] in "=+-@" else v))
    safe.to_excel(buf, index=False)          # a cell starting with = + - @ stays text, never a live formula
    return buf.getvalue()


# ---------- drafts ----------
def build(plan: dict, contacts: pd.DataFrame, suppliers: pd.DataFrame, params: dict) -> list[dict]:
    pos, lines, tr = plan["purchase_orders"], plan["order_lines"], plan["transfers"]
    over, positions = plan["overstock"], plan["positions"]
    snap = str(plan["snapshot"].snapshot_date.iloc[0])
    con = contacts.fillna("")
    def contact(role, store=None):
        c = con[(con.role == role) & ((con.store_id == store) if store else True)]
        if c.empty and store:
            c = con[(con.role == role) & (con.store_id == "")]
        return (c.iloc[0].email, c.iloc[0]["name"]) if not c.empty else ("", f"({role} not in contacts)")
    sup = suppliers.set_index("supplier_id")
    drafts = []

    for _, po in pos.iterrows():
        g = lines[lines.supplier_id == po.supplier_id].sort_values(["store_id", "item_id"])
        due = (pd.Timestamp(snap) + pd.to_timedelta(np.ceil(g.lead_time_days.astype(float)), unit="D")).dt.date.astype(str)
        t = pd.DataFrame({"Ship to": g.store_id, "Item": g.item_id, "Units": g.order_units.astype(int),
                          "Cases": (g.order_units // g.case_pack).astype(int), "Deliver by": due.values,
                          "Unit cost": g.unit_cost.map(money), "Line value": g.order_value.map(money)})
        totals = pd.DataFrame({"": ["Merchandise", "Order fee", "Freight", "Total"],
                               "Amount": [money(po.merchandise), money(po.order_fee), money(po.freight), money(po.total)]})
        h1, t1 = table(t); h2, t2 = table(totals)
        contact_name = sup.loc[po.supplier_id].get("contact_name") if po.supplier_id in sup.index else ""
        contact_name = contact_name.strip() if isinstance(contact_name, str) else ""
        facts = {"po_id": po.po_id, "supplier": po.supplier_name, "contact": contact_name or po.supplier_name,
                 "lines": int(po.lines), "units": int(po.units), "stores": sorted(g.store_id.unique().tolist()),
                 "total": float(po.total), "merchandise": float(po.merchandise),
                 "delivery_by": str(po.delivery_date), "order_date": snap,
                 "line_sig": sorted([str(a), str(b), int(c), str(d)] for a, b, c, d in
                                    zip(g.store_id, g.item_id, g.order_units, due))}
        drafts.append(dict(
            kind="supplier_po", ref=po.po_id, recipient_role="supplier", to_addr=po.supplier_email,
            to_name=facts["contact"], facts=facts, table_html=h1 + "<br>" + h2, table_text=t1 + "\n\n" + t2,
            attachment_name=f"{po.po_id}.xlsx", attachment=xlsx(t.assign(**{"Unit cost": g.unit_cost.values,
                                                                              "Line value": g.order_value.values})),
            needs_manager=bool(po.needs_manager_approval),
            subject=f"Purchase order {po.po_id}: {int(po.units)} units, delivery by {po.delivery_date}",
            opening=(f"Dear {facts['contact']},\n\nPlease find below purchase order {po.po_id} for {int(po.units)} "
                     f"units. Please deliver each line by the date shown, "
                     f"{po.delivery_date} at the latest."),
            closing="Please confirm the quantities and the delivery date by replying to this email.\n\nKind regards,\nReplenishment team"))
        for store, gs in g.assign(due=due.values).groupby("store_id"):
            addr, name = contact("store_team", store)
            arrive = str(gs.due.max())
            ts = pd.DataFrame({"Item": gs.item_id, "Units": gs.order_units.astype(int),
                               "Cases": (gs.order_units // gs.case_pack).astype(int)})
            h, tt = table(ts)
            f2 = {"store": store, "supplier": po.supplier_name, "po_id": po.po_id, "arrival": arrive,
                  "lines": len(gs), "units": int(gs.order_units.sum()),
                  "line_sig": sorted([str(a), int(b)] for a, b in zip(gs.item_id, gs.order_units))}
            drafts.append(dict(
                kind="store_arrival", ref=f"{po.po_id}/{store}", recipient_role="store_team", to_addr=addr,
                to_name=name, facts=f2, table_html=h, table_text=tt, needs_manager=False, depends_on=po.po_id,
                subject=f"{store}: delivery from {po.supplier_name} expected by {arrive} ({f2['units']} units)",
                opening=(f"Hi {name},\n\n{po.supplier_name} is expected to deliver {f2['units']} units by {arrive} "
                         f"under {po.po_id}. Please plan receiving and shelf space."),
                closing="Thanks,\nReplenishment team"))

    if not tr.empty:
        for frm, g in tr.groupby("from_store"):
            addr, name = contact("store_team", frm)
            t = pd.DataFrame({"Item": g.item_id, "Send to": g.to_store, "Units": g.units.astype(int),
                              "Value": g.value.map(money)})
            cost = float(g.transport_cost.sum()) if "transport_cost" in g else 0.0
            buy = float(g.buy_cost.sum()) if "buy_cost" in g else 0.0
            h, tt = table(t)
            f3 = {"from_store": frm, "to_stores": sorted(g.to_store.unique().tolist()), "units": int(g.units.sum()),
                  "value": float(g.value.sum()), "lines": len(g), "transport_cost": round(cost, 2),
                  "buy_cost": round(buy, 2),
                  "cc": sorted({contact("store_team", x)[0] for x in g.to_store} - {"", addr}),
                  "line_sig": sorted([str(a), str(b), int(c)] for a, b, c in zip(g.item_id, g.to_store, g.units))}
            drafts.append(dict(
                kind="transfer", ref=f"TR-{snap.replace('-', '')}-{frm}", recipient_role="store_team", to_addr=addr,
                to_name=name, facts=f3, table_html=h, table_text=tt, needs_manager=True,
                subject=f"{frm}: please transfer {f3['units']} units to {', '.join(f3['to_stores'])}",
                opening=(f"Hi {name},\n\n{frm} holds more of these items than it will sell in the next "
                         f"{params['overstock_weeks']:g} weeks, while {', '.join(f3['to_stores'])} "
                         f"{'is' if len(f3['to_stores']) == 1 else 'are'} running short. Please send the units below; "
                         f"the receiving stores get a copy of this email."),
                closing="Thanks,\nReplenishment team"))

    if not over.empty:
        addr, name = contact("merchandising")
        o = over.sort_values("excess_value", ascending=False)
        out_ = o.moved_out if "moved_out" in o else 0                 # what this plan's transfers already take away
        t = pd.DataFrame({"Store": o.store_id, "Item": o.item_id, "On hand after transfers": (o.on_hand - out_).astype(int),
                          "Weeks of supply": ((o.on_hand + o.on_order - out_) / o.weekly_forecast).round(1)
                          if "weekly_forecast" in o else (o.days_of_supply / 7).round(1),
                          "Excess units": o.excess_after_transfers.astype(int), "Excess at cost": o.excess_value.map(money)})
        h, tt = table(t)
        f4 = {"rows": len(o), "excess_value": float(o.excess_value.sum()), "weeks": params["overstock_weeks"]}
        drafts.append(dict(
            kind="overstock_plan", ref=f"OS-{snap.replace('-', '')}", recipient_role="merchandising", to_addr=addr,
            to_name=name, facts=f4, table_html=h, table_text=tt, needs_manager=True,
            subject=f"Overstock: {len(o)} item-store positions, {money(f4['excess_value'])} above {params['overstock_weeks']:g} weeks of supply",
            opening=(f"Hi {name},\n\nThe positions below hold more than {params['overstock_weeks']:g} weeks of supply after "
                     f"store-to-store transfers, {money(f4['excess_value'])} at cost in total. Please decide on a markdown or "
                     f"promotion for them; the largest amounts are at the top."),
            closing="Thanks,\nReplenishment team"))

    addr, name = contact("manager")
    crit = positions[positions.status == "CRITICAL"].sort_values("lost_sales_risk", ascending=False)
    counts = positions.status.value_counts()
    t = pd.DataFrame({"Store": crit.store_id, "Item": crit.item_id, "On hand": crit.on_hand.astype(int),
                      "Runs out": pd.to_datetime(crit.stockout_date).dt.strftime("%Y-%m-%d"),
                      "Units short before delivery": np.ceil(crit.short_units_before_order).astype(int),
                      "Sales at risk": crit.lost_sales_risk.map(money)})
    h, tt = table(t)
    f5 = {"critical": int(counts.get("CRITICAL", 0)), "reorder": int(counts.get("REORDER", 0)),
          "overstock": int(counts.get("OVERSTOCK", 0)), "pos": len(pos), "po_total": float(pos.total.sum()) if len(pos) else 0.0,
          "need_approval": (int(pos.needs_manager_approval.sum()) if len(pos) else 0)
                           + (int(tr.from_store.nunique()) if len(tr) else 0) + (0 if over.empty else 1),
          "orders_over": int(pos.needs_manager_approval.sum()) if len(pos) else 0,
          "transfer_mails": int(tr.from_store.nunique()) if len(tr) else 0,
          "sales_at_risk": float(crit.lost_sales_risk.sum()), "transfers": len(tr), "snapshot": snap,
          "risk_after": float((crit.risk_after_transfers if "risk_after_transfers" in crit else crit.lost_sales_risk).sum())}
    f5["overstock_plan"] = int(not over.empty)
    subject, opening = escalation_text(name, f5)
    drafts.append(dict(
        kind="escalation", ref=f"ESC-{snap.replace('-', '')}", recipient_role="manager", to_addr=addr, to_name=name,
        facts=f5, table_html=h, table_text=tt, needs_manager=False, subject=subject, opening=opening,
        closing="Replenishment agent"))
    return drafts


def escalation_text(name: str, f: dict) -> tuple[str, str]:
    """The run summary for the line manager. After the automatic sends, f counts only what is still open."""
    auto = f.get("auto_orders") or []
    subject = (f"Replenishment {f['snapshot']}: {f['critical']} stock-outs before delivery, "
               f"{f['pos']} purchase orders ({money(f['po_total'])})")
    opening = (f"Hi {name},\n\nToday's run found {f['critical']} item-store positions that would run out before a "
               f"new delivery can arrive ({money(f['sales_at_risk'])} of sales; after this plan's next-day transfers "
               f"{money(f['risk_after'])} stays at risk), {f['reorder']} that need reordering and {f['overstock']} that "
               "are overstocked. The stock-outs are listed below by sales at risk.")
    if auto:
        opening += (f" {len(auto)} orders went out automatically under the {money(f.get('auto_limit', 0))} rule: "
                    f"{', '.join(auto)}.")
    if f.get("already_sent"):
        opening += f" {f['already_sent']} messages already went out earlier for this stock count and are not sent again."
    opening += (f" Still to decide: {f['pos']} purchase orders worth {money(f['po_total'])} and {f['transfer_mails']} "
                "store-to-store transfer requests.")
    opening += (f" After the operator's review, {f['need_approval']} will need your approval: {f['orders_over']} orders "
                f"over the limit, {f['transfer_mails']} transfer requests"
                + (" and the overstock plan" if f.get("overstock_plan") else "") + "."
                if f.get("need_approval") else " None of it needs your approval.")
    return subject, opening


# ---------- LLM wording, checked against the facts ----------
SYSTEM = ("You write short, professional retail operations emails. You will get FACTS (JSON) and a DRAFT "
          "subject, opening and closing. Rewrite them to read naturally and clearly for the recipient. "
          "Rules: use only numbers, dates, IDs and names that appear in FACTS or DRAFT; do not add any new number, "
          "date, deadline, price or promise; never agree to, refuse or commit to anything on the company's behalf, "
          "even if the recipient asked; keep any text in square brackets exactly as it is; "
          "keep the opening under 70 words and the closing under 35 words; "
          "do not repeat the table, which is added below the opening. Answer in JSON: "
          '{"subject": ..., "opening": ..., "closing": ...}')


def polish(d: dict) -> dict:
    if not llm.available():
        return {**d, "llm_used": 0, "check_note": "template (no LLM key)"}
    try:
        r = llm.chat_json(SYSTEM, json.dumps({"FACTS": d["facts"], "DRAFT": {k: d[k] for k in ("subject", "opening", "closing")},
                                               "recipient": d["to_name"], "purpose": KIND_LABEL[d["kind"]]},
                                              ensure_ascii=False, default=str))
    except Exception:
        return {**d, "llm_used": 0, "check_note": "template (the language model is unavailable)"}
    allowed = allowed_numbers(d["facts"]) | numbers(d["subject"] + d["opening"] + d["closing"])
    text = " ".join(str(r.get(k, "")) for k in ("subject", "opening", "closing"))
    bad = sorted(numbers(text) - allowed)
    for ph in re.findall(r"\[[^\]]+\]", d["subject"] + d["opening"] + d["closing"]):
        if ph not in text:
            return {**d, "llm_used": 0, "check_note": f"template (LLM dropped the placeholder {ph[:20]}…)"}
    if bad or not all(r.get(k) for k in ("subject", "opening", "closing")):
        return {**d, "llm_used": 0, "check_note": f"template (LLM text had numbers not in the plan: {', '.join(bad[:5])})"}
    return {**d, "subject": r["subject"], "opening": r["opening"], "closing": r["closing"], "llm_used": 1,
            "check_note": "LLM wording; every number matches the plan"}


REDRAFT = ("You revise a retail operations email on a reviewer's instruction. You get FACTS (JSON), the current "
           "DRAFT (subject, opening, closing) and the INSTRUCTION. Follow the instruction for tone, wording, length and "
           "what to mention. Rules: use only numbers, dates, IDs and names that appear in FACTS or DRAFT; never add or "
           "change a quantity, price, date or deadline (the table below the opening is fixed); never commit the company "
           "to anything; keep any text in square brackets exactly as it is. If the instruction asks for a number that "
           "is not in FACTS or DRAFT, return the draft unchanged and set \"refused\" to a one-sentence reason. Answer "
           'in JSON: {"subject": ..., "opening": ..., "closing": ..., "refused": null or "..."}')


def redraft(d: dict, instruction: str) -> tuple[dict | None, str]:
    """The reviewer says what to change; the LLM rewrites the wording and the number check still applies.
    Returns (new subject/opening/closing or None, a note for the reviewer)."""
    if not llm.available():
        return None, "Rewriting needs the LLM, which isn't set up. Edit the wording yourself."
    try:
        r = llm.chat_json(REDRAFT, json.dumps({"FACTS": d["facts"], "INSTRUCTION": instruction[:500],
                                                "DRAFT": {k: d[k] for k in ("subject", "opening", "closing")}},
                                               ensure_ascii=False, default=str))
    except Exception:
        return None, "The language model isn't available right now. Edit the wording yourself, or try again later."
    if r.get("refused"):
        return None, f"I can only change the wording here: {r['refused']} Quantities and dates come from the plan."
    allowed = numbers(" ".join(d[k] for k in ("subject", "opening", "closing"))) | numbers(d.get("table_text") or "")
    text = " ".join(str(r.get(k, "")) for k in ("subject", "opening", "closing"))
    bad = sorted(numbers(text) - allowed)
    if bad:
        return None, (f"My rewrite had numbers that aren't in the plan ({', '.join(bad[:4])}), so I kept the draft. "
                      "Quantities and dates come from the plan.")
    for ph in re.findall(r"\[[^\]]+\]", d["subject"] + d["opening"] + d["closing"]):
        if ph not in text:
            return None, "My rewrite dropped a part a person must fill in, so I kept the draft."
    if not all(r.get(k) for k in ("subject", "opening", "closing")):
        return None, "My rewrite came back incomplete, so I kept the draft."
    return {k: r[k] for k in ("subject", "opening", "closing")}, "Rewritten as you asked; every number still matches the plan."


def polish_all(drafts: list[dict], workers: int = 8) -> list[dict]:
    with ThreadPoolExecutor(workers) as ex:
        return list(ex.map(polish, drafts))


def seq(text: str) -> list[str]:
    """The numbers of a text in the order they appear."""
    return [n if "-" in n else (n.replace(",", "").rstrip(".").lstrip("0") or "0") for n in NUM.findall(text or "")]


ID_TOKEN = re.compile(r"\b[A-Za-z]+[-_][\w-]*\d\b")        # CA_2, FOODS_2_029, PO-2016-03-31-SUP-A-2
QTY_WORDS = re.compile(r"\b(two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fifty|sixty|"
                       r"seventy|eighty|ninety|hundred|thousand|dozens?|double|twice|triple|halve)\b|[两二三四五六七八九十百千万]+倍?(?=[个件箱单位])|倍",
                       re.I)


def edited_numbers_ok(old: dict, new: dict, table_text: str = "", extra: set | None = None,
                      facts: dict | None = None) -> tuple[bool, str]:
    """A reviewer may reword a draft but may only use numbers (and dates) already in the draft or its table:
    a quantity or a date can't be swapped for a fragment of another number. IDs already on the order (a store, an
    item, the order number) may be named; quantities written in words may not be added."""
    known = set(ID_TOKEN.findall(" ".join(old.values()) + " " + table_text + " " + json.dumps(facts or {}, default=str)))
    new_ids = set(ID_TOKEN.findall(" ".join(new.values())))
    if new_ids - known:
        return False, f"the edit names {', '.join(sorted(new_ids - known)[:3])}, which is not on this order"
    words_old = {w.lower() for w in QTY_WORDS.findall(" ".join(old.values())) if w}
    added_w = [w for w in QTY_WORDS.findall(" ".join(new.values())) if w and w.lower() not in words_old]
    added_w += [w for w in re.findall(r"[两二三四五六七八九十百千万]+倍?(?=[个件箱单位])|倍", " ".join(new.values()))
                if w not in " ".join(old.values())]
    if added_w:
        return False, f"the edit adds '{added_w[0]}': quantities come from the plan"
    old = {k: ID_TOKEN.sub(" ", v or "") for k, v in old.items()}          # IDs are not quantities
    new = {k: ID_TOKEN.sub(" ", v or "") for k, v in new.items()}
    if extra is not None:                     # a reply read by keyword rules: the supplier's own numbers may be used
        allowed = numbers(" ".join(old.values())) | numbers(table_text) | extra
        bad = sorted(numbers(" ".join(new.values())) - allowed)
        return (not bad, f"numbers not in the draft or the supplier's message: {', '.join(bad)}" if bad else "")
    for k in old:                             # field by field, in order: no number moved, dropped or swapped
        a, b = seq(old[k]), seq(new.get(k, ""))
        if a != b:
            gone = [n for n in a if n not in b]
            added = [n for n in b if n not in a]
            what = (f"removed {', '.join(gone[:3])}" if gone else f"added {', '.join(added[:3])}" if added else
                    "moved numbers around")
            return False, f"the edit {what} in the {k}: keep the plan's quantities and dates and change the wording only"
    return True, ""
