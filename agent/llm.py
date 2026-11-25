"""One OpenAI-compatible chat client for any provider (DeepSeek now; switch by editing .env).

.env (never committed):
    LLM_API_KEY=...
    LLM_BASE_URL=https://api.deepseek.com
    LLM_MODEL=deepseek-chat
Without a key the agent still runs: matching falls back to rules and emails to templates.
"""
import json
import os
from pathlib import Path

from openai import OpenAI


def load_env(path: Path = Path(__file__).resolve().parents[1] / ".env") -> None:
    if path.exists():
        for line in path.read_text(encoding="utf-8").splitlines():
            if "=" in line and not line.lstrip().startswith("#"):
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


load_env()


def available() -> bool:
    return bool(os.getenv("LLM_API_KEY"))


def model_name() -> str:
    return os.getenv("LLM_MODEL", "deepseek-chat")


def _client() -> OpenAI:
    return OpenAI(api_key=os.environ["LLM_API_KEY"],
                  base_url=os.getenv("LLM_BASE_URL", "https://api.deepseek.com"), timeout=60)


def chat_tools(messages: list[dict], tools: list[dict]):
    """One step of a tool-calling conversation; returns the assistant message (may contain tool_calls)."""
    resp = _client().chat.completions.create(model=model_name(), temperature=0, messages=messages, tools=tools,
                                             tool_choice="auto")
    return resp.choices[0].message


def chat_json(system: str, user: str) -> dict:
    """One call that must return a JSON object; raises on failure so callers can fall back."""
    resp = _client().chat.completions.create(
        model=model_name(), temperature=0,
        response_format={"type": "json_object"},
        messages=[{"role": "system", "content": system}, {"role": "user", "content": user}])
    return json.loads(resp.choices[0].message.content)
