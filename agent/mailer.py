"""Send approved messages through the agent's mailbox (SMTP), or write them to outbox/ in dry-run mode.

Mailbox settings come from data/.mail.json (written by an admin on the Rules page) or, failing that, from the
environment (SMTP_USER, SMTP_PASSWORD, DRY_RUN=0). The file is local and git-ignored; on a host with an
ephemeral disk, use the environment variables instead.
"""
import html
import imaplib
import json
import os
import smtplib
from datetime import datetime
from email.message import EmailMessage
from email.utils import formataddr, make_msgid
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
# a test copy of the database (APP_DB) keeps its own outbox and mailbox file, so tests never touch the real ones
_HOME = Path(os.environ["APP_DB"]).resolve().parent if os.getenv("APP_DB") else ROOT / "data"
OUTBOX = Path(os.getenv("OUTBOX_DIR") or (_HOME / "outbox" if os.getenv("APP_DB") else ROOT / "outbox"))
MAIL_FILE = Path(os.getenv("MAIL_FILE", _HOME / ".mail.json"))


def _saved() -> dict:
    try:
        return json.loads(MAIL_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def config() -> dict:
    """The mailbox the agent uses. Saved settings win over the environment."""
    s = _saved()
    if s.get("user"):
        return {"user": s["user"], "password": s.get("password", ""), "live": bool(s.get("live")),
                "redirect": s.get("redirect") or "", "from_name": s.get("from_name") or "Replenishment Agent",
                "smtp_host": "smtp.gmail.com", "smtp_port": 587, "imap_host": "imap.gmail.com", "source": "app"}
    return {"user": os.getenv("SMTP_USER", ""), "password": os.getenv("SMTP_PASSWORD", ""),
            "live": os.getenv("DRY_RUN", "1") == "0", "redirect": os.getenv("MAIL_REDIRECT", ""),
            "from_name": os.getenv("MAIL_FROM_NAME", "Replenishment Agent"),
            "smtp_host": os.getenv("SMTP_HOST", "smtp.gmail.com"), "smtp_port": int(os.getenv("SMTP_PORT", "587")),
            "imap_host": os.getenv("IMAP_HOST", "imap.gmail.com"), "source": "env"}


def save(**kw) -> dict:
    """Update the saved mailbox settings (user, password, live, redirect)."""
    s = _saved()
    s.update({k: v for k, v in kw.items() if v is not None})
    MAIL_FILE.parent.mkdir(exist_ok=True)
    MAIL_FILE.write_text(json.dumps(s), encoding="utf-8")
    return config()


def dry_run() -> bool:
    c = config()
    return not (c["live"] and c["user"] and c["password"])


def test_login(user: str, password: str) -> str | None:
    """Log in to Gmail SMTP and IMAP with these credentials. Returns None if both work, else a plain error."""
    try:
        s = smtplib.SMTP("smtp.gmail.com", 587, timeout=20)
        s.starttls()
    except Exception as e:
        return f"Couldn't reach Gmail to send: {str(e)[:120]}"
    try:
        s.login(user, password)
    except smtplib.SMTPAuthenticationError:
        return ("Gmail refused the address or app password. Use a 16-letter app password "
                "(Google Account → Security → App passwords), not the normal password.")
    except smtplib.SMTPServerDisconnected:     # Gmail often hangs up instead of answering a wrong login
        return ("Gmail closed the connection while checking the address and app password. "
                "Check both (the app password is 16 letters) and try again.")
    except Exception as e:
        return f"Gmail login failed: {str(e)[:120]}"
    finally:
        try:
            s.quit()
        except Exception:
            pass
    try:
        with imaplib.IMAP4_SSL("imap.gmail.com", timeout=20) as im:
            im.login(user, password)
    except imaplib.IMAP4.error:
        return "Sending works, but Gmail refused reading mail (IMAP). Check the app password."
    except Exception as e:
        return f"Couldn't reach Gmail to read mail: {str(e)[:120]}"
    return None


def internal(m: dict) -> bool:
    """A notice to one of our own team accounts (the address an admin set for that user), not to a supplier or a
    store: it goes to that person even while a test inbox catches every other email."""
    return m.get("kind") == "approval_request"


def compose(m: dict) -> EmailMessage:
    c = config()
    msg = EmailMessage()
    to_addr, subject = m["to_addr"], m["subject"]
    if c["redirect"] and not internal(m):   # test mode: every email goes to one inbox, labelled with who it was for
        subject = f"[for {m.get('to_name') or to_addr} <{to_addr}>] {subject}"
        to_addr = c["redirect"]
    msg["Subject"] = subject
    msg["From"] = formataddr((c["from_name"], c["user"] or "agent@localhost"))
    msg["To"] = formataddr((m.get("to_name") or "", to_addr))
    msg["Message-ID"] = make_msgid(domain="replenishment-agent")
    msg["X-Replenishment-Ref"] = m.get("ref") or ""
    f = json.loads(m["facts"]) if isinstance(m.get("facts"), str) else (m.get("facts") or {})
    if f.get("cc") and not c["redirect"]:           # e.g. the stores receiving a transfer
        msg["Cc"] = ", ".join(f["cc"])
    if f.get("replaces_message_id"):               # a changed order threads under the one it replaces
        msg["In-Reply-To"] = msg["References"] = f["replaces_message_id"]
    text = "\n\n".join(x for x in (m["opening"], m.get("table_text") or "", m["closing"]) if x)
    msg.set_content(text)
    para = lambda p: f"<p>{html.escape(p).replace(chr(10), '<br>')}</p>"    # text from a file is never markup
    html_body = "".join(para(p) for p in m["opening"].split("\n\n"))
    html_body += (m.get("table_html") or "")
    html_body += "".join(para(p) for p in m["closing"].split("\n\n"))
    msg.add_alternative(f"<html><body style='font-family:Arial;font-size:14px'>{html_body}</body></html>", subtype="html")
    if m.get("attachment"):
        msg.add_attachment(bytes(m["attachment"]), maintype="application",
                           subtype="vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                           filename=m.get("attachment_name") or "attachment.xlsx")
    return msg


def send(m: dict) -> tuple[bool, str]:
    if not m.get("to_addr"):
        return False, "no recipient address"
    try:
        msg = compose(m)
    except Exception as e:                         # a malformed header must fail the send, not the request
        return False, f"could not build the email: {str(e)[:120]}"
    if dry_run():
        OUTBOX.mkdir(parents=True, exist_ok=True)
        stamp = datetime.now().strftime("%Y%m%d-%H%M%S-%f")
        path = OUTBOX / f"{stamp}_run{m.get('run_id', '-')}_{m.get('id', 'x')}_{m.get('kind', 'mail')}.eml"
        path.write_bytes(bytes(msg))
        m["_message_id"] = msg["Message-ID"]
        m["_raw"] = bytes(msg)
        return True, "test mode: saved in outbox/, not sent"
    c = config()
    try:
        with smtplib.SMTP(c["smtp_host"], c["smtp_port"], timeout=30) as s:
            s.starttls()
            s.login(c["user"], c["password"])
            s.send_message(msg)
        m["_message_id"] = msg["Message-ID"]
        m["_raw"] = bytes(msg)
        redirected = bool(c["redirect"]) and not internal(m)
        to = c["redirect"] if redirected else m["to_addr"]
        return True, f"sent to {to}" + (f" (test inbox, meant for {m['to_addr']})" if redirected else "")
    except Exception as e:
        return False, f"send failed: {str(e)[:150]}"
