"""Operator commands: ``uv run python -m app.cli <command>`` (run from backend/, with ENV_FILE set in production).

create-super-admin
    Creates the first super administrator of a new installation (replaces the bootstrap accounts that the
    retired Express service created on startup). The password is read from the terminal without echo, or
    from standard input with ``--password-stdin``; it is never printed, logged or stored in plain text.
    Refuses to run when an active super administrator already exists unless ``--additional`` is given;
    further administrators are normally created on the Staff Accounts page.
"""

import argparse
import asyncio
import getpass
import sys
import uuid

from app.core.audit import audit
from app.core.database import SessionFactory, as_json, engine, execute, scalar
from app.core.passwords import hash_password, password_problems
from app.core.permissions import SUPER_ADMIN
from app.services.accounts import users
from app.services.system.common import EMAIL_RE, MEMBER_ID_RE


class CommandError(Exception):
    pass


def read_password(from_stdin: bool, identifiers: list[str]) -> str:
    if from_stdin:
        password = sys.stdin.readline().rstrip("\r\n")
    else:
        if not sys.stdin.isatty():
            raise CommandError("No terminal for the password prompt; use --password-stdin.")
        password = getpass.getpass("Password for the new super administrator: ")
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


def parse(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(prog="python -m app.cli", description="SIET AI Club operator commands")
    commands = parser.add_subparsers(dest="command", required=True)
    create = commands.add_parser("create-super-admin", help="create the first super administrator")
    create.add_argument("--member-id", required=True, help="sign-in ID, for example ADMIN-01")
    create.add_argument("--email", required=True)
    create.add_argument("--name", required=True)
    create.add_argument("--password-stdin", action="store_true", help="read the password from the first line of standard input")
    create.add_argument("--additional", action="store_true", help="allow it even when a super administrator already exists")
    return parser.parse_args(argv)


async def _run(args: argparse.Namespace) -> None:
    try:
        member_id, name = args.member_id.strip(), " ".join(args.name.split())
        if not MEMBER_ID_RE.match(member_id):
            raise CommandError("The member ID must be 3-80 characters: letters, digits, '.', '_', '/' or '-'.")
        if not EMAIL_RE.match(args.email.strip()):
            raise CommandError("Enter a valid email address.")
        if not 2 <= len(name) <= 120:
            raise CommandError("The name must be 2-120 characters.")
        password = read_password(args.password_stdin, [member_id, args.email.split("@")[0], name])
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
    return 0


if __name__ == "__main__":
    sys.exit(main())
