"""The chat agent: answers with tools (agent/tools.py) and proposes actions for a person to confirm.

The model decides which tools to call; the code runs them and feeds back the results (at most MAX_STEPS rounds).
Numbers in the answer come from tool results. Proposals are returned to the UI; nothing is executed here.
"""
import json
import time

from . import llm, tools, trace

MAX_STEPS = 6
SYSTEM = """You are Replenish, the replenishment agent for a grocery chain (the stores, items, forecasts and
suppliers in the latest uploaded workbook; the tools tell you which). You talk with {name}, who is the {role}.

How to work:
- Use the tools for every number. Never invent items, stores, dates, quantities or money.
- For "what if" questions call what_if; for "where can I get stock" call find_spare_stock; for lists call
  find_positions; for what waits for people call waiting_for_people. For "why this quantity" call find_positions
  with the item and the store; for the forecast model, its accuracy, the rules, or whether the plan would have worked (it includes a replay on what really sold when one exists for this plan) call plan_overview; for what went
  out on its own call supplier_status.
- State only facts that appear in tool results. If a tool says there is no spare stock, say so; if you still
  propose moving stock, say it goes below the healthy level and why it may be worth it.
- You cannot act on your own. To change anything, call propose_transfer or propose_approval: the person sees a
  card with a Confirm button. Never say you did, drafted, sent or approved something: say "I can draft…" /
  "Confirm the card below and…", and say who approves next. Only mention a card if you called a propose_ tool
  in this turn; otherwise offer: "Say yes and I'll prepare it."
- Quantities, dates and prices in drafts come from the plan; nobody can edit them in the app. If someone wants a
  different quantity, say so plainly: the operator can send the item as it is or reject it with a note; the line
  manager can approve it as it is or return it to the operator with a note (the manager doesn't reject).
- Answer in the person's language, in 2-5 short sentences, plain text (you may use "- " bullets, no bold, no
  headings). Plain words: "runs out before delivery", "sales at risk", "days of stock left"; never field names.
  Money like $382. The tables from your tools are shown to the person, so don't repeat them row by row:
  summarise and point out what matters.
"""


def run(history: list[dict], user: dict, run_id: int | None = None) -> dict:
    """history: [{role: user|assistant, content: str}, ...] ending with the user's message."""
    msgs = [{"role": "system", "content": SYSTEM.format(name=user.get("display_name", "a colleague").split(" (")[0],
                                                        role=user.get("role", "operator").replace("_", " "))}]
    msgs += [{"role": h["role"], "content": str(h["content"])[:2000]} for h in history[-12:]
             if h.get("role") in ("user", "assistant") and h.get("content")]
    steps, tables, proposals = [], [], []
    schemas = tools.schemas()
    for _ in range(MAX_STEPS):
        reply = llm.chat_tools(msgs, schemas)
        calls = reply.tool_calls or []
        if not calls:
            # a model that declines can come back with no words at all: never leave the person an empty bubble
            return {"answer": (reply.content or "").strip() or _declined(), "steps": steps, "tables": tables,
                    "proposals": proposals}
        msgs.append({"role": "assistant", "content": reply.content or "",
                     "tool_calls": [{"id": c.id, "type": "function",
                                     "function": {"name": c.function.name, "arguments": c.function.arguments}}
                                    for c in calls]})
        for c in calls:
            try:
                args = json.loads(c.function.arguments or "{}")
            except json.JSONDecodeError:
                args = {}
            t0 = time.perf_counter()
            out = tools.call(c.function.name, {**args, **({"run_id": run_id} if run_id else {})})
            ms = int((time.perf_counter() - t0) * 1000)
            shown = {k: v for k, v in args.items() if k != "run_id"}
            steps.append({"tool": c.function.name, "args": shown, "summary": out.get("summary", ""), "ms": ms})
            if out.get("table") and out["table"].get("rows"):
                tables.append(out["table"])
            if out.get("proposal"):
                proposals.append(out["proposal"])
            rid = (run_id or out.get("run") or (out.get("proposal") or {}).get("args", {}).get("run_id"))
            trace.log(rid or _latest(), "chat", c.function.name,
                      f"{json.dumps(shown)[:120]} → {out.get('summary', '')[:200]}", ms=ms,
                      status="hold" if out.get("proposal") else "ok", actor=user.get("username", "agent"))
            msgs.append({"role": "tool", "tool_call_id": c.id, "content": json.dumps(out, default=str)[:6000]})
    return {"answer": "I needed more steps than allowed; here is what I found so far.", "steps": steps,
            "tables": tables, "proposals": proposals}


def _declined() -> str:
    from . import store
    limit = float(store.settings().get("approval_threshold") or 1000)
    return ("I can't do that. I never send or approve anything myself: every email goes out only after the operator "
            f"approves it in the Inbox, and orders over ${limit:,.0f}, transfers and overstock plans also need the line "
            "manager. I can show what is waiting, explain a number, or prepare approval cards for you to confirm.")


def _latest():
    from . import store
    r = store.runs()
    return int(r.iloc[0].id) if len(r) else None
