"""Order-level discount and signed cash round-off."""

from __future__ import annotations

from app.domains.orders.totals import LineInput, OrderTotals, calculate_order_totals


def _totals(**kwargs) -> OrderTotals:
    return calculate_order_totals(
        [LineInput(qty=2, unit_price_paise=20560)], **kwargs
    )


def test_auto_round_to_nearest_rupee() -> None:
    totals = _totals()
    assert totals.grand_total_paise == 41100
    assert totals.round_off_paise == -20


def test_explicit_round_off_is_honoured() -> None:
    totals = _totals(round_off_paise=-120)
    assert totals.grand_total_paise == 41000
    assert totals.round_off_paise == -120


def test_explicit_zero_disables_auto_rounding() -> None:
    totals = _totals(round_off_paise=0)
    assert totals.grand_total_paise == 41120
    assert totals.round_off_paise == 0


def test_round_off_never_makes_total_negative() -> None:
    totals = calculate_order_totals(
        [LineInput(qty=1, unit_price_paise=500)], round_off_paise=-9999
    )
    assert totals.grand_total_paise == 0
    assert totals.round_off_paise == -500
