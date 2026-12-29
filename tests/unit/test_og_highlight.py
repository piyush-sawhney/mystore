"""Highlighted-share URL parsing: fixed vocabulary, capped, never free text."""

from __future__ import annotations

from app.config import Settings
from app.og_injector import (
    _og_title,
    _price_label,
    _render,
    _with_description,
    highlight_label,
    highlight_slugs,
)


def test_highlight_slugs_caps_at_three_and_dedupes() -> None:
    assert highlight_slugs("cake,jar,cake,tea,soap") == ["cake", "jar", "tea"]


def test_price_label_never_renders_none_or_fake_zero() -> None:
    assert _price_label({"pricing_mode": "fixed", "base_price_paise": 85000}) == "₹850"
    assert _price_label({"pricing_mode": "fixed", "base_price_paise": 0}) == "Free"
    assert (
        _price_label({"pricing_mode": "starts_from", "base_price_paise": 85000})
        == "Starts from ₹850"
    )
    assert (
        _price_label({"pricing_mode": "ask_price", "base_price_paise": None})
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


def test_og_title_always_credits_the_app_once() -> None:
    settings = Settings(app_name="Stage Store")
    assert _og_title(settings, "Sharma Kirana") == "Sharma Kirana | Powered by Stage Store"
    assert (
        _og_title(settings, "Chai · ₹15 · Sharma Kirana")
        == "Chai · ₹15 · Sharma Kirana | Powered by Stage Store"
    )
    # Already credited, or the app's own brand-led landing title: unchanged.
    credited = "Sharma Kirana | Powered by Stage Store"
    assert _og_title(settings, credited) == credited
    assert _og_title(settings, "Stage Store") == "Stage Store"
    landing = "Stage Store - Run your whole shop from one page"
    assert _og_title(settings, landing) == landing


def test_rendered_og_meta_includes_powered_by_and_twitter_title() -> None:
    settings = Settings(app_name="Stage Store", frontend_dist="__missing__")
    response = _render(
        settings,
        title="Sharma Kirana",
        description="Fresh stock daily",
        image_url=None,
        canonical="https://stage.example.com/sharma-kirana",
    )
    body = response.body.decode()
    assert 'og:title" content="Sharma Kirana | Powered by Stage Store"' in body
    assert 'twitter:title" content="Sharma Kirana | Powered by Stage Store"' in body
    assert "<title>Sharma Kirana | Powered by Stage Store</title>" in body
    assert 'og:site_name" content="Stage Store"' in body
    assert body.count('<meta name="description"') == 1
    assert 'name="description" content="Fresh stock daily"' in body


def test_with_description_replaces_the_shell_default() -> None:
    page = '<head><meta name="description" content="static default"><title>x</title></head>'
    replaced = _with_description(page, "Masala Chai · hot & fresh")
    assert replaced.count('<meta name="description"') == 1
    assert 'content="Masala Chai · hot &amp; fresh"' in replaced
    assert "static default" not in replaced


def test_with_description_inserts_when_the_shell_has_none() -> None:
    page = "<head><title>x</title></head>"
    assert '<meta name="description" content="Fresh">' in _with_description(page, "Fresh")
    assert _with_description("<html></html>", "Fresh") == "<html></html>"


def test_rendered_og_meta_escapes_image_alt_and_description() -> None:
    settings = Settings(app_name="Stage Store", frontend_dist="__missing__")
    response = _render(
        settings,
        title="Masala Chai · ₹15 · Sharma Kirana",
        description='Hot & "spiced" tea',
        image_url="https://cdn.example.com/chai.webp",
        image_alt='Chai "special"',
        canonical="https://stage.example.com/sharma-kirana/i/masala-chai",
    )
    body = response.body.decode()
    assert 'property="og:image:alt" content="Chai &quot;special&quot;"' in body
    assert 'name="description" content="Hot &amp; &quot;spiced&quot; tea"' in body
    assert (
        'rel="canonical" href="https://stage.example.com/sharma-kirana/i/masala-chai"'
        in body
    )
