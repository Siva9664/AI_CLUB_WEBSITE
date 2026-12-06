"""Sheets settings, read independently of the main application settings."""

import os
from pathlib import Path
from typing import Annotated

from pydantic import AliasChoices, Field
from pydantic_settings import BaseSettings, SettingsConfigDict

REPO_ROOT = Path(__file__).resolve().parents[4]


class SheetsSettings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=os.environ.get("ENV_FILE") or REPO_ROOT / ".env.development",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    enabled: bool = Field(default=False, validation_alias=AliasChoices("GOOGLE_SHEETS_ENABLED"))
    spreadsheet_id: str | None = Field(default=None, validation_alias=AliasChoices("GOOGLE_SHEETS_SPREADSHEET_ID"))
    worksheet: Annotated[str, Field(min_length=1, max_length=100)] = Field(
        default="Members", validation_alias=AliasChoices("GOOGLE_SHEETS_WORKSHEET"))
    service_account_file: str | None = Field(default=None, validation_alias=AliasChoices("GOOGLE_SERVICE_ACCOUNT_FILE"))


def get_config() -> SheetsSettings:
    return SheetsSettings()


def missing_items(cfg: SheetsSettings) -> list[str]:
    """Names (never values) of what is still needed for a real sync."""
    missing = []
    if not (cfg.spreadsheet_id or "").strip():
        missing.append("GOOGLE_SHEETS_SPREADSHEET_ID")
    if not (cfg.service_account_file or "").strip() or not Path(cfg.service_account_file).is_file():
        missing.append("GOOGLE_SERVICE_ACCOUNT_FILE")
    return missing


def is_ready(cfg: SheetsSettings) -> bool:
    return cfg.enabled and not missing_items(cfg)
