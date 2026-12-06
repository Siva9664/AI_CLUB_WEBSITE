"""Capability vocabulary and role presets.

The backend is the only authorization authority. ``users.role`` stays the
coarse base role ('admin' | 'student') used by the legacy Express service;
``users.role_key`` names the configurable role, and ``users.permissions`` holds
the effective granular capabilities (kept in sync with the role definition).
"""

from typing import Any

SUPER_ADMIN = "platform:super-admin"

PERMISSIONS: dict[str, str] = {
    SUPER_ADMIN: "Full platform control",
    "admins:manage": "Create and manage staff accounts",
    "roles:manage": "Define roles and permissions",
    "users:manage-students": "Manage student accounts and imports",
    "content:site": "Edit site content, team and mentors",
    "content:about": "Edit about, vision and mission",
    "content:events": "Manage events",
    "content:projects": "Manage projects",
    "content:gallery": "Manage gallery albums and media",
    "content:news": "Manage news, sources and approvals",
    "awards:verify": "Manage and verify achievements",
    "announcements:manage": "Publish announcements",
    "contact:manage": "Read and resolve contact enquiries",
    "media:manage": "Manage the media library",
    "question-banks:manage": "Create and edit question banks",
    "question-banks:approve": "Approve and version questions",
    "assessments:manage": "Create, schedule and publish assessments",
    "assessments:monitor": "Live examination monitoring and access codes",
    "assessments:grade": "Evaluate and correct attempts",
    "assessments:release": "Release results",
    "analytics:read": "View analytics and reports",
    "reports:export": "Export reports (CSV/XLSX/PDF)",
    "community:moderate": "Moderate community content",
    "notifications:send": "Send notifications",
    "email:manage": "Manage email templates and queue",
    "audit:read": "Read audit logs",
    "settings:manage": "Change platform settings",
    "backup:run": "Take, verify and review backups",
    "backup:recover": "Recover student accounts from a spreadsheet backup",
    "backup:manage": "Compatibility alias that implies backup:run and backup:recover",
    "system:health": "View system health",
}

BACKUP_PERMISSIONS = {"backup:run", "backup:recover", "backup:manage"}
# backup:manage predates the split and still grants both new keys.
IMPLIED_BY = {"backup:run": {"backup:manage"}, "backup:recover": {"backup:manage"}}

_ALL_STAFF = [p for p in PERMISSIONS if p not in {SUPER_ADMIN, "roles:manage"} | BACKUP_PERMISSIONS]

SYSTEM_ROLES: list[dict[str, Any]] = [
    {
        "key": "super_admin",
        "name": "Super Administrator",
        "base_role": "admin",
        "permissions": [SUPER_ADMIN],
        "description": "Unrestricted access, including roles and backups.",
    },
    {
        "key": "administrator",
        "name": "Administrator",
        "base_role": "admin",
        "permissions": _ALL_STAFF,
        "description": "Day-to-day platform administration.",
    },
    {
        "key": "content_editor",
        "name": "Content Editor",
        "base_role": "admin",
        "permissions": [
            "content:site",
            "content:about",
            "content:events",
            "content:projects",
            "content:gallery",
            "content:news",
            "awards:verify",
            "announcements:manage",
            "media:manage",
            "contact:manage",
        ],
        "description": "Website content, gallery, news and enquiries.",
    },
    {
        "key": "assessment_manager",
        "name": "Assessment Manager",
        "base_role": "admin",
        "permissions": [
            "question-banks:manage",
            "question-banks:approve",
            "assessments:manage",
            "assessments:monitor",
            "assessments:grade",
            "assessments:release",
            "analytics:read",
            "reports:export",
        ],
        "description": "Question banks, assessments, monitoring and results.",
    },
    {
        "key": "evaluator",
        "name": "Evaluator",
        "base_role": "admin",
        "permissions": ["assessments:grade", "assessments:monitor"],
        "description": "Evaluates attempts assigned for review.",
    },
    {
        "key": "community_moderator",
        "name": "Community Moderator",
        "base_role": "admin",
        "permissions": ["community:moderate"],
        "description": "Moderates community posts and reports.",
    },
    {"key": "student", "name": "Student", "base_role": "student", "permissions": [], "description": "Club member account."},
]


def permission_list(user: dict | None) -> list[str]:
    value = (user or {}).get("permissions")
    return list(value) if isinstance(value, list) else []


def is_super_admin(user: dict | None) -> bool:
    return bool(user) and user.get("role") == "admin" and SUPER_ADMIN in permission_list(user)


def has_permission(user: dict | None, permission: str) -> bool:
    if not user or user.get("role") != "admin":
        return False
    granted = permission_list(user)
    if SUPER_ADMIN in granted or permission in granted:
        return True
    if IMPLIED_BY.get(permission, set()) & set(granted):
        return True
    namespace = permission.split(":", 1)[0]
    return f"{namespace}:*" in granted


def sanitize_permissions(values: list[str]) -> list[str]:
    unknown = [value for value in values if value not in PERMISSIONS and not value.endswith(":*")]
    if unknown:
        raise ValueError(f"Unknown permissions: {', '.join(sorted(unknown))}")
    return sorted(set(values))
