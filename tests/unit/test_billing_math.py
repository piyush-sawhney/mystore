"""Pure billing math: GST split and mid-cycle add-on proration."""

from __future__ import annotations

from app.domains.billing.service import prorate_addon, split_gst


def test_split_gst_disabled_is_a_bill_of_supply() -> None:
    split = split_gst(
        30100,
        platform_gst_enabled=False,
        platform_state_code="07",
        buyer_state_code="27",
    )
    assert split == {
        "gross_amount_paise": 30100,
        "taxable_amount_paise": 30100,
        "gst_rate_bps": 0,
        "cgst_paise": 0,
        "sgst_paise": 0,
        "igst_paise": 0,
    }


def test_split_gst_intra_state_is_cgst_plus_sgst() -> None:
    split = split_gst(
        11800,
        platform_gst_enabled=True,
        platform_state_code="07",
        buyer_state_code="07",
    )
    assert split["taxable_amount_paise"] == 10000
    assert split["cgst_paise"] == 900
    assert split["sgst_paise"] == 900
    assert split["igst_paise"] == 0
    assert split["taxable_amount_paise"] + 1800 == split["gross_amount_paise"]


def test_split_gst_inter_state_is_igst() -> None:
    split = split_gst(
        11800,
        platform_gst_enabled=True,
        platform_state_code="07",
        buyer_state_code="27",
    )
    assert split["cgst_paise"] == 0
    assert split["sgst_paise"] == 0
    assert split["igst_paise"] == 1800


def test_split_gst_unknown_state_defaults_to_intra_state() -> None:
    split = split_gst(
        11800,
        platform_gst_enabled=True,
        platform_state_code="07",
        buyer_state_code=None,
    )
    assert split["cgst_paise"] == 900
    assert split["sgst_paise"] == 900


def test_proration_is_linear_and_rounded() -> None:
    assert prorate_addon(5100, 90, 90) == 5100  # full period, no proration
    assert prorate_addon(5100, 45, 90) == 2550
    assert prorate_addon(5100, 0, 90) == 5100  # no active period yet
    assert prorate_addon(0, 45, 90) == 0


def test_proration_has_a_ten_rupee_floor() -> None:
    assert prorate_addon(5100, 1, 365) == 1000
