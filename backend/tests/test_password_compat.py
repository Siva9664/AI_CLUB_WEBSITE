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
