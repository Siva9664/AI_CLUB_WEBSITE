"""GPG public-key encryption of backup files and decryption for restore checks. No shell is involved."""

import subprocess
import tempfile
from pathlib import Path

from app.services.backup.config import ToolMissing, anchored, find_tool, get_config, recipient_file, secret_key_file

QUIET = ["--batch", "--quiet", "--no-tty", "--yes"]


class CryptoError(RuntimeError):
    pass


def _run(args: list[str], what: str) -> subprocess.CompletedProcess:
    try:
        return subprocess.run(args, capture_output=True, text=True, check=True, timeout=1800)  # noqa: S603
    except subprocess.CalledProcessError as error:
        raise CryptoError(f"{what} failed: {(error.stderr or '').strip()[:300]}") from None
    except (OSError, subprocess.TimeoutExpired) as error:
        raise CryptoError(f"{what} failed: {type(error).__name__}") from None


def key_fingerprint(public_key: Path) -> str:
    out = _run([find_tool("gpg"), "--batch", "--quiet", "--with-colons", "--show-keys", str(public_key)], "Reading the public key").stdout
    for line in out.splitlines():
        if line.startswith("fpr:"):
            return line.split(":")[9]
    raise CryptoError("The recipient file does not contain a public key.")


def prepare() -> tuple[Path | None, str | None]:
    """Validate the encryption settings; (recipient file, fingerprint) or (None, None) when unencrypted."""
    from app.services.backup.config import encryption_required

    recipient = recipient_file()
    if recipient is None:
        if encryption_required():
            raise CryptoError("BACKUP_ENCRYPTION=required but BACKUP_GPG_RECIPIENT_FILE is not set.")
        return None, None
    if not recipient.is_file():
        raise CryptoError("BACKUP_GPG_RECIPIENT_FILE is not readable.")
    try:
        return recipient, key_fingerprint(recipient)
    except ToolMissing as error:
        raise CryptoError(str(error)) from None


def encrypt_file(source: Path, recipient: Path) -> Path:
    """Encrypt to ``source.gpg`` and remove the plaintext."""
    target = source.with_name(source.name + ".gpg")
    with tempfile.TemporaryDirectory() as home:
        _run(
            [
                find_tool("gpg"),
                "--homedir",
                home,
                *QUIET,
                "--trust-model",
                "always",
                "--recipient-file",
                str(recipient),
                "--compress-algo",
                "none",
                "--output",
                str(target),
                "--encrypt",
                str(source),
            ],
            f"Encrypting {source.name}",
        )
    source.unlink()
    return target


class Decryptor:
    """A temporary keyring holding the backup secret key; decrypts files and is removed on close."""

    def __init__(self) -> None:
        key = secret_key_file()
        if key is None:
            raise CryptoError("The backup secret key is not available.")
        self._dir = tempfile.TemporaryDirectory()
        self.home = Path(self._dir.name)
        try:
            _run([find_tool("gpg"), "--homedir", str(self.home), *QUIET, "--import", str(key)], "Importing the backup secret key")
        except Exception:
            self._dir.cleanup()
            raise

    def decrypt(self, source: Path, target: Path) -> None:
        passphrase = anchored(get_config().gpg_passphrase_file)
        extra = ["--pinentry-mode", "loopback", "--passphrase-file", str(passphrase)] if passphrase else []
        _run(
            [find_tool("gpg"), "--homedir", str(self.home), *QUIET, *extra, "--output", str(target), "--decrypt", str(source)],
            f"Decrypting {source.name}",
        )

    def close(self) -> None:
        self._dir.cleanup()

    def __enter__(self) -> "Decryptor":
        return self

    def __exit__(self, *exc: object) -> None:
        self.close()
