"""Editable message templates: server defaults, overrides and rendering."""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from app.config import Settings
from app.email import invoice_email
from app.message_templates import (
    DEFAULT_TEMPLATES,
    KNOWN_TEMPLATE_KEYS,
    PUSH_TEMPLATES,
    merge_template_overrides,
    render_push_template,
    render_template,
    resolve_template,
    template_overrides,
)


def test_defaults_used_without_overrides() -> None:
    assert resolve_template(None, "khata_reminder") == DEFAULT_TEMPLATES["khata_reminder"]
    assert template_overrides(None) == {}


def test_known_keys_cover_the_customer_catalog() -> None:
    assert "khata_reminder" in KNOWN_TEMPLATE_KEYS
    assert "order_accepted" in KNOWN_TEMPLATE_KEYS
    assert "cust_payment_proof" in KNOWN_TEMPLATE_KEYS
    assert "customer_winback" in KNOWN_TEMPLATE_KEYS
    assert "booking_rescheduled" in KNOWN_TEMPLATE_KEYS
    assert "staff_invite" in KNOWN_TEMPLATE_KEYS
    # 19 customer-facing templates + the platform new-order alert.
    assert len(KNOWN_TEMPLATE_KEYS) == 20


def test_render_substitutes_known_placeholders() -> None:
    text = render_template(
        None,
        "staff_invite",
        shop_name="Sharma Kirana",
        role_label="manager",
        invite_url="https://app.in/join/abc",
    )
    assert text == (
        "Hi! You've been added to *Sharma Kirana* as manager. "
        "Tap below to set up your login:\nhttps://app.in/join/abc"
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


def test_render_preserves_multiline_and_collapses_empty_optionals() -> None:
    text = render_template(
        None,
        "khata_reminder",
        customer_name="Priya",
        shop_name="Sharma Kirana",
        due_amount="₹1,200",
        upi_or_store_note="",
    )
    assert "*Sharma Kirana*" in text
    assert "*₹1,200*" in text
    assert "Please ignore if already paid." in text
    assert "\n\n\n" not in text
    assert "  " not in text


def test_booking_rescheduled_override_roundtrip() -> None:
    settings = merge_template_overrides(
        None, {"booking_rescheduled": "Moved: {item_name} {slot_time}"}
    )
    assert template_overrides(settings) == {
        "booking_rescheduled": "Moved: {item_name} {slot_time}"
    }


def test_push_templates_render_dynamic_values() -> None:
    assert len(PUSH_TEMPLATES) == 9
    assert (
        render_push_template("push_renewal_nudge", renewal_price="₹301")
        == "Your shop page stays live — renew in 1 tap (₹301) for unlimited orders & seats"
    )
    assert render_push_template(
        "push_trial_ending", days_left=15, orders=12, gmv="₹4,500", renewal_price="₹301"
    ).startswith("15 days left in your free trial")
    # Empty optional note must not leave a dangling separator.
    summary = render_push_template(
        "push_daily_summary",
        cash_in="₹1,000",
        orders_count=3,
        pending_orders=1,
        khata_pending="₹500",
        tomorrow_bookings_note="",
    )
    assert summary.endswith("pending in Khata")
    assert "  " not in summary


def test_transactional_slip_blocks() -> None:
    branding = Settings(app_name="Stage Store", public_base_url="https://app.in")
    text = render_template(
        None,
        "recurring_bill",
        app_settings=branding,
        customer_name="Priya",
        shop_name="Sweet Crumb Bakery",
        period_label="Monthly",
        total="Rs 850",
        parchi_url="https://app.in/o/abc123",
    )
    assert text == (
        "*Sweet Crumb Bakery*\n"
        "Recurring Bill\n"
        "\n"
        "Hi Priya, your recurring bill is ready.\n"
        "• Bill: *Monthly*\n"
        "• Total: *Rs 850*\n"
        "\n"
        "View slip & pay via UPI:\n"
        "https://app.in/o/abc123\n"
        "\n"
        "_Digital Parchi via Stage Store · app.in_"
    )


def test_khata_reminder_collapses_empty_optional_line() -> None:
    branding = Settings(app_name="Stage Store", public_base_url="https://app.in")
    text = render_template(
        None,
        "khata_reminder",
        app_settings=branding,
        customer_name="Ramesh",
        shop_name="Sharma Kirana",
        due_amount="₹1,250",
        upi_or_store_note="",
    )
    assert "*Sharma Kirana*\nKhata Reminder" in text
    assert "• Pending due: *₹1,250*" in text
    assert "Please ignore if already paid." in text
    assert "\n\n\n" not in text
    assert "  " not in text
    assert text.endswith("_Sent via Stage Store · app.in_")


def test_direct_staff_invite_has_no_app_wrapper() -> None:
    branding = Settings(app_name="Stage Store", public_base_url="https://app.in")
    text = render_template(
        None,
        "staff_invite",
        app_settings=branding,
        shop_name="Sharma Kirana",
        role_label="manager",
        invite_url="https://app.in/join/abc",
    )
    assert text == (
        "Hi! You've been added to *Sharma Kirana* as manager. "
        "Tap below to set up your login:\nhttps://app.in/join/abc"
    )
    assert "Stage Store" not in text


def test_invoice_email_gst_vs_bill_of_supply() -> None:
    settings = SimpleNamespace(app_name="MyStore")  # type: ignore[arg-type]
    base = {
        "platform_invoice_number": "INV-1",
        "gross_amount_paise": 35400,
        "taxable_amount_paise": 30000,
        "cgst_paise": 2700,
        "sgst_paise": 2700,
        "igst_paise": 0,
    }
    _, gst_text = invoice_email(settings, {**base, "is_gst_invoice": True})  # type: ignore[arg-type]
    assert "SAC 998314" in gst_text
    assert "CGST" in gst_text
    _, bill_text = invoice_email(settings, {**base, "is_gst_invoice": False})  # type: ignore[arg-type]
    assert "Bill of Supply" in bill_text
    assert "SAC 998314" not in bill_text
    assert "CGST" not in bill_text
