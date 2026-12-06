"""Audience selection for announcements and direct notifications.

Scopes:
- ``all_students``: every active student;
- ``students``: active students matching every provided dimension
  (departments / academic_years / batches / sections / groups; values within a
  dimension are alternatives, matched case-insensitively);
- ``users``: the listed active accounts;
- ``staff``: every active staff account;
- ``everyone``: every active account.
"""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.core.database import Executor, scalar
from app.services.system.common import UUID_RE

FILTER_FIELDS = ("departments", "academic_years", "batches", "sections", "groups")


class Audience(BaseModel):
    model_config = ConfigDict(extra="forbid")

    scope: Literal["all_students", "students", "users", "staff", "everyone"]
    departments: list[str] = Field(default_factory=list, max_length=50)
    academic_years: list[int] = Field(default_factory=list, max_length=6)
    batches: list[str] = Field(default_factory=list, max_length=50)
    sections: list[str] = Field(default_factory=list, max_length=50)
    groups: list[str] = Field(default_factory=list, max_length=50)
    user_ids: list[str] = Field(default_factory=list, max_length=2000)

    @field_validator("departments", "batches", "sections", "groups")
    @classmethod
    def _strings(cls, values: list[str]) -> list[str]:
        cleaned = sorted({" ".join(str(value).split()) for value in values if str(value).strip()})
        if any(len(value) > 120 for value in cleaned):
            raise ValueError("Audience values must be at most 120 characters.")
        return cleaned

    @field_validator("academic_years")
    @classmethod
    def _years(cls, values: list[int]) -> list[int]:
        if any(value < 1 or value > 6 for value in values):
            raise ValueError("Academic years must be between 1 and 6.")
        return sorted(set(values))

    @field_validator("user_ids")
    @classmethod
    def _ids(cls, values: list[str]) -> list[str]:
        if any(not UUID_RE.match(value) for value in values):
            raise ValueError("User IDs must be UUIDs.")
        return sorted(set(values))

    @model_validator(mode="after")
    def _shape(self) -> "Audience":
        has_filters = any(getattr(self, name) for name in FILTER_FIELDS)
        if self.scope == "students" and not has_filters:
            raise ValueError("Choose at least one department, year, batch, section or group.")
        if self.scope != "students" and has_filters:
            raise ValueError("Filters apply only to the 'students' scope.")
        if self.scope == "users" and not self.user_ids:
            raise ValueError("Choose at least one recipient.")
        if self.scope != "users" and self.user_ids:
            raise ValueError("Recipients apply only to the 'users' scope.")
        return self

    def describe(self) -> str:
        if self.scope == "students":
            parts = [f"{name.replace('_', ' ')}: {', '.join(map(str, getattr(self, name)))}" for name in FILTER_FIELDS if getattr(self, name)]
            return "Students (" + "; ".join(parts) + ")"
        if self.scope == "users":
            return f"{len(self.user_ids)} selected account(s)"
        return {"all_students": "All students", "staff": "All staff", "everyone": "Everyone"}[self.scope]


def recipients_clause(audience: Audience) -> tuple[str, dict]:
    """SQL predicate over ``users u LEFT JOIN student_profiles p``."""
    where = ["u.status = 'active'"]
    params: dict = {}
    if audience.scope in ("all_students", "students"):
        where.append("u.role = 'student'")
    elif audience.scope == "staff":
        where.append("u.role = 'admin'")
    elif audience.scope == "users":
        where.append("u.id = ANY(:user_ids)")
        params["user_ids"] = audience.user_ids
    if audience.scope == "students":
        for name, column in (("departments", "p.department"), ("batches", "p.batch"), ("sections", "p.section"), ("groups", "p.team")):
            values = getattr(audience, name)
            if values:
                where.append(f"lower({column}) = ANY(:{name})")
                params[name] = [value.lower() for value in values]
        if audience.academic_years:
            where.append("p.academic_year = ANY(:academic_years)")
            params["academic_years"] = audience.academic_years
    return " AND ".join(where), params


async def count(db: Executor, audience: Audience, exclude_id: str | None = None) -> int:
    clause, params = recipients_clause(audience)
    value = await scalar(
        db,
        f"SELECT count(*) FROM users u LEFT JOIN student_profiles p ON p.user_id = u.id WHERE {clause} AND u.id IS DISTINCT FROM :exclude",
        {**params, "exclude": exclude_id},
    )
    return int(value or 0)
