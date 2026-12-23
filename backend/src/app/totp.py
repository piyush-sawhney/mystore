"""Google Authenticator support: RFC 6238 TOTP, otpauth URIs and recovery codes.

Secrets are encrypted at rest with a key derived from ``MFA_SECRET_KEY`` (or
``JWT_SECRET`` when unset) so a database-only leak does not hand over second
factors. Recovery codes are stored as SHA-256 hashes - they are one-time.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import re
import secrets
import struct
import time
from urllib.parse import quote, urlencode

from cryptography.fernet import Fernet, InvalidToken

from app.config import Settings
from app.errors import AppError

TOTP_STEP_SECONDS = 30
TOTP_DIGITS = 6
TOTP_WINDOW = 1  # accept one 30s step of clock skew on either side
RECOVERY_CODE_COUNT = 8

_SECRET_BYTES = 20  # 160-bit secret, as recommended by RFC 4226
_ENC_PREFIX = "enc:v1:"


def generate_totp_secret() -> str:
    """A fresh base32 secret (no padding), the format authenticator apps want."""
    return base64.b32encode(secrets.token_bytes(_SECRET_BYTES)).decode("ascii").rstrip("=")


def _hotp(secret: str, counter: int) -> str:
    key = base64.b32decode(secret.upper() + "=" * (-len(secret) % 8))
    digest = hmac.new(key, struct.pack(">Q", counter), hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    value = struct.unpack(">I", digest[offset : offset + 4])[0] & 0x7FFFFFFF
    return str(value % 10**TOTP_DIGITS).zfill(TOTP_DIGITS)


def counter_at(at: float | None = None) -> int:
    return int((time.time() if at is None else at) // TOTP_STEP_SECONDS)


def totp_code(secret: str, *, at: float | None = None) -> str:
    """The current code - used by tests and by nothing else."""
    return _hotp(secret, counter_at(at))


def verify_totp(
    secret: str,
    code: str,
    *,
    at: float | None = None,
    last_used_step: int | None = None,
) -> int | None:
    """Return the matched time step, or None.

    ``last_used_step`` rejects replay: a code that already completed a login
    (or was used to enable MFA) cannot be used again in its 30s window.
    """
    normalized = "".join(code.split())
    if len(normalized) != TOTP_DIGITS or not normalized.isdigit():
        return None
    current = counter_at(at)
    for step in range(current - TOTP_WINDOW, current + TOTP_WINDOW + 1):
        if last_used_step is not None and step <= last_used_step:
            continue
        if hmac.compare_digest(_hotp(secret, step), normalized):
            return step
    return None


def build_otpauth_uri(secret: str, *, issuer: str, account: str) -> str:
    """The otpauth:// URI Google Authenticator reads from the QR code."""
    label = f"{quote(issuer)}:{quote(account)}"
    query = urlencode(
        {
            "secret": secret,
            "issuer": issuer,
            "algorithm": "SHA1",
            "digits": TOTP_DIGITS,
            "period": TOTP_STEP_SECONDS,
        }
    )
    return f"otpauth://totp/{label}?{query}"


# ---------------------------------------------------------------------------
# Recovery codes.
# ---------------------------------------------------------------------------


def normalize_recovery_code(code: str) -> str:
    return re.sub(r"[^a-z0-9]", "", code.lower())


def generate_recovery_codes() -> list[str]:
    codes: list[str] = []
    for _ in range(RECOVERY_CODE_COUNT):
        raw = secrets.token_hex(5)
        codes.append(f"{raw[:5]}-{raw[5:]}")
    return codes


def hash_recovery_code(code: str) -> str:
    return hashlib.sha256(normalize_recovery_code(code).encode("utf-8")).hexdigest()


def match_recovery_code(code: str, hashes: list[str]) -> str | None:
    """Return the matching stored hash (constant time), or None."""
    digest = hash_recovery_code(code)
    for stored in hashes:
        if hmac.compare_digest(stored, digest):
            return stored
    return None


# ---------------------------------------------------------------------------
# Secret encryption at rest.
# ---------------------------------------------------------------------------


def _fernet(settings: Settings) -> Fernet:
    material = settings.mfa_key_material.encode("utf-8")
    return Fernet(base64.urlsafe_b64encode(hashlib.sha256(material).digest()))


def encrypt_totp_secret(secret: str, settings: Settings) -> str:
    return _ENC_PREFIX + _fernet(settings).encrypt(secret.encode("utf-8")).decode("ascii")


def decrypt_totp_secret(stored: str, settings: Settings) -> str:
    if not stored.startswith(_ENC_PREFIX):
        # Tolerate a plaintext secret written by hand in the database.
        return stored
    try:
        return _fernet(settings).decrypt(stored[len(_ENC_PREFIX) :].encode("ascii")).decode("utf-8")
    except InvalidToken as exc:
        raise AppError(
            500,
            "MFA_SECRET_UNREADABLE",
            "Two-factor check failed",
            "The MFA encryption key changed. Reset the authenticator from Settings.",
        ) from exc
