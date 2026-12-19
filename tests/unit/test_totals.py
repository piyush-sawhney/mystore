"""Integer-paise GST engine and order total invariants."""

from __future__ import annotations

from decimal import Decimal

from app.domains.orders.totals import (
    ExtraCharge,
    LineInput,
    TaxComponent,
    _allocate_proportionally,
    calculate_order_totals,
    round_half_up,
)


def test_round_half_up_is_banker_free() -> None:
    assert round_half_up("2.5") == 3  # noqa: PLR2004
    assert round_half_up(2.4) == 2  # noqa: PLR2004
    assert round_half_up(Decimal("0.5")) == 1  # noqa: PLR2004


def test_intra_state_gst_splits_exactly() -> None:
    totals = calculate_order_totals(
        [LineInput(qty=1, unit_price_paise=10000, tax_rate_bps=1800)],
        is_gst_invoice=True,
        merchant_state_code="27",
        buyer_state_code="27",
    )
    assert totals.is_inter_state is False
    assert totals.total_tax_paise == 1525  # noqa: PLR2004
    assert totals.cgst_paise == 762  # noqa: PLR2004
    assert totals.sgst_paise == 763  # noqa: PLR2004
    assert totals.cgst_paise + totals.sgst_paise == totals.total_tax_paise
    assert totals.taxable_paise + totals.total_tax_paise == 10000  # noqa: PLR2004


def test_inter_state_uses_igst_only() -> None:
    totals = calculate_order_totals(
        [LineInput(qty=1, unit_price_paise=10000, tax_rate_bps=1800)],
        is_gst_invoice=True,
        merchant_state_code="27",
        buyer_state_code="29",
    )
    assert totals.is_inter_state is True
    assert totals.igst_paise == 1525  # noqa: PLR2004
    assert totals.cgst_paise == 0
    assert totals.sgst_paise == 0


def test_tax_exclusive_line_adds_tax_on_top() -> None:
    totals = calculate_order_totals(
        [
            LineInput(
                qty=2,
                unit_price_paise=5000,
                tax_rate_bps=1800,
                is_tax_inclusive=False,
            )
        ],
        is_gst_invoice=True,
    )
    assert totals.taxable_paise == 10000  # noqa: PLR2004
    assert totals.total_tax_paise == 1800  # noqa: PLR2004
    assert totals.grand_total_paise == 11800  # noqa: PLR2004
    assert totals.round_off_paise == 0


def test_order_discount_allocated_by_largest_remainder() -> None:
    totals = calculate_order_totals(
        [
            LineInput(qty=1, unit_price_paise=10000),
            LineInput(qty=1, unit_price_paise=20000),
        ],
        discount_type="flat",
        discount_value=3000,
        round_to_rupee=False,
    )
    assert totals.discount_paise == 3000  # noqa: PLR2004
    assert [line.order_discount_paise for line in totals.lines] == [1000, 2000]
    assert sum(line.order_discount_paise for line in totals.lines) == 3000  # noqa: PLR2004
    assert totals.grand_total_paise == 27000  # noqa: PLR2004


def test_percent_discount_is_in_basis_points() -> None:
    # 1800 bps = 18%, never a 0..100 float.
    totals = calculate_order_totals(
        [LineInput(qty=1, unit_price_paise=10000)],
        discount_type="percent",
        discount_value=1800,
        round_to_rupee=False,
    )
    assert totals.discount_paise == 1800  # noqa: PLR2004
    assert totals.grand_total_paise == 8200  # noqa: PLR2004


def test_percent_discount_cannot_exceed_base() -> None:
    totals = calculate_order_totals(
        [LineInput(qty=1, unit_price_paise=5000)],
        discount_type="percent",
        discount_value=15000,  # 150%
        round_to_rupee=False,
    )
    assert totals.discount_paise == 5000  # noqa: PLR2004
    assert totals.grand_total_paise == 0


def test_non_gst_order_has_no_tax() -> None:
    totals = calculate_order_totals(
        [LineInput(qty=3, unit_price_paise=999, tax_rate_bps=1800)],
        is_gst_invoice=False,
    )
    assert totals.total_tax_paise == 0
    assert totals.cgst_paise == 0
    assert totals.taxable_paise == 2997  # noqa: PLR2004


def test_extra_charge_tax_and_security_deposit() -> None:
    totals = calculate_order_totals(
        [LineInput(qty=1, unit_price_paise=10000, tax_rate_bps=1800)],
        is_gst_invoice=True,
        extra_charges=[
            ExtraCharge("Packing", 5000, tax_rate_bps=1800),
            ExtraCharge("Deposit", 20000, charge_type="security_deposit"),
        ],
    )
    assert totals.extra_charges_paise == 25000  # noqa: PLR2004
    deposit = totals.extra_breakdown[1]
    assert deposit["tax_amount_paise"] == 0
    assert deposit["taxable_value_paise"] == 0
    assert totals.total_tax_paise == 2288  # noqa: PLR2004
    assert totals.grand_total_paise == 35000  # noqa: PLR2004


def test_round_to_rupee_sets_round_off() -> None:
    totals = calculate_order_totals(
        [LineInput(qty=1, unit_price_paise=10149)],
        round_to_rupee=True,
    )
    assert totals.grand_total_paise % 100 == 0
    assert totals.grand_total_paise == 10100  # noqa: PLR2004
    assert totals.round_off_paise == -49  # noqa: PLR2004


def test_allocation_is_exact_and_handles_zero() -> None:
    assert _allocate_proportionally(0, [1, 2]) == [0, 0]
    assert _allocate_proportionally(100, []) == []
    assert _allocate_proportionally(100, [0, 0]) == [0, 0]
    allocated = _allocate_proportionally(100, [1, 1, 1])
    assert sum(allocated) == 100  # noqa: PLR2004
    assert allocated == [34, 33, 33]


def test_tax_components_split_addons_by_slab() -> None:
    totals = calculate_order_totals(
        [
            LineInput(
                qty=1,
                unit_price_paise=10500,  # 10000 item + 500 add-on, GST-inclusive
                is_tax_inclusive=True,
                tax_rate_bps=500,
                tax_components=[
                    TaxComponent(amount_paise=10000, tax_rate_bps=500, hsn_sac_code="996331"),
                    TaxComponent(amount_paise=500, tax_rate_bps=1800, hsn_sac_code="2202"),
                ],
            )
        ],
        is_gst_invoice=True,
        merchant_state_code="27",
        buyer_state_code="27",
    )
    line = totals.lines[0]
    breakdown = line.tax_breakdown
    assert [row["hsn_sac_code"] for row in breakdown] == ["996331", "2202"]
    # 10000 @ 5% inclusive -> 476 tax; 500 @ 18% inclusive -> 76 tax.
    assert [row["tax_amount_paise"] for row in breakdown] == [476, 76]
    assert sum(row["tax_amount_paise"] for row in breakdown) == line.tax_amount_paise
    assert sum(row["taxable_value_paise"] for row in breakdown) == line.taxable_value_paise
    assert totals.total_tax_paise == 552  # noqa: PLR2004
    assert totals.grand_total_paise == 10500  # noqa: PLR2004


def test_tax_components_merge_same_slab_and_follow_discounts() -> None:
    totals = calculate_order_totals(
        [
            LineInput(
                qty=1,
                unit_price_paise=6000,
                is_tax_inclusive=False,
                line_discount_paise=600,
                tax_components=[
                    TaxComponent(amount_paise=5000, tax_rate_bps=500, hsn_sac_code="996331"),
                    TaxComponent(amount_paise=500, tax_rate_bps=500, hsn_sac_code="996331"),
                    TaxComponent(amount_paise=500, tax_rate_bps=1800, hsn_sac_code="2202"),
                ],
            )
        ],
        is_gst_invoice=True,
        round_to_rupee=False,
    )
    breakdown = totals.lines[0].tax_breakdown
    assert len(breakdown) == 2  # noqa: PLR2004 - same slab merged
    assert breakdown[0]["hsn_sac_code"] == "996331"
    assert breakdown[0]["taxable_value_paise"] == 4950  # 5400 split 5500:500
    assert breakdown[0]["tax_amount_paise"] == 248  # noqa: PLR2004
    assert breakdown[1]["taxable_value_paise"] == 450  # noqa: PLR2004
    assert breakdown[1]["tax_amount_paise"] == 81  # noqa: PLR2004
    assert totals.total_tax_paise == 329  # noqa: PLR2004
    assert totals.lines[0].taxable_value_paise == 5400  # noqa: PLR2004
