#!/usr/bin/env python3
"""Environment-file and PostgreSQL helpers for the management scripts (standard library only).

Run with ``python3 -I``. Secrets are never accepted as command-line arguments (they would be visible in the
process list): database URLs arrive on standard input and new secrets through environment variables. Nothing
here prints a password, except ``parse-url``, whose NUL-separated output is captured by the calling script.

Commands
  parse-url                 URL on stdin -> host, port, user, password, dbname, sslmode (NUL-separated)
  inspect FILE              duplicate keys and DATABASE_URL / POSTGRES_URL / ONLINE_DATABASE_URL conflicts
  effective-url FILE        the database URL the API would use (process environment is ignored)
  render [options]          write a production env file (see ``render --help``)
  budget [options]          API workers and pool sizes that fit PostgreSQL's connection limit
  scram                     password in AICLUB_SCRAM_PASSWORD -> SCRAM-SHA-256 verifier for CREATE ROLE
                            (the server then never receives, logs or stores the plain password)
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import hmac
import ipaddress
import os
import re
import secrets
import sys
from urllib.parse import parse_qsl, quote, unquote, urlsplit

DB_KEYS = ("ONLINE_DATABASE_URL", "DATABASE_URL", "POSTGRES_URL")
KEY_RE = re.compile(r"^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$")
SAFE_VALUE = re.compile(r"^[A-Za-z0-9_./:@,%+=~-]*$")
PLACEHOLDER_MARKERS = (
    "changeme",
    "replaceme",
    "replacewith",
    "placeholder",
    "example",
    "yoursecret",
    "secretkey",
    "notused",
    "insecure",
    "default",
    "longrandomsecret",
)

# Settings carried over from an existing environment file when they are present and valid for the FastAPI
# service. Everything else (Express-era keys such as NODE_ENV, PORT, PG_POOL_MAX, BOOTSTRAP_*_PASSWORD) is left
# behind in the restricted backup and only its name is reported.
CARRIED_KEYS = (
    "SMTP_HOST",
    "SMTP_PORT",
    "SMTP_USERNAME",
    "SMTP_PASSWORD",
    "SMTP_STARTTLS",
    "SMTP_FROM",
    "EMAIL_DELIVERY_ENABLED",
    "CHAT_PROVIDER",
    "CHAT_MODEL",
    "OPENAI_API_KEY",
    "ANTHROPIC_API_KEY",
    "GEMINI_API_KEY",
    "LOCAL_LLM_URL",
    "GOOGLE_SHEETS_ENABLED",
    "GOOGLE_SHEETS_SPREADSHEET_URL",
    "GOOGLE_SERVICE_ACCOUNT_FILE",
    "GOOGLE_SHEETS_WORKSHEET_STUDENTS",
    "GOOGLE_SHEETS_WORKSHEET_ADMINISTRATORS",
    "GOOGLE_SHEETS_WORKSHEET_GROUPS",
    "NEWS_ARCHIVE_DAYS",
    "NEWS_REPORT_PROVIDER",
    "NEWS_REPORT_MODEL",
    "NEWS_REPORT_TIMEOUT_SECONDS",
    "NEWS_REPORT_MAX_OUTPUT_TOKENS",
    "NEWS_REPORT_MAX_INPUT_ARTICLES",
    "NEWS_REPORT_DAILY_LLM_CALLS",
    "NEWS_REPORT_RETRIES",
    "NEWS_IMAGE_PROVIDER",
    "NEWS_IMAGE_MODEL",
    "NEWS_IMAGE_QUALITY",
    "NEWS_IMAGE_SIZE",
    "NEWS_IMAGE_TIMEOUT_SECONDS",
    "NEWS_IMAGE_DAILY_LIMIT",
    "NEWS_IMAGE_BATCH",
    "NEWS_IMAGE_NEW_DAYS",
    "NEWS_IMAGE_BACKFILL",
    "BACKUP_GPG_RECIPIENT_FILE",
    "BACKUP_ENCRYPTION",
    "BACKUP_RETAIN_COUNT",
)


class EnvError(Exception):
    pass


# ── Parsing ──────────────────────────────────────────────────────────────────────────────────────────────


def unquote_value(raw: str) -> str:
    value = raw.strip().rstrip("\r")
    if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
        return value[1:-1]
    # python-dotenv (the API) treats " #" as the start of a comment in an unquoted value.
    return re.split(r"\s+#", value, maxsplit=1)[0].strip()


def read_env(path: str) -> list[tuple[int, str, str]]:
    entries = []
    with open(path, encoding="utf-8") as handle:
        for number, line in enumerate(handle, 1):
            if re.match(r"^\s*(#|$)", line):
                continue
            match = KEY_RE.match(line)
            if match:
                entries.append((number, match.group(1), unquote_value(match.group(2))))
    return entries


def last_values(entries: list[tuple[int, str, str]]) -> dict[str, str]:
    """python-dotenv semantics (what the API reads): the last occurrence of a key wins."""
    values: dict[str, str] = {}
    for _, key, value in entries:
        values[key] = value
    return values


def parse_pg_url(url: str) -> dict[str, str]:
    url = url.strip()
    for prefix in ("postgresql+psycopg://", "postgres://"):
        if url.startswith(prefix):
            url = "postgresql://" + url[len(prefix) :]
    if not url.startswith("postgresql://"):
        raise EnvError("not a PostgreSQL URL (expected postgresql://)")
    parts = urlsplit(url)
    query = dict(parse_qsl(parts.query, keep_blank_values=True))
    try:
        port = parts.port
    except ValueError as error:
        raise EnvError("invalid port in database URL") from error
    host = query.get("host") or (parts.hostname or "")
    return {
        "host": host,
        "port": query.get("port") or (str(port) if port else ""),
        "user": unquote(parts.username or "") or query.get("user", ""),
        "password": unquote(parts.password or "") or query.get("password", ""),
        "dbname": unquote(parts.path.lstrip("/")) or query.get("dbname", ""),
        "sslmode": query.get("sslmode", ""),
    }


def target_of(url: str) -> str:
    """A redacted description: user@host:port/dbname (port shown as 5432 when the URL omits it)."""
    try:
        parts = parse_pg_url(url)
    except EnvError as error:
        return f"<invalid: {error}>"
    return f"{parts['user'] or '?'}@{parts['host'] or 'socket'}:{parts['port'] or '5432(default)'}/{parts['dbname'] or '?'}"


def same_target(a: str, b: str) -> bool:
    pa, pb = parse_pg_url(a), parse_pg_url(b)
    norm = lambda p: (  # noqa: E731
        "127.0.0.1" if p["host"] in {"localhost", "::1"} else p["host"],
        p["port"] or "5432",
        p["user"],
        p["dbname"],
        p["password"],
    )
    return norm(pa) == norm(pb)


def inspect_entries(entries: list[tuple[int, str, str]]) -> tuple[list[str], list[str], str | None]:
    """(errors, notes, effective key). Values are never included."""
    errors: list[str] = []
    notes: list[str] = []
    seen: dict[str, list[int]] = {}
    for number, key, _ in entries:
        seen.setdefault(key, []).append(number)
    values = last_values(entries)
    for key, lines in seen.items():
        if len(lines) > 1:
            distinct = len({v for _, k, v in entries if k == key})
            kind = "conflicting values" if distinct > 1 else "same value"
            where = ", ".join(map(str, lines))
            message = f"{key} is defined {len(lines)} times (lines {where}; {kind}); the last one wins in the API"
            (errors if distinct > 1 else notes).append(message)
    present = {key: values[key] for key in DB_KEYS if values.get(key, "").strip()}
    for key, value in present.items():
        notes.append(f"{key} -> {target_of(value)}")
    effective = next((key for key in ("ONLINE_DATABASE_URL", "DATABASE_URL", "POSTGRES_URL") if key in present), None)
    if "ONLINE_DATABASE_URL" in present:
        errors.append("ONLINE_DATABASE_URL is set: it overrides DATABASE_URL in the API, so a hosted database would be used")
    keys = list(present)
    for i, first in enumerate(keys):
        for second in keys[i + 1 :]:
            try:
                if not same_target(present[first], present[second]):
                    errors.append(f"{first} and {second} point to different databases or credentials")
            except EnvError as error:
                errors.append(f"{first}/{second}: {error}")
    if not present:
        errors.append("no DATABASE_URL is set")
    return errors, notes, effective


# ── Rendering ────────────────────────────────────────────────────────────────────────────────────────────


def is_placeholder(value: str) -> bool:
    folded = "".join(ch for ch in value.lower() if ch.isalnum())
    return any(marker in folded for marker in PLACEHOLDER_MARKERS) or len(set(value)) < 10


def format_value(key: str, value: str) -> str:
    if "\n" in value or "\r" in value:
        raise EnvError(f"{key}: multi-line values are not supported")
    if SAFE_VALUE.match(value):
        return value
    if "'" in value or "\\" in value or "$" in value:
        raise EnvError(f"{key}: the value contains characters that systemd and python-dotenv read differently")
    return f"'{value}'"


def build_url(user: str, password: str, host: str, port: str, dbname: str) -> str:
    return f"postgresql://{quote(user, safe='')}:{quote(password, safe='')}@{host}:{port}/{quote(dbname, safe='')}"


def private_name(name: str) -> bool:
    try:
        address = ipaddress.ip_address(name)
    except ValueError:
        return name == "localhost" or name.endswith((".local", ".lan", ".internal", ".home.arpa"))
    return address.is_private or address.is_loopback


def render(args: argparse.Namespace) -> int:
    source: dict[str, str] = {}
    dropped: list[str] = []
    if args.source:
        entries = read_env(args.source)
        errors, _, effective = inspect_entries(entries)
        db_errors = [e for e in errors if "DATABASE_URL" in e or "POSTGRES_URL" in e or "no DATABASE_URL" in e]
        if db_errors and not args.prefer:
            for error in db_errors:
                print(f"error: {error}", file=sys.stderr)
            print("error: choose the credentials to keep with --prefer DATABASE_URL|POSTGRES_URL|ONLINE_DATABASE_URL", file=sys.stderr)
            return 2
        source = last_values(entries)
        effective = args.prefer or effective
        # A development or test file lends only its database credentials: its session secret and other
        # settings are not production values.
        environment = (source.get("APP_ENV") or source.get("NODE_ENV") or "").strip().lower()
        if environment != "production":
            label = environment or "unset"
            print(f"note: the source is not a production file (APP_ENV={label}): only its database credentials are used", file=sys.stderr)
            source = {key: source[key] for key in (*DB_KEYS, "RESTORE_ADMIN_URL") if key in source}
    for key in ("AICLUB_NEW_DB_PASSWORD", "AICLUB_NEW_RESTORE_URL"):
        os.environ.setdefault(key, "")
    password = os.environ.pop("AICLUB_NEW_DB_PASSWORD")
    restore_url = os.environ.pop("AICLUB_NEW_RESTORE_URL") or source.get("RESTORE_ADMIN_URL", "")
    if not password:
        if not args.source or not effective or not source.get(effective, "").strip():
            print("error: no database password: give an existing env file with a DATABASE_URL, or a new password", file=sys.stderr)
            return 2
        old = parse_pg_url(source[effective])
        if old["user"] != args.db_user:
            print(f"error: the existing credentials are for role {old['user']!r}, not {args.db_user!r}", file=sys.stderr)
            return 2
        password = old["password"]
        if not password:
            print("error: the existing DATABASE_URL has no password", file=sys.stderr)
            return 2
    secret = source.get("SESSION_SECRET", "")
    if len(secret) < 32 or is_placeholder(secret):
        secret = secrets.token_urlsafe(48)
    names = [name for name in args.server_name if name]
    if not names:
        print("error: at least one --server-name is required", file=sys.stderr)
        return 2
    public = [name for name in names if not private_name(name)]
    if public and args.scheme == "http":
        print(f"error: plain HTTP is only allowed on private addresses; public: {', '.join(public)}", file=sys.stderr)
        return 2
    origins = ",".join(f"{args.scheme}://{name}" for name in names)
    out: list[tuple[str, str]] = [
        ("APP_ENV", "production"),
        ("DATABASE_URL", build_url(args.db_user, password, args.db_host, args.db_port, args.db_name)),
        ("EXPECTED_DATABASE_HOST", args.db_host),
        ("EXPECTED_DATABASE_PORT", args.db_port),
        ("EXPECTED_DATABASE_NAME", args.db_name),
        ("EXPECTED_DATABASE_USER", args.db_user),
        ("DATABASE_SSL", "false"),
        ("SESSION_SECRET", secret),
        ("ALLOWED_ORIGINS", origins),
        ("PUBLIC_SITE_URL", f"{args.scheme}://{names[0]}"),
        ("NGINX_SERVER_NAMES", " ".join(names)),
        ("API_PORT", "8000"),
        ("API_WORKERS", str(args.api_workers)),
        ("JOBS_OWNER", "fastapi"),
        ("STORAGE_ROOT", f"{args.app_root}/storage"),
        ("BACKUP_DIRECTORY", f"{args.app_root}/backups"),
        ("DB_POOL_SIZE", str(args.pool_size)),
        ("DB_MAX_OVERFLOW", str(args.max_overflow)),
        ("DB_POOL_TIMEOUT_SECONDS", "30"),
        ("TRUST_EDGE_REQUEST_START", "true"),
        ("ALLOW_INSECURE_HTTP", "true" if args.scheme == "http" else "false"),
    ]
    if args.scheme == "https":
        if not (args.tls_cert and args.tls_key):
            print("error: HTTPS needs --tls-cert and --tls-key", file=sys.stderr)
            return 2
        out += [("NGINX_TLS_CERT", args.tls_cert), ("NGINX_TLS_KEY", args.tls_key)]
    if restore_url:
        out.append(("RESTORE_ADMIN_URL", restore_url))
    written = {key for key, _ in out}
    defaults = {"EMAIL_DELIVERY_ENABLED": "false", "CHAT_PROVIDER": "faq", "GOOGLE_SHEETS_ENABLED": "false", "BACKUP_RETAIN_COUNT": "14"}
    for key in CARRIED_KEYS:
        if key in source:
            out.append((key, source[key]))
        elif key in defaults:
            out.append((key, defaults[key]))
        written.add(key)
    cron = source.get("NEWS_CRON_SECRET", "")
    if cron and len(cron) >= 32 and not is_placeholder(cron):
        out.append(("NEWS_CRON_SECRET", cron))
    written.update({"NEWS_CRON_SECRET", "RESTORE_ADMIN_URL", "NGINX_TLS_CERT", "NGINX_TLS_KEY", *DB_KEYS})
    dropped = sorted(set(source) - written)
    lines = [
        "# SIET AI Club production settings (FastAPI). Generated by scripts/lib/envtool.py render.",
        "# Owner root, group aiclub, mode 0640. Never commit or print this file.",
        "# EXPECTED_DATABASE_* pin the database the scripts may act on; deploy, backup and restore refuse any other.",
    ]
    for key, value in out:
        lines.append(f"{key}={format_value(key, value)}")
    old_umask = os.umask(0o077)
    try:
        with open(args.out, "x", encoding="utf-8") as handle:
            handle.write("\n".join(lines) + "\n")
    finally:
        os.umask(old_umask)
    print(f"database: {target_of(build_url(args.db_user, 'x', args.db_host, args.db_port, args.db_name))}", file=sys.stderr)
    print(f"origins: {origins}", file=sys.stderr)
    print(f"session secret: {'kept' if secret == source.get('SESSION_SECRET') else 'generated'}", file=sys.stderr)
    if dropped:
        print(f"not carried over (kept in the backup only): {', '.join(dropped)}", file=sys.stderr)
    return 0


# ── Connection budget ────────────────────────────────────────────────────────────────────────────────────

WORKER_RESERVE = 11  # scheduler process: up to 10 concurrent jobs + the leader-lock connection
MAINTENANCE = 6  # pg_dump, psql checks, alembic, the isolated restore check, an administrator session
MARGIN = 10  # head-room for the other applications on a shared cluster


def budget(args: argparse.Namespace) -> int:
    usable = args.max_connections - args.superuser_reserved - args.reserved
    available = usable - args.other_connections - MARGIN - MAINTENANCE
    if args.role_limit >= 0:
        available = min(available, args.role_limit - MAINTENANCE)
    # The most workers (up to the cap) that still leave each one at least 8 connections.
    workers = max(1, min(args.max_workers, args.cpus))
    while workers > 1 and (available - WORKER_RESERVE) // workers < 8:
        workers -= 1
    per = (available - WORKER_RESERVE) // workers
    if per < 4:
        need = WORKER_RESERVE + 8 * min(args.max_workers, args.cpus) + MAINTENANCE + MARGIN + args.other_connections
        print(f"error: only {max(available, 0)} connections are free on this PostgreSQL cluster; need about {need - usable} more", file=sys.stderr)
        print(f"suggested max_connections >= {args.max_connections + need - usable} (needs an approved PostgreSQL restart)", file=sys.stderr)
        return 4
    per = min(per, 30)
    pool = max(2, min(15, per // 2))
    overflow = max(0, min(15, per - pool))
    total = workers * (pool + overflow) + WORKER_RESERVE + MAINTENANCE
    print(f"API_WORKERS={workers}")
    print(f"DB_POOL_SIZE={pool}")
    print(f"DB_MAX_OVERFLOW={overflow}")
    print(f"PEAK_CONNECTIONS={total}")
    print(f"FREE_CONNECTIONS={available + MAINTENANCE}")
    return 0


def scram_verifier(password: str, iterations: int = 4096) -> str:
    """PostgreSQL's stored SCRAM-SHA-256 form (RFC 5802/7677), as CREATE ROLE ... PASSWORD accepts it."""
    salt = secrets.token_bytes(16)
    salted = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations)
    stored_key = hashlib.sha256(hmac.new(salted, b"Client Key", "sha256").digest()).digest()
    server_key = hmac.new(salted, b"Server Key", "sha256").digest()
    b64 = lambda raw: base64.b64encode(raw).decode("ascii")  # noqa: E731
    return f"SCRAM-SHA-256${iterations}:{b64(salt)}${b64(stored_key)}:{b64(server_key)}"


# ── Entry point ──────────────────────────────────────────────────────────────────────────────────────────


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="envtool.py")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("parse-url")
    inspect = commands.add_parser("inspect")
    inspect.add_argument("file")
    effective = commands.add_parser("effective-url")
    effective.add_argument("file")
    rend = commands.add_parser("render")
    rend.add_argument("--source", help="existing env file whose settings and credentials are reused")
    rend.add_argument("--prefer", choices=DB_KEYS, help="which database key's credentials to keep when they conflict")
    rend.add_argument("--out", required=True)
    rend.add_argument("--db-host", required=True)
    rend.add_argument("--db-port", required=True)
    rend.add_argument("--db-name", required=True)
    rend.add_argument("--db-user", required=True)
    rend.add_argument("--server-name", action="append", default=[])
    rend.add_argument("--scheme", choices=("http", "https"), required=True)
    rend.add_argument("--tls-cert", default="")
    rend.add_argument("--tls-key", default="")
    rend.add_argument("--app-root", default="/srv/ai-club")
    rend.add_argument("--api-workers", type=int, default=4)
    rend.add_argument("--pool-size", type=int, default=15)
    rend.add_argument("--max-overflow", type=int, default=15)
    commands.add_parser("scram")
    bud = commands.add_parser("budget")
    bud.add_argument("--max-connections", type=int, required=True)
    bud.add_argument("--superuser-reserved", type=int, default=3)
    bud.add_argument("--reserved", type=int, default=0)
    bud.add_argument("--other-connections", type=int, default=0)
    bud.add_argument("--role-limit", type=int, default=-1)
    bud.add_argument("--cpus", type=int, default=os.cpu_count() or 1)
    bud.add_argument("--max-workers", type=int, default=4)
    args = parser.parse_args(argv)
    try:
        if args.command == "parse-url":
            parts = parse_pg_url(sys.stdin.read())
            sys.stdout.write("\0".join(parts[k] for k in ("host", "port", "user", "password", "dbname", "sslmode")) + "\0")
            return 0
        if args.command == "inspect":
            errors, notes, effective_key = inspect_entries(read_env(args.file))
            for note in notes:
                print(f"note: {note}")
            for error in errors:
                print(f"error: {error}")
            print(f"effective: {effective_key or 'none'}")
            return 2 if errors else 0
        if args.command == "effective-url":
            values = last_values(read_env(args.file))
            for key in ("ONLINE_DATABASE_URL", "DATABASE_URL", "POSTGRES_URL"):
                if values.get(key, "").strip():
                    sys.stdout.write(values[key])
                    return 0
            return 1
        if args.command == "render":
            return render(args)
        if args.command == "budget":
            return budget(args)
        if args.command == "scram":
            password = os.environ.pop("AICLUB_SCRAM_PASSWORD", "")
            if not password:
                print("error: AICLUB_SCRAM_PASSWORD is empty", file=sys.stderr)
                return 2
            sys.stdout.write(scram_verifier(password))
            return 0
    except (EnvError, OSError) as error:
        print(f"error: {error}", file=sys.stderr)
        return 2
    return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
