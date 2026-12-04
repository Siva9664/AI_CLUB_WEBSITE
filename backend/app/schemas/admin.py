from __future__ import annotations

import re
from typing import Literal
from urllib.parse import urlsplit

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


class StrictInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class StudentProfileInput(StrictInput):
    department: str = Field(default="", max_length=120)
    academicYear: int | None = Field(default=None, ge=1, le=6)
    githubUrl: str | None = Field(default=None, max_length=500)
    linkedinUrl: str | None = Field(default=None, max_length=500)
    hackerrankUrl: str | None = Field(default=None, max_length=500)
    description: str = Field(default="", max_length=2000)
    skills: list[str] = Field(default_factory=list, max_length=20)

    @field_validator("githubUrl", "linkedinUrl", "hackerrankUrl")
    @classmethod
    def validate_profile_url(cls, value: str | None, info) -> str | None:
        if value is None or value == "":
            return None
        allowed = {
            "githubUrl": {"github.com", "www.github.com"},
            "linkedinUrl": {"linkedin.com", "www.linkedin.com"},
            "hackerrankUrl": {"hackerrank.com", "www.hackerrank.com"},
        }[info.field_name]
        parsed = urlsplit(value)
        if parsed.scheme != "https" or parsed.hostname not in allowed or not parsed.path:
            raise ValueError("Enter a valid HTTPS profile URL for the selected service.")
        return value

    @field_validator("skills")
    @classmethod
    def normalize_skills(cls, values: list[str]) -> list[str]:
        if any(not value or len(value) > 40 for value in values):
            raise ValueError("Skills must contain between 1 and 40 characters.")
        unique: list[str] = []
        seen: set[str] = set()
        for value in values:
            key = value.casefold()
            if key not in seen:
                unique.append(value)
                seen.add(key)
        return unique


class UserFields(StrictInput):
    memberId: str = Field(min_length=3, max_length=80)
    email: str | None = Field(default=None, max_length=160)
    name: str = Field(min_length=2, max_length=160)
    role: Literal["admin", "student"] = "student"
    status: Literal["active", "inactive", "suspended"] = "active"
    permissions: list[str] = Field(default_factory=list, max_length=50)
    academicRollNumber: str | None = Field(default=None, max_length=80)
    profile: StudentProfileInput | None = None

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str | None) -> str | None:
        if value is None or value == "":
            return None
        if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", value):
            raise ValueError("Enter a valid email address.")
        return value.lower()

    @field_validator("permissions")
    @classmethod
    def validate_permissions(cls, values: list[str]) -> list[str]:
        if any(not value or len(value) > 80 for value in values):
            raise ValueError("Permissions must contain between 1 and 80 characters.")
        return list(dict.fromkeys(values))

    @model_validator(mode="after")
    def validate_role_fields(self):
        if self.role == "admin" and not self.email:
            raise ValueError("Administrator accounts require an email address.")
        if self.role == "student" and self.permissions:
            raise ValueError("Student accounts cannot be assigned administrator permissions.")
        return self


class UserCreateInput(UserFields):
    password: str | None = Field(default=None, min_length=12, max_length=200)

    @model_validator(mode="after")
    def require_admin_password(self):
        if self.role == "admin" and not self.password:
            raise ValueError("Administrator password must contain at least 12 characters.")
        return self


class TemporaryPasswordInput(StrictInput):
    pass
