"""Email templates, delivery queue and transports.

Transports:
- ``smtp``: only when EMAIL_DELIVERY_ENABLED=true and SMTP_HOST/SMTP_FROM are set.
- ``file``: development/test local mailbox (.local-runtime/mailbox/*.eml).
- otherwise messages stay ``held`` in the queue; nothing leaves the server.
"""

import asyncio
import smtplib
import ssl
import uuid
from email.message import EmailMessage
from pathlib import Path
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import REPO_ROOT, settings
from app.core.database import execute, one, rows

MAILBOX = REPO_ROOT / ".local-runtime" / "mailbox"
MAX_ATTEMPTS = 5


class _SafeDict(dict):
    def __missing__(self, key: str) -> str:
        return "{" + key + "}"


def transport() -> str:
    if settings.email_delivery_enabled and settings.smtp_host and settings.smtp_from:
        return "smtp"
    if settings.app_env in {"development", "test"}:
        return "file"
    return "held"


def render(template: str, context: dict[str, Any]) -> str:
    return template.format_map(_SafeDict({key: str(value) for key, value in context.items()}))


async def enqueue(
    db: AsyncSession,
    template_key: str,
    to_address: str,
    context: dict[str, Any],
    recipient_id: str | None = None,
    created_by: str | None = None,
) -> str | None:
    template = await one(db, "SELECT subject, body_text FROM email_templates WHERE key = :key", {"key": template_key})
    if not template or not to_address:
        return None
    context = {"site_url": settings.public_site_url.rstrip("/"), **context}
    message_id = str(uuid.uuid4())
    await execute(
        db,
        """INSERT INTO email_outbox (id, template_key, to_address, recipient_id, subject, body_text, status, created_by)
           VALUES (:id, :key, :to, :recipient, :subject, :body, :status, :created_by)""",
        {
            "id": message_id,
            "key": template_key,
            "to": to_address,
            "recipient": recipient_id,
            "subject": render(template["subject"], context)[:300],
            "body": render(template["body_text"], context),
            "status": "held" if transport() == "held" else "queued",
            "created_by": created_by,
        },
    )
    return message_id


def _build(row: dict) -> EmailMessage:
    message = EmailMessage()
    message["From"] = settings.smtp_from or "SIET AI Club <no-reply@localhost>"
    message["To"] = row["to_address"]
    message["Subject"] = row["subject"]
    message["Message-ID"] = f"<{row['id']}@siet-ai-club>"
    message.set_content(row["body_text"])
    return message


def _send_smtp(message: EmailMessage) -> None:
    context = ssl.create_default_context()
    with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=20) as client:
        if settings.smtp_starttls:
            client.starttls(context=context)
        if settings.smtp_username:
            client.login(settings.smtp_username, settings.smtp_password or "")
        client.send_message(message)


def _write_file(message: EmailMessage, message_id: str) -> Path:
    MAILBOX.mkdir(parents=True, exist_ok=True)
    path = MAILBOX / f"{message_id}.eml"
    path.write_bytes(bytes(message))
    return path


async def deliver_due(db: AsyncSession, limit: int = 25) -> dict[str, int]:
    mode = transport()
    if mode == "held":
        return {"sent": 0, "failed": 0}
    claimed = await rows(
        db,
        """UPDATE email_outbox SET status = 'sending', attempts = attempts + 1
           WHERE id IN (SELECT id FROM email_outbox WHERE status = 'queued' AND next_attempt_at <= NOW()
                        ORDER BY created_at LIMIT :limit FOR UPDATE SKIP LOCKED)
           RETURNING id, to_address, subject, body_text, attempts""",
        {"limit": limit},
    )
    await db.commit()
    sent = failed = 0
    for row in claimed:
        message = _build(row)
        try:
            if mode == "smtp":
                await asyncio.to_thread(_send_smtp, message)
            else:
                await asyncio.to_thread(_write_file, message, row["id"])
        except Exception as error:  # noqa: BLE001 - recorded per message for retry
            failed += 1
            final = row["attempts"] >= MAX_ATTEMPTS
            await execute(
                db,
                """UPDATE email_outbox SET status = :status, last_error = :error,
                     next_attempt_at = NOW() + make_interval(mins => :backoff) WHERE id = :id""",
                {"status": "failed" if final else "queued", "error": str(error)[:500],
                 "backoff": 2 ** row["attempts"], "id": row["id"]},
            )
        else:
            sent += 1
            await execute(db, "UPDATE email_outbox SET status = 'sent', sent_at = NOW(), last_error = NULL WHERE id = :id", {"id": row["id"]})
        await db.commit()
    return {"sent": sent, "failed": failed}
