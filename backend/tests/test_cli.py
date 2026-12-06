"""Operator command that creates the first super administrator (replaces the retired Express bootstrap)."""

import io

import pytest

from app import cli

PASSWORD = "Strong-Bootstrap-2026"


async def test_creates_the_first_super_admin_who_can_sign_in(client, sql):
    user_id = await cli.create_super_admin(member_id="ADMIN-01", email="Club.Admin@Example.test", name="Club Administrator",
                                           password=PASSWORD, additional=False)
    row = sql("SELECT member_id, email, role, role_key, status, permissions, must_change_password, password_hash FROM users WHERE id = %s",
              (user_id,), fetch="one")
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
    monkeypatch.setattr("sys.stdin", io.StringIO("Admin-01-Password-2026\n"))
    with pytest.raises(cli.CommandError, match="policy"):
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
