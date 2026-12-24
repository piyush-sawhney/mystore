"""Phone, slug, GSTIN and Indian money formatting helpers."""

from __future__ import annotations

import uuid
from decimal import Decimal
from urllib.parse import parse_qs, urlparse

import pytest

from app.security import (
    build_upi_link,
    build_whatsapp_share_url,
    build_whatsapp_url,
    format_inr,
    is_reserved_slug,
    is_valid_slug,
    new_public_token,
    new_refresh_token,
    new_uuid7,
    normalize_phone,
    round_half_up,
    sha256_hex,
    slug_candidate,
    slugify,
    validate_gstin,
    validate_state_code,
)


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("9876543210", "+919876543210"),
        ("09876543210", "+919876543210"),
        ("+91 98765 43210", "+919876543210"),
        ("0091-98765-43210", "+919876543210"),
        ("+1 (415) 555-2671", "+14155552671"),
    ],
)
def test_normalize_phone_to_e164(raw: str, expected: str) -> None:
    assert normalize_phone(raw) == expected


@pytest.mark.parametrize("raw", ["", "   ", "abc", "12345", "+0123456789"])
def test_normalize_phone_rejects_invalid(raw: str) -> None:
    with pytest.raises(ValueError):
        normalize_phone(raw)


def test_slugify_is_ascii_kebab() -> None:
    assert slugify("Sharma's Kirana Store!") == "sharmas-kirana-store"
    assert slugify("Cafe & Co.") == "cafe-and-co"
    assert slugify("  A  ") == "a-shop"
    assert len(slugify("x" * 100)) <= 40  # noqa: PLR2004


def test_slug_validity_and_reserved_names() -> None:
    assert is_valid_slug("my-shop")
    assert not is_valid_slug("My Shop")
    assert not is_valid_slug("ab")
    assert not is_valid_slug("my_shop")
    assert is_reserved_slug("admin")
    assert not is_reserved_slug("sharma-kirana")


def test_slug_candidate_disambiguates() -> None:
    assert slug_candidate("Sharma Kirana") == "sharma-kirana"
    assert slug_candidate("Sharma Kirana", 1) == "sharma-kirana-2"
    assert len(slug_candidate("x" * 80, 9)) <= 50  # noqa: PLR2004


def test_gstin_validation() -> None:
    assert validate_gstin("27aapfu0939f1zv") == "27AAPFU0939F1ZV"
    with pytest.raises(ValueError):
        validate_gstin("27AAPFU0939F1Z")
    with pytest.raises(ValueError):
        validate_gstin("")


def test_state_code_validation() -> None:
    assert validate_state_code("27") == "27"
    with pytest.raises(ValueError):
        validate_state_code("7")
    with pytest.raises(ValueError):
        validate_state_code("KA")


def test_indian_rupee_grouping() -> None:
    assert format_inr(0) == "₹0"
    assert format_inr(12345) == "₹123.45"
    assert format_inr(125000) == "₹1,250"
    assert format_inr(123456789) == "₹12,34,567.89"
    assert format_inr(-500) == "-₹5"


def test_rounding_and_identifiers() -> None:
    assert round_half_up(Decimal("1.5")) == 2  # noqa: PLR2004
    identifier = new_uuid7()
    assert identifier.version == 7  # noqa: PLR2004
    assert len(new_refresh_token()) >= 40  # noqa: PLR2004
    assert len(new_public_token()) >= 16  # noqa: PLR2004
    assert sha256_hex("abc") == (
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    )
    assert uuid.UUID(str(identifier))


def test_upi_and_whatsapp_links() -> None:
    link = build_upi_link("shop@upi", "Sharma Kirana", 12345, note="Order #1")
    parsed = urlparse(link)
    assert parsed.scheme == "upi"
    assert parsed.netloc == "pay"
    assert "pa=shop@upi" in link
    assert "pn=Sharma%20Kirana" in link
    params = parse_qs(parsed.query)
    assert params["pa"] == ["shop@upi"]
    assert params["pn"] == ["Sharma Kirana"]
    assert params["am"] == ["123.45"]
    assert params["cu"] == ["INR"]
    assert params["tn"] == ["Order #1"]

    wa = build_whatsapp_url("+919876543210", "hello world")
    assert wa.startswith("https://wa.me/919876543210?")
    assert "hello+world" in wa
    assert build_whatsapp_share_url("hi").startswith("https://wa.me/?text=hi")
