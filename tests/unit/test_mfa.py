"""TOTP (Google Authenticator), recovery codes, secret encryption, challenges."""

from __future__ import annotations

import uuid

import jwt
import pytest

from app.config import Settings
from app.errors import AppError
from app.security import create_mfa_challenge_token, decode_mfa_challenge_token
from app.totp import (
    build_otpauth_uri,
    decrypt_totp_secret,
    encrypt_totp_secret,
    generate_recovery_codes,
    generate_totp_secret,
    hash_recovery_code,
    match_recovery_code,
    totp_code,
    verify_totp,
)

# RFC 4226 Appendix D secret (ASCII "12345678901234567890").
RFC_SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"


def test_totp_matches_the_rfc_4226_vector() -> None:
    # Count 1 (t=59s) is 94287082 for 8 digits -> 287082 for 6.
    assert totp_code(RFC_SECRET, at=59) == "287082"


def test_totp_accepts_one_step_of_clock_skew() -> None:
    code = totp_code(RFC_SECRET, at=1000)
    assert verify_totp(RFC_SECRET, code, at=1000) is not None
    assert verify_totp(RFC_SECRET, code, at=1000 + 30) is not None
    assert verify_totp(RFC_SECRET, code, at=1000 + 90) is None


def test_totp_rejects_a_replayed_step() -> None:
    code = totp_code(RFC_SECRET, at=1000)
    step = verify_totp(RFC_SECRET, code, at=1000)
    assert step is not None
    assert verify_totp(RFC_SECRET, code, at=1000, last_used_step=step) is None


def test_totp_rejects_garbage() -> None:
    for bad in ("", "12345", "1234567", "abcdef", "12 34 5x"):
        assert verify_totp(RFC_SECRET, bad) is None


def test_generated_secret_is_base32_and_unique() -> None:
    first = generate_totp_secret()
    second = generate_totp_secret()
    assert first != second
    assert first == first.upper()
    assert len(first) == 32  # 20 bytes in base32 without padding
    assert totp_code(first) != ""


def test_otpauth_uri_carries_secret_and_issuer() -> None:
    uri = build_otpauth_uri("ABC234", issuer="MyStore", account="founder@example.com")
    assert uri.startswith("otpauth://totp/MyStore:founder%40example.com?")
    assert "secret=ABC234" in uri
    assert "issuer=MyStore" in uri


def test_recovery_codes_are_one_time_and_normalized() -> None:
    codes = generate_recovery_codes()
    assert len(codes) == 8
    assert len(set(codes)) == 8
    hashes = [hash_recovery_code(code) for code in codes]
    # Case and separators do not matter when the founder types it back in.
    typed = codes[0].upper().replace("-", " ")
    matched = match_recovery_code(typed, hashes)
    assert matched == hashes[0]
    assert match_recovery_code(codes[0], hashes[1:]) is None


def test_secret_encryption_round_trip_and_wrong_key() -> None:
    settings = Settings(jwt_secret="x" * 64)
    stored = encrypt_totp_secret(RFC_SECRET, settings)
    assert stored != RFC_SECRET
    assert stored.startswith("enc:v1:")
    assert decrypt_totp_secret(stored, settings) == RFC_SECRET

    with pytest.raises(AppError) as caught:
        decrypt_totp_secret(stored, Settings(jwt_secret="y" * 64))
    assert caught.value.code == "MFA_SECRET_UNREADABLE"


def test_plaintext_secret_is_tolerated_for_manual_db_edits() -> None:
    assert decrypt_totp_secret(RFC_SECRET, Settings(jwt_secret="x" * 64)) == RFC_SECRET


def test_mfa_challenge_token_round_trip_and_scope() -> None:
    settings = Settings(jwt_secret="z" * 64)
    user_id = uuid.uuid4()
    token = create_mfa_challenge_token(user_id, settings)
    assert decode_mfa_challenge_token(token, settings) == user_id

    access_like = jwt.encode(
        {"sub": str(user_id), "scope": "access", "exp": 9_999_999_999},
        settings.jwt_secret,
        algorithm=settings.jwt_algorithm,
    )
    with pytest.raises(jwt.InvalidTokenError):
        decode_mfa_challenge_token(access_like, settings)
    with pytest.raises(jwt.PyJWTError):
        decode_mfa_challenge_token(token, Settings(jwt_secret="w" * 64))
