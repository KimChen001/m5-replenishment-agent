"""Send approved messages through the agent's mailbox (SMTP), or write them to outbox/ in dry-run mode."""
import os
import smtplib
from datetime import datetime
from email.message import EmailMessage
from email.utils import formataddr, make_msgid
from pathlib import Path

OUTBOX = Path(__file__).resolve().parents[1] / "outbox"


def dry_run() -> bool:
    return os.getenv("DRY_RUN", "1") != "0" or not (os.getenv("SMTP_USER") and os.getenv("SMTP_PASSWORD"))


def compose(m: dict) -> EmailMessage:
    msg = EmailMessage()
    msg["Subject"] = m["subject"]
    msg["From"] = formataddr((os.getenv("MAIL_FROM_NAME", "Replenishment Agent"), os.getenv("SMTP_USER", "agent@localhost")))
    msg["To"] = formataddr((m.get("to_name") or "", m["to_addr"]))
    msg["Message-ID"] = make_msgid(domain="replenishment-agent")
    msg["X-Replenishment-Ref"] = m.get("ref") or ""
    text = "\n\n".join(x for x in (m["opening"], m.get("table_text") or "", m["closing"]) if x)
    msg.set_content(text)
    html_body = "".join(f"<p>{p.replace(chr(10), '<br>')}</p>" for p in m["opening"].split("\n\n"))
    html_body += (m.get("table_html") or "")
    html_body += "".join(f"<p>{p.replace(chr(10), '<br>')}</p>" for p in m["closing"].split("\n\n"))
    msg.add_alternative(f"<html><body style='font-family:Arial;font-size:14px'>{html_body}</body></html>", subtype="html")
    if m.get("attachment"):
        msg.add_attachment(bytes(m["attachment"]), maintype="application",
                           subtype="vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                           filename=m.get("attachment_name") or "attachment.xlsx")
    return msg


def send(m: dict) -> tuple[bool, str]:
    if not m.get("to_addr"):
        return False, "no recipient address"
    msg = compose(m)
    if dry_run():
        OUTBOX.mkdir(exist_ok=True)
        stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
        path = OUTBOX / f"{stamp}_run{m.get('run_id', '-')}_{m.get('id', 'x')}_{m.get('kind', 'mail')}.eml"
        path.write_bytes(bytes(msg))
        m["_message_id"] = msg["Message-ID"]
        return True, f"dry run: saved {path.name}"
    try:
        with smtplib.SMTP(os.getenv("SMTP_HOST", "smtp.gmail.com"), int(os.getenv("SMTP_PORT", "587")), timeout=30) as s:
            s.starttls()
            s.login(os.environ["SMTP_USER"], os.environ["SMTP_PASSWORD"])
            s.send_message(msg)
        m["_message_id"] = msg["Message-ID"]
        return True, f"sent to {m['to_addr']}"
    except Exception as e:
        return False, f"send failed: {str(e)[:150]}"
