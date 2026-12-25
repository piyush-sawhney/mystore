from __future__ import annotations

import re
import secrets
import time
import uuid
from datetime import UTC, datetime
from decimal import ROUND_HALF_UP, Decimal
from typing import Any
from urllib.parse import quote, urlencode

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError

from app.config import Settings

# Pinned explicitly: library defaults are a moving target (OWASP Argon2id
# profile m=64MiB, t=3, p=4) and login latency/memory must not drift silently.
_PASSWORD_HASHER = PasswordHasher(time_cost=3, memory_cost=65536, parallelism=4)
_E164_RE = re.compile(r"^\+[1-9][0-9]{6,14}$")
_GSTIN_RE = re.compile(r"^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$")
_SLUG_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")

RESERVED_SLUGS: frozenset[str] = frozenset(
    {
        "api", "app", "admin", "login", "signup", "logout", "dashboard", "settings",
        "o", "order", "orders", "pay", "billing", "pricing", "support", "help",
        "terms", "privacy", "static", "assets", "www", "health", "status", "join",
        "public", "webhooks", "auth", "m", "i", "c", "u", "root",
        "start", "contact", "refund-policy", "shipping-policy", "faq", "about",
        "tools", "forgot-password", "reset-password", "verify-email",
        "cancel-upi-change",
    }
)


def utcnow() -> datetime:
    return datetime.now(UTC)


def new_uuid7() -> uuid.UUID:
    """Application-generated identifiers are time-ordered UUIDv7 (Python 3.14)."""
    return uuid.uuid7()


def hash_password(password: str) -> str:
    return _PASSWORD_HASHER.hash(password)


def verify_password(password: str, credential_hash: str) -> bool:
    try:
        return _PASSWORD_HASHER.verify(credential_hash, password)
    except VerifyMismatchError:
        return False
    except Exception:
        return False


def password_needs_rehash(credential_hash: str) -> bool:
    try:
        return _PASSWORD_HASHER.check_needs_rehash(credential_hash)
    except Exception:
        return True


def sha256_hex(value: str) -> str:
    import hashlib

    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def new_refresh_token() -> str:
    return secrets.token_urlsafe(48)


def new_public_token() -> str:
    return secrets.token_urlsafe(32)


def new_invite_token() -> str:
    return secrets.token_urlsafe(32)


def create_access_token(
    user_id: uuid.UUID,
    session_id: uuid.UUID,
    settings: Settings,
    *,
    now: datetime | None = None,
) -> str:
    issued = now or utcnow()
    payload = {
        "sub": str(user_id),
        "sid": str(session_id),
        "iat": int(issued.timestamp()),
        "exp": int(issued.timestamp()) + settings.access_token_ttl_seconds,
    }
    return jwt.encode(payload, settings.jwt_secret, algorithm=settings.jwt_algorithm)


def decode_access_token(token: str, settings: Settings) -> dict[str, Any]:
    return jwt.decode(
        token,
        settings.jwt_secret,
        algorithms=[settings.jwt_algorithm],
        options={"require": ["sub", "sid", "exp"]},
    )


MFA_CHALLENGE_TTL_SECONDS = 5 * 60


def create_mfa_challenge_token(
    user_id: uuid.UUID,
    settings: Settings,
    *,
    now: datetime | None = None,
) -> str:
    """Short-lived proof that the password step passed; exchanged for tokens."""
    issued = now or utcnow()
    payload = {
        "sub": str(user_id),
        "scope": "mfa",
        "iat": int(issued.timestamp()),
        "exp": int(issued.timestamp()) + MFA_CHALLENGE_TTL_SECONDS,
    }
    return jwt.encode(payload, settings.jwt_secret, algorithm=settings.jwt_algorithm)


def decode_mfa_challenge_token(token: str, settings: Settings) -> uuid.UUID:
    """Raises jwt.PyJWTError / ValueError on anything that is not a valid one."""
    claims = jwt.decode(
        token,
        settings.jwt_secret,
        algorithms=[settings.jwt_algorithm],
        options={"require": ["sub", "scope", "exp"]},
    )
    if claims.get("scope") != "mfa":
        raise jwt.InvalidTokenError("not an MFA challenge token")
    return uuid.UUID(str(claims["sub"]))


UPI_STEPUP_TTL_SECONDS = 5 * 60


def create_stepup_token(
    user_id: uuid.UUID,
    merchant_id: uuid.UUID,
    settings: Settings,
    *,
    now: datetime | None = None,
) -> str:
    """Proof of fresh re-authentication, scoped to one merchant's UPI edit.

    Issued after a password, TOTP or passkey check in the last few minutes;
    a stolen long-lived session alone is not enough to move payout details.
    """
    issued = now or utcnow()
    payload = {
        "sub": str(user_id),
        "merchant_id": str(merchant_id),
        "scope": "upi_stepup",
        "iat": int(issued.timestamp()),
        "exp": int(issued.timestamp()) + UPI_STEPUP_TTL_SECONDS,
    }
    return jwt.encode(payload, settings.jwt_secret, algorithm=settings.jwt_algorithm)


def decode_stepup_token(
    token: str, settings: Settings, *, merchant_id: uuid.UUID
) -> uuid.UUID:
    """Return the user id when the step-up token is valid for this merchant."""
    claims = jwt.decode(
        token,
        settings.jwt_secret,
        algorithms=[settings.jwt_algorithm],
        options={"require": ["sub", "merchant_id", "scope", "exp"]},
    )
    if claims.get("scope") != "upi_stepup":
        raise jwt.InvalidTokenError("not a step-up token")
    if str(claims["merchant_id"]) != str(merchant_id):
        raise jwt.InvalidTokenError("step-up token is for another shop")
    return uuid.UUID(str(claims["sub"]))


def normalize_phone(raw: str, default_country_code: str = "91") -> str:
    value = re.sub(r"[^\d+]", "", (raw or "").strip())
    if not value:
        raise ValueError("phone is empty")
    if value.startswith("00"):
        value = "+" + value[2:]
    if value.startswith("+"):
        digits = value[1:]
    else:
        digits = value
        if default_country_code == "91" and len(digits) == 10:
            digits = "91" + digits
        elif default_country_code == "91" and len(digits) == 11 and digits.startswith("0"):
            digits = "91" + digits[1:]
    if not re.fullmatch(r"[1-9][0-9]{6,14}", digits):
        raise ValueError("invalid E.164 phone")
    return "+" + digits


def slugify(value: str, max_len: int = 40) -> str:
    ascii_value = (
        value.lower()
        .replace("&", " and ")
        .replace("'", "")
        .replace("’", "")
    )
    ascii_value = re.sub(r"[^a-z0-9]+", "-", ascii_value).strip("-")
    ascii_value = re.sub(r"-{2,}", "-", ascii_value)
    ascii_value = ascii_value[:max_len].strip("-")
    if len(ascii_value) < 3:
        ascii_value = (ascii_value + "-shop").strip("-")
    return ascii_value


def is_valid_slug(slug: str) -> bool:
    return bool(_SLUG_RE.fullmatch(slug)) and 3 <= len(slug) <= 50


def is_reserved_slug(slug: str) -> bool:
    return slug in RESERVED_SLUGS


def slug_candidate(display_name: str, attempt: int = 0) -> str:
    base = slugify(display_name)
    if attempt == 0:
        return base
    suffix = f"-{attempt + 1}"
    return (base[: 50 - len(suffix)] + suffix).strip("-")


def validate_gstin(value: str) -> str:
    normalized = (value or "").strip().upper()
    if not _GSTIN_RE.fullmatch(normalized):
        raise ValueError("invalid GSTIN")
    return normalized


_UPI_RE = re.compile(r"^[a-z0-9._-]{2,}@[a-z]{2,}$")


def validate_upi_id(value: str) -> str:
    """Normalize (trim + lowercase) and validate a UPI VPA like ``shop@okaxis``."""
    normalized = (value or "").strip().lower()
    if len(normalized) > 120 or not _UPI_RE.fullmatch(normalized):
        raise ValueError("invalid UPI ID")
    local = normalized.split("@", 1)[0]
    if local.startswith((".", "-", "_")) or local.endswith((".", "-", "_")):
        raise ValueError("invalid UPI ID")
    return normalized


def mask_upi_id(value: str | None) -> str | None:
    """``shop@okaxis`` -> ``sh**@okaxis``; safe to show in alerts and banners."""
    if not value:
        return None
    local, sep, domain = value.partition("@")
    if not sep:
        return value[:2] + "***"
    return f"{local[:2]}***@{domain}"


def validate_state_code(value: str) -> str:
    normalized = (value or "").strip()
    if not re.fullmatch(r"[0-9]{2}", normalized):
        raise ValueError("invalid Indian GST state code")
    return normalized


def round_half_up(value: float | Decimal) -> int:
    return int(Decimal(str(value)).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def format_inr(paise: int) -> str:
    sign = "-" if paise < 0 else ""
    absolute = abs(int(paise))
    rupees, fraction = divmod(absolute, 100)
    text = str(rupees)
    if len(text) > 3:
        last3 = text[-3:]
        rest = text[:-3]
        groups: list[str] = []
        while len(rest) > 2:
            groups.insert(0, rest[-2:])
            rest = rest[:-2]
        if rest:
            groups.insert(0, rest)
        text = ",".join([*groups, last3])
    suffix = f".{fraction:02d}" if fraction else ""
    return f"{sign}₹{text}{suffix}"


def build_upi_link(
    upi_id: str,
    payee_name: str,
    amount_paise: int,
    *,
    note: str | None = None,
) -> str:
    params = {
        "pa": upi_id,
        "pn": payee_name,
        "am": f"{amount_paise / 100:.2f}",
        "cu": "INR",
    }
    if note:
        params["tn"] = note[:80]
    # Use URI-style spaces and preserve @ for UPI apps that mishandle %40.
    return "upi://pay?" + urlencode(params, safe="@", quote_via=quote)


def build_whatsapp_url(phone: str | None, text: str) -> str:
    base = "https://wa.me/" + (phone.lstrip("+") if phone else "")
    return f"{base}?{urlencode({'text': text})}"


def build_whatsapp_share_url(text: str) -> str:
    return "https://wa.me/?" + urlencode({"text": text})


def elapsed_ms(start: float) -> float:
    return round((time.perf_counter() - start) * 1000, 2)
