import uuid
from typing import Any

from app.core.database import Executor, as_json, execute

SENSITIVE_KEYS = {"password", "password_hash", "token", "token_hash", "secret", "access_code", "code"}


def _scrub(details: dict[str, Any]) -> dict[str, Any]:
    return {key: ("[redacted]" if key.lower() in SENSITIVE_KEYS else value) for key, value in details.items()}


async def audit(
    db: Executor,
    actor_id: str | None,
    action: str,
    entity_type: str,
    entity_id: str | None = None,
    details: dict[str, Any] | None = None,
    status: str = "success",
) -> None:
    """Append an activity log row inside the caller's transaction."""
    await execute(
        db,
        """INSERT INTO activity_logs (id, actor_id, action, entity_type, entity_id, details, status, created_at)
           VALUES (:id, :actor_id, :action, :entity_type, :entity_id, CAST(:details AS jsonb), :status, NOW())""",
        {
            "id": str(uuid.uuid4()),
            "actor_id": actor_id,
            "action": action,
            "entity_type": entity_type,
            "entity_id": entity_id,
            "details": as_json(_scrub(details or {})),
            "status": status,
        },
    )
