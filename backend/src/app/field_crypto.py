"""Field-level encryption for merchant UPI IDs.

AES-256-GCM with row-bound AAD: the ciphertext only decrypts for the exact
``merchant_finance_profiles`` row it was written for, so copying one shop's
ciphertext into another shop's row (or tampering with it after a database
leak) fails closed. A keyed blind index (HMAC-SHA256) supports uniqueness
lookups without storing the plaintext or an unsalted hash of a low-entropy
identifier.

Keys are derived with HKDF from ``FIELD_ENCRYPTION_KEY`` (see
``Settings.field_key_material``) using domain-separation labels, so the
encryption key and the blind-index key are independent.
"""

from __future__ import annotations

import hashlib
import hmac
import os
import uuid
from typing import Any

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.hashes import SHA256
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

from app.config import Settings

KEY_VERSION = 1
_NONCE_BYTES = 12


class UpiDecryptError(ValueError):
    """Stored UPI ciphertext cannot be read (tamper, wrong row, wrong key)."""


def _derive_key(settings: Settings, info: bytes) -> bytes:
    hkdf = HKDF(algorithm=SHA256(), length=32, salt=None, info=info)
    return hkdf.derive(settings.field_key_material.encode("utf-8"))


def _aad(merchant_id: uuid.UUID) -> bytes:
    return f"merchant_finance_profiles|{merchant_id}|upi_id|v{KEY_VERSION}".encode()


def encrypt_upi_id(
    upi_id: str, merchant_id: uuid.UUID, settings: Settings
) -> tuple[bytes, bytes]:
    """Return ``(nonce, ciphertext)`` for storage."""
    nonce = os.urandom(_NONCE_BYTES)
    aesgcm = AESGCM(_derive_key(settings, b"mystore-upi-field-enc:v1"))
    ciphertext = aesgcm.encrypt(nonce, upi_id.encode("utf-8"), _aad(merchant_id))
    return nonce, ciphertext


def decrypt_upi_id(
    ciphertext: bytes, nonce: bytes, merchant_id: uuid.UUID, settings: Settings
) -> str:
    """Decrypt a stored UPI ID. Raises :class:`UpiDecryptError` on any mismatch."""
    aesgcm = AESGCM(_derive_key(settings, b"mystore-upi-field-enc:v1"))
    try:
        plaintext = aesgcm.decrypt(nonce, ciphertext, _aad(merchant_id))
    except InvalidTag as exc:
        raise UpiDecryptError("UPI ciphertext does not authenticate for this row") from exc
    return plaintext.decode("utf-8")


def decrypt_upi_from_row(row: Any, merchant_id: uuid.UUID, settings: Settings) -> str | None:
    """Best-effort plaintext from a finance/payee row; None when unavailable.

    Handles both the encrypted columns and (during the 0053→0054 rollout)
    the legacy plaintext column. Never raises: an unreadable ciphertext
    means the buyer UI hides the QR rather than failing the whole page.
    """
    ciphertext = row.get("upi_ciphertext") if hasattr(row, "get") else None
    nonce = row.get("upi_nonce") if hasattr(row, "get") else None
    if ciphertext and nonce:
        try:
            return decrypt_upi_id(bytes(ciphertext), bytes(nonce), merchant_id, settings)
        except UpiDecryptError:
            return None
    legacy = row.get("upi_id") if hasattr(row, "get") else None
    return legacy or None


def upi_blind_index(upi_id: str, settings: Settings) -> bytes:
    """Keyed fingerprint of the normalized VPA for uniqueness checks."""
    key = _derive_key(settings, b"mystore-upi-blind:v1")
    mac = hmac.new(key, upi_id.encode("utf-8"), hashlib.sha256)
    return mac.digest()
