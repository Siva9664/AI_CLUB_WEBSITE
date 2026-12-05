"""Backwards-compatible import path; use app.api.deps."""

from app.api.deps import current_user, require_admin, require_permission

__all__ = ["current_user", "require_admin", "require_permission"]
