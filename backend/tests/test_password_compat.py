"""Cross-check the existing Node scrypt hash format using stdlib and Node."""

import subprocess
import unittest

from app.core.security import hash_node_scrypt, verify_node_scrypt


class NodeScryptCompatibilityTests(unittest.TestCase):
    def test_python_reads_node_hash_and_node_reads_python_hash(self):
        password = "Cross-language sample password 2026!"
        node_hash = subprocess.check_output(
            [
                "node",
                "--input-type=module",
                "-e",
                "import crypto from 'node:crypto'; import {promisify} from 'node:util'; "
                "const scrypt=promisify(crypto.scrypt); const salt='00112233445566778899aabbccddeeff'; "
                "const d=await scrypt(process.argv[1],salt,64); "
                "process.stdout.write(`scrypt:${salt}:${Buffer.from(d).toString('hex')}`);",
                password,
            ],
            text=True,
        )
        self.assertTrue(verify_node_scrypt(password, node_hash))
        self.assertFalse(verify_node_scrypt(password + "x", node_hash))

        python_hash = hash_node_scrypt(password, "ffeeddccbbaa99887766554433221100")
        node_verification = subprocess.check_output(
            [
                "node",
                "--input-type=module",
                "-e",
                "import crypto from 'node:crypto'; import {promisify} from 'node:util'; "
                "const scrypt=promisify(crypto.scrypt); const [alg,salt,hex]=process.argv[1].split(':'); "
                "const d=Buffer.from(await scrypt(process.argv[2],salt,64)); "
                "process.stdout.write(String(alg==='scrypt' && crypto.timingSafeEqual(d,Buffer.from(hex,'hex'))));",
                python_hash,
                password,
            ],
            text=True,
        )
        self.assertEqual(node_verification, "true")


if __name__ == "__main__":
    unittest.main()


async def test_password_hashing_concurrency_is_bounded(monkeypatch):
    """Concurrent verifications never exceed the per-process limit (memory/CPU guard for login storms)."""
    import asyncio
    import threading
    import time

    from app.core import passwords

    monkeypatch.setattr(passwords, "_slots", asyncio.Semaphore(2))
    active, peak, lock = 0, 0, threading.Lock()

    def slow_verify(password, stored):
        nonlocal active, peak
        with lock:
            active += 1
            peak = max(peak, active)
        time.sleep(0.05)
        with lock:
            active -= 1
        return False

    monkeypatch.setattr(passwords, "verify_node_scrypt", slow_verify)
    await asyncio.gather(*(passwords.verify_password("x", "scrypt:stored") for _ in range(10)))
    assert peak == 2


def test_the_password_rule_is_only_a_minimum_of_eight_characters():
    from app.core.passwords import password_problems, temporary_password

    assert password_problems("abcdefg") == ["Use at least 8 characters."]
    for accepted in ("abcdefgh", "12345678", "ROOT-1-pass"):
        assert password_problems(accepted, ["ROOT-1", "Club Root"]) == []
    assert password_problems("x" * 129) == ["Use at most 128 characters."]
    assert password_problems(temporary_password()) == []
