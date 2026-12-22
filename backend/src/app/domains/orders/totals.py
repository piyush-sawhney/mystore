from __future__ import annotations

from dataclasses import dataclass, field
from decimal import ROUND_HALF_UP, Decimal
from typing import Any, Literal


def round_half_up(value: Decimal | int | float | str) -> int:
    return int(Decimal(str(value)).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


@dataclass(slots=True)
class TaxComponent:
    """One taxable slice of a line: the item itself or a selected add-on."""

    amount_paise: int
    tax_rate_bps: int = 0
    hsn_sac_code: str | None = None
    label: str | None = None


@dataclass(slots=True)
class LineInput:
    qty: Decimal | int | float | str
    unit_price_paise: int
    line_discount_paise: int = 0
    tax_rate_bps: int = 0
    is_tax_inclusive: bool = True
    cost_price_paise: int | None = None
    item_type: str = "physical"
    # When present, tax is computed per component (item + add-ons) instead of
    # at one rate for the whole line.
    tax_components: list[TaxComponent] = field(default_factory=list)


@dataclass(slots=True)
class ExtraCharge:
    label: str
    amount_paise: int
    is_taxable: bool = True
    charge_type: str = "custom"
    tax_rate_bps: int = 0
    is_tax_inclusive: bool = True
    hsn_sac_code: str | None = None


@dataclass(slots=True)
class LineTotals:
    gross_paise: int
    line_discount_paise: int
    order_discount_paise: int
    net_paise: int
    taxable_value_paise: int
    tax_amount_paise: int
    line_total_paise: int
    cost_price_paise: int | None = None
    # HSN/rate split for GST invoices; one entry per distinct slab.
    tax_breakdown: list[dict[str, Any]] = field(default_factory=list)

    def as_dict(self) -> dict[str, Any]:
        return {
            "gross_paise": self.gross_paise,
            "line_discount_paise": self.line_discount_paise,
            "order_discount_paise": self.order_discount_paise,
            "net_paise": self.net_paise,
            "taxable_value_paise": self.taxable_value_paise,
            "tax_amount_paise": self.tax_amount_paise,
            "line_total_paise": self.line_total_paise,
            "cost_price_paise": self.cost_price_paise,
            "tax_breakdown": self.tax_breakdown,
        }


@dataclass(slots=True)
class OrderTotals:
    subtotal_paise: int
    line_discount_paise: int
    discount_paise: int
    extra_charges_paise: int
    taxable_paise: int
    cgst_paise: int
    sgst_paise: int
    igst_paise: int
    total_tax_paise: int
    round_off_paise: int
    grand_total_paise: int
    is_inter_state: bool
    lines: list[LineTotals] = field(default_factory=list)
    extra_breakdown: list[dict[str, Any]] = field(default_factory=list)

    def as_dict(self) -> dict[str, Any]:
        return {
            "subtotal_paise": self.subtotal_paise,
            "line_discount_paise": self.line_discount_paise,
            "discount_paise": self.discount_paise,
            "extra_charges_paise": self.extra_charges_paise,
            "taxable_paise": self.taxable_paise,
            "cgst_paise": self.cgst_paise,
            "sgst_paise": self.sgst_paise,
            "igst_paise": self.igst_paise,
            "total_tax_paise": self.total_tax_paise,
            "round_off_paise": self.round_off_paise,
            "grand_total_paise": self.grand_total_paise,
            "is_inter_state": self.is_inter_state,
            "lines": [line.as_dict() for line in self.lines],
            "extra_breakdown": self.extra_breakdown,
        }


def _allocate_proportionally(total: int, weights: list[int]) -> list[int]:
    """Allocate `total` paise across weights with exact-sum largest remainder."""

    if total <= 0 or not weights:
        return [0] * len(weights)
    weight_sum = sum(weights)
    if weight_sum <= 0:
        return [0] * len(weights)
    raw = [Decimal(total) * Decimal(weight) / Decimal(weight_sum) for weight in weights]
    floors = [int(value) for value in raw]
    remaining = total - sum(floors)
    order = sorted(
        range(len(raw)), key=lambda index: (raw[index] - floors[index]), reverse=True
    )
    for index in order[:remaining]:
        floors[index] += 1
    return floors


def calculate_order_totals(
    lines: list[LineInput],
    *,
    is_gst_invoice: bool = False,
    merchant_state_code: str | None = None,
    buyer_state_code: str | None = None,
    discount_type: Literal["none", "flat", "percent"] = "none",
    discount_value: int = 0,
    extra_charges: list[ExtraCharge] | None = None,
    round_to_rupee: bool = True,
    round_off_paise: int | None = None,
) -> OrderTotals:
    """Deterministic integer-paise Indian GST engine.

    Order-level discounts are allocated proportionally (largest remainder) before
    tax. Intra-state tax is split CGST=floor(tax/2), SGST=remainder so the
    exact-paisa invariant always holds.
    """

    extras = extra_charges or []
    gross_lines: list[int] = []
    net_after_line_discount: list[int] = []
    for line in lines:
        qty = Decimal(str(line.qty))
        gross = round_half_up(qty * Decimal(line.unit_price_paise))
        line_discount = min(max(line.line_discount_paise, 0), gross)
        gross_lines.append(gross)
        net_after_line_discount.append(gross - line_discount)

    subtotal = sum(gross_lines)
    line_discount_total = sum(
        min(max(line.line_discount_paise, 0), gross)
        for line, gross in zip(lines, gross_lines, strict=True)
    )

    base_after_line_discount = sum(net_after_line_discount)
    if discount_type == "flat":
        order_discount = min(max(int(discount_value), 0), base_after_line_discount)
    elif discount_type == "percent":
        # discount_value is in basis points (1800 = 18%), never a 0..100 float.
        bps = Decimal(str(discount_value))
        bps = min(max(bps, Decimal("0")), Decimal("10000"))
        order_discount = round_half_up(
            Decimal(base_after_line_discount) * bps / Decimal("10000")
        )
        order_discount = min(order_discount, base_after_line_discount)
    else:
        order_discount = 0

    allocations = _allocate_proportionally(order_discount, net_after_line_discount)

    is_inter_state = bool(
        buyer_state_code and merchant_state_code and buyer_state_code != merchant_state_code
    )

    line_totals: list[LineTotals] = []
    taxable_total = 0
    tax_total = 0
    exact_line_total = 0

    for index, line in enumerate(lines):
        gross = gross_lines[index]
        line_discount = min(max(line.line_discount_paise, 0), gross)
        net = gross - line_discount - allocations[index]
        net = max(net, 0)

        breakdown: list[dict[str, Any]] = []
        if is_gst_invoice and line.tax_components:
            # Merge slices that share a slab, spread the discounted net over
            # them, then tax each slab on its own so add-ons can carry their
            # own HSN/rate while the customer still sees one line.
            merged: dict[tuple[int, str | None], dict[str, Any]] = {}
            for component in line.tax_components:
                amount = max(int(component.amount_paise), 0)
                if amount <= 0:
                    continue
                key = (int(component.tax_rate_bps), component.hsn_sac_code)
                bucket = merged.setdefault(key, {"amount": 0, "labels": []})
                bucket["amount"] += amount
                if component.label and component.label not in bucket["labels"]:
                    bucket["labels"].append(component.label)
            keys = list(merged)
            slices = _allocate_proportionally(net, [merged[key]["amount"] for key in keys])
            taxable = 0
            tax = 0
            for key, slice_paise in zip(keys, slices, strict=True):
                rate, hsn = key
                if rate > 0:
                    if line.is_tax_inclusive:
                        slice_taxable = round_half_up(
                            Decimal(slice_paise) * Decimal(10000) / Decimal(10000 + rate)
                        )
                        slice_tax = slice_paise - slice_taxable
                    else:
                        slice_taxable = slice_paise
                        slice_tax = round_half_up(
                            Decimal(slice_paise) * Decimal(rate) / Decimal(10000)
                        )
                else:
                    slice_taxable = slice_paise
                    slice_tax = 0
                taxable += slice_taxable
                tax += slice_tax
                breakdown.append(
                    {
                        "hsn_sac_code": hsn,
                        "tax_rate_bps": rate,
                        "label": " + ".join(merged[key]["labels"]) or None,
                        "amount_paise": slice_paise,
                        "taxable_value_paise": slice_taxable,
                        "tax_amount_paise": slice_tax,
                        "total_paise": (
                            slice_paise if line.is_tax_inclusive else slice_taxable + slice_tax
                        ),
                    }
                )
            line_total = net if line.is_tax_inclusive else taxable + tax
        elif is_gst_invoice and line.tax_rate_bps > 0:
            if line.is_tax_inclusive:
                taxable = round_half_up(
                    Decimal(net) * Decimal(10000) / Decimal(10000 + line.tax_rate_bps)
                )
                tax = net - taxable
            else:
                taxable = net
                tax = round_half_up(Decimal(net) * Decimal(line.tax_rate_bps) / Decimal(10000))
            line_total = net if line.is_tax_inclusive else taxable + tax
        else:
            taxable = net
            tax = 0
            line_total = net

        taxable_total += taxable
        tax_total += tax
        exact_line_total += line_total

        line_totals.append(
            LineTotals(
                gross_paise=gross,
                line_discount_paise=line_discount,
                order_discount_paise=allocations[index],
                net_paise=net,
                taxable_value_paise=taxable,
                tax_amount_paise=tax,
                line_total_paise=line_total,
                cost_price_paise=line.cost_price_paise,
                tax_breakdown=breakdown,
            )
        )

    extra_breakdown: list[dict[str, Any]] = []
    extra_total = 0
    for charge in extras:
        amount = max(int(charge.amount_paise), 0)
        charge_taxable = bool(charge.is_taxable) and charge.charge_type != "security_deposit"
        charge_tax = 0
        charge_base = amount
        if is_gst_invoice and charge_taxable and charge.tax_rate_bps > 0:
            if charge.is_tax_inclusive:
                charge_base = round_half_up(
                    Decimal(amount) * Decimal(10000) / Decimal(10000 + charge.tax_rate_bps)
                )
                charge_tax = amount - charge_base
                charge_total = amount
            else:
                charge_base = amount
                charge_tax = round_half_up(
                    Decimal(amount) * Decimal(charge.tax_rate_bps) / Decimal(10000)
                )
                charge_total = charge_base + charge_tax
        else:
            charge_total = amount
            if not charge_taxable:
                charge_tax = 0
                charge_base = 0

        taxable_total += charge_base
        tax_total += charge_tax
        extra_total += charge_total
        exact_line_total += charge_total
        extra_breakdown.append(
            {
                "label": charge.label,
                "amount_paise": amount,
                "is_taxable": charge_taxable,
                "charge_type": charge.charge_type,
                "tax_rate_bps": charge.tax_rate_bps,
                "hsn_sac_code": charge.hsn_sac_code,
                "taxable_value_paise": charge_base,
                "tax_amount_paise": charge_tax,
                "total_paise": charge_total,
            }
        )

    exact_total = exact_line_total
    if round_off_paise is not None:
        # The merchant chose the cash adjustment explicitly (chip or manual).
        adjustment = max(-9999, min(9999, int(round_off_paise)))
        grand_total = max(0, exact_total + adjustment)
    else:
        grand_total = (
            round_half_up(Decimal(exact_total) / Decimal(100)) * 100
            if round_to_rupee
            else exact_total
        )
    round_off = grand_total - exact_total

    if is_inter_state:
        igst = tax_total
        cgst = 0
        sgst = 0
    else:
        cgst = tax_total // 2
        sgst = tax_total - cgst
        igst = 0

    return OrderTotals(
        subtotal_paise=subtotal,
        line_discount_paise=line_discount_total,
        discount_paise=line_discount_total + order_discount,
        extra_charges_paise=extra_total,
        taxable_paise=taxable_total,
        cgst_paise=cgst,
        sgst_paise=sgst,
        igst_paise=igst,
        total_tax_paise=tax_total,
        round_off_paise=round_off,
        grand_total_paise=grand_total,
        is_inter_state=is_inter_state,
        lines=line_totals,
        extra_breakdown=extra_breakdown,
    )
