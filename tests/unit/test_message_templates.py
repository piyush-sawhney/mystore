"""Editable message templates: server defaults, overrides and rendering."""

from __future__ import annotations

import pytest

from app.message_templates import (
    DEFAULT_TEMPLATES,
    KNOWN_TEMPLATE_KEYS,
    merge_template_overrides,
    render_template,
    resolve_template,
    template_overrides,
)


def test_defaults_used_without_overrides() -> None:
    assert resolve_template(None, "khata_reminder") == DEFAULT_TEMPLATES["khata_reminder"]
    assert template_overrides(None) == {}


def test_known_keys_cover_the_customer_catalog() -> None:
    assert "khata_reminder" in KNOWN_TEMPLATE_KEYS
    assert "order_confirmed" in KNOWN_TEMPLATE_KEYS
    assert "cust_payment_proof" in KNOWN_TEMPLATE_KEYS
    assert "customer_winback" in KNOWN_TEMPLATE_KEYS
    assert "staff_invite" in KNOWN_TEMPLATE_KEYS
    # 20 customer-facing templates + the platform new-order alert.
    assert len(KNOWN_TEMPLATE_KEYS) == 21


def test_render_substitutes_known_placeholders() -> None:
    text = render_template(
        None,
        "staff_invite",
        shop_name="Sharma Kirana",
        role_label="manager",
        invite_url="https://app.in/join/abc",
    )
    assert text == (
        "Hi! You've been added to Sharma Kirana as manager. Tap to join: https://app.in/join/abc"
    )


def test_merge_override_and_reset() -> None:
    settings = merge_template_overrides(None, {"khata_reminder": "Hi {customer_name}!"})
    assert resolve_template(settings, "khata_reminder") == "Hi {customer_name}!"
    assert template_overrides(settings) == {"khata_reminder": "Hi {customer_name}!"}

    winback = merge_template_overrides(None, {"customer_winback": "Checking in, {customer_name}."})
    assert template_overrides(winback) == {
        "customer_winback": "Checking in, {customer_name}."
    }

    reset = merge_template_overrides(settings, {"khata_reminder": ""})
    assert resolve_template(reset, "khata_reminder") == DEFAULT_TEMPLATES["khata_reminder"]
    assert "message_templates" not in reset


def test_merge_keeps_other_settings() -> None:
    settings = merge_template_overrides({"locale": "en-IN"}, {"staff_invite": "Join {shop_name}"})
    assert settings["locale"] == "en-IN"
    assert settings["message_templates"] == {"staff_invite": "Join {shop_name}"}


def test_unknown_key_and_long_text_rejected() -> None:
    with pytest.raises(ValueError):
        merge_template_overrides(None, {"nope": "x"})
    with pytest.raises(ValueError):
        merge_template_overrides(None, {"khata_reminder": "x" * 501})
