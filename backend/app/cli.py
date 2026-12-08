"""Operator commands: ``uv run python -m app.cli <command>`` (run from backend/, with ENV_FILE set in production).

create-super-admin
    Creates the first super administrator of a new installation (replaces the bootstrap accounts that the
    retired Express service created on startup). The password is read from the terminal without echo, or
    from standard input with ``--password-stdin``; it is never printed, logged or stored in plain text.
    Refuses to run when an active super administrator already exists unless ``--additional`` is given
    (``--if-missing`` makes that case a no-op, for first-run scripts); further administrators are normally
    created on the Staff Accounts page.

has-super-admin
    Exit status 0 when an active super administrator exists, 3 when none does (used by scripts/install.sh).

reset-super-admin-password
    Sets a new password for an existing super administrator, for example when it is lost. Works on the
    database the API uses (ONLINE_DATABASE_URL when set, otherwise DATABASE_URL), which is shown, without
    credentials, before anything changes. The account is chosen with --member-id or --email; without either,
    the only super administrator is used (an error lists them when there are several). The password is read
    like create-super-admin and must meet the password policy and differ from the current one. Only the
    password changes: role, permissions, status, name, email and IDs are kept. All of the account's sessions
    are signed out, unused password-reset links are cancelled, recent failed sign-ins are forgotten and the
    reset is recorded in the activity log (never the password).
"""

import argparse
import asyncio
import getpass
import sys
import uuid

from app.core.audit import audit
from app.core.config import settings
from app.core.database import SessionFactory, as_json, engine, execute, one, rows, scalar
from app.core.passwords import account_identifiers, hash_password, password_problems, verify_password
from app.core.permissions import SUPER_ADMIN
from app.core.schema import database_label as _where
from app.core.schema import schema_problem, schema_status
from app.services.accounts import users
from app.services.system.common import EMAIL_RE, MEMBER_ID_RE


class CommandError(Exception):
    pass


class NoSuperAdmin(Exception):
    """has-super-admin found none (exit status 3, not an error)."""


def read_password(from_stdin: bool, identifiers: list[str], prompt: str = "Password for the new super administrator: ") -> str:
    if from_stdin:
        password = sys.stdin.readline().rstrip("\r\n")
    else:
        if not sys.stdin.isatty():
            raise CommandError("No terminal for the password prompt; use --password-stdin.")
        password = getpass.getpass(prompt)
        if getpass.getpass("Repeat the password: ") != password:
            raise CommandError("The passwords do not match.")
    problems = password_problems(password, identifiers)
    if problems:
        raise CommandError("The password does not meet the policy: " + " ".join(problems))
    return password


async def create_super_admin(*, member_id: str, email: str, name: str, password: str, additional: bool) -> str:
    address = users.normalise_email(email)
    async with SessionFactory() as db:
        await execute(db, "SELECT pg_advisory_xact_lock(742919301)")
        existing = await scalar(
            db,
            "SELECT count(*) FROM users WHERE role = 'admin' AND status = 'active' AND permissions @> CAST(:perm AS jsonb)",
            {"perm": as_json([SUPER_ADMIN])},
        )
        if existing and not additional:
            raise CommandError(
                "An active super administrator already exists. Create further administrators on the Staff Accounts page, or pass --additional."
            )
        conflicts = await users.identity_conflicts(db, member_id=member_id, email=address)
        if conflicts:
            raise CommandError(next(iter(conflicts.values())))
        role = await scalar(db, "SELECT permissions FROM roles WHERE key = 'super_admin'")
        if role is None:
            raise CommandError("The super_admin role is missing. Apply the database migrations first (alembic upgrade head).")
        user_id = str(uuid.uuid4())
        await execute(
            db,
            """INSERT INTO users (id, member_id, email, name, password_hash, role, role_key, status, permissions,
                 must_change_password, password_changed_at, created_at, updated_at)
               VALUES (:id, :member_id, :email, :name, :hash, 'admin', 'super_admin', 'active', CAST(:perms AS jsonb),
                 FALSE, NOW(), NOW(), NOW())""",
            {
                "id": user_id,
                "member_id": member_id,
                "email": address,
                "name": name,
                "hash": await hash_password(password),
                "perms": as_json([SUPER_ADMIN]),
            },
        )
        await audit(
            db,
            None,
            "staff.bootstrap_created",
            "staff",
            user_id,
            {"memberId": member_id, "roleKey": "super_admin", "source": "app.cli create-super-admin"},
        )
        await db.commit()
    return user_id


async def active_super_admins() -> list[str]:
    async with SessionFactory() as db:
        found = await rows(
            db,
            """SELECT member_id FROM users WHERE role = 'admin' AND status = 'active'
                 AND permissions @> CAST(:perm AS jsonb) ORDER BY member_id""",
            {"perm": as_json([SUPER_ADMIN])},
        )
    return [row["member_id"] for row in found]


def database_label() -> str:
    """Which database the command acts on, without credentials: "online (host/name)" or "local (host/name)"."""
    return f"{'online' if settings.using_online_database else 'local'} ({_where()})"


async def require_current_schema() -> None:
    """Stop before touching a database that is not at the latest migration (for example a legacy Express-era
    database, where users.failed_login_count and other columns do not exist yet)."""
    async with SessionFactory() as db:
        problem = schema_problem(await schema_status(db), database_label())
    if problem:
        raise CommandError(problem)


SUPER_ADMIN_ACCOUNT_SQL = """SELECT id, member_id, email, name, status FROM users
   WHERE role = 'admin' AND permissions @> CAST(:perm AS jsonb)"""


async def find_super_admin(db, *, member_id: str | None, email: str | None, lock: bool = False) -> dict:
    """The super administrator named by member ID or email, or the only one when neither is given."""
    params = {"perm": as_json([SUPER_ADMIN])}
    sql = SUPER_ADMIN_ACCOUNT_SQL
    if member_id:
        sql += " AND lower(member_id) = lower(:member_id)"
        params["member_id"] = member_id.strip()
    elif email:
        sql += " AND lower(email) = lower(:email)"
        params["email"] = users.normalise_email(email)
    found = await rows(db, sql + " ORDER BY member_id" + (" FOR UPDATE" if lock else ""), params)
    if not found:
        who = member_id or email
        if who:
            raise CommandError(f"No super administrator {who!r} was found.")
        raise CommandError("There is no super administrator account; use create-super-admin.")
    if len(found) > 1:
        names = ", ".join(row["member_id"] for row in found)
        raise CommandError(f"There are several super administrators ({names}); choose one with --member-id.")
    return found[0]


async def reset_super_admin_password(*, password: str, member_id: str | None = None, email: str | None = None) -> dict:
    """Replaces the password of an existing super administrator; returns the account and the number of
    sessions signed out. Nothing else about the account changes."""
    from app.services.auth import clear_login_failures

    async with SessionFactory() as db:
        account = await find_super_admin(db, member_id=member_id, email=email, lock=True)
        problems = password_problems(password, account_identifiers(account))
        if problems:
            raise CommandError("The password does not meet the policy: " + " ".join(problems))
        current = await one(db, "SELECT password_hash FROM users WHERE id = :id", {"id": account["id"]})
        if current and current["password_hash"] and await verify_password(password, current["password_hash"]):
            raise CommandError("Choose a password different from the current one.")
        await execute(
            db,
            """UPDATE users SET password_hash = :hash, must_change_password = FALSE, password_changed_at = NOW(),
                 failed_login_count = 0, updated_at = NOW() WHERE id = :id""",
            {"hash": await hash_password(password), "id": account["id"]},
        )
        signed_out = await users.revoke_sessions(db, account["id"])
        await execute(db, "UPDATE password_reset_tokens SET used_at = NOW() WHERE user_id = :id AND used_at IS NULL", {"id": account["id"]})
        await clear_login_failures(db, account)
        await audit(
            db,
            None,
            "staff.password_reset",
            "staff",
            account["id"],
            {
                "memberId": account["member_id"],
                "source": "app.cli reset-super-admin-password",
                "sessionsSignedOut": signed_out,
                "database": "online" if settings.using_online_database else "local",
            },
        )
        await db.commit()
    return {**account, "sessions_signed_out": signed_out}


def parse(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(prog="python -m app.cli", description="SIET AI Club operator commands")
    commands = parser.add_subparsers(dest="command", required=True)
    create = commands.add_parser("create-super-admin", help="create the first super administrator")
    create.add_argument("--member-id", required=True, help="sign-in ID, for example ADMIN-01")
    create.add_argument("--email", required=True)
    create.add_argument("--name", required=True)
    create.add_argument("--password-stdin", action="store_true", help="read the password from the first line of standard input")
    create.add_argument("--additional", action="store_true", help="allow it even when a super administrator already exists")
    create.add_argument("--if-missing", action="store_true", help="do nothing (exit 0) when an active super administrator exists")
    commands.add_parser("has-super-admin", help="exit 0 when an active super administrator exists, 3 when none does")
    reset = commands.add_parser("reset-super-admin-password", help="set a new password for an existing super administrator")
    which = reset.add_mutually_exclusive_group()
    which.add_argument("--member-id", help="sign-in ID of the super administrator (default: the only one)")
    which.add_argument("--email", help="email address of the super administrator")
    reset.add_argument("--password-stdin", action="store_true", help="read the password from the first line of standard input")
    return parser.parse_args(argv)


async def _reset(args: argparse.Namespace) -> None:
    async with SessionFactory() as db:
        account = await find_super_admin(db, member_id=args.member_id, email=args.email)
    status = "" if account["status"] == "active" else f" (status {account['status']}; the status is not changed)"
    print(f"Super administrator: {account['member_id']}{status}")
    identifiers = account_identifiers(account)
    password = read_password(args.password_stdin, identifiers, f"New password for {account['member_id']}: ")
    done = await reset_super_admin_password(password=password, member_id=account["member_id"])
    print(f"Password changed for {done['member_id']}; {done['sessions_signed_out']} session(s) signed out. Sign in at /login.")


async def _run(args: argparse.Namespace) -> None:
    try:
        if args.command == "create-super-admin":
            member_id, name = args.member_id.strip(), " ".join(args.name.split())
            if not MEMBER_ID_RE.match(member_id):
                raise CommandError("The member ID must be 3-80 characters: letters, digits, '.', '_', '/' or '-'.")
            if not EMAIL_RE.match(args.email.strip()):
                raise CommandError("Enter a valid email address.")
            if not 2 <= len(name) <= 120:
                raise CommandError("The name must be 2-120 characters.")
        print(f"Database: {database_label()}")
        await require_current_schema()
        if args.command == "reset-super-admin-password":
            await _reset(args)
            return
        if args.command == "has-super-admin":
            existing = await active_super_admins()
            print(f"Super administrators: {', '.join(existing)}" if existing else "There is no active super administrator.")
            if not existing:
                raise NoSuperAdmin
            return
        if args.if_missing and (existing := await active_super_admins()):
            print(f"A super administrator already exists ({', '.join(existing)}); nothing to do.")
            return
        password = read_password(args.password_stdin, account_identifiers({"member_id": member_id, "email": args.email, "name": name}))
        await create_super_admin(member_id=member_id, email=args.email.strip(), name=name, password=password, additional=args.additional)
        print(f"Created super administrator {member_id}. Sign in at /login.")
    finally:
        await engine.dispose()


def main(argv: list[str] | None = None) -> int:
    args = parse(sys.argv[1:] if argv is None else argv)
    try:
        asyncio.run(_run(args))
    except CommandError as error:
        print(f"Error: {error}", file=sys.stderr)
        return 1
    except NoSuperAdmin:
        return 3
    return 0


if __name__ == "__main__":
    sys.exit(main())
