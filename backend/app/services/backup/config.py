"""Backup settings (read from the environment and the active env file) and external tool lookup."""

import os
import shutil
from pathlib import Path

from pydantic import AliasChoices, Field
from pydantic_settings import BaseSettings, SettingsConfigDict

from app.core.config import REPO_ROOT, settings


class BackupSettings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=os.environ.get("ENV_FILE") or REPO_ROOT / ".env.development",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    directory: str | None = Field(default=None, validation_alias=AliasChoices("BACKUP_DIRECTORY"))
    encryption: str = Field(default="optional", validation_alias=AliasChoices("BACKUP_ENCRYPTION"))
    gpg_recipient_file: str | None = Field(default=None, validation_alias=AliasChoices("BACKUP_GPG_RECIPIENT_FILE"))
    gpg_secret_key_file: str | None = Field(default=None, validation_alias=AliasChoices("BACKUP_GPG_SECRET_KEY_FILE"))
    gpg_passphrase_file: str | None = Field(default=None, validation_alias=AliasChoices("BACKUP_GPG_PASSPHRASE_FILE"))
    pg_bin_dir: str | None = Field(default=None, validation_alias=AliasChoices("PG_BIN_DIR"))
    gpg_path: str | None = Field(default=None, validation_alias=AliasChoices("GPG_PATH"))
    restore_admin_url: str | None = Field(default=None, validation_alias=AliasChoices("RESTORE_ADMIN_URL"))


def get_config() -> BackupSettings:
    return BackupSettings()


def anchored(value: str | None) -> Path | None:
    if not value or not value.strip():
        return None
    path = Path(value.strip()).expanduser()
    return path if path.is_absolute() else REPO_ROOT / path


def backup_root() -> Path:
    configured = anchored(get_config().directory)
    if configured:
        return configured
    if settings.app_env == "production":
        return Path(os.environ.get("AICLUB_APP_ROOT", "/srv/ai-club")) / "backups"
    return Path.home() / "aiclub-backups"


class ToolMissing(RuntimeError):
    pass


def find_tool(name: str) -> str:
    """Absolute path of an executable, from PG_BIN_DIR (or GPG_PATH for gpg) and then PATH."""
    cfg = get_config()
    if name == "gpg" and cfg.gpg_path:
        explicit = Path(cfg.gpg_path).expanduser()
        if explicit.is_file():
            return str(explicit)
        raise ToolMissing("GPG_PATH does not point to an executable.")
    if name != "gpg" and cfg.pg_bin_dir:
        found = shutil.which(name, path=cfg.pg_bin_dir)
        if found:
            return found
    found = shutil.which(name)
    if not found:
        raise ToolMissing(f"{name} was not found (set PG_BIN_DIR or GPG_PATH, or add it to PATH).")
    return found


def encryption_required() -> bool:
    return get_config().encryption.strip().lower() == "required"


def recipient_file() -> Path | None:
    return anchored(get_config().gpg_recipient_file)


def secret_key_file() -> Path | None:
    path = anchored(get_config().gpg_secret_key_file)
    return path if path and path.is_file() else None
