"""Operator command that creates the first super administrator (replaces the retired Express bootstrap)."""

import io

import pytest

from app import cli

PASSWORD = "Strong-Bootstrap-2026"


async def test_creates_the_first_super_admin_who_can_sign_in(client, sql):
    user_id = await cli.create_super_admin(
        member_id="ADMIN-01", email="Club.Admin@Example.test", name="Club Administrator", password=PASSWORD, additional=False
    )
    row = sql(
        "SELECT member_id, email, role, role_key, status, permissions, must_change_password, password_hash FROM users WHERE id = %s",
        (user_id,),
        fetch="one",
    )
    member_id, email, role, role_key, status, permissions, must_change, password_hash = row
    assert member_id == "ADMIN-01" and email == "club.admin@example.test"
    assert (role, role_key, status) == ("admin", "super_admin", "active")
    assert permissions == ["platform:super-admin"] and must_change is False
    assert PASSWORD not in password_hash and password_hash.startswith("scrypt:")
    assert sql("SELECT count(*) FROM activity_logs WHERE action = 'staff.bootstrap_created' AND entity_id = %s", (user_id,), fetch="one")[0] == 1
    assert PASSWORD not in str(sql("SELECT details FROM activity_logs WHERE entity_id = %s", (user_id,)))

    signed_in = await client.login("ADMIN-01", PASSWORD)
    assert "platform:super-admin" in signed_in["permissions"]


async def test_refuses_a_second_super_admin_and_duplicate_identities(make_user):
    make_user("super_admin", member_id="ROOT-1", email="root@example.test")
    with pytest.raises(cli.CommandError, match="already exists"):
        await cli.create_super_admin(member_id="ADMIN-02", email="a2@example.test", name="Second Admin", password=PASSWORD, additional=False)
    with pytest.raises(cli.CommandError):
        await cli.create_super_admin(member_id="ROOT-1", email="other@example.test", name="Clash", password=PASSWORD, additional=True)
    user_id = await cli.create_super_admin(member_id="ADMIN-02", email="a2@example.test", name="Second Admin", password=PASSWORD, additional=True)
    assert user_id


def test_password_policy_and_input(monkeypatch):
    monkeypatch.setattr("sys.stdin", io.StringIO("short\n"))
    with pytest.raises(cli.CommandError, match="policy"):
        cli.read_password(True, ["ADMIN-01"])
    monkeypatch.setattr("sys.stdin", io.StringIO("Admin-01-Password-2026\n"))  # contains the member ID
    with pytest.raises(cli.CommandError, match="member ID"):
        cli.read_password(True, ["ADMIN-01"])
    monkeypatch.setattr("sys.stdin", io.StringIO("password123\n"))  # on the common-password list
    with pytest.raises(cli.CommandError, match="too common"):
        cli.read_password(True, ["ADMIN-01"])
    monkeypatch.setattr("sys.stdin", io.StringIO(PASSWORD + "\n"))
    assert cli.read_password(True, ["ADMIN-01"]) == PASSWORD
    monkeypatch.setattr("sys.stdin", io.StringIO(""))
    with pytest.raises(cli.CommandError, match="password-stdin"):
        cli.read_password(False, ["ADMIN-01"])


def test_arguments_are_validated_without_touching_the_database(capsys):
    assert cli.main(["create-super-admin", "--member-id", "x", "--email", "a@b.test", "--name", "Admin"]) == 1
    assert "member ID" in capsys.readouterr().err
    assert cli.main(["create-super-admin", "--member-id", "ADMIN-09", "--email", "not-an-email", "--name", "Admin"]) == 1
    assert "email" in capsys.readouterr().err


# reset-super-admin-password ----------------------------------------------------------------------------------
import os  # noqa: E402
import subprocess  # noqa: E402
import sys  # noqa: E402
from pathlib import Path  # noqa: E402

NEW_PASSWORD = "Fresh-Recovery-2027!"
OLD_PASSWORD = "Correct-Horse-42!"  # make_user's default
# Columns a password reset may change; every other column must be exactly as before.
CHANGED = ("password_hash", "password_changed_at", "updated_at", "failed_login_count", "must_change_password")


def snapshot(sql, user_id):
    keys = ", ".join(f"'{column}'" for column in CHANGED)
    return sql(f"SELECT to_jsonb(u) - ARRAY[{keys}] FROM users u WHERE id = %s", (user_id,), fetch="one")[0]


async def test_reset_changes_only_the_password_and_signs_out_every_session(client, sql, make_user):
    import httpx

    from app.main import app

    admin, _ = make_user("super_admin", member_id="ROOT-1", email="root@example.test", must_change_password=True)
    sql("UPDATE users SET failed_login_count = 4 WHERE id = %s", (admin["id"],))
    await client.login("ROOT-1", OLD_PASSWORD)
    # A second device with its own session.
    transport = httpx.ASGITransport(app=app, client=("127.0.0.2", 50001))
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as other_http:
        from tests.conftest import ApiClient

        other = ApiClient(other_http)
        await other.login("ROOT-1", OLD_PASSWORD)
        assert sql("SELECT count(*) FROM sessions WHERE user_id = %s", (admin["id"],), fetch="one")[0] == 2
        sql(
            "INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at) VALUES (gen_random_uuid(), %s, 'h', NOW() + INTERVAL '1 hour')",
            (admin["id"],),
        )
        before = snapshot(sql, admin["id"])

        done = await cli.reset_super_admin_password(password=NEW_PASSWORD, member_id="root-1")
        assert done["member_id"] == "ROOT-1" and done["sessions_signed_out"] == 2

        # Everything except the password fields is unchanged: role, permissions, status, name, email, IDs.
        assert snapshot(sql, admin["id"]) == before
        must_change, failures, changed_at, password_hash = sql(
            "SELECT must_change_password, failed_login_count, password_changed_at, password_hash FROM users WHERE id = %s",
            (admin["id"],),
            fetch="one",
        )
        assert must_change is False and failures == 0 and changed_at is not None
        assert NEW_PASSWORD not in password_hash and password_hash.startswith("scrypt:")
        # Sessions and unused reset links are gone; both old cookies are now signed out.
        assert sql("SELECT count(*) FROM sessions WHERE user_id = %s", (admin["id"],), fetch="one")[0] == 0
        assert sql("SELECT count(*) FROM password_reset_tokens WHERE user_id = %s AND used_at IS NULL", (admin["id"],), fetch="one")[0] == 0
        assert (await client.get("/api/v1/auth/me")).status_code == 401
        assert (await other.get("/api/v1/auth/me")).status_code == 401

    # Audit row, without the password.
    details = sql("SELECT details FROM activity_logs WHERE action = 'staff.password_reset' AND entity_id = %s", (admin["id"],), fetch="one")[0]
    assert details == {"memberId": "ROOT-1", "source": "app.cli reset-super-admin-password", "sessionsSignedOut": 2, "database": "local"}
    assert NEW_PASSWORD not in str(sql("SELECT details FROM activity_logs"))

    # Old password refused, new one signs in with the same permissions.
    refused = await client.post("/api/v1/auth/login", json={"identifier": "ROOT-1", "password": OLD_PASSWORD})
    assert refused.status_code == 401
    signed_in = await client.login("ROOT-1", NEW_PASSWORD)
    assert "platform:super-admin" in signed_in["permissions"]


async def test_reset_refuses_accounts_that_are_not_super_administrators(sql, make_user):
    make_user("super_admin", member_id="ROOT-1")
    staff, _ = make_user("administrator", member_id="STAFF-1", email="staff@example.test")
    student, _ = make_user("student", member_id="STU-1")
    for member_id in ("STAFF-1", "STU-1", "NOBODY"):
        with pytest.raises(cli.CommandError, match="No super administrator"):
            await cli.reset_super_admin_password(password=NEW_PASSWORD, member_id=member_id)
    with pytest.raises(cli.CommandError, match="No super administrator"):
        await cli.reset_super_admin_password(password=NEW_PASSWORD, email="staff@example.test")
    hashes = {row[0] for row in sql("SELECT password_hash FROM users WHERE id IN (%s, %s)", (staff["id"], student["id"]))}
    assert all(NEW_PASSWORD not in value for value in hashes)
    assert sql("SELECT count(*) FROM activity_logs WHERE action = 'staff.password_reset'", fetch="one")[0] == 0


async def test_reset_chooses_the_only_super_admin_and_asks_when_there_are_several(sql, make_user):
    with pytest.raises(cli.CommandError, match="no super administrator account"):
        await cli.reset_super_admin_password(password=NEW_PASSWORD)
    first, _ = make_user("super_admin", member_id="ROOT-1", email="root1@example.test")
    assert (await cli.reset_super_admin_password(password=NEW_PASSWORD))["id"] == first["id"]
    make_user("super_admin", member_id="ROOT-2", email="root2@example.test")
    with pytest.raises(cli.CommandError, match=r"several super administrators \(ROOT-1, ROOT-2\)"):
        await cli.reset_super_admin_password(password="Another-Recovery-2027!")
    by_email = await cli.reset_super_admin_password(password="Another-Recovery-2027!", email="ROOT2@example.test")
    assert by_email["member_id"] == "ROOT-2"


async def test_reset_works_for_a_suspended_super_admin_without_changing_the_status(sql, make_user):
    admin, _ = make_user("super_admin", member_id="ROOT-1", status="suspended")
    await cli.reset_super_admin_password(password=NEW_PASSWORD, member_id="ROOT-1")
    assert sql("SELECT status FROM users WHERE id = %s", (admin["id"],), fetch="one")[0] == "suspended"


async def test_reset_enforces_the_password_policy_and_a_new_password(make_user):
    make_user("super_admin", member_id="ROOT-1", name="Club Root")
    for weak in ("short", "7-chars", "Root-1-Password-2027!", "clubroot2027", "football"):
        with pytest.raises(cli.CommandError, match="policy"):
            await cli.reset_super_admin_password(password=weak, member_id="ROOT-1")
    with pytest.raises(cli.CommandError, match="different from the current"):
        await cli.reset_super_admin_password(password=OLD_PASSWORD, member_id="ROOT-1")


def test_reset_arguments(capsys):
    with pytest.raises(SystemExit):
        cli.parse(["reset-super-admin-password", "--member-id", "A", "--email", "a@b.test"])
    assert "not allowed with" in capsys.readouterr().err
    assert cli.parse(["reset-super-admin-password"]).member_id is None


def run_cli(env_overrides: dict, stdin: str) -> subprocess.CompletedProcess:
    env = {**os.environ, "ENV_FILE": "/nonexistent.env", **env_overrides}
    return subprocess.run(  # noqa: S603
        [sys.executable, "-m", "app.cli", "reset-super-admin-password", "--member-id", "ROOT-1", "--password-stdin"],
        input=stdin,
        capture_output=True,
        text=True,
        cwd=Path(__file__).resolve().parents[1],
        env=env,
        timeout=120,
        check=False,
    )


@pytest.mark.parametrize("configuration", ["local", "online"])
def test_command_end_to_end_with_local_or_online_database_settings(configuration, sql, make_user, db_url):
    """The real command in a separate process: with DATABASE_URL only (local), and with ONLINE_DATABASE_URL set
    while DATABASE_URL points nowhere (online), so the hosted URL is the one used."""
    admin, _ = make_user("super_admin", member_id="ROOT-1")
    env = (
        {"DATABASE_URL": db_url, "ONLINE_DATABASE_URL": ""}
        if configuration == "local"
        else {"DATABASE_URL": "postgresql://nobody:x@127.0.0.1:9/unused", "ONLINE_DATABASE_URL": db_url}
    )
    result = run_cli(env, NEW_PASSWORD + "\n")
    assert result.returncode == 0, result.stderr
    assert f"Database: {configuration} (127.0.0.1:" in result.stdout
    assert "Password changed for ROOT-1; 0 session(s) signed out." in result.stdout
    assert NEW_PASSWORD not in result.stdout + result.stderr
    details = sql("SELECT details FROM activity_logs WHERE action = 'staff.password_reset' AND entity_id = %s", (admin["id"],), fetch="one")[0]
    assert details["database"] == configuration

    weak = run_cli(env, "weak\n")
    assert weak.returncode == 1 and "does not meet the policy" in weak.stderr


def test_interactive_prompt_hides_the_password_and_requires_it_twice(sql, make_user, db_url):
    """The operator types the password at a real (pseudo) terminal: it is asked twice, never echoed, and a
    mismatch changes nothing."""
    import fcntl
    import pty
    import select
    import termios
    import time

    admin, _ = make_user("super_admin", member_id="ROOT-1")

    def run(answers: list[str]) -> tuple[int, str]:
        master, slave = pty.openpty()

        def controlling_terminal():
            os.setsid()
            fcntl.ioctl(slave, termios.TIOCSCTTY, 0)

        process = subprocess.Popen(  # noqa: S603
            [sys.executable, "-m", "app.cli", "reset-super-admin-password", "--member-id", "ROOT-1"],
            stdin=slave,
            stdout=slave,
            stderr=slave,
            cwd=Path(__file__).resolve().parents[1],
            env={**os.environ, "ENV_FILE": "/nonexistent.env", "DATABASE_URL": db_url, "ONLINE_DATABASE_URL": ""},
            preexec_fn=controlling_terminal,  # noqa: PLW1509 - test only, single-threaded spawn
        )
        os.close(slave)
        output, pending = b"", list(answers)
        deadline = time.monotonic() + 120
        while time.monotonic() < deadline:
            ready, _, _ = select.select([master], [], [], 0.2)
            if ready:
                try:
                    chunk = os.read(master, 1024)
                except OSError:
                    break
                if not chunk:
                    break
                output += chunk
                # Answer each password prompt once it is shown (getpass discards anything typed earlier).
                prompts = output.count(b"New password for") + output.count(b"Repeat the password:")
                if pending and prompts > len(answers) - len(pending) and output.rstrip().endswith(b":"):
                    os.write(master, (pending.pop(0) + "\n").encode())
            elif process.poll() is not None:
                break
        process.wait(timeout=30)
        os.close(master)
        return process.returncode, output.decode(errors="replace")

    code, output = run([NEW_PASSWORD, "Different-Password-2027!"])
    assert code == 1 and "do not match" in output
    assert sql("SELECT count(*) FROM activity_logs WHERE action = 'staff.password_reset'", fetch="one")[0] == 0

    code, output = run([NEW_PASSWORD, NEW_PASSWORD])
    assert code == 0, output
    assert "New password for ROOT-1:" in output and "Repeat the password:" in output
    assert NEW_PASSWORD not in output  # never echoed or printed
    assert sql("SELECT count(*) FROM activity_logs WHERE action = 'staff.password_reset' AND entity_id = %s", (admin["id"],), fetch="one")[0] == 1


def test_if_missing_creates_once_then_does_nothing(sql, db_url):
    """First-run scripts call create-super-admin --if-missing on every run: it creates the account once and
    afterwards exits 0 without asking for a password."""

    def create(stdin: str) -> subprocess.CompletedProcess:
        return subprocess.run(  # noqa: S603
            [sys.executable, "-m", "app.cli", "create-super-admin", "--if-missing", "--password-stdin",
             "--member-id", "ADMIN-01", "--email", "admin@example.test", "--name", "Club Administrator"],
            input=stdin, capture_output=True, text=True, cwd=Path(__file__).resolve().parents[1],
            env={**os.environ, "ENV_FILE": "/nonexistent.env", "DATABASE_URL": db_url, "ONLINE_DATABASE_URL": ""},
            timeout=120, check=False,
        )  # fmt: skip

    assert cli.main(["has-super-admin"]) == 3
    first = create(PASSWORD + "\n")
    assert first.returncode == 0, first.stderr
    assert "Created super administrator ADMIN-01" in first.stdout and PASSWORD not in first.stdout + first.stderr
    again = create("")  # no password available: it must not ask
    assert again.returncode == 0, again.stderr
    assert "A super administrator already exists (ADMIN-01); nothing to do." in again.stdout
    assert sql("SELECT count(*) FROM users WHERE role_key = 'super_admin'", fetch="one")[0] == 1
    assert cli.main(["has-super-admin"]) == 0
