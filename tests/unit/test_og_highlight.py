"""Highlighted-share URL parsing: fixed vocabulary, capped, never free text."""

from __future__ import annotations

from app.og_injector import _price_label, highlight_label, highlight_slugs


def test_highlight_slugs_caps_at_three_and_dedupes() -> None:
    assert highlight_slugs("cake,jar,cake,tea,soap") == ["cake", "jar", "tea"]


def test_price_label_never_renders_none_or_fake_zero() -> None:
    assert _price_label({"pricing_mode": "fixed", "base_price_paise": 85000}) == "₹850"
    assert _price_label({"pricing_mode": "fixed", "base_price_paise": 0}) == "Free"
    assert (
        _price_label({"pricing_mode": "starting_from", "base_price_paise": 85000})
        == "Starts from ₹850"
    )
    assert (
        _price_label({"pricing_mode": "on_request", "base_price_paise": None})
        == "Ask for Price"
    )
    assert _price_label({"pricing_mode": "fixed", "base_price_paise": None}) == "Ask for Price"


def test_highlight_slugs_ignores_empty_input() -> None:
    assert highlight_slugs(None) == []
    assert highlight_slugs(" , ,") == []


def test_highlight_slugs_truncates_long_entries() -> None:
    assert highlight_slugs("x" * 200)[0] == "x" * 80


def test_highlight_label_accepts_only_the_fixed_vocabulary() -> None:
    assert highlight_label("special") == "Today's Special"
    assert highlight_label("NEW") == "Just Added"
    assert highlight_label("picked") == "Picked for You"
    assert highlight_label("offer") == "Featured"


def test_highlight_label_rejects_free_text() -> None:
    assert highlight_label("javascript:alert(1)") is None
    assert highlight_label("Pay to 99999@upi") is None
    assert highlight_label(None) is None
