"""UPI field encryption, validation, masking and step-up tokens."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

import jwt
import pytest

from app.config import Settings
from app.field_crypto import (
    UpiDecryptError,
    decrypt_upi_from_row,
    decrypt_upi_id,
    encrypt_upi_id,
    upi_blind_index,
)
from app.security import (
    create_mfa_challenge_token,
    create_stepup_token,
    decode_stepup_token,
    mask_upi_id,
    validate_upi_id,
)

MERCHANT_A = uuid.uuid7()
MERCHANT_B = uuid.uuid7()
USER = uuid.uuid7()


def _settings(**overrides: object) -> Settings:
    values: dict[str, object] = {
        "app_env": "test",
        "jwt_secret": "unit-test-jwt-secret-32-bytes-minimum!!",
        "field_encryption_key": "unit-test-field-key-32-bytes-minimum!",
    }
    values.update(overrides)
    return Settings(**values)  # type: ignore[arg-type]


def test_encrypt_decrypt_roundtrip() -> None:
    settings = _settings()
    nonce, ciphertext = encrypt_upi_id("shop@okaxis", MERCHANT_A, settings)
    assert decrypt_upi_id(ciphertext, nonce, MERCHANT_A, settings) == "shop@okaxis"


def test_ciphertext_is_bound_to_the_row() -> None:
    settings = _settings()
    nonce, ciphertext = encrypt_upi_id("shop@okaxis", MERCHANT_A, settings)
    with pytest.raises(UpiDecryptError):
        decrypt_upi_id(ciphertext, nonce, MERCHANT_B, settings)


def test_tampered_ciphertext_fails_closed() -> None:
    settings = _settings()
    nonce, ciphertext = encrypt_upi_id("shop@okaxis", MERCHANT_A, settings)
    tampered = bytes([ciphertext[0] ^ 0xFF]) + ciphertext[1:]
    with pytest.raises(UpiDecryptError):
        decrypt_upi_id(tampered, nonce, MERCHANT_A, settings)


def test_wrong_key_fails_closed() -> None:
    nonce, ciphertext = encrypt_upi_id("shop@okaxis", MERCHANT_A, _settings())
    with pytest.raises(UpiDecryptError):
        decrypt_upi_id(
            ciphertext,
            nonce,
            MERCHANT_A,
            _settings(field_encryption_key="other-key-other-key-other-key-32b"),
        )


def test_blind_index_is_stable_and_keyed() -> None:
    settings = _settings()
    assert upi_blind_index("shop@okaxis", settings) == upi_blind_index("shop@okaxis", settings)
    assert upi_blind_index("shop@okaxis", settings) != upi_blind_index("other@okaxis", settings)
    assert upi_blind_index("shop@okaxis", settings) != upi_blind_index(
        "shop@okaxis", _settings(field_encryption_key="other-key-other-key-other-key-32b")
    )


def test_decrypt_from_row_handles_all_shapes() -> None:
    settings = _settings()
    nonce, ciphertext = encrypt_upi_id("shop@okaxis", MERCHANT_A, settings)
    encrypted = {"upi_ciphertext": ciphertext, "upi_nonce": nonce}
    assert decrypt_upi_from_row(encrypted, MERCHANT_A, settings) == "shop@okaxis"
    assert decrypt_upi_from_row(encrypted, MERCHANT_B, settings) is None
    assert decrypt_upi_from_row({"upi_id": "legacy@okaxis"}, MERCHANT_A, settings) == "legacy@okaxis"
    assert decrypt_upi_from_row({}, MERCHANT_A, settings) is None
    garbage = {"upi_ciphertext": b"\x00" * 32, "upi_nonce": b"\x00" * 12}
    assert decrypt_upi_from_row(garbage, MERCHANT_A, settings) is None


@pytest.mark.parametrize(
    "raw,expected",
    [
        ("shop@okaxis", "shop@okaxis"),
        ("  Shop.Name@OKHDFC ", "shop.name@okhdfc"),
        ("a1@okbizaxis", "a1@okbizaxis"),
    ],
)
def test_validate_upi_id_accepts(raw: str, expected: str) -> None:
    assert validate_upi_id(raw) == expected


@pytest.mark.parametrize(
    "raw",
    ["", "shop", "shop@", "@okaxis", "shop@x", ".shop@okaxis", "shop.@okaxis",
     "shop name@okaxis", "shop@@okaxis", "s@okaxis"],
)
def test_validate_upi_id_rejects(raw: str) -> None:
    with pytest.raises(ValueError):
        validate_upi_id(raw)


def test_mask_upi_id() -> None:
    assert mask_upi_id("shop@okaxis") == "sh***@okaxis"
    assert mask_upi_id(None) is None
    assert mask_upi_id("") is None


def test_stepup_token_roundtrip_and_scope() -> None:
    settings = _settings()
    token = create_stepup_token(USER, MERCHANT_A, settings)
    assert decode_stepup_token(token, settings, merchant_id=MERCHANT_A) == USER
    with pytest.raises(jwt.InvalidTokenError):
        decode_stepup_token(token, settings, merchant_id=MERCHANT_B)
    mfa_token = create_mfa_challenge_token(USER, settings)
    with pytest.raises(jwt.InvalidTokenError):
        decode_stepup_token(mfa_token, settings, merchant_id=MERCHANT_A)


def test_stepup_token_expires() -> None:
    settings = _settings()
    issued_long_ago = datetime.now(UTC) - timedelta(hours=1)
    token = create_stepup_token(USER, MERCHANT_A, settings, now=issued_long_ago)
    with pytest.raises(jwt.InvalidTokenError):
        decode_stepup_token(token, settings, merchant_id=MERCHANT_A)


def test_finance_payload_never_leaks_ciphertext() -> None:
    from app.domains.merchants.service import _finance_payload

    settings = _settings()
    nonce, ciphertext = encrypt_upi_id("shop@okaxis", MERCHANT_A, settings)
    row = {
        "merchant_id": MERCHANT_A,
        "upi_ciphertext": ciphertext,
        "upi_nonce": nonce,
        "upi_blind_idx": upi_blind_index("shop@okaxis", settings),
        "upi_payee_name": "Sharma",
        "upi_locked": False,
        "upi_qr_paused": False,
        "pending_upi_ciphertext": None,
        "pending_upi_nonce": None,
        "pending_activates_at": None,
        "upi_changed_at": None,
        "gst_enabled": False,
        "invoice_prefix": "INV",
        "updated_at": None,
    }
    payload = _finance_payload(row, settings, MERCHANT_A)
    assert payload["upi_id"] == "shop@okaxis"
    assert payload["upi_status"] == "active"
    for leaked in ("upi_ciphertext", "upi_nonce", "upi_blind_idx", "pending_upi_ciphertext"):
        assert leaked not in payload

    unreadable = {**row, "upi_ciphertext": b"\x01" * 40, "upi_nonce": b"\x02" * 12}
    assert _finance_payload(unreadable, settings, MERCHANT_A)["upi_status"] == "unreadable"

    pending_nonce, pending_ct = encrypt_upi_id("new@okaxis", MERCHANT_A, settings)
    activates = datetime.now(UTC) + timedelta(hours=24)
    pending = {
        **row,
        "upi_ciphertext": None,
        "upi_nonce": None,
        "pending_upi_ciphertext": pending_ct,
        "pending_upi_nonce": pending_nonce,
        "pending_activates_at": activates,
    }
    pending_payload = _finance_payload(pending, settings, MERCHANT_A)
    assert pending_payload["upi_status"] == "pending"
    assert pending_payload["upi_pending_masked"] == "ne***@okaxis"
    assert pending_payload["upi_id"] is None
