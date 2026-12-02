"""One OpenAI-compatible chat client for any provider (MIT Parley now; switch by editing .env).

.env (never committed):
    LLM_API_KEY=...
    LLM_BASE_URL=https://api.deepseek.com
    LLM_MODEL=deepseek-chat
Without a key the agent still runs: matching falls back to rules and emails to templates.
"""
import json
import os
import re
import time
from pathlib import Path

import openai
from openai import OpenAI


def load_env(path: Path = Path(__file__).resolve().parents[1] / ".env") -> None:
    if path.exists():
        for line in path.read_text(encoding="utf-8").splitlines():
            if "=" in line and not line.lstrip().startswith("#"):
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


load_env()


_DOWN = {"until": 0.0, "why": ""}          # set when the provider refuses or doesn't answer: skip calls for a while
_FATAL = re.compile(r"\b(401|402|403)\b|insufficient|balance|quota|invalid api key|unauthorized", re.I)


def available() -> bool:
    return bool(os.getenv("LLM_API_KEY")) and time.time() >= _DOWN["until"]


def status() -> str | None:
    """Why the language model is off right now, in plain words; None when it works (or was never set up)."""
    if not os.getenv("LLM_API_KEY"):
        return "no key set"
    if time.time() < _DOWN["until"]:
        return _DOWN["why"]
    return None


def _note_failure(e: Exception):
    if _FATAL.search(str(e)):
        _DOWN.update(until=time.time() + 600, why=("out of credit" if re.search(r"402|insufficient|balance", str(e), re.I)
                                                   else "the key was refused"))
        return
    code = getattr(e, "status_code", None)
    if isinstance(e, openai.APIConnectionError) or (isinstance(code, int) and code >= 500):
        # unreachable, timed out (APITimeoutError is a connection error) or a server error: off for 5 minutes, then
        # available() lets the next call try again
        _DOWN.update(until=time.time() + 300, why="not responding")


def probe():
    """One tiny call at start-up, so an empty balance or a bad key shows at once (and not after the first upload)."""
    if not os.getenv("LLM_API_KEY"):
        return
    try:
        chat_json('Reply with the JSON {"ok": true}.', "{}")
    except Exception:
        pass                                     # _note_failure has recorded why


def model_name() -> str:
    return os.getenv("LLM_MODEL", "deepseek-chat")


def _client() -> OpenAI:
    # one try, 25 s: a provider that hangs is noticed in seconds instead of minutes of retries (the web proxy gives up
    # after 120 s), and the agent falls back to rules and templates
    return OpenAI(api_key=os.environ["LLM_API_KEY"],
                  base_url=os.getenv("LLM_BASE_URL", "https://api.deepseek.com"), timeout=25, max_retries=0)


def chat_tools(messages: list[dict], tools: list[dict]):
    """One step of a tool-calling conversation; returns the assistant message (may contain tool_calls)."""
    try:
        resp = _client().chat.completions.create(model=model_name(), temperature=0, messages=messages, tools=tools,
                                                 tool_choice="auto")
    except Exception as e:
        _note_failure(e)
        raise
    return resp.choices[0].message


def chat_text(messages: list[dict]) -> str:
    """One plain answer, no tools (the chat before any plan exists)."""
    try:
        resp = _client().chat.completions.create(model=model_name(), temperature=0, messages=messages)
    except Exception as e:
        _note_failure(e)
        raise
    return (resp.choices[0].message.content or "").strip()


def chat_json(system: str, user: str) -> dict:
    """One call that must return a JSON object; raises on failure so callers can fall back."""
    try:
        resp = _client().chat.completions.create(
            model=model_name(), temperature=0,
            response_format={"type": "json_object"},
            messages=[{"role": "system", "content": system}, {"role": "user", "content": user}])
    except Exception as e:
        _note_failure(e)
        raise
    return json.loads(resp.choices[0].message.content)
