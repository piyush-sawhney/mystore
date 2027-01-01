from __future__ import annotations

import json
import uuid
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any
from zoneinfo import ZoneInfo

from psycopg import AsyncConnection
from psycopg.types.json import Jsonb

from app.config import Settings
from app.config import get_settings as get_app_settings
from app.content_policy import check_text_fields
from app.db.context import (
    auth_transaction,
    public_order_transaction,
    public_storefront_transaction,
)
from app.deps import WorkspaceContext
from app.domains.billing.entitlements import (
    check_quarterly_order_limit,
    require_feature,
)
from app.domains.bookings.service import (
    assert_requested_slot,
    blocked_span,
    book_slot_atomic,
    effective_duration_mins,
    reactivate_order_slots,
)
from app.domains.customers.service import (
    customer_address_enabled,
    customer_gst_enabled,
    post_ledger_entry_tx,
    revert_ledger_entry_tx,
)
from app.domains.orders.schemas import PublicOrderCreate
from app.domains.orders.totals import (
    ExtraCharge,
    OrderTotals,
    TaxComponent,
    calculate_order_totals,
)
from app.domains.orders.totals import (
    LineInput as TotalsLine,
)
from app.errors import AppError
from app.field_crypto import decrypt_upi_from_row
from app.message_templates import render_push_template, render_template
from app.middleware.rbac import redact_order_item_for_role
from app.platform_controls import platform_upi_on_bills_enabled
from app.security import (
    build_upi_link,
    build_whatsapp_url,
    format_inr,
    new_public_token,
    new_uuid7,
)
from app.worker.jobs.push import notify_merchant_members

_PRIVATE_ITEM_FIELDS = ("cost_price_paise", "line_cogs_paise")
_ORDER_JSON = frozenset({"extra_charges", "invoice_snapshot"})
_ITEM_JSON = frozenset({"selected_modifiers", "digital_delivery_snapshot"})


async def _finance(conn: AsyncConnection, merchant_id: uuid.UUID) -> dict[str, Any]:
    row = await (
        await conn.execute(
            "SELECT * FROM merchant_finance_profiles WHERE merchant_id = %s",
            (merchant_id,),
        )
    ).fetchone()
    return dict(row or {})


async def _merchant_timezone(conn: AsyncConnection, merchant_id: uuid.UUID) -> str:
    row = await (
        await conn.execute("SELECT timezone FROM merchants WHERE id = %s", (merchant_id,))
    ).fetchone()
    return (row["timezone"] if row else None) or "Asia/Kolkata"


# ---------------------------------------------------------------------------
# Line resolution & totals.
# ---------------------------------------------------------------------------
async def _resolve_catalog_line(
    conn: AsyncConnection,
    merchant_id: uuid.UUID,
    line: dict[str, Any],
    *,
    public: bool,
    allow_price_override: bool,
) -> dict[str, Any]:
    item_id = line.get("catalog_item_id") or line.get("item_id")
    item = await (
        await conn.execute(
            "SELECT *, app.catalog_item_is_blocked(id) AS platform_blocked "
            "FROM catalog_items WHERE id = %s AND merchant_id = %s "
            "AND deleted_at IS NULL",
            (item_id, merchant_id),
        )
    ).fetchone()
    if item is None or (public and item["visibility"] != "public"):
        raise AppError(404, "ITEM_NOT_FOUND", "Item unavailable", "This item is not on the menu.")
    if item["platform_blocked"]:
        if public:
            raise AppError(
                404, "ITEM_NOT_FOUND", "Item unavailable", "This item is not on the menu."
            )
        raise AppError(
            409,
            "ITEM_BLOCKED",
            "Item unavailable",
            "This item is blocked by MyStore and cannot be sold. Contact support.",
        )

    # How an item is booked is a property of the item, not the cart. The
    # storefront can never opt out of a required slot; staff may still book a
    # slot for a walk-in item when they want to. Delivery dates are entered by
    # the merchant on any workspace order line, never chosen by customers.
    item_mode = item["timing_mode"] or "none"
    requested_mode = line.get("timing_mode") or "none"
    line_preferred_date = line.get("preferred_date")
    line_preferred_window = line.get("preferred_window")
    if item_mode == "exact_slot":
        timing_mode = "exact_slot"
    elif public:
        # Customers no longer pick a delivery date. Date-window items are
        # ordinary storefront items; keep a recurring plan's optional date.
        timing_mode = "none"
        if item["recurring_interval"] is None:
            line_preferred_date = None
            line_preferred_window = None
    else:
        if requested_mode == "exact_slot":
            timing_mode = "exact_slot"
        elif line_preferred_date is not None:
            timing_mode = "date_window"
        elif requested_mode == "date_window":
            # A legacy date-window item is just a normal item until the
            # merchant actually enters a delivery date.
            timing_mode = "none"
        else:
            timing_mode = requested_mode

    variant = None
    variant_id = line.get("variant_id")
    if variant_id:
        variant = await (
            await conn.execute(
                "SELECT * FROM catalog_item_variants WHERE id = %s AND item_id = %s",
                (variant_id, item_id),
            )
        ).fetchone()
        if variant is None or not variant["is_active"]:
            raise AppError(404, "VARIANT_NOT_FOUND", "Option unavailable", "Choose another option.")
    else:
        has_active_variant = await (
            await conn.execute(
                "SELECT 1 FROM catalog_item_variants "
                "WHERE item_id = %s AND is_active = true LIMIT 1",
                (item_id,),
            )
        ).fetchone()
        if has_active_variant:
            raise AppError(
                422,
                "VARIANT_REQUIRED",
                "Choose an option",
                f"Choose an option for {item['name']}.",
            )

    pricing_mode = item["pricing_mode"]
    price = None
    if variant is not None and variant["price_paise"] is not None:
        price = int(variant["price_paise"])
    elif item["base_price_paise"] is not None:
        price = int(item["base_price_paise"])

    explicit_price = line.get("unit_price_paise")
    if explicit_price is not None:
        if public:
            raise AppError(
                422, "PRICE_OVERRIDE_FORBIDDEN", "Invalid request", "Prices come from the shop."
            )
        if not allow_price_override:
            raise AppError(
                403,
                "PERMISSION_DENIED",
                "Permission denied",
                "Changing prices needs the pricing permission.",
            )
        price = int(explicit_price)

    # ask_price is strictly unpriced unless the merchant sets a price now.
    if pricing_mode == "ask_price" and explicit_price is None:
        price = None
    if price is None and pricing_mode != "ask_price":
        raise AppError(
            422,
            "ITEM_PRICE_ON_REQUEST",
            "Price on request",
            "This item cannot be ordered online; please contact the shop.",
        )

    selected = await _resolve_modifiers(
        conn,
        item["id"],
        line.get("selected_modifiers") or line.get("selected_modifier_option_ids"),
    )
    modifier_delta = sum(int(modifier["price_delta_paise"]) for modifier in selected)
    if price is None:
        unit_price = None
        is_price_finalized = False
    else:
        unit_price = price + modifier_delta
        # starts_from is only an estimate until the merchant confirms it;
        # an explicit merchant price finalizes any mode immediately.
        is_price_finalized = pricing_mode == "fixed" or explicit_price is not None

    qty = Decimal(str(line["qty"]))
    min_qty = Decimal(str(item["min_order_qty"] or 1))
    if qty < min_qty:
        raise AppError(
            422,
            "QTY_BELOW_MINIMUM",
            "Quantity too low",
            f"Minimum order quantity is {min_qty}.",
        )
    if item["max_order_qty"] is not None and qty > Decimal(str(item["max_order_qty"])):
        raise AppError(
            422,
            "QTY_ABOVE_MAXIMUM",
            "Quantity too high",
            f"Maximum order quantity is {item['max_order_qty']}.",
        )

    # Request-first availability: stock counters and out-of-stock flags are
    # badges only. They must never hard-block a storefront request; merchants
    # stop requests by archiving/hiding the item instead.

    cost = None
    if variant is not None and variant["cost_price_paise"] is not None:
        cost = int(variant["cost_price_paise"])
    elif item["cost_price_paise"] is not None:
        cost = int(item["cost_price_paise"])
    modifier_cost = sum(int(modifier.get("cost_price_paise") or 0) for modifier in selected)
    if modifier_cost:
        cost = (cost or 0) + modifier_cost
    # Buying cost is merchant-only: never store it in the customer-facing
    # selected_modifiers snapshot.
    for modifier in selected:
        modifier.pop("cost_price_paise", None)

    digital_snapshot = None
    if item["fulfillment_type"] == "digital" and item["digital_delivery_type"]:
        digital_snapshot = {
            "delivery_type": item["digital_delivery_type"],
            "url": item["digital_delivery_url"],
            "file_key": item["digital_file_key"],
            "instructions": item["digital_instructions"],
        }

    line_tax_rate = int(
        (variant["tax_rate_bps"] if variant and variant["tax_rate_bps"] is not None else None)
        or item["tax_rate_bps"]
        or 0
    )
    line_hsn = item["hsn_sac_code"]
    tax_components: list[dict[str, Any]] = []
    if price is not None:
        tax_components.append(
            {
                "amount_paise": int(price),
                "tax_rate_bps": line_tax_rate,
                "hsn_sac_code": line_hsn,
                "label": item["name"],
            }
        )
        for modifier in selected:
            delta = int(modifier.get("price_delta_paise") or 0)
            if delta <= 0:
                continue
            tax_components.append(
                {
                    "amount_paise": delta,
                    "tax_rate_bps": int(modifier["tax_rate_bps"])
                    if modifier.get("tax_rate_bps") is not None
                    else line_tax_rate,
                    "hsn_sac_code": modifier.get("hsn_sac_code") or line_hsn,
                    "label": modifier.get("option_label"),
                }
            )

    return {
        "catalog_item_id": item["id"],
        "variant_id": variant["id"] if variant is not None else None,
        "item_type": item["fulfillment_type"],
        "name": item["name"],
        "variant_label": variant["label"] if variant is not None else None,
        "selected_modifiers": selected,
        "duration_mins_snapshot": effective_duration_mins(
            item["duration_mins"],
            variant["duration_mins"] if variant is not None else None,
            sum(int(modifier.get("extra_duration_mins") or 0) for modifier in selected),
        ),
        "buffer_mins": int(item["buffer_mins"] or 0),
        "quantity_mode": item["quantity_mode"],
        "max_qty_per_order": item["max_qty_per_order"],
        "resource_id": item["resource_id"],
        "daily_capacity_limit": item["daily_capacity_limit"],
        "timing_mode_snapshot": item["timing_mode"],
        "lead_time_mins": item["lead_time_mins"],
        "max_advance_days": item["max_advance_days"],
        "preferred_date": line_preferred_date,
        "preferred_window": line_preferred_window,
        "unit_label": item["unit_label"],
        "qty": qty,
        "unit_price_paise": unit_price,
        "pricing_mode_snapshot": pricing_mode,
        "is_price_finalized": is_price_finalized,
        "cost_price_paise": cost,
        "line_discount_paise": int(line.get("line_discount_paise") or 0),
        "is_tax_inclusive": bool(item["is_tax_inclusive"]),
        "tax_rate_bps": line_tax_rate,
        "hsn_sac_code": line_hsn,
        "tax_components": tax_components,
        "recurring_interval": item["recurring_interval"],
        "customer_note": line.get("customer_note"),
        "digital_delivery_snapshot": digital_snapshot,
        "timing_mode": timing_mode,
        "preferred_label": line.get("preferred_label"),
        "starts_at": line.get("starts_at"),
        "ends_at": line.get("ends_at"),
        "schedule_label": line.get("schedule_label"),
        "track_inventory": bool(item["track_inventory"]),
        "max_bookings_per_slot": int(item["max_bookings_per_slot"] or 1),
    }


async def _resolve_modifiers(
    conn: AsyncConnection,
    item_id: uuid.UUID,
    selections: list[Any],
) -> list[dict[str, Any]]:
    groups = await (
        await conn.execute(
            """
            SELECT g.* FROM catalog_item_modifier_groups im
            JOIN catalog_modifier_groups g ON g.id = im.group_id
            WHERE im.item_id = %s AND g.is_active = true
            ORDER BY im.sort_order ASC
            """,
            (item_id,),
        )
    ).fetchall()
    options_by_group: dict[uuid.UUID, list[dict[str, Any]]] = {}
    for group in groups:
        options = await (
            await conn.execute(
                "SELECT * FROM catalog_modifier_options WHERE group_id = %s AND is_active = true",
                (group["id"],),
            )
        ).fetchall()
        options_by_group[group["id"]] = [dict(option) for option in options]

    resolved: list[dict[str, Any]] = []
    chosen_by_group: dict[uuid.UUID, int] = {}
    for selection in selections or []:
        option_id = (
            selection.get("option_id") if isinstance(selection, dict) else selection
        )
        if option_id is None:
            if isinstance(selection, dict):
                resolved.append(
                    {
                        "group_name": selection.get("group_name"),
                        "option_label": selection.get("option_label"),
                        "price_delta_paise": int(selection.get("price_delta_paise") or 0),
                        "extra_duration_mins": int(
                            selection.get("extra_duration_mins") or 0
                        ),
                        "tax_rate_bps": selection.get("tax_rate_bps"),
                        "hsn_sac_code": selection.get("hsn_sac_code"),
                    }
                )
            continue
        option = None
        owning_group = None
        for group in groups:
            for candidate in options_by_group[group["id"]]:
                if candidate["id"] == option_id:
                    option = candidate
                    owning_group = group
                    break
            if option is not None:
                break
        if option is None:
            raise AppError(404, "MODIFIER_NOT_FOUND", "Extra unavailable", "Choose from the menu.")
        chosen_by_group[owning_group["id"]] = chosen_by_group.get(owning_group["id"], 0) + 1
        resolved.append(
            {
                "group_name": owning_group["name"],
                "option_id": str(option["id"]),
                "option_label": option["label"],
                "price_delta_paise": int(option["price_delta_paise"] or 0),
                "extra_duration_mins": int(option.get("extra_duration_mins") or 0),
                # None means "inherit the parent item's rate/HSN".
                "tax_rate_bps": option.get("tax_rate_bps"),
                "hsn_sac_code": option.get("hsn_sac_code"),
                "cost_price_paise": option.get("cost_price_paise"),
                "track_inventory": bool(option.get("track_inventory")),
            }
        )

    for group in groups:
        if not options_by_group.get(group["id"]):
            continue
        chosen = chosen_by_group.get(group["id"], 0)
        if group["is_required"] and chosen < int(group["min_select"] or 1):
            raise AppError(
                422,
                "MODIFIER_REQUIRED",
                "Choose required extras",
                f"Please choose from {group['name']}.",
            )
        if group["max_select"] is not None and chosen > int(group["max_select"]):
            raise AppError(
                422,
                "MODIFIER_LIMIT",
                "Too many extras",
                f"Choose at most {group['max_select']} from {group['name']}.",
            )
    return resolved


async def _resolve_lines(
    conn: AsyncConnection,
    merchant_id: uuid.UUID,
    lines: list[Any],
    *,
    public: bool,
    allow_price_override: bool,
) -> list[dict[str, Any]]:
    resolved: list[dict[str, Any]] = []
    for index, raw in enumerate(lines):
        line = raw if isinstance(raw, dict) else raw.model_dump()
        if line.get("catalog_item_id") or line.get("item_id"):
            item = await _resolve_catalog_line(
                conn,
                merchant_id,
                line,
                public=public,
                allow_price_override=allow_price_override,
            )
        else:
            if public:
                raise AppError(422, "ITEM_REQUIRED", "Item required", "Choose items from the menu.")
            check_text_fields({"line_name": line.get("name")})
            if not line.get("name") or line.get("unit_price_paise") is None:
                raise AppError(
                    422,
                    "CUSTOM_LINE_INCOMPLETE",
                    "Custom line incomplete",
                    "Custom lines need a description and price.",
                )
            if not allow_price_override:
                raise AppError(
                    403,
                    "PERMISSION_DENIED",
                    "Permission denied",
                    "Adding custom-priced lines needs the pricing permission.",
                )
            item = {
                "catalog_item_id": None,
                "variant_id": None,
                "item_type": line.get("item_type", "custom"),
                "name": line["name"],
                "variant_label": None,
                "selected_modifiers": [],
                "duration_mins_snapshot": None,
                "buffer_mins": 0,
                "quantity_mode": "seats",
                "max_qty_per_order": None,
                "resource_id": None,
                "daily_capacity_limit": None,
                "timing_mode_snapshot": line.get("timing_mode", "none"),
                "preferred_date": line.get("preferred_date"),
                "preferred_window": line.get("preferred_window"),
                "unit_label": None,
                "qty": Decimal(str(line["qty"])),
                "unit_price_paise": int(line["unit_price_paise"]),
                "pricing_mode_snapshot": "fixed",
                "is_price_finalized": True,
                "cost_price_paise": None,
                "line_discount_paise": int(line.get("line_discount_paise") or 0),
                "is_tax_inclusive": True,
                "tax_rate_bps": int(line.get("tax_rate_bps") or 0),
                "hsn_sac_code": line.get("hsn_sac_code"),
                "recurring_interval": None,
                "customer_note": line.get("customer_note"),
                "digital_delivery_snapshot": None,
                "timing_mode": (
                    "date_window"
                    if line.get("preferred_date") is not None
                    else line.get("timing_mode", "none")
                ),
                "preferred_label": line.get("preferred_label"),
                "starts_at": line.get("starts_at"),
                "ends_at": line.get("ends_at"),
                "schedule_label": line.get("schedule_label"),
                "track_inventory": False,
                "max_bookings_per_slot": 1,
            }
        item["sort_order"] = index
        resolved.append(item)
    return resolved


def _has_unfinalized(resolved: list[dict[str, Any]]) -> bool:
    """True when any line still lacks an exact, merchant-set price."""
    return any(
        not line.get("is_price_finalized", True) or line.get("unit_price_paise") is None
        for line in resolved
    )


def _compute_totals(
    resolved: list[dict[str, Any]],
    *,
    header: dict[str, Any],
    gst_enabled: bool,
    merchant_state_code: str | None,
    buyer_state_code: str | None,
) -> OrderTotals:
    totals_lines = [
        TotalsLine(
            qty=line["qty"],
            unit_price_paise=(
                int(line["unit_price_paise"])
                if line.get("unit_price_paise") is not None
                else 0
            ),
            line_discount_paise=line["line_discount_paise"],
            tax_rate_bps=line["tax_rate_bps"],
            is_tax_inclusive=line["is_tax_inclusive"],
            cost_price_paise=line["cost_price_paise"],
            item_type=line["item_type"],
            tax_components=[
                TaxComponent(
                    amount_paise=int(component["amount_paise"]),
                    tax_rate_bps=int(component.get("tax_rate_bps") or 0),
                    hsn_sac_code=component.get("hsn_sac_code"),
                    label=component.get("label"),
                )
                for component in line.get("tax_components") or []
            ],
        )
        for line in resolved
    ]
    extras = [
        ExtraCharge(
            label=charge["label"],
            amount_paise=int(charge["amount_paise"]),
            is_taxable=bool(charge.get("is_taxable", True)),
            charge_type=charge.get("charge_type", "other"),
            tax_rate_bps=int(charge.get("tax_rate_bps") or 0),
            is_tax_inclusive=bool(charge.get("is_tax_inclusive", True)),
            hsn_sac_code=charge.get("hsn_sac_code"),
        )
        for charge in header.get("extra_charges") or []
    ]
    return calculate_order_totals(
        totals_lines,
        is_gst_invoice=gst_enabled,
        merchant_state_code=merchant_state_code,
        buyer_state_code=buyer_state_code,
        discount_type=header.get("discount_type", "none"),
        discount_value=int(header.get("discount_value") or 0),
        extra_charges=extras,
        round_to_rupee=header.get("round_off_paise") is None,
        round_off_paise=header.get("round_off_paise"),
    )


# ---------------------------------------------------------------------------
# Persistence helpers.
# ---------------------------------------------------------------------------
async def _insert_order(
    conn: AsyncConnection,
    *,
    merchant_id: uuid.UUID,
    order_id: uuid.UUID,
    order_number: str,
    public_token: str,
    source: str,
    header: dict[str, Any],
    totals: OrderTotals,
    order_status: str,
    created_by: uuid.UUID | None,
    accepted_at: datetime | None,
    recurring_plan_id: uuid.UUID | None = None,
    is_gst_invoice: bool = False,
    has_unfinalized_pricing: bool = False,
) -> None:
    await conn.execute(
        """
        INSERT INTO orders
            (id, merchant_id, order_number, public_token, source, customer_id,
             buyer_name, buyer_phone, buyer_address, buyer_company_name,
             buyer_legal_name, buyer_gstin, buyer_state_code, fulfillment_mode,
             fulfillment_date, order_status,
             payment_status, accepted_at, discount_type, discount_value,
             discount_label, extra_charges, subtotal_paise, discount_paise,
             extra_charges_paise, taxable_paise, cgst_paise, sgst_paise,
             igst_paise, total_tax_paise, round_off_paise, grand_total_paise,
             is_gst_invoice, recurring_plan_id, customer_note,
             created_by, has_unfinalized_pricing)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s,
                %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s,
                %s, %s, %s, %s, %s, %s)
        """,
        (
            order_id,
            merchant_id,
            order_number,
            public_token,
            source,
            header.get("customer_id"),
            header.get("buyer_name"),
            header.get("buyer_phone"),
            header.get("buyer_address"),
            header.get("buyer_company_name"),
            header.get("buyer_legal_name"),
            header.get("buyer_gstin"),
            header.get("buyer_state_code"),
            header.get("fulfillment_mode"),
            header.get("fulfillment_date"),
            order_status,
            "unpaid",
            accepted_at,
            header.get("discount_type", "none"),
            int(header.get("discount_value") or 0),
            header.get("discount_label"),
            Jsonb(header.get("extra_charges") or []),
            totals.subtotal_paise,
            totals.discount_paise,
            totals.extra_charges_paise,
            totals.taxable_paise,
            totals.cgst_paise,
            totals.sgst_paise,
            totals.igst_paise,
            totals.total_tax_paise,
            totals.round_off_paise,
            totals.grand_total_paise,
            is_gst_invoice,
            recurring_plan_id,
            header.get("customer_note"),
            created_by,
            has_unfinalized_pricing,
        ),
    )


async def _insert_items(
    conn: AsyncConnection,
    *,
    merchant_id: uuid.UUID,
    order_id: uuid.UUID,
    resolved: list[dict[str, Any]],
    totals: OrderTotals,
) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for index, line in enumerate(resolved):
        totals_line = totals.lines[index]
        line_total = (
            totals_line.line_total_paise
            if line.get("unit_price_paise") is not None
            else None
        )
        row = await (
            await conn.execute(
                """
                INSERT INTO order_items
                    (merchant_id, order_id, catalog_item_id, variant_id, item_type,
                     name, variant_label, selected_modifiers, unit_label, qty,
                     unit_price_paise, cost_price_paise, line_discount_paise,
                     is_tax_inclusive, tax_rate_bps, hsn_sac_code, tax_breakdown,
                     taxable_value_paise, tax_amount_paise, line_total_paise,
                     recurring_interval, customer_note, digital_delivery_snapshot,
                     sort_order, pricing_mode_snapshot, is_price_finalized,
                     timing_mode_snapshot, preferred_date, preferred_window,
                     duration_mins_snapshot)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s,
                        %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                RETURNING id
                """,
                (
                    merchant_id,
                    order_id,
                    line["catalog_item_id"],
                    line["variant_id"],
                    line["item_type"],
                    line["name"],
                    line["variant_label"],
                    Jsonb(line["selected_modifiers"]),
                    line["unit_label"],
                    line["qty"],
                    line["unit_price_paise"],
                    line["cost_price_paise"],
                    line["line_discount_paise"],
                    line["is_tax_inclusive"],
                    line["tax_rate_bps"],
                    line["hsn_sac_code"],
                    Jsonb(totals_line.tax_breakdown),
                    totals_line.taxable_value_paise,
                    totals_line.tax_amount_paise,
                    line_total,
                    line["recurring_interval"],
                    line["customer_note"],
                    Jsonb(line["digital_delivery_snapshot"])
                    if line["digital_delivery_snapshot"] is not None
                    else None,
                    index,
                    line.get("pricing_mode_snapshot", "fixed"),
                    bool(line.get("is_price_finalized", True)),
                    line.get("timing_mode_snapshot", "none"),
                    line.get("preferred_date"),
                    line.get("preferred_window"),
                    line.get("duration_mins_snapshot"),
                ),
            )
        ).fetchone()
        rows.append({**line, "id": row["id"], "totals_line": totals_line})
    return rows


_WINDOW_SPANS = {
    "morning": (9, 0, 12, 0),
    "afternoon": (12, 0, 16, 0),
    "evening": (16, 0, 21, 0),
}


def _preferred_window_span(
    day: date, window: str | None, timezone: str
) -> tuple[datetime, datetime]:
    """Turn a preferred day + window into a concrete calendar span."""
    tz = ZoneInfo(timezone)
    start_hour, start_min, end_hour, end_min = _WINDOW_SPANS.get(
        window or "anytime", (0, 0, 23, 59)
    )
    start = datetime(day.year, day.month, day.day, start_hour, start_min, tzinfo=tz)
    end = datetime(day.year, day.month, day.day, end_hour, end_min, tzinfo=tz)
    return start, end


async def _insert_bookings(
    conn: AsyncConnection,
    *,
    merchant_id: uuid.UUID,
    order_id: uuid.UUID,
    items: list[dict[str, Any]],
    timezone: str,
    accepted_order: bool,
) -> None:
    exact_lines: list[tuple[dict[str, Any], datetime, datetime, int]] = []
    for item in items:
        mode = item.get("timing_mode") or "none"
        if mode == "none":
            continue
        starts_at = item.get("starts_at")
        ends_at = item.get("ends_at")
        if mode == "exact_slot":
            if starts_at is None:
                raise AppError(
                    422, "SLOT_REQUIRED", "Choose a time slot", "This item needs a booking time."
                )
            span_mins, seats = blocked_span(
                unit_duration_mins=int(
                    item.get("duration_mins_snapshot")
                    or item.get("duration_mins")
                    or 0
                ),
                buffer_mins=int(item.get("buffer_mins") or 0),
                quantity=item["qty"],
                quantity_mode=item.get("quantity_mode") or "seats",
            )
            if span_mins <= 0:
                raise AppError(
                    422,
                    "DURATION_REQUIRED",
                    "Duration required",
                    "Set how long this service takes before taking bookings.",
                )
            max_qty = item.get("max_qty_per_order")
            if max_qty is not None and seats > int(max_qty):
                raise AppError(
                    422,
                    "QTY_ABOVE_MAXIMUM",
                    "Too many for one slot",
                    f"At most {max_qty} can be booked at once.",
                )
            exact_lines.append(
                (item, starts_at, starts_at + timedelta(minutes=span_mins), seats)
            )
            continue
        preferred_date = item.get("preferred_date")
        if preferred_date is None:
            # Delivery date is optional; without one there is nothing to put
            # on the calendar.
            continue
        if preferred_date < date.today():
            raise AppError(
                422, "DATE_IN_PAST", "Pick a future date", "That date has already passed."
            )
        # slot_bookings stores a span per booking, so the preferred day
        # becomes an explicit window on the calendar. Merchant-entered
        # delivery dates are informational and do not consume daily capacity.
        starts_at, ends_at = _preferred_window_span(
            preferred_date, item.get("preferred_window"), timezone
        )
        await conn.execute(
            """
            INSERT INTO slot_bookings
                (merchant_id, order_id, order_item_id, catalog_item_id, variant_id,
                 timing_mode, starts_at, ends_at, preferred_label, schedule_label,
                 booking_status)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            """,
            (
                merchant_id,
                order_id,
                item["id"],
                item["catalog_item_id"],
                item["variant_id"],
                mode,
                starts_at,
                ends_at,
                item.get("preferred_label") or str(preferred_date),
                item.get("schedule_label"),
                "confirmed" if accepted_order else "soft_held",
            ),
        )

    # Deterministic resource order avoids two carts deadlocking on A->B/B->A.
    for item, starts_at, ends_at, seats in sorted(
        exact_lines, key=lambda entry: str(entry[0].get("resource_id") or "")
    ):
        await assert_requested_slot(
            conn,
            merchant_id=merchant_id,
            item=item,
            starts_at=starts_at,
            timezone=timezone,
        )
        await book_slot_atomic(
            conn,
            merchant_id=merchant_id,
            order_id=order_id,
            order_item_id=item["id"],
            catalog_item_id=item["catalog_item_id"],
            variant_id=item["variant_id"],
            starts_at=starts_at,
            ends_at=ends_at,
            seats_needed=seats,
            confirmed=accepted_order,
            resource_id=item.get("resource_id"),
            service_ends_at=(
                starts_at
                + timedelta(
                    minutes=max(
                        0,
                        int(item.get("duration_mins_snapshot") or 0)
                        * (
                            max(1, int(item["qty"]))
                            if (item.get("quantity_mode") or "seats")
                            == "consecutive_duration"
                            else 1
                        ),
                    )
                )
                if int(item.get("duration_mins_snapshot") or 0) > 0
                else None
            ),
        )


async def _modifier_stock_move(
    conn: AsyncConnection,
    *,
    merchant_id: uuid.UUID,
    order_id: uuid.UUID,
    item: dict[str, Any],
    direction: int,
    reason: str,
    actor_user_id: uuid.UUID | None,
) -> None:
    """Deduct/restock add-ons. Each selected option counts once per line."""
    modifiers = item.get("selected_modifiers") or []
    if isinstance(modifiers, str):
        modifiers = json.loads(modifiers)
    if direction < 0:
        deducted: dict[str, int] = {}
        for modifier in modifiers:
            option_id = modifier.get("option_id")
            if not option_id or not modifier.get("track_inventory"):
                continue
            row = await (
                await conn.execute(
                    """
                    UPDATE catalog_modifier_options
                       SET stock_qty = COALESCE(stock_qty, 0) - 1
                     WHERE id = %s AND merchant_id = %s
                     RETURNING new.stock_qty AS balance
                    """,
                    (uuid.UUID(str(option_id)), merchant_id),
                )
            ).fetchone()
            if row is None:
                continue
            await conn.execute(
                """
                INSERT INTO catalog_stock_movements
                    (merchant_id, modifier_option_id, delta_qty, balance_after,
                     reason, reference_order_id, created_by)
                VALUES (%s, %s, %s, %s, %s, %s, %s)
                """,
                (
                    merchant_id,
                    uuid.UUID(str(option_id)),
                    -1,
                    int(row["balance"] or 0),
                    reason,
                    order_id,
                    actor_user_id,
                ),
            )
            key = str(option_id)
            deducted[key] = deducted.get(key, 0) + 1
        if deducted and item.get("id"):
            await conn.execute(
                "UPDATE order_items SET modifier_stock_deducted = %s WHERE id = %s",
                (Jsonb(deducted), item["id"]),
            )
        return

    deducted_raw = item.get("modifier_stock_deducted") or {}
    if isinstance(deducted_raw, str):
        deducted_raw = json.loads(deducted_raw)
    for option_id, units in deducted_raw.items():
        units = int(units or 0)
        if units <= 0:
            continue
        row = await (
            await conn.execute(
                """
                UPDATE catalog_modifier_options
                   SET stock_qty = COALESCE(stock_qty, 0) + %s
                 WHERE id = %s AND merchant_id = %s
                 RETURNING new.stock_qty AS balance
                """,
                (units, uuid.UUID(str(option_id)), merchant_id),
            )
        ).fetchone()
        if row is None:
            continue
        await conn.execute(
            """
            INSERT INTO catalog_stock_movements
                (merchant_id, modifier_option_id, delta_qty, balance_after,
                 reason, reference_order_id, created_by)
            VALUES (%s, %s, %s, %s, %s, %s, %s)
            """,
            (
                merchant_id,
                uuid.UUID(str(option_id)),
                units,
                int(row["balance"] or 0),
                reason,
                order_id,
                actor_user_id,
            ),
        )
    if deducted_raw and item.get("id"):
        await conn.execute(
            "UPDATE order_items SET modifier_stock_deducted = '{}'::jsonb WHERE id = %s",
            (item["id"],),
        )


async def _stock_move(
    conn: AsyncConnection,
    *,
    merchant_id: uuid.UUID,
    order_id: uuid.UUID,
    items: list[dict[str, Any]],
    direction: int,
    reason: str,
    actor_user_id: uuid.UUID | None,
) -> None:
    """direction = -1 deduct on confirm, +1 restock on cancel/edit."""
    for item in items:
        await _modifier_stock_move(
            conn,
            merchant_id=merchant_id,
            order_id=order_id,
            item=item,
            direction=direction,
            reason=reason,
            actor_user_id=actor_user_id,
        )
        if not item.get("catalog_item_id"):
            continue
        if direction < 0:
            track_inventory = item.get("track_inventory")
            if track_inventory is None:
                tracked = await (
                    await conn.execute(
                        "SELECT track_inventory FROM catalog_items "
                        "WHERE id = %s AND merchant_id = %s",
                        (item["catalog_item_id"], merchant_id),
                    )
                ).fetchone()
                track_inventory = bool(tracked["track_inventory"]) if tracked else False
            if not track_inventory:
                continue
            qty = Decimal(str(item["qty"]))
            units = int(qty)
            if qty != units:
                raise AppError(
                    422,
                    "STOCK_QTY_NOT_INTEGER",
                    "Whole units only",
                    "Stock-tracked items must be ordered in whole units.",
                )
            if units <= 0:
                continue
            deducted = units
        else:
            units = int(item.get("stock_deducted_qty") or 0)
            deducted = 0
            if units <= 0:
                continue
        delta = direction * units
        if item.get("variant_id"):
            row = await (
                await conn.execute(
                    """
                    UPDATE catalog_item_variants
                       SET stock_qty = COALESCE(stock_qty, 0) + %s
                     WHERE id = %s AND merchant_id = %s
                    RETURNING new.stock_qty AS balance
                    """,
                    (delta, item["variant_id"], merchant_id),
                )
            ).fetchone()
        else:
            row = await (
                await conn.execute(
                    """
                    UPDATE catalog_items
                       SET stock_qty = COALESCE(stock_qty, 0) + %s
                     WHERE id = %s AND merchant_id = %s
                    RETURNING new.stock_qty AS balance
                    """,
                    (delta, item["catalog_item_id"], merchant_id),
                )
            ).fetchone()
        if row is None:
            continue
        await conn.execute(
            """
            INSERT INTO catalog_stock_movements
                (merchant_id, item_id, variant_id, delta_qty, balance_after,
                 reason, reference_order_id, created_by)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
            """,
            (
                merchant_id,
                item["catalog_item_id"],
                item.get("variant_id"),
                delta,
                int(row["balance"] or 0),
                reason,
                order_id,
                actor_user_id,
            ),
        )
        if item.get("id"):
            await conn.execute(
                "UPDATE order_items SET stock_deducted_qty = %s WHERE id = %s",
                (deducted, item["id"]),
            )


async def _sync_khata_charge(
    conn: AsyncConnection,
    *,
    merchant_id: uuid.UUID,
    order_id: uuid.UUID,
    customer_id: uuid.UUID | None,
    target_paise: int,
    billed_paise: int,
    actor_user_id: uuid.UUID | None,
    note: str,
) -> int:
    """Post only the net delta of an order's Khata charge.

    Positive delta -> `order_charge`; negative -> `order_credit` (non-cash, so
    cashflow reports never double count). The Khata ledger is append-only: past
    entries are never mutated.
    """
    if customer_id is None:
        return int(billed_paise)
    delta = int(target_paise) - int(billed_paise)
    if delta == 0:
        return int(billed_paise)
    await post_ledger_entry_tx(
        conn,
        merchant_id=merchant_id,
        customer_id=customer_id,
        entry_type="order_charge" if delta > 0 else "order_credit",
        signed_amount_paise=delta,
        actor_user_id=actor_user_id,
        reference_order_id=order_id,
        note=note,
    )
    await conn.execute(
        "UPDATE orders SET billed_to_khata_paise = %s WHERE id = %s",
        (int(target_paise), order_id),
    )
    return int(target_paise)


async def _spawn_recurring_from_order(
    conn: AsyncConnection,
    *,
    merchant_id: uuid.UUID,
    order: dict[str, Any],
    items: list[dict[str, Any]],
    timezone: str,
    actor_user_id: uuid.UUID | None,
) -> uuid.UUID | None:
    """Auto-create one recurring plan per recurring line of an accepted order.

    The order row links to the first plan; every recurring line (product or
    service) gets its own plan so subscriptions bill independently.
    """
    if order.get("recurring_plan_id") or order.get("customer_id") is None:
        return None
    lines = [item for item in items if item.get("recurring_interval") is not None]
    if not lines:
        return None
    today = datetime.now(ZoneInfo(timezone)).date()
    first_plan_id: uuid.UUID | None = None
    for line in lines:
        title = str(line["name"])
        if line.get("variant_label"):
            title = f"{title} / {line['variant_label']}"
        row = await (
            await conn.execute(
                """
                INSERT INTO recurring_plans
                    (merchant_id, customer_id, origin_order_id, catalog_item_id, variant_id,
                     title, recurring_interval, qty, unit_price_paise, tax_rate_bps,
                     hsn_sac_code, is_tax_inclusive, next_due_date, created_by)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                RETURNING id
                """,
                (
                    merchant_id,
                    order["customer_id"],
                    order["id"],
                    line.get("catalog_item_id"),
                    line.get("variant_id"),
                    title[:160],
                    line["recurring_interval"],
                    line["qty"],
                    int(line["unit_price_paise"]),
                    int(line.get("tax_rate_bps") or 0),
                    line.get("hsn_sac_code"),
                    bool(line.get("is_tax_inclusive", True)),
                    _advance_date(today, line["recurring_interval"]),
                    actor_user_id,
                ),
            )
        ).fetchone()
        if row is None:
            continue
        if first_plan_id is None:
            first_plan_id = row["id"]
    if first_plan_id is None:
        return None
    await conn.execute(
        "UPDATE orders SET recurring_plan_id = %s WHERE id = %s", (first_plan_id, order["id"])
    )
    return first_plan_id


async def _post_payment_ledger(
    conn: AsyncConnection,
    *,
    merchant_id: uuid.UUID,
    order: dict[str, Any],
    payment: dict[str, Any],
    actor_user_id: uuid.UUID | None,
) -> uuid.UUID | None:
    """Post a verified order payment/refund to Khata and link the entry back."""
    if order.get("customer_id") is None:
        return None
    inflow = payment["direction"] == "inflow"
    entry = await post_ledger_entry_tx(
        conn,
        merchant_id=merchant_id,
        customer_id=order["customer_id"],
        entry_type="payment_received" if inflow else "refund_given",
        signed_amount_paise=(
            -int(payment["amount_paise"]) if inflow else int(payment["amount_paise"])
        ),
        actor_user_id=actor_user_id,
        payment_mode=payment["payment_mode"],
        payment_reference=payment.get("utr_reference"),
        reference_order_id=order["id"],
        occurred_at=payment.get("occurred_at"),
        note=f"{'Payment' if inflow else 'Refund'} for {order['order_number']}",
    )
    await conn.execute(
        "UPDATE order_payments SET ledger_entry_id = %s WHERE id = %s",
        (entry["id"], payment["id"]),
    )
    return entry["id"]


async def _recalc_paid(conn: AsyncConnection, order_id: uuid.UUID) -> None:
    row = await (
        await conn.execute(
            """
            SELECT COALESCE(SUM(
                       CASE WHEN direction = 'inflow' THEN amount_paise
                            ELSE -amount_paise END
                   ) FILTER (WHERE status = 'verified'), 0) AS paid
            FROM order_payments
            WHERE order_id = %s
            """,
            (order_id,),
        )
    ).fetchone()
    paid = int(row["paid"] if row else 0)
    order = await (
        await conn.execute(
            "SELECT grand_total_paise FROM orders WHERE id = %s", (order_id,)
        )
    ).fetchone()
    grand = int(order["grand_total_paise"] if order else 0)
    if paid <= 0:
        status = "unpaid"
    elif paid < grand:
        status = "partial"
    else:
        status = "paid"
    await conn.execute(
        "UPDATE orders SET paid_paise = %s, payment_status = %s WHERE id = %s",
        (paid, status, order_id),
    )


# ---------------------------------------------------------------------------
# Order detail / DTOs.
# ---------------------------------------------------------------------------
async def _order_row(
    conn: AsyncConnection, order_id: uuid.UUID, *, for_update: bool = False
) -> dict[str, Any]:
    query = "SELECT * FROM orders WHERE id = %s"
    if for_update:
        query += " FOR UPDATE"
    row = await (await conn.execute(query, (order_id,))).fetchone()
    if row is None:
        raise AppError(404, "ORDER_NOT_FOUND", "Order not found", "It may have been removed.")
    return dict(row)


async def _order_detail(
    conn: AsyncConnection,
    order_id: uuid.UUID,
    permissions: frozenset[str] | None,
) -> dict[str, Any]:
    order = await _order_row(conn, order_id)
    items = await (
        await conn.execute(
            "SELECT * FROM order_items WHERE order_id = %s ORDER BY sort_order ASC, id ASC",
            (order_id,),
        )
    ).fetchall()
    payments = await (
        await conn.execute(
            "SELECT * FROM order_payments WHERE order_id = %s ORDER BY created_at ASC, id ASC",
            (order_id,),
        )
    ).fetchall()
    bookings = await (
        await conn.execute(
            "SELECT * FROM slot_bookings WHERE order_id = %s ORDER BY starts_at ASC NULLS LAST, id ASC",
            (order_id,),
        )
    ).fetchall()
    customer = None
    if order["customer_id"] is not None:
        row = await (
            await conn.execute(
                "SELECT id, name, phone, email, address, address_line1, address_line2,"
                " locality, city, state, country, pincode, notes, tags, company_name,"
                " gstin, state_code, balance_paise"
                " FROM customers WHERE id = %s",
                (order["customer_id"],),
            )
        ).fetchone()
        customer = dict(row) if row else None
    item_payloads = []
    for row in items:
        payload = dict(row)
        if permissions is not None:
            payload = redact_order_item_for_role(payload, permissions)
        else:
            payload = {key: value for key, value in payload.items() if key not in _PRIVATE_ITEM_FIELDS}
        payload.pop("digital_delivery_snapshot", None)
        payload.pop("modifier_stock_deducted", None)
        # qty is NUMERIC in PostgreSQL; JSON should carry a number, not "3.00".
        payload["qty"] = float(payload["qty"])
        item_payloads.append(payload)
    # Linked money entries (expenses and payments received) are only visible to roles
    # that can read the money ledger (staff can see orders but not money).
    # Managers also never see the owner's personal (non-operating) entries.
    expenses: list[dict[str, Any]] = []
    if permissions is None or (
        "money.ledger.read_operating" in permissions
        or "money.non_operating.manage" in permissions
    ):
        kind_clause = (
            ""
            if permissions is None or "money.non_operating.manage" in permissions
            else "AND COALESCE(mc.accounting_kind, 'operating') <> 'non_operating'"
        )
        expense_rows = await (
            await conn.execute(
                f"""
                SELECT me.id, me.entry_type, me.amount_paise, me.payment_mode,
                       me.occurred_at, me.party_name, me.note, me.status, me.category_id,
                       mc.name AS category_name,
                       COALESCE(mc.accounting_kind, 'operating') AS accounting_kind
                FROM money_entries me
                LEFT JOIN money_categories mc ON mc.id = me.category_id
                WHERE me.merchant_id = %s AND me.order_id = %s
                  AND me.status = 'active' {kind_clause}
                ORDER BY me.occurred_at DESC, me.id DESC
                """,
                (order["merchant_id"], order_id),
            )
        ).fetchall()
        expenses = [dict(row) for row in expense_rows]
    return {
        **order,
        "items": item_payloads,
        "payments": [dict(row) for row in payments],
        "bookings": [
            {key: value for key, value in dict(row).items() if key != "slot_range"}
            for row in bookings
        ],
        "customer": customer,
        "expenses": expenses,
    }


# ---------------------------------------------------------------------------
# Workspace: list / create / update.
# ---------------------------------------------------------------------------
_ORDER_SORTS = {
    "newest": "created_at DESC, id DESC",
    "oldest": "created_at ASC, id ASC",
    "amount_desc": "grand_total_paise DESC, created_at DESC, id DESC",
    "amount_asc": "grand_total_paise ASC, created_at DESC, id DESC",
    "due_desc": "balance_due_paise DESC, created_at DESC, id DESC",
}


async def list_orders(
    ctx: WorkspaceContext,
    *,
    order_status: str | None,
    payment_status: str | None,
    source: str | None,
    customer_id: uuid.UUID | None,
    has_balance_due: bool | None,
    q: str | None,
    date_from: datetime | None,
    date_to: datetime | None,
    limit: int,
    offset: int,
    sort: str = "newest",
) -> dict[str, Any]:
    clauses = ["merchant_id = %s"]
    params: list[Any] = [ctx.merchant_id]
    if order_status:
        clauses.append("order_status = %s")
        params.append(order_status)
    if payment_status:
        clauses.append("payment_status = %s")
        params.append(payment_status)
    if source:
        clauses.append("source = %s")
        params.append(source)
    if customer_id:
        clauses.append("customer_id = %s")
        params.append(customer_id)
    if has_balance_due is True:
        clauses.append("balance_due_paise > 0 AND order_status <> 'cancelled'")
    elif has_balance_due is False:
        clauses.append("balance_due_paise = 0")
    if q:
        # Escape LIKE wildcards so a literal "%"/"_" in the search box cannot
        # widen the match; the trailing "%"s stay as the contains-operators.
        term = q.strip().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        like = f"%{term}%"
        clauses.append(
            "(order_number ILIKE %s ESCAPE '\\' OR buyer_name ILIKE %s ESCAPE '\\'"
            " OR buyer_phone ILIKE %s ESCAPE '\\' OR invoice_number ILIKE %s ESCAPE '\\'"
            " OR EXISTS (SELECT 1 FROM order_items oi WHERE oi.order_id = orders.id"
            " AND oi.name ILIKE %s ESCAPE '\\'))"
        )
        params.extend([like, like, like, like, like])
    if date_from:
        clauses.append("created_at >= %s")
        params.append(date_from)
    if date_to:
        clauses.append("created_at < %s")
        params.append(date_to)
    history_days = ctx.entitlements.limits.get("history_window_days")
    if history_days is not None:
        clauses.append("created_at >= now() - make_interval(days => %s)")
        params.append(int(history_days))
    where = " AND ".join(clauses)
    rows = await (
        await ctx.conn.execute(
            "SELECT id, order_number, source, customer_id, buyer_name, buyer_phone,"
            " fulfillment_mode, order_status, payment_status, grand_total_paise,"
            " paid_paise, balance_due_paise, billed_to_khata_paise, invoice_number,"
            " created_at, accepted_at, completed_at, canceled_at,"
            " (SELECT count(*) FROM order_items oi WHERE oi.order_id = orders.id) AS item_count,"
            " (SELECT string_agg(oi.name, ', ') FROM ("
            "   SELECT name FROM order_items WHERE order_id = orders.id"
            "   ORDER BY sort_order, id LIMIT 3) oi) AS items_summary"
            f" FROM orders WHERE {where} ORDER BY {_ORDER_SORTS.get(sort, _ORDER_SORTS['newest'])} LIMIT %s OFFSET %s",
            [*params, limit, offset],
        )
    ).fetchall()
    summary = await (
        await ctx.conn.execute(
            "SELECT count(*) AS c, COALESCE(SUM(balance_due_paise) FILTER ("
            "WHERE balance_due_paise > 0 AND order_status <> 'cancelled'), 0) AS due_paise "
            f"FROM orders WHERE {where}",
            params,
        )
    ).fetchone()
    counts = await (
        await ctx.conn.execute(
            """
            SELECT
                COUNT(*) FILTER (WHERE order_status = 'requested') AS requested,
                COUNT(*) FILTER (WHERE order_status = 'accepted') AS accepted,
                COUNT(*) FILTER (WHERE order_status = 'completed') AS completed,
                COUNT(*) FILTER (WHERE order_status = 'cancelled') AS cancelled,
                COUNT(*) FILTER (WHERE payment_status IN ('unpaid', 'partial')
                                  AND order_status <> 'cancelled') AS unpaid,
                COALESCE(SUM(balance_due_paise) FILTER (
                    WHERE payment_status IN ('unpaid', 'partial')
                      AND order_status <> 'cancelled'), 0) AS unpaid_paise
            FROM orders
            """
        )
    ).fetchone()
    return {
        "items": [dict(row) for row in rows],
        "total": int(summary["c"] if summary else 0),
        "filtered_due_paise": int(summary["due_paise"] if summary else 0),
        "limit": limit,
        "offset": offset,
        "counts": {
            "requested": int(counts["requested"] if counts else 0),
            "accepted": int(counts["accepted"] if counts else 0),
            "completed": int(counts["completed"] if counts else 0),
            "cancelled": int(counts["cancelled"] if counts else 0),
            "unpaid": int(counts["unpaid"] if counts else 0),
            "unpaid_paise": int(counts["unpaid_paise"] if counts else 0),
        },
        "history_window_days": history_days,
    }


async def order_activity(
    conn: AsyncConnection, merchant_id: uuid.UUID
) -> uuid.UUID | None:
    row = await (
        await conn.execute(
            """
            SELECT id
            FROM orders
            WHERE merchant_id = %s AND source = 'storefront'
            ORDER BY created_at DESC, id DESC
            LIMIT 1
            """,
            (merchant_id,),
        )
    ).fetchone()
    return row["id"] if row else None


async def _customer_snapshot(
    conn: AsyncConnection, merchant_id: uuid.UUID, customer_id: uuid.UUID | None
) -> dict[str, Any]:
    if customer_id is None:
        return {}
    customer = await (
        await conn.execute(
            "SELECT * FROM customers WHERE id = %s AND merchant_id = %s",
            (customer_id, merchant_id),
        )
    ).fetchone()
    if customer is None:
        raise AppError(404, "CUSTOMER_NOT_FOUND", "Customer not found", "Pick another customer.")
    if customer["merged_into_customer_id"] is not None:
        raise AppError(409, "CUSTOMER_MERGED", "Customer was merged", "Pick the active profile.")
    return dict(customer)


def _compose_customer_address(customer: dict[str, Any]) -> str | None:
    """Full postal address for the order snapshot, not just the legacy line."""
    parts = [
        customer.get("address_line1"),
        customer.get("address_line2"),
        customer.get("locality"),
        customer.get("city"),
        customer.get("state"),
        customer.get("pincode"),
    ]
    line = ", ".join(str(part).strip() for part in parts if part and str(part).strip())
    country = str(customer.get("country") or "").strip()
    if line and country and country.lower() != "india":
        line = f"{line}, {country}"
    return line or customer.get("address")


# Buyer fields captured only under the matching merchant setting (the
# customer-sheet toggles): address, and the B2B/GST bundle. buyer_state_code
# is deliberately not gated: on an order it is the place of supply for the
# seller's own GST math, needed even for B2C bills.
_ORDER_ADDRESS_FIELDS = ("buyer_address",)
_ORDER_GST_FIELDS = (
    "buyer_company_name",
    "buyer_legal_name",
    "buyer_gstin",
)


def _gated_order_fields(merchant: dict[str, Any]) -> frozenset[str]:
    gated: set[str] = set()
    if not customer_address_enabled(merchant):
        gated.update(_ORDER_ADDRESS_FIELDS)
    if not customer_gst_enabled(merchant):
        gated.update(_ORDER_GST_FIELDS)
    return frozenset(gated)


def _gate_order_header(header: dict[str, Any], merchant: dict[str, Any]) -> dict[str, Any]:
    """New orders: drop buyer address/GST values the merchant opted out of,
    whether they arrived in the payload or would be copied from the customer."""
    for key in _gated_order_fields(merchant):
        header[key] = None
    return header


def _apply_customer_snapshot(
    header: dict[str, Any], customer: dict[str, Any], merchant: dict[str, Any]
) -> None:
    # Gate first: payload-supplied buyer fields must be dropped even when
    # the order is not linked to a customer record.
    _gate_order_header(header, merchant)
    if not customer:
        return
    gated = _gated_order_fields(merchant)
    for key, source in (
        ("buyer_name", "name"),
        ("buyer_phone", "phone"),
        ("buyer_address", None),
        ("buyer_company_name", "company_name"),
        ("buyer_legal_name", "legal_name"),
        ("buyer_gstin", "gstin"),
        ("buyer_state_code", "state_code"),
    ):
        if key in gated or header.get(key) is not None:
            continue
        value = _compose_customer_address(customer) if source is None else customer.get(source)
        if value is not None:
            header[key] = value


async def preview_order(ctx: WorkspaceContext, payload: dict[str, Any]) -> dict[str, Any]:
    """Dry-run an order draft: same line resolution and totals as create_order,
    without writing anything. Returns line-level issues so the New Order sheet
    can highlight the exact line instead of failing only on submit."""
    ctx.require("orders.read")
    finance = await _finance(ctx.conn, ctx.merchant_id)
    gst_enabled = bool(finance.get("gst_enabled"))
    header = {**payload}
    header["customer_id"] = payload.get("customer_id")
    customer = await _customer_snapshot(ctx.conn, ctx.merchant_id, payload.get("customer_id"))
    _apply_customer_snapshot(header, customer, ctx.merchant)
    allow_price_override = "orders.edit_pricing_discounts" in ctx.permissions

    issues: list[dict[str, Any]] = []
    resolved: list[dict[str, Any]] = []
    resolved_indices: list[int] = []
    for index, raw in enumerate(payload["lines"]):
        try:
            line = (
                await _resolve_lines(
                    ctx.conn,
                    ctx.merchant_id,
                    [raw],
                    public=False,
                    allow_price_override=allow_price_override,
                )
            )[0]
        except AppError as exc:
            issues.append(
                {
                    "code": exc.code,
                    "title": exc.title,
                    "message": exc.detail,
                    "line_index": index,
                }
            )
            continue
        resolved.append(line)
        resolved_indices.append(index)

    accepted = bool(payload.get("accepted", True))
    has_unfinalized = _has_unfinalized(resolved)
    if accepted and has_unfinalized:
        issues.append(
            {
                "code": "ORDER_PRICE_FINALIZATION_REQUIRED",
                "title": "Set final prices",
                "message": (
                    "Ask-for-price or starting-from items need a final price before "
                    "accepting. Save it as a request instead."
                ),
                "line_index": None,
            }
        )
    if accepted and customer and customer.get("is_blocked"):
        issues.append(
            {
                "code": "CUSTOMER_BLOCKED",
                "title": "Customer blocked",
                "message": "Unblock the customer first, or save the order as walk-in.",
                "line_index": None,
            }
        )

    totals = _compute_totals(
        resolved,
        header=header,
        gst_enabled=gst_enabled,
        merchant_state_code=finance.get("state_code"),
        buyer_state_code=header.get("buyer_state_code"),
    )
    lines = [
        {
            "line_index": resolved_indices[index],
            "line_total_paise": line.line_total_paise,
            "tax_amount_paise": line.tax_amount_paise,
        }
        for index, line in enumerate(totals.lines)
    ]
    return {
        "totals": totals.as_dict() if resolved else None,
        "has_unfinalized_pricing": has_unfinalized,
        "issues": issues,
        "gst_enabled": gst_enabled,
        "accepted": accepted,
        "lines": lines,
    }


async def create_order(
    ctx: WorkspaceContext, settings: Settings, payload: dict[str, Any]
) -> dict[str, Any]:
    ctx.require("orders.create_and_progress")
    check_quarterly_order_limit(ctx.entitlements)

    finance = await _finance(ctx.conn, ctx.merchant_id)
    gst_enabled = bool(finance.get("gst_enabled"))
    header = {**payload}
    header["customer_id"] = payload.get("customer_id")
    customer = await _customer_snapshot(ctx.conn, ctx.merchant_id, payload.get("customer_id"))
    _apply_customer_snapshot(header, customer, ctx.merchant)

    allow_price_override = "orders.edit_pricing_discounts" in ctx.permissions
    resolved = await _resolve_lines(
        ctx.conn,
        ctx.merchant_id,
        payload["lines"],
        public=False,
        allow_price_override=allow_price_override,
    )
    accepted = bool(payload.get("accepted", True))
    has_unfinalized = _has_unfinalized(resolved)
    if accepted and has_unfinalized:
        raise AppError(
            422,
            "ORDER_PRICE_FINALIZATION_REQUIRED",
            "Set final prices first",
            "Ask-for-price or starting-from items need a final price before accepting. Save it as a request instead.",
        )
    totals = _compute_totals(
        resolved,
        header=header,
        gst_enabled=gst_enabled,
        merchant_state_code=finance.get("state_code"),
        buyer_state_code=header.get("buyer_state_code"),
    )

    order_id = new_uuid7()
    number_row = await (
        await ctx.conn.execute(
            "SELECT app.next_order_number(%s) AS n", (ctx.merchant_id,)
        )
    ).fetchone()
    order_number = number_row["n"]
    await _insert_order(
        ctx.conn,
        merchant_id=ctx.merchant_id,
        order_id=order_id,
        order_number=order_number,
        public_token=new_public_token(),
        source="workspace",
        header=header,
        totals=totals,
        order_status="accepted" if accepted else "requested",
        created_by=ctx.user.user_id,
        accepted_at=datetime.now(UTC) if accepted else None,
        is_gst_invoice=gst_enabled,
        has_unfinalized_pricing=has_unfinalized,
    )
    items = await _insert_items(
        ctx.conn, merchant_id=ctx.merchant_id, order_id=order_id, resolved=resolved, totals=totals
    )
    await _insert_bookings(
        ctx.conn,
        merchant_id=ctx.merchant_id,
        order_id=order_id,
        items=items,
        timezone=ctx.merchant["timezone"],
        accepted_order=accepted,
    )
    if accepted:
        await _stock_move(
            ctx.conn,
            merchant_id=ctx.merchant_id,
            order_id=order_id,
            items=items,
            direction=-1,
            reason="order_accepted",
            actor_user_id=ctx.user.user_id,
        )
        await _sync_khata_charge(
            ctx.conn,
            merchant_id=ctx.merchant_id,
            order_id=order_id,
            customer_id=header.get("customer_id"),
            target_paise=totals.grand_total_paise,
            billed_paise=0,
            actor_user_id=ctx.user.user_id,
            note=f"Order {order_number} accepted",
        )
        await _spawn_recurring_from_order(
            ctx.conn,
            merchant_id=ctx.merchant_id,
            order=await _order_row(ctx.conn, order_id),
            items=items,
            timezone=ctx.merchant["timezone"],
            actor_user_id=ctx.user.user_id,
        )
    if customer:
        await ctx.conn.execute(
            """
            UPDATE customers
               SET last_activity_at = now(),
                   lifecycle_status = CASE WHEN lifecycle_status = 'lead' AND %s
                                           THEN 'active' ELSE lifecycle_status END
             WHERE id = %s
            """,
            (accepted, customer["id"]),
        )
    await _recalc_paid(ctx.conn, order_id)
    if accepted:
        # An accepted order can unlock the 90+90 trial bonus (no-op otherwise).
        await ctx.conn.execute("SELECT app.grant_trial_bonus(%s)", (ctx.merchant_id,))
    return await _order_detail(ctx.conn, order_id, ctx.permissions)


async def get_order(ctx: WorkspaceContext, order_id: uuid.UUID) -> dict[str, Any]:
    return await _order_detail(ctx.conn, order_id, ctx.permissions)


async def update_order(
    ctx: WorkspaceContext, order_id: uuid.UUID, payload: dict[str, Any]
) -> dict[str, Any]:
    order = await _order_row(ctx.conn, order_id, for_update=True)
    if order["order_status"] == "completed":
        note_only = payload.get("lines") is None and all(
            key == "customer_note" or value is None or value == order.get(key)
            for key, value in payload.items()
        )
        if not note_only:
            raise AppError(
                409,
                "ORDER_NOT_EDITABLE",
                "Order completed",
                "Completed orders cannot be edited.",
            )
        ctx.require("orders.edit_qty_notes")
        await ctx.conn.execute(
            "UPDATE orders SET customer_note = %s WHERE id = %s",
            (
                payload.get("customer_note", order.get("customer_note")),
                order_id,
            ),
        )
        return await _order_detail(ctx.conn, order_id, ctx.permissions)
    if order["invoice_number"] is not None:
        # The invoice freezes amounts/lines, but the Order Note stays
        # editable (the DB trigger exempts customer_note). A payload that
        # only touches the note — or repeats current values — is allowed.
        note_only = payload.get("lines") is None and all(
            key == "customer_note" or value is None or value == order.get(key)
            for key, value in payload.items()
        )
        if not note_only:
            raise AppError(
                409, "INVOICE_LOCKED", "Invoice locked", "This order is invoiced and cannot be edited."
            )
        if order["order_status"] == "cancelled":
            raise AppError(
                409, "ORDER_NOT_EDITABLE", "Order closed", "Cancelled orders cannot be edited."
            )
        ctx.require("orders.edit_qty_notes")
        await ctx.conn.execute(
            "UPDATE orders SET customer_note = %s WHERE id = %s",
            (
                payload.get("customer_note", order.get("customer_note")),
                order_id,
            ),
        )
        return await _order_detail(ctx.conn, order_id, ctx.permissions)
    if order["order_status"] == "cancelled":
        raise AppError(
            409, "ORDER_NOT_EDITABLE", "Order closed", "Cancelled orders cannot be edited."
        )
    ctx.require("orders.edit_qty_notes")

    # Gated buyer fields are not accepted on edit while the merchant has
    # them off; values already on the order are left untouched.
    gated = _gated_order_fields(ctx.merchant)
    header = {
        **order,
        **{k: v for k, v in payload.items() if v is not None and k not in gated},
    }
    if "extra_charges" in payload and payload["extra_charges"] is not None:
        header["extra_charges"] = payload["extra_charges"]
    # Explicit nulls clear these two fields; the generic merge above drops None.
    if "fulfillment_mode" in payload:
        header["fulfillment_mode"] = payload["fulfillment_mode"]
    if "fulfillment_date" in payload:
        fulfillment_date = payload["fulfillment_date"]
        if fulfillment_date is not None and fulfillment_date < date.today():
            raise AppError(
                422, "DATE_IN_PAST", "Pick a future date", "That date has already passed."
            )
        header["fulfillment_date"] = fulfillment_date
    lines_payload = payload.get("lines")
    pricing_changed = any(
        key in payload and payload[key] is not None
        for key in ("discount_type", "discount_value", "extra_charges")
    )
    explicit_lines = lines_payload is not None
    if explicit_lines and "orders.edit_qty_notes" not in ctx.permissions:
        raise AppError(403, "PERMISSION_DENIED", "Permission denied", "Cannot edit lines.")

    finance = await _finance(ctx.conn, ctx.merchant_id)
    gst_enabled = bool(finance.get("gst_enabled"))
    allow_price_override = "orders.edit_pricing_discounts" in ctx.permissions

    existing_items = await (
        await ctx.conn.execute(
            "SELECT * FROM order_items WHERE order_id = %s ORDER BY sort_order, id", (order_id,)
        )
    ).fetchall()

    # Header edits (notes, buyer details, discounts) apply whether or not the
    # lines are being replaced in the same request.
    await ctx.conn.execute(
        """
        UPDATE orders
           SET buyer_name = %s, buyer_phone = %s, buyer_address = %s,
               buyer_company_name = %s, buyer_legal_name = %s, buyer_gstin = %s,
               buyer_state_code = %s,
               fulfillment_mode = %s, fulfillment_date = %s,
               discount_type = %s, discount_value = %s,
               discount_label = %s, extra_charges = %s, customer_note = %s
         WHERE id = %s
        """,
        (
            header.get("buyer_name"),
            header.get("buyer_phone"),
            header.get("buyer_address"),
            header.get("buyer_company_name"),
            header.get("buyer_legal_name"),
            header.get("buyer_gstin"),
            header.get("buyer_state_code"),
            header.get("fulfillment_mode"),
            header.get("fulfillment_date"),
            header.get("discount_type", "none"),
            int(header.get("discount_value") or 0),
            header.get("discount_label"),
            Jsonb(header.get("extra_charges") or []),
            header.get("customer_note"),
            order_id,
        ),
    )

    if explicit_lines:
        if not allow_price_override:
            for line in lines_payload:
                line_dict = line if isinstance(line, dict) else line.model_dump()
                if line_dict.get("catalog_item_id") is None or line_dict.get("unit_price_paise") is not None:
                    pricing_changed = True
        if pricing_changed and not allow_price_override:
            raise AppError(
                403,
                "PERMISSION_DENIED",
                "Permission denied",
                "Changing prices needs the pricing permission.",
            )
        resolved = await _resolve_lines(
            ctx.conn,
            ctx.merchant_id,
            lines_payload,
            public=False,
            allow_price_override=allow_price_override,
        )
        has_unfinalized = _has_unfinalized(resolved)
        if has_unfinalized and order["order_status"] == "accepted":
            raise AppError(
                422,
                "ORDER_PRICE_FINALIZATION_REQUIRED",
                "Set final prices",
                "An accepted order cannot carry ask-for-price or starting-from lines.",
                extra={
                    "unfinalized_item_ids": [
                        str(line.get("id"))
                        for line in resolved
                        if not line.get("is_price_finalized", True)
                        or line.get("unit_price_paise") is None
                    ]
                },
            )
        totals = _compute_totals(
            resolved,
            header=header,
            gst_enabled=gst_enabled,
            merchant_state_code=finance.get("state_code"),
            buyer_state_code=header.get("buyer_state_code"),
        )
        if order["order_status"] == "accepted":
            await _stock_move(
                ctx.conn,
                merchant_id=ctx.merchant_id,
                order_id=order_id,
                items=[dict(row) for row in existing_items],
                direction=1,
                reason="order_canceled",
                actor_user_id=ctx.user.user_id,
            )
        await ctx.conn.execute("DELETE FROM order_items WHERE order_id = %s", (order_id,))
        items = await _insert_items(
            ctx.conn, merchant_id=ctx.merchant_id, order_id=order_id, resolved=resolved, totals=totals
        )
        await _insert_bookings(
            ctx.conn,
            merchant_id=ctx.merchant_id,
            order_id=order_id,
            items=items,
            timezone=ctx.merchant["timezone"],
            accepted_order=order["order_status"] == "accepted",
        )
        if order["order_status"] == "accepted":
            await _stock_move(
                ctx.conn,
                merchant_id=ctx.merchant_id,
                order_id=order_id,
                items=items,
                direction=-1,
                reason="order_accepted",
                actor_user_id=ctx.user.user_id,
            )
        await _update_order_totals(ctx.conn, order_id, header, totals, has_unfinalized)
        if order["order_status"] == "accepted":
            await _sync_khata_charge(
                ctx.conn,
                merchant_id=ctx.merchant_id,
                order_id=order_id,
                customer_id=order["customer_id"],
                target_paise=totals.grand_total_paise,
                billed_paise=int(order["billed_to_khata_paise"]),
                actor_user_id=ctx.user.user_id,
                note=f"Order {order['order_number']} edited",
            )
    else:
        if pricing_changed:
            ctx.require("orders.edit_pricing_discounts")
        existing_resolved = [
            {
                "qty": row["qty"],
                "unit_price_paise": row["unit_price_paise"],
                "line_discount_paise": row["line_discount_paise"],
                "tax_rate_bps": row["tax_rate_bps"],
                "is_tax_inclusive": row["is_tax_inclusive"],
                "cost_price_paise": row["cost_price_paise"],
                "item_type": row["item_type"],
            }
            for row in existing_items
        ]
        totals = _compute_totals(
            existing_resolved,
            header=header,
            gst_enabled=gst_enabled,
            merchant_state_code=finance.get("state_code"),
            buyer_state_code=header.get("buyer_state_code"),
        )
        existing_has_unfinalized = any(
            not row["is_price_finalized"] or row["unit_price_paise"] is None
            for row in existing_items
        )
        await _update_order_totals(
            ctx.conn, order_id, header, totals, existing_has_unfinalized
        )
        if order["order_status"] == "accepted":
            await _sync_khata_charge(
                ctx.conn,
                merchant_id=ctx.merchant_id,
                order_id=order_id,
                customer_id=order["customer_id"],
                target_paise=totals.grand_total_paise,
                billed_paise=int(order["billed_to_khata_paise"]),
                actor_user_id=ctx.user.user_id,
                note=f"Order {order['order_number']} edited",
            )

    await _recalc_paid(ctx.conn, order_id)
    return await _order_detail(ctx.conn, order_id, ctx.permissions)


async def _update_order_totals(
    conn: AsyncConnection,
    order_id: uuid.UUID,
    header: dict[str, Any],
    totals: OrderTotals,
    has_unfinalized_pricing: bool | None = None,
) -> None:
    await conn.execute(
        """
        UPDATE orders
           SET subtotal_paise = %s, discount_paise = %s, extra_charges_paise = %s,
               taxable_paise = %s, cgst_paise = %s, sgst_paise = %s, igst_paise = %s,
               total_tax_paise = %s, round_off_paise = %s, grand_total_paise = %s,
               has_unfinalized_pricing = COALESCE(%s, has_unfinalized_pricing)
         WHERE id = %s
        """,
        (
            totals.subtotal_paise,
            totals.discount_paise,
            totals.extra_charges_paise,
            totals.taxable_paise,
            totals.cgst_paise,
            totals.sgst_paise,
            totals.igst_paise,
            totals.total_tax_paise,
            totals.round_off_paise,
            totals.grand_total_paise,
            has_unfinalized_pricing,
            order_id,
        ),
    )


# ---------------------------------------------------------------------------
# Transitions.
# ---------------------------------------------------------------------------
async def transition_order(
    ctx: WorkspaceContext,
    order_id: uuid.UUID,
    action: str,
    reason: str | None,
    finalized_item_prices: list[dict[str, Any]] | None = None,
    cancel_invoice: bool | None = None,
) -> dict[str, Any]:
    order = await _order_row(ctx.conn, order_id, for_update=True)
    status = order["order_status"]
    items = await (
        await ctx.conn.execute(
            "SELECT * FROM order_items WHERE order_id = %s ORDER BY sort_order, id", (order_id,)
        )
    ).fetchall()

    if action == "accept":
        ctx.require("orders.create_and_progress")
        if status != "requested":
            raise AppError(409, "ORDER_STATE_INVALID", "Cannot accept", "Order is not requested.")
        blocked_item = await (
            await ctx.conn.execute(
                """
                SELECT oi.name
                FROM order_items oi
                WHERE oi.order_id = %s
                  AND oi.catalog_item_id IS NOT NULL
                  AND app.catalog_item_is_blocked(oi.catalog_item_id)
                LIMIT 1
                """,
                (order_id,),
            )
        ).fetchone()
        if blocked_item is not None:
            raise AppError(
                409,
                "ITEM_BLOCKED",
                "Item unavailable",
                f"{blocked_item['name']} is blocked by MyStore. Remove it before accepting this order.",
            )
        check_quarterly_order_limit(ctx.entitlements)

        # Apply the merchant's final prices in memory first, so the whole
        # finalize-and-accept step is one atomic transaction: if any line is
        # still unpriced we raise 422 before writing anything.
        item_rows = [dict(row) for row in items]
        by_id = {row["id"]: row for row in item_rows}
        for entry in finalized_item_prices or []:
            item_id = entry["order_item_id"]
            if item_id not in by_id:
                raise AppError(
                    422,
                    "ORDER_ITEM_NOT_FOUND",
                    "Item not on this order",
                    "Refresh the order and try again.",
                )
            by_id[item_id]["unit_price_paise"] = int(entry["unit_price_paise"])
            by_id[item_id]["is_price_finalized"] = True

        unfinalized_ids = [
            row["id"]
            for row in item_rows
            if not row["is_price_finalized"] or row["unit_price_paise"] is None
        ]
        if unfinalized_ids:
            raise AppError(
                422,
                "ORDER_PRICE_FINALIZATION_REQUIRED",
                "Set final prices",
                "Every ask-for-price or starting-from item needs a final price before you accept.",
                extra={"unfinalized_item_ids": [str(value) for value in unfinalized_ids]},
            )

        finance = await _finance(ctx.conn, ctx.merchant_id)
        totals = _compute_totals(
            item_rows,
            header={**order},
            gst_enabled=bool(finance.get("gst_enabled")),
            merchant_state_code=finance.get("state_code"),
            buyer_state_code=order.get("buyer_state_code"),
        )
        for index, row in enumerate(item_rows):
            line_totals = totals.lines[index]
            await ctx.conn.execute(
                """
                UPDATE order_items
                   SET unit_price_paise = %s, taxable_value_paise = %s,
                       tax_amount_paise = %s, line_total_paise = %s,
                       is_price_finalized = true
                 WHERE id = %s
                """,
                (
                    row["unit_price_paise"],
                    line_totals.taxable_value_paise,
                    line_totals.tax_amount_paise,
                    line_totals.line_total_paise,
                    row["id"],
                ),
            )
        await _update_order_totals(ctx.conn, order_id, order, totals, False)
        await ctx.conn.execute(
            "UPDATE orders SET order_status = 'accepted', accepted_at = now(), "
            "has_unfinalized_pricing = false WHERE id = %s",
            (order_id,),
        )
        # 90 + 90 trial: the bonus unlocks once, at the configured order count.
        await ctx.conn.execute("SELECT app.grant_trial_bonus(%s)", (ctx.merchant_id,))
        await _stock_move(
            ctx.conn,
            merchant_id=ctx.merchant_id,
            order_id=order_id,
            items=item_rows,
            direction=-1,
            reason="order_accepted",
            actor_user_id=ctx.user.user_id,
        )
        await ctx.conn.execute(
            "UPDATE slot_bookings SET booking_status = 'confirmed' "
            "WHERE order_id = %s AND booking_status = 'soft_held'",
            (order_id,),
        )
        # If the hold expired while the request waited, re-check capacity and
        # re-acquire the slot atomically; a taken slot rolls the whole accept
        # back instead of double-booking it.
        await reactivate_order_slots(
            ctx.conn,
            merchant_id=ctx.merchant_id,
            order_id=order_id,
            confirmed=True,
        )
        if order["customer_id"]:
            await ctx.conn.execute(
                """
                UPDATE customers SET lifecycle_status = 'active', last_activity_at = now()
                 WHERE id = %s AND lifecycle_status = 'lead'
                """,
                (order["customer_id"],),
            )
        await _sync_khata_charge(
            ctx.conn,
            merchant_id=ctx.merchant_id,
            order_id=order_id,
            customer_id=order["customer_id"],
            target_paise=totals.grand_total_paise,
            billed_paise=int(order["billed_to_khata_paise"]),
            actor_user_id=ctx.user.user_id,
            note=f"Order {order['order_number']} accepted",
        )
        await _spawn_recurring_from_order(
            ctx.conn,
            merchant_id=ctx.merchant_id,
            order={**order, "grand_total_paise": totals.grand_total_paise},
            items=item_rows,
            timezone=ctx.merchant["timezone"],
            actor_user_id=ctx.user.user_id,
        )
    elif action == "complete":
        ctx.require("orders.create_and_progress")
        if status != "accepted":
            raise AppError(
                409, "ORDER_STATE_INVALID", "Cannot complete", "Order is not accepted."
            )
        # Fulfilment only: payment, invoicing, stock and Khata are separate
        # lifecycles and must not be rewritten by completing the order.
        await ctx.conn.execute(
            "UPDATE orders SET order_status = 'completed', completed_at = now() WHERE id = %s",
            (order_id,),
        )
    elif action == "uncomplete":
        ctx.require("orders.create_and_progress")
        if status != "completed":
            raise AppError(
                409,
                "ORDER_STATE_INVALID",
                "Cannot reopen",
                "Only completed orders can be reopened.",
            )
        await ctx.conn.execute(
            "UPDATE orders SET order_status = 'accepted', completed_at = NULL WHERE id = %s",
            (order_id,),
        )
    elif action == "restore":
        ctx.require("orders.cancel_accepted")
        if status != "cancelled":
            raise AppError(
                409,
                "ORDER_STATE_INVALID",
                "Cannot restore",
                "Only cancelled orders can be restored.",
            )
        target_status = order.get("cancelled_from_status")
        if target_status not in ("requested", "accepted"):
            raise AppError(
                409,
                "ORDER_NOT_RESTORABLE",
                "Cannot restore",
                "This cancelled order has no restorable state. Create a new order instead.",
            )
        if order.get("credit_note_number") is not None:
            raise AppError(
                409,
                "ORDER_NOT_RESTORABLE",
                "Cannot restore",
                "This order's invoice was credited. Create a new order instead.",
            )
        await reactivate_order_slots(
            ctx.conn,
            merchant_id=ctx.merchant_id,
            order_id=order_id,
            confirmed=target_status == "accepted",
        )
        if target_status == "accepted":
            await _stock_move(
                ctx.conn,
                merchant_id=ctx.merchant_id,
                order_id=order_id,
                items=[dict(row) for row in items],
                direction=-1,
                reason="order_accepted",
                actor_user_id=ctx.user.user_id,
            )
        khata_paise = int(order.get("cancelled_khata_paise") or 0)
        if khata_paise > 0:
            await _sync_khata_charge(
                ctx.conn,
                merchant_id=ctx.merchant_id,
                order_id=order_id,
                customer_id=order["customer_id"],
                target_paise=khata_paise,
                billed_paise=0,
                actor_user_id=ctx.user.user_id,
                note=f"Order {order['order_number']} restored",
            )
        await ctx.conn.execute(
            """
            UPDATE orders
               SET order_status = %s,
                   canceled_at = NULL,
                   status_reason = NULL,
                   cancelled_from_status = NULL,
                   cancelled_khata_paise = 0
             WHERE id = %s
            """,
            (target_status, order_id),
        )
    elif action == "cancel":
        ctx.require("orders.cancel_accepted")
        if status not in ("requested", "accepted"):
            raise AppError(409, "ORDER_STATE_INVALID", "Cannot cancel", "Order is already closed.")
        khata_reversed_paise = (
            int(order["billed_to_khata_paise"])
            if order["customer_id"] and int(order["billed_to_khata_paise"]) > 0
            else 0
        )
        await ctx.conn.execute(
            """
            UPDATE orders
               SET order_status = 'cancelled',
                   canceled_at = now(),
                   status_reason = %s,
                   cancelled_from_status = %s,
                   cancelled_khata_paise = %s
             WHERE id = %s
            """,
            (reason, status, khata_reversed_paise, order_id),
        )
        # An invoiced order can cancel its invoice in the same transaction. The
        # invoice itself is never deleted or renumbered. Existing API callers
        # that omit cancel_invoice keep the previous auto-credit behavior.
        should_cancel_invoice = True if cancel_invoice is None else bool(cancel_invoice)
        if (
            should_cancel_invoice
            and order["invoice_number"] is not None
            and not order.get("credit_note_number")
        ):
            await _issue_credit_note(
                ctx.conn, merchant_id=ctx.merchant_id, order=order
            )
        if status == "accepted":
            await _stock_move(
                ctx.conn,
                merchant_id=ctx.merchant_id,
                order_id=order_id,
                items=[dict(row) for row in items],
                direction=1,
                reason="order_canceled",
                actor_user_id=ctx.user.user_id,
            )
        await ctx.conn.execute(
            "UPDATE slot_bookings SET booking_status = 'released' WHERE order_id = %s",
            (order_id,),
        )
        if int(order["billed_to_khata_paise"]) > 0 and order["customer_id"]:
            await post_ledger_entry_tx(
                ctx.conn,
                merchant_id=ctx.merchant_id,
                customer_id=order["customer_id"],
                entry_type="order_credit",
                signed_amount_paise=-int(order["billed_to_khata_paise"]),
                actor_user_id=ctx.user.user_id,
                reference_order_id=order_id,
                note="Order canceled; Khata charge reversed",
            )
            await ctx.conn.execute(
                "UPDATE orders SET billed_to_khata_paise = 0 WHERE id = %s", (order_id,)
            )
    else:
        raise AppError(422, "ORDER_ACTION_INVALID", "Unknown action", "Choose a valid action.")

    await _recalc_paid(ctx.conn, order_id)
    return await _order_detail(ctx.conn, order_id, ctx.permissions)


async def _issue_credit_note(
    conn: AsyncConnection, *, merchant_id: uuid.UUID, order: dict[str, Any]
) -> str:
    """Assign the next sequence number as this invoice's credit note."""
    row = await (
        await conn.execute(
            "SELECT app.next_invoice_number(%s) AS credit_note_number", (merchant_id,)
        )
    ).fetchone()
    number = str(row["credit_note_number"])
    await conn.execute(
        "UPDATE orders SET credit_note_number = %s, credited_at = now() WHERE id = %s",
        (number, order["id"]),
    )
    return number


async def credit_invoice(ctx: WorkspaceContext, order_id: uuid.UUID) -> dict[str, Any]:
    """Cancel a cancelled order's invoice. The invoice number stays for audit;
    the credit note (next number in the same sequence) reverses it on paper."""
    ctx.require("orders.invoice.finalize")
    order = await _order_row(ctx.conn, order_id, for_update=True)
    if order["invoice_number"] is None:
        raise AppError(409, "NO_INVOICE", "No invoice", "Only invoiced orders can be credited.")
    if order.get("credit_note_number"):
        raise AppError(
            409, "INVOICE_ALREADY_CREDITED", "Already credited", "This invoice already has a credit note."
        )
    if order["order_status"] != "cancelled":
        raise AppError(
            409,
            "ORDER_NOT_CANCELLED",
            "Cancel the order first",
            "Only a cancelled order's invoice can be cancelled.",
        )
    await _issue_credit_note(ctx.conn, merchant_id=ctx.merchant_id, order=order)
    return await _order_detail(ctx.conn, order_id, ctx.permissions)


async def finalize_invoice(
    ctx: WorkspaceContext, order_id: uuid.UUID, payload: dict[str, Any]
) -> dict[str, Any]:
    ctx.require("orders.invoice.finalize")
    order = await _order_row(ctx.conn, order_id, for_update=True)
    if order["invoice_number"] is not None:
        raise AppError(409, "INVOICE_ALREADY_ISSUED", "Invoice issued", "This order is invoiced.")
    if order["order_status"] == "cancelled":
        raise AppError(409, "ORDER_NOT_INVOICEABLE", "Order closed", "Cancelled orders cannot be invoiced.")
    if order["order_status"] != "completed":
        raise AppError(
            409,
            "ORDER_NOT_COMPLETED",
            "Complete first",
            "Mark the order completed before creating an invoice.",
        )
    is_gst = bool(payload.get("is_gst_invoice", False))
    finance = await _finance(ctx.conn, ctx.merchant_id)
    if is_gst:
        require_feature(ctx.entitlements, "gst_invoicing")
        if not finance.get("gst_enabled") or not all(
            finance.get(key) for key in ("gstin", "legal_name", "state_code")
        ):
            raise AppError(
                422,
                "GST_PROFILE_INCOMPLETE",
                "GST profile incomplete",
                "Enable GST and add GSTIN, legal name and state code in settings first.",
            )
        if not order["buyer_state_code"] and not order["buyer_gstin"]:
            raise AppError(
                422,
                "BUYER_STATE_REQUIRED",
                "Buyer state required",
                "Add the buyer state code for a GST invoice.",
            )
    items = await (
        await ctx.conn.execute(
            "SELECT * FROM order_items WHERE order_id = %s ORDER BY sort_order, id", (order_id,)
        )
    ).fetchall()
    resolved = [
        {
            "qty": row["qty"],
            "unit_price_paise": row["unit_price_paise"],
            "line_discount_paise": row["line_discount_paise"],
            "tax_rate_bps": row["tax_rate_bps"],
            "is_tax_inclusive": row["is_tax_inclusive"],
            "cost_price_paise": row["cost_price_paise"],
            "item_type": row["item_type"],
        }
        for row in items
    ]
    header = {"extra_charges": order["extra_charges"]}
    totals = calculate_order_totals(
        [
            TotalsLine(
                qty=line["qty"],
                unit_price_paise=line["unit_price_paise"],
                line_discount_paise=line["line_discount_paise"],
                tax_rate_bps=line["tax_rate_bps"],
                is_tax_inclusive=line["is_tax_inclusive"],
                cost_price_paise=line["cost_price_paise"],
                item_type=line["item_type"],
            )
            for line in resolved
        ],
        is_gst_invoice=is_gst,
        merchant_state_code=finance.get("state_code"),
        buyer_state_code=order["buyer_state_code"],
        discount_type=order["discount_type"],
        discount_value=int(order["discount_value"]),
        extra_charges=[
            ExtraCharge(
                label=charge["label"],
                amount_paise=int(charge["amount_paise"]),
                is_taxable=bool(charge.get("is_taxable", True)),
                charge_type=charge.get("charge_type", "other"),
                tax_rate_bps=int(charge.get("tax_rate_bps") or 0),
                is_tax_inclusive=bool(charge.get("is_tax_inclusive", True)),
                hsn_sac_code=charge.get("hsn_sac_code"),
            )
            for charge in (order["extra_charges"] or [])
        ],
        round_to_rupee=True,
    )
    if order["order_status"] == "completed":
        total_fields = (
            "subtotal_paise",
            "discount_paise",
            "extra_charges_paise",
            "taxable_paise",
            "cgst_paise",
            "sgst_paise",
            "igst_paise",
            "total_tax_paise",
            "round_off_paise",
            "grand_total_paise",
        )
        stored = tuple(int(order[field] or 0) for field in total_fields)
        computed = tuple(int(getattr(totals, field)) for field in total_fields)
        if stored != computed:
            raise AppError(
                409,
                "ORDER_TOTALS_FROZEN",
                "Order totals locked",
                "An invoice would change this completed order's totals. Check GST settings first.",
            )
    for row, line_totals in zip(items, totals.lines, strict=True):
        await ctx.conn.execute(
            """
            UPDATE order_items
               SET taxable_value_paise = %s, tax_amount_paise = %s, line_total_paise = %s
             WHERE id = %s
            """,
            (
                line_totals.taxable_value_paise,
                line_totals.tax_amount_paise,
                line_totals.line_total_paise,
                row["id"],
            ),
        )
    await _update_order_totals(ctx.conn, order_id, header, totals)

    number_row = await (
        await ctx.conn.execute(
            "SELECT app.next_invoice_number(%s) AS n", (ctx.merchant_id,)
        )
    ).fetchone()
    invoice_number = number_row["n"]
    snapshot = {
        "seller_legal_name": finance.get("legal_name"),
        "seller_gstin": finance.get("gstin"),
        "seller_state_code": finance.get("state_code"),
        "seller_billing_address": finance.get("billing_address"),
        "buyer_name": order["buyer_name"],
        "buyer_company_name": order["buyer_company_name"],
        "buyer_legal_name": order.get("buyer_legal_name"),
        "buyer_gstin": order["buyer_gstin"],
        "buyer_state_code": order["buyer_state_code"],
        "buyer_address": order["buyer_address"],
        "place_of_supply_state_code": order["buyer_state_code"] or finance.get("state_code"),
        "is_inter_state": totals.is_inter_state,
        "sac_or_hsn": [
            {"name": row["name"], "hsn_sac_code": row["hsn_sac_code"]} for row in items
        ],
        "charge_sac_or_hsn": [
            {
                "name": charge.get("label"),
                "hsn_sac_code": charge.get("hsn_sac_code"),
                "tax_rate_bps": int(charge.get("tax_rate_bps") or 0),
            }
            for charge in (order["extra_charges"] or [])
            if charge.get("hsn_sac_code")
        ],
    }
    await ctx.conn.execute(
        """
        UPDATE orders
           SET is_gst_invoice = %s, invoice_number = %s, invoiced_at = now(),
               invoice_snapshot = %s
         WHERE id = %s
        """,
        (is_gst, invoice_number, Jsonb(snapshot), order_id),
    )
    await _recalc_paid(ctx.conn, order_id)
    return await _order_detail(ctx.conn, order_id, ctx.permissions)


async def bill_to_khata(
    ctx: WorkspaceContext, order_id: uuid.UUID, payload: dict[str, Any]
) -> dict[str, Any]:
    ctx.require("orders.create_and_progress")
    order = await _order_row(ctx.conn, order_id, for_update=True)
    if order["customer_id"] is None:
        raise AppError(
            409,
            "ORDER_HAS_NO_CUSTOMER",
            "No customer on order",
            "Attach a customer before billing to Khata.",
        )
    available = (
        int(order["grand_total_paise"])
        - int(order["paid_paise"])
        - int(order["billed_to_khata_paise"])
    )
    amount = int(payload.get("amount_paise") or available)
    if amount <= 0:
        raise AppError(409, "NOTHING_TO_BILL", "Nothing to bill", "This order is already settled.")
    if amount > available:
        raise AppError(
            422,
            "KHATA_AMOUNT_EXCEEDS_DUE",
            "Amount exceeds due",
            f"At most {available} paise can be billed to Khata.",
        )
    await post_ledger_entry_tx(
        ctx.conn,
        merchant_id=ctx.merchant_id,
        customer_id=order["customer_id"],
        entry_type="order_charge",
        signed_amount_paise=amount,
        actor_user_id=ctx.user.user_id,
        reference_order_id=order_id,
        note=payload.get("note") or f"Bill {order['order_number']}",
    )
    await ctx.conn.execute(
        "UPDATE orders SET billed_to_khata_paise = billed_to_khata_paise + %s WHERE id = %s",
        (amount, order_id),
    )
    return await _order_detail(ctx.conn, order_id, ctx.permissions)


# ---------------------------------------------------------------------------
# Payments.
# ---------------------------------------------------------------------------
async def add_payment(
    ctx: WorkspaceContext, order_id: uuid.UUID, payload: dict[str, Any]
) -> dict[str, Any]:
    order = await _order_row(ctx.conn, order_id, for_update=True)
    verified = bool(payload.get("verified", True))
    if verified:
        ctx.require("orders.payment.verify")
    else:
        ctx.require("orders.create_and_progress")
    row = await (
        await ctx.conn.execute(
            """
            INSERT INTO order_payments
                (merchant_id, order_id, direction, status, amount_paise, payment_mode,
                 utr_reference, claimed_by_customer, occurred_at, verified_by,
                 verified_at, note, created_by)
            VALUES (%s, %s, %s, %s, %s, %s, %s, false, %s, %s, %s, %s, %s)
            RETURNING *
            """,
            (
                ctx.merchant_id,
                order_id,
                payload.get("direction", "inflow"),
                "verified" if verified else "claimed",
                int(payload["amount_paise"]),
                payload["payment_mode"],
                payload.get("utr_reference"),
                payload.get("occurred_at") or datetime.now(UTC),
                ctx.user.user_id if verified else None,
                datetime.now(UTC) if verified else None,
                payload.get("note"),
                ctx.user.user_id,
            ),
        )
    ).fetchone()
    if verified:
        await _post_payment_ledger(
            ctx.conn,
            merchant_id=ctx.merchant_id,
            order=order,
            payment=dict(row),
            actor_user_id=ctx.user.user_id,
        )
    await _recalc_paid(ctx.conn, order_id)
    return dict(row)


async def update_payment(
    ctx: WorkspaceContext,
    order_id: uuid.UUID,
    payment_id: uuid.UUID,
    payload: dict[str, Any],
) -> dict[str, Any]:
    """Correct a recorded payment or a pending payment request from the merchant side."""
    order = await _order_row(ctx.conn, order_id, for_update=True)
    payment_row = await (
        await ctx.conn.execute(
            "SELECT * FROM order_payments WHERE id = %s AND order_id = %s FOR UPDATE",
            (payment_id, order_id),
        )
    ).fetchone()
    if payment_row is None:
        raise AppError(404, "PAYMENT_NOT_FOUND", "Payment not found", "It may be gone.")
    payment = dict(payment_row)
    status = payment["status"]
    if status == "claimed":
        ctx.require("orders.payment.verify")
    elif status == "verified":
        ctx.require("orders.payment.refund_void")
    else:
        raise AppError(
            409,
            "PAYMENT_NOT_EDITABLE",
            "Payment cannot be edited",
            "Only recorded payments and payment requests can be edited.",
        )

    for required in ("amount_paise", "payment_mode", "occurred_at"):
        if required in payload and payload[required] is None:
            raise AppError(
                422,
                "PAYMENT_FIELD_REQUIRED",
                "Field required",
                f"{required} cannot be empty.",
            )
    for optional in ("utr_reference", "note"):
        if optional in payload:
            value = payload[optional]
            payload[optional] = (str(value).strip() if value is not None else "") or None

    next_amount = int(payload.get("amount_paise", payment["amount_paise"]))
    next_mode = payload.get("payment_mode", payment["payment_mode"])
    next_reference = (
        payload["utr_reference"]
        if "utr_reference" in payload
        else payment["utr_reference"]
    )
    next_occurred = payload.get("occurred_at", payment["occurred_at"])
    next_note = payload["note"] if "note" in payload else payment["note"]

    ledger_changed = status == "verified" and (
        next_amount != int(payment["amount_paise"])
        or next_mode != payment["payment_mode"]
        or next_reference != payment["utr_reference"]
        or next_occurred != payment["occurred_at"]
    )
    old_entry_id = payment.get("ledger_entry_id")
    if ledger_changed and old_entry_id is not None:
        entry = await (
            await ctx.conn.execute(
                "SELECT * FROM customer_ledger_entries WHERE id = %s FOR UPDATE",
                (old_entry_id,),
            )
        ).fetchone()
        if entry is not None and entry["voided_by_entry_id"] is None:
            await revert_ledger_entry_tx(
                ctx.conn,
                merchant_id=ctx.merchant_id,
                customer_id=entry["customer_id"],
                entry=dict(entry),
                actor_user_id=ctx.user.user_id,
                note="Order payment details edited",
            )

    updated = await (
        await ctx.conn.execute(
            """
            UPDATE order_payments
               SET amount_paise = %s,
                   payment_mode = %s,
                   utr_reference = %s,
                   occurred_at = %s,
                   note = %s
             WHERE id = %s
            RETURNING *
            """,
            (
                next_amount,
                next_mode,
                next_reference,
                next_occurred,
                next_note,
                payment_id,
            ),
        )
    ).fetchone()
    if ledger_changed:
        await _post_payment_ledger(
            ctx.conn,
            merchant_id=ctx.merchant_id,
            order=order,
            payment=dict(updated),
            actor_user_id=ctx.user.user_id,
        )
    await _recalc_paid(ctx.conn, order_id)
    return await _order_detail(ctx.conn, order_id, ctx.permissions)


async def verify_payment(
    ctx: WorkspaceContext,
    order_id: uuid.UUID,
    payment_id: uuid.UUID,
    payload: dict[str, Any],
) -> dict[str, Any]:
    ctx.require("orders.payment.verify")
    order = await _order_row(ctx.conn, order_id, for_update=True)
    payment = await (
        await ctx.conn.execute(
            "SELECT * FROM order_payments WHERE id = %s AND order_id = %s FOR UPDATE",
            (payment_id, order_id),
        )
    ).fetchone()
    if payment is None:
        raise AppError(404, "PAYMENT_NOT_FOUND", "Payment not found", "It may be gone.")
    if payment["status"] != "claimed":
        raise AppError(409, "PAYMENT_NOT_CLAIMED", "Not a pending claim", "Only claims can be verified.")
    verified_row = await (
        await ctx.conn.execute(
            """
            UPDATE order_payments
               SET status = 'verified', verified_by = %s, verified_at = now(),
                   utr_reference = COALESCE(%s, utr_reference),
                   note = COALESCE(%s, note)
             WHERE id = %s
            RETURNING *
            """,
            (ctx.user.user_id, payload.get("utr_reference"), payload.get("note"), payment_id),
        )
    ).fetchone()
    await _post_payment_ledger(
        ctx.conn,
        merchant_id=ctx.merchant_id,
        order=order,
        payment=dict(verified_row),
        actor_user_id=ctx.user.user_id,
    )
    await _recalc_paid(ctx.conn, order_id)
    return await _order_detail(ctx.conn, order_id, ctx.permissions)


async def reject_payment(
    ctx: WorkspaceContext,
    order_id: uuid.UUID,
    payment_id: uuid.UUID,
    payload: dict[str, Any],
) -> dict[str, Any]:
    # Rejecting a customer claim is part of approving/denying claims, which the
    # spec grants to `orders.payment.verify` (staff included).
    ctx.require("orders.payment.verify")
    payment = await (
        await ctx.conn.execute(
            "SELECT * FROM order_payments WHERE id = %s AND order_id = %s FOR UPDATE",
            (payment_id, order_id),
        )
    ).fetchone()
    if payment is None:
        raise AppError(404, "PAYMENT_NOT_FOUND", "Payment not found", "It may be gone.")
    if payment["status"] != "claimed":
        raise AppError(409, "PAYMENT_NOT_CLAIMED", "Not a pending claim", "Only claims can be rejected.")
    await ctx.conn.execute(
        "UPDATE order_payments SET status = 'rejected', rejected_reason = %s WHERE id = %s",
        (payload["reason"], payment_id),
    )
    await _recalc_paid(ctx.conn, order_id)
    return await _order_detail(ctx.conn, order_id, ctx.permissions)


async def void_payment(
    ctx: WorkspaceContext, order_id: uuid.UUID, payment_id: uuid.UUID, reason: str
) -> dict[str, Any]:
    ctx.require("orders.payment.refund_void")
    await _order_row(ctx.conn, order_id, for_update=True)
    payment = await (
        await ctx.conn.execute(
            "SELECT * FROM order_payments WHERE id = %s AND order_id = %s FOR UPDATE",
            (payment_id, order_id),
        )
    ).fetchone()
    if payment is None:
        raise AppError(404, "PAYMENT_NOT_FOUND", "Payment not found", "It may be gone.")
    if payment["status"] == "voided":
        raise AppError(
            409, "PAYMENT_ALREADY_VOID", "Already cancelled", "This payment is cancelled."
        )
    if payment["status"] != "verified":
        raise AppError(
            409,
            "PAYMENT_NOT_VERIFIED",
            "Not verified",
            "Only verified payments can be cancelled. Reject a pending claim instead.",
        )
    if payment["ledger_entry_id"] is not None:
        entry = await (
            await ctx.conn.execute(
                "SELECT * FROM customer_ledger_entries WHERE id = %s FOR UPDATE",
                (payment["ledger_entry_id"],),
            )
        ).fetchone()
        if entry is not None and entry["voided_by_entry_id"] is None:
            await revert_ledger_entry_tx(
                ctx.conn,
                merchant_id=ctx.merchant_id,
                customer_id=entry["customer_id"],
                entry=dict(entry),
                actor_user_id=ctx.user.user_id,
                note=f"Order payment cancelled: {reason}",
            )
    note = reason if not payment.get("note") else f"{payment['note']} · Cancelled: {reason}"
    await ctx.conn.execute(
        "UPDATE order_payments SET status = 'voided', voided_by = %s, voided_at = now(), note = %s WHERE id = %s",
        (ctx.user.user_id, note, payment_id),
    )
    await _recalc_paid(ctx.conn, order_id)
    return await _order_detail(ctx.conn, order_id, ctx.permissions)


# ---------------------------------------------------------------------------
# Recurring plans.
# ---------------------------------------------------------------------------
def _advance_date(value: date, cycle: str) -> date:
    if cycle == "daily":
        return value + timedelta(days=1)
    if cycle == "weekly":
        return value + timedelta(days=7)
    months = {"monthly": 1, "quarterly": 3, "yearly": 12}.get(cycle)
    if months is None:
        return value
    month_index = value.month - 1 + months
    year = value.year + month_index // 12
    month = month_index % 12 + 1
    day = value.day
    while True:
        try:
            return date(year, month, day)
        except ValueError:
            day -= 1


async def create_recurring_plan(ctx: WorkspaceContext, payload: dict[str, Any]) -> dict[str, Any]:
    ctx.require("recurring_plans.manage")
    require_feature(ctx.entitlements, "recurring_bills")
    customer = await _customer_snapshot(ctx.conn, ctx.merchant_id, payload["customer_id"])
    unit_price = payload.get("unit_price_paise")
    tax_rate = int(payload.get("tax_rate_bps") or 0)
    if payload.get("catalog_item_id"):
        item = await _resolve_catalog_line(
            ctx.conn,
            ctx.merchant_id,
            {
                "catalog_item_id": payload["catalog_item_id"],
                "variant_id": payload.get("variant_id"),
                "qty": payload["qty"],
                "unit_price_paise": unit_price,
            },
            public=False,
            allow_price_override="orders.edit_pricing_discounts" in ctx.permissions,
        )
        unit_price = item["unit_price_paise"]
        tax_rate = item["tax_rate_bps"]
    if unit_price is None:
        raise AppError(422, "RECURRING_PRICE_REQUIRED", "Price required", "Set the recurring amount.")
    due = payload.get("next_due_date")
    next_due = due.date() if due else datetime.now(ZoneInfo(ctx.merchant["timezone"])).date()
    row = await (
        await ctx.conn.execute(
            """
            INSERT INTO recurring_plans
                (merchant_id, customer_id, origin_order_id, catalog_item_id, variant_id,
                 title, schedule_label, recurring_interval, qty, unit_price_paise, tax_rate_bps,
                 hsn_sac_code, is_tax_inclusive, next_due_date, note, created_by)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            RETURNING *
            """,
            (
                ctx.merchant_id,
                customer["id"],
                payload.get("origin_order_id"),
                payload.get("catalog_item_id"),
                payload.get("variant_id"),
                payload["title"],
                payload.get("schedule_label"),
                payload["recurring_interval"],
                payload["qty"],
                int(unit_price),
                tax_rate,
                payload.get("hsn_sac_code"),
                bool(payload.get("is_tax_inclusive", True)),
                next_due,
                payload.get("note"),
                ctx.user.user_id,
            ),
        )
    ).fetchone()
    return dict(row)


async def list_recurring_plans(
    ctx: WorkspaceContext, *, status: str | None, limit: int, offset: int
) -> dict[str, Any]:
    clauses = ["merchant_id = %s"]
    params: list[Any] = [ctx.merchant_id]
    if status:
        clauses.append("status = %s")
        params.append(status)
    where = " AND ".join(clauses)
    rows = await (
        await ctx.conn.execute(
            f"SELECT r.*, c.name AS customer_name FROM recurring_plans r "
            f"LEFT JOIN customers c ON c.id = r.customer_id "
            f"WHERE {where.replace('merchant_id', 'r.merchant_id').replace('status =', 'r.status =')} "
            f"ORDER BY r.next_due_date ASC, r.id ASC LIMIT %s OFFSET %s",
            [*params, limit, offset],
        )
    ).fetchall()
    total = await (
        await ctx.conn.execute(f"SELECT count(*) AS c FROM recurring_plans WHERE {where}", params)
    ).fetchone()
    return {"items": [dict(row) for row in rows], "total": int(total["c"] if total else 0)}


async def update_recurring_plan(
    ctx: WorkspaceContext, plan_id: uuid.UUID, payload: dict[str, Any]
) -> dict[str, Any]:
    ctx.require("recurring_plans.manage")
    plan = await (
        await ctx.conn.execute(
            "SELECT * FROM recurring_plans WHERE id = %s FOR UPDATE", (plan_id,)
        )
    ).fetchone()
    if plan is None:
        raise AppError(404, "RECURRING_PLAN_NOT_FOUND", "Plan not found", "It may be gone.")
    values = {key: value for key, value in payload.items() if value is not None}
    if "next_due_date" in values:
        values["next_due_date"] = values["next_due_date"].date()
    if "status" in values and values["status"] == "ended":
        values["ended_at"] = datetime.now(UTC)
    if values:
        from psycopg import sql

        columns = list(values)
        params = list(values.values()) + [plan_id]
        await ctx.conn.execute(
            sql.SQL("UPDATE recurring_plans SET {} WHERE id = {}").format(
                sql.SQL(", ").join(
                    sql.SQL("{} = {}").format(sql.Identifier(column), sql.Placeholder())
                    for column in columns
                ),
                sql.Placeholder(),
            ),
            params,
        )
    row = await (
        await ctx.conn.execute("SELECT * FROM recurring_plans WHERE id = %s", (plan_id,))
    ).fetchone()
    return dict(row)


async def bill_recurring_now(
    ctx: WorkspaceContext, plan_id: uuid.UUID
) -> dict[str, Any]:
    ctx.require("recurring_plans.bill")
    require_feature(ctx.entitlements, "recurring_bills")
    plan = await (
        await ctx.conn.execute(
            "SELECT * FROM recurring_plans WHERE id = %s FOR UPDATE", (plan_id,)
        )
    ).fetchone()
    if plan is None:
        raise AppError(404, "RECURRING_PLAN_NOT_FOUND", "Plan not found", "It may be gone.")
    if plan["status"] != "active":
        raise AppError(409, "RECURRING_PLAN_INACTIVE", "Plan paused or ended", "Reactivate it first.")

    customer = await _customer_snapshot(ctx.conn, ctx.merchant_id, plan["customer_id"])
    finance = await _finance(ctx.conn, ctx.merchant_id)
    # A deleted item still has a plan snapshot (title, price, tax): keep
    # billing from that snapshot instead of failing the renewal.
    catalog_item_id = plan["catalog_item_id"]
    if catalog_item_id is not None:
        live_item = await (
            await ctx.conn.execute(
                "SELECT 1 FROM catalog_items WHERE id = %s AND merchant_id = %s "
                "AND deleted_at IS NULL",
                (catalog_item_id, ctx.merchant_id),
            )
        ).fetchone()
        if live_item is None:
            catalog_item_id = None
    line = {
        "catalog_item_id": catalog_item_id,
        "variant_id": plan["variant_id"] if catalog_item_id else None,
        "name": None,
        "item_type": "physical",
        "qty": plan["qty"],
        "unit_price_paise": plan["unit_price_paise"],
        "line_discount_paise": 0,
        "selected_modifiers": [],
        "customer_note": None,
        "timing_mode": "none",
        "preferred_label": None,
        "starts_at": None,
        "ends_at": None,
        "schedule_label": plan["schedule_label"],
    }
    if catalog_item_id is not None:
        resolved = await _resolve_catalog_line(
            ctx.conn,
            ctx.merchant_id,
            {**line, "unit_price_paise": None},
            public=False,
            allow_price_override=False,
        )
    else:
        resolved = {
            "catalog_item_id": None,
            "variant_id": None,
            "item_type": "custom",
            "name": plan["title"],
            "variant_label": None,
            "selected_modifiers": [],
            "unit_label": None,
            "qty": Decimal(str(plan["qty"])),
            "unit_price_paise": int(plan["unit_price_paise"]),
            "cost_price_paise": None,
            "line_discount_paise": 0,
            "is_tax_inclusive": bool(plan["is_tax_inclusive"]),
            "tax_rate_bps": int(plan["tax_rate_bps"]),
            "hsn_sac_code": plan["hsn_sac_code"],
            "recurring_interval": plan["recurring_interval"],
            "customer_note": None,
            "digital_delivery_snapshot": None,
            "timing_mode": "none",
            "preferred_label": None,
            "starts_at": None,
            "ends_at": None,
            "schedule_label": plan["schedule_label"],
            "track_inventory": False,
            "max_bookings_per_slot": 1,
        }
    resolved["sort_order"] = 0
    header = _gate_order_header(
        {
            "customer_id": customer["id"],
            "buyer_name": customer["name"],
            "buyer_phone": customer["phone"],
            "buyer_address": _compose_customer_address(customer),
            "buyer_company_name": customer["company_name"],
            "buyer_legal_name": customer.get("legal_name"),
            "buyer_gstin": customer["gstin"],
            "buyer_state_code": customer["state_code"],
        },
        ctx.merchant,
    )
    header.update(
        {
            "discount_type": "none",
            "discount_value": 0,
            "extra_charges": [],
            "customer_note": (
                f"{plan['note']}\nRecurring: {plan['title']}"
                if plan.get("note")
                else f"Recurring: {plan['title']}"
            ),
        }
    )
    totals = _compute_totals(
        [resolved],
        header=header,
        gst_enabled=bool(finance.get("gst_enabled")),
        merchant_state_code=finance.get("state_code"),
        buyer_state_code=header.get("buyer_state_code"),
    )
    order_id = new_uuid7()
    number_row = await (
        await ctx.conn.execute("SELECT app.next_order_number(%s) AS n", (ctx.merchant_id,))
    ).fetchone()
    await _insert_order(
        ctx.conn,
        merchant_id=ctx.merchant_id,
        order_id=order_id,
        order_number=number_row["n"],
        public_token=new_public_token(),
        source="recurring",
        header=header,
        totals=totals,
        order_status="accepted",
        created_by=ctx.user.user_id,
        accepted_at=datetime.now(UTC),
        recurring_plan_id=plan_id,
        is_gst_invoice=bool(finance.get("gst_enabled")),
    )
    items = await _insert_items(
        ctx.conn, merchant_id=ctx.merchant_id, order_id=order_id, resolved=[resolved], totals=totals
    )
    await _stock_move(
        ctx.conn,
        merchant_id=ctx.merchant_id,
        order_id=order_id,
        items=items,
        direction=-1,
        reason="order_accepted",
        actor_user_id=ctx.user.user_id,
    )
    next_due = _advance_date(plan["next_due_date"], plan["recurring_interval"])
    await ctx.conn.execute(
        """
        UPDATE recurring_plans
           SET next_due_date = %s, last_billed_order_id = %s, last_billed_at = now()
         WHERE id = %s
        """,
        (next_due, order_id, plan_id),
    )
    await _sync_khata_charge(
        ctx.conn,
        merchant_id=ctx.merchant_id,
        order_id=order_id,
        customer_id=customer["id"],
        target_paise=totals.grand_total_paise,
        billed_paise=0,
        actor_user_id=ctx.user.user_id,
        note=f"Recurring bill {plan['title']}",
    )
    await _recalc_paid(ctx.conn, order_id)
    detail = await _order_detail(ctx.conn, order_id, ctx.permissions)

    payee = (
        finance.get("upi_payee_name")
        or finance.get("legal_name")
        or ctx.merchant["display_name"]
    )
    upi_link = None
    qr_row = await (
        await ctx.conn.execute(
            "SELECT show_upi_qr FROM merchant_storefronts WHERE merchant_id = %s",
            (ctx.merchant_id,),
        )
    ).fetchone()
    qr_hidden = qr_row is not None and qr_row["show_upi_qr"] is False
    upi_globally_enabled = await platform_upi_on_bills_enabled(ctx.conn)
    active_upi = (
        None
        if not upi_globally_enabled or finance.get("upi_qr_paused") or qr_hidden
        else decrypt_upi_from_row(finance, ctx.merchant_id, get_app_settings())
    )
    if active_upi:
        upi_link = build_upi_link(
            active_upi,
            payee,
            int(detail["grand_total_paise"]),
            note=f"Order {detail['order_number']}",
        )
    amount = f"{int(detail['grand_total_paise']) / 100:.2f}"
    message = render_template(
        ctx.merchant.get("settings"),
        "recurring_bill",
        customer_name=customer.get("name", ""),
        shop_name=ctx.merchant["display_name"],
        period_label=plan["title"],
        total=f"Rs {amount}",
        parchi_url=f"/o/{detail['public_token']}",
    )
    return {
        "order": detail,
        "upi_link": upi_link,
        "whatsapp_url": build_whatsapp_url(customer.get("phone"), message),
    }


async def bill_due_recurring(ctx: WorkspaceContext) -> dict[str, Any]:
    """One tap: generate bills for every active plan that is due today."""
    ctx.require("recurring_plans.bill")
    require_feature(ctx.entitlements, "recurring_bills")
    today = datetime.now(ZoneInfo(ctx.merchant["timezone"])).date()
    rows = await (
        await ctx.conn.execute(
            """
            SELECT id, title FROM recurring_plans
             WHERE merchant_id = %s AND status = 'active' AND next_due_date <= %s
             ORDER BY next_due_date ASC, id ASC
             LIMIT 200
            """,
            (ctx.merchant_id, today),
        )
    ).fetchall()
    billed: list[dict[str, Any]] = []
    failed: list[dict[str, str]] = []
    for row in rows:
        try:
            result = await bill_recurring_now(ctx, row["id"])
        except AppError as exc:
            # One broken plan must not stop the rest of the batch.
            failed.append({"plan_id": str(row["id"]), "title": row["title"], "code": exc.code})
            continue
        billed.append(
            {
                "plan_id": str(row["id"]),
                "title": row["title"],
                "order_id": result["order"]["id"],
                "order_number": result["order"]["order_number"],
            }
        )
    return {"due": len(rows), "billed": billed, "failed": failed}


# ---------------------------------------------------------------------------
# Public storefront submission, tracking and claims.
# ---------------------------------------------------------------------------
async def _resolve_slug(pool: Any, slug: str) -> dict[str, Any]:
    async with auth_transaction(pool) as conn:
        row = await (
            await conn.execute(
                "SELECT * FROM app.resolve_merchant_by_slug(%s)", (slug,)
            )
        ).fetchone()
    if row is None:
        raise AppError(404, "STOREFRONT_NOT_FOUND", "Shop not found", "Check the link.")
    if row["status"] == "suspended":
        raise AppError(404, "STOREFRONT_NOT_FOUND", "Shop not found", "This shop is offline.")
    # Closed shops resolve fine (their page shows a closed notice); the
    # submission path below is what refuses new orders.
    return dict(row)


async def _resolve_public_token(pool: Any, token: str) -> dict[str, Any]:
    async with auth_transaction(pool) as conn:
        row = await (
            await conn.execute(
                "SELECT * FROM app.resolve_order_by_public_token(%s)", (token,)
            )
        ).fetchone()
    if row is None:
        raise AppError(404, "ORDER_NOT_FOUND", "Order not found", "Check the link.")
    return dict(row)


async def _public_tax_profile(conn: AsyncConnection, merchant_id: uuid.UUID) -> dict[str, Any]:
    row = await (
        await conn.execute(
            "SELECT * FROM app.get_public_tax_profile(%s)", (merchant_id,)
        )
    ).fetchone()
    return dict(row or {})


async def submit_public_order(
    pool: Any, slug: str, payload: PublicOrderCreate, settings: Settings
) -> dict[str, Any]:
    resolved_merchant = await _resolve_slug(pool, slug)
    merchant_id = resolved_merchant["merchant_id"]
    async with public_storefront_transaction(pool, merchant_id=merchant_id) as conn:
        merchant = await (
            await conn.execute(
                "SELECT id, slug, display_name, timezone, currency, feature_flags "
                "FROM merchants WHERE id = %s",
                (merchant_id,),
            )
        ).fetchone()
        storefront = await (
            await conn.execute(
                "SELECT * FROM merchant_storefronts WHERE merchant_id = %s", (merchant_id,)
            )
        ).fetchone()
        away_until = storefront["away_until"] if storefront else None
        shop_closed = (
            storefront is None
            or not storefront["is_live"]
            or (away_until is not None and away_until > datetime.now(UTC))
        )
        if shop_closed:
            raise AppError(
                409,
                "STORE_NOT_ACCEPTING",
                "Shop is closed",
                "This shop is closed right now and is not taking new orders."
                " Please try later.",
            )

        customer_row = await (
            await conn.execute(
                "SELECT * FROM app.resolve_or_create_storefront_customer(%s, %s, %s)",
                (merchant_id, payload.buyer_name.strip(), payload.buyer_phone),
            )
        ).fetchone()
        if customer_row is None:
            raise AppError(
                409, "ORDER_REJECTED", "Order could not be placed", "Please try again."
            )
        if customer_row["is_blocked"]:
            raise AppError(
                409, "ORDER_REJECTED", "Order could not be placed", "Please contact the shop."
            )
        customer_id = customer_row["customer_id"]

        open_count = await (
            await conn.execute(
                """
                SELECT count(*) AS c FROM orders
                WHERE merchant_id = %s AND buyer_phone = %s AND order_status = 'requested'
                """,
                (merchant_id, payload.buyer_phone),
            )
        ).fetchone()
        if int(open_count["c"] if open_count else 0) >= 3:
            raise AppError(
                429,
                "TOO_MANY_OPEN_REQUESTS",
                "Too many open requests",
                "Please wait for the shop to respond to your earlier requests.",
            )

        tax_profile = await _public_tax_profile(conn, merchant_id)
        lines = [
            {
                "item_id": line.item_id,
                "variant_id": line.variant_id,
                "qty": line.qty,
                "selected_modifier_option_ids": line.selected_modifier_option_ids,
                "customer_note": line.customer_note,
                "timing_mode": line.timing_mode,
                "preferred_label": line.preferred_label,
                "preferred_date": line.preferred_date,
                "preferred_window": line.preferred_window,
                "starts_at": line.starts_at,
                "ends_at": line.ends_at,
            }
            for line in payload.lines
        ]
        resolved = await _resolve_lines(
            conn, merchant_id, lines, public=True, allow_price_override=False
        )
        header = {
            "customer_id": customer_id,
            "buyer_name": payload.buyer_name.strip(),
            "buyer_phone": payload.buyer_phone,
            # Shops that opted out of storing addresses never receive one,
            # whatever the client sent (the checkout form hides it too).
            "buyer_address": (
                payload.buyer_address if customer_address_enabled(dict(merchant)) else None
            ),
            "fulfillment_mode": payload.fulfillment_mode,
            "discount_type": "none",
            "discount_value": 0,
            "extra_charges": [],
            "customer_note": payload.customer_note,
        }
        totals = _compute_totals(
            resolved,
            header=header,
            gst_enabled=bool(tax_profile.get("gst_enabled")),
            merchant_state_code=tax_profile.get("state_code"),
            buyer_state_code=None,
        )

        order_id = new_uuid7()
        number_row = await (
            await conn.execute("SELECT app.next_order_number(%s) AS n", (merchant_id,))
        ).fetchone()
        token = new_public_token()
        await conn.execute(
            "SELECT set_config('app.current_order_id', %s, true)", (str(order_id),)
        )
        await _insert_order(
            conn,
            merchant_id=merchant_id,
            order_id=order_id,
            order_number=number_row["n"],
            public_token=token,
            source="storefront",
            header=header,
            totals=totals,
            order_status="requested",
            created_by=None,
            accepted_at=None,
            is_gst_invoice=bool(tax_profile.get("gst_enabled")),
            has_unfinalized_pricing=_has_unfinalized(resolved),
        )
        items = await _insert_items(
            conn, merchant_id=merchant_id, order_id=order_id, resolved=resolved, totals=totals
        )
        await _insert_bookings(
            conn,
            merchant_id=merchant_id,
            order_id=order_id,
            items=items,
            timezone=merchant["timezone"],
            accepted_order=False,
        )
        await conn.execute(
            "UPDATE customers SET last_activity_at = now() WHERE id = %s", (customer_id,)
        )

    await notify_merchant_members(
        settings,
        pool,
        merchant_id=merchant_id,
        category="new_order",
        payload={
            "title": f"New order {number_row['n']}",
            "body": render_push_template(
                "push_new_order",
                customer_name=payload.buyer_name,
                total=format_inr(totals.grand_total_paise),
            ),
            "url": f"/app/orders/{order_id}",
            "tag": f"order-{order_id}",
        },
    )
    tracking_url = f"/o/{token}"
    return {
        "order_id": order_id,
        "order_number": number_row["n"],
        "public_token": token,
        "tracking_url": tracking_url,
        "order_status": "requested",
        "has_unfinalized_pricing": _has_unfinalized(resolved),
        "grand_total_paise": totals.grand_total_paise,
        "whatsapp_share_url": build_whatsapp_url(
            storefront["whatsapp_number"],
            render_template(
                merchant.get("settings"),
                "new_order_alert",
                order_number=number_row["n"],
                customer_name=payload.buyer_name,
                amount=format_inr(totals.grand_total_paise),
            ),
        ),
        "merchant": {"slug": merchant["slug"], "display_name": merchant["display_name"]},
    }


def _public_order_payload(
    order: dict[str, Any],
    items: list[dict[str, Any]],
    bookings: list[dict[str, Any]],
    payments: list[dict[str, Any]],
    merchant: dict[str, Any],
    storefront: dict[str, Any] | None,
    upi_payee: dict[str, Any] | None,
    *,
    upi_enabled: bool = True,
) -> dict[str, Any]:
    balance_due = max(
        int(order["grand_total_paise"]) - int(order["paid_paise"]), 0
    )
    has_unfinalized = bool(order.get("has_unfinalized_pricing"))
    upi_link = None
    # The payee lookup returns ciphertext (the DB never sees plaintext
    # again); an unreadable or burst-paused UPI simply hides the QR.
    active_upi = None
    qr_hidden = storefront is not None and storefront.get("show_upi_qr") is False
    if upi_enabled and upi_payee and not upi_payee.get("upi_qr_paused") and not qr_hidden:
        active_upi = decrypt_upi_from_row(
            upi_payee, merchant["id"], get_app_settings()
        )
    if active_upi and balance_due > 0 and not has_unfinalized:
        upi_link = build_upi_link(
            active_upi,
            upi_payee.get("upi_payee_name") or merchant["display_name"],
            balance_due,
            note=order["order_number"],
        )
    bookings_by_item: dict[Any, dict[str, Any]] = {}
    for row in bookings:
        if row.get("order_item_id") is not None:
            bookings_by_item.setdefault(row["order_item_id"], row)
    public_items = []
    order_open = order["order_status"] != "cancelled"
    for row in items:
        digital = row.get("digital_delivery_snapshot")
        is_paid = order_open and not has_unfinalized and (
            order["payment_status"] == "paid"
            or int(order["grand_total_paise"]) == 0
        )
        booking = bookings_by_item.get(row["id"])
        public_items.append(
            {
                "id": row["id"],
                "name": row["name"],
                "variant_label": row["variant_label"],
                "selected_modifiers": row["selected_modifiers"],
                "qty": float(row["qty"]),
                "unit_price_paise": row["unit_price_paise"],
                "line_total_paise": row["line_total_paise"],
                "line_discount_paise": row.get("line_discount_paise") or 0,
                "pricing_mode_snapshot": row.get("pricing_mode_snapshot", "fixed"),
                "is_price_finalized": row.get("is_price_finalized", True),
                "tax_rate_bps": row["tax_rate_bps"],
                "hsn_sac_code": row["hsn_sac_code"],
                "tax_breakdown": row["tax_breakdown"] or [],
                "customer_note": row["customer_note"],
                "digital_delivery": digital if is_paid else None,
                "booking": (
                    {
                        "timing_mode": booking["timing_mode"],
                        "starts_at": booking["starts_at"],
                        "ends_at": booking["ends_at"],
                        "service_ends_at": booking.get("service_ends_at"),
                        "preferred_label": booking["preferred_label"],
                        "schedule_label": booking["schedule_label"],
                        "booking_status": booking["booking_status"],
                    }
                    if booking is not None
                    else None
                ),
            }
        )
    return {
        "order_number": order["order_number"],
        "public_token": order["public_token"],
        "order_status": order["order_status"],
        "has_unfinalized_pricing": has_unfinalized,
        "payment_status": order["payment_status"],
        "status_reason": order["status_reason"],
        "buyer_name": order["buyer_name"],
        "buyer_phone": order["buyer_phone"],
        "buyer_address": order.get("buyer_address"),
        "fulfillment_mode": order["fulfillment_mode"],
        "fulfillment_date": order.get("fulfillment_date"),
        "customer_note": order["customer_note"],
        "subtotal_paise": order["subtotal_paise"],
        "discount_paise": order["discount_paise"],
        "discount_label": order.get("discount_label"),
        "extra_charges_paise": order["extra_charges_paise"],
        "extra_charges": [
            {
                "label": charge.get("label"),
                "charge_type": charge.get("charge_type"),
                "amount_paise": charge.get("amount_paise"),
            }
            for charge in (order.get("extra_charges") or [])
            if isinstance(charge, dict)
        ],
        "billed_to_khata_paise": order.get("billed_to_khata_paise") or 0,
        "taxable_paise": order["taxable_paise"],
        "cgst_paise": order["cgst_paise"],
        "sgst_paise": order["sgst_paise"],
        "igst_paise": order["igst_paise"],
        "total_tax_paise": order["total_tax_paise"],
        "round_off_paise": order["round_off_paise"],
        "grand_total_paise": order["grand_total_paise"],
        "paid_paise": order["paid_paise"],
        "balance_due_paise": balance_due,
        "invoice_number": order["invoice_number"],
        "credit_note_number": order.get("credit_note_number"),
        "credited_at": order.get("credited_at"),
        "items": public_items,
        "bookings": [
            {
                "order_item_id": row["order_item_id"],
                "timing_mode": row["timing_mode"],
                "starts_at": row["starts_at"],
                "ends_at": row["ends_at"],
                "service_ends_at": row.get("service_ends_at"),
                "preferred_label": row["preferred_label"],
                "schedule_label": row["schedule_label"],
                "booking_status": row["booking_status"],
            }
            for row in bookings
        ],
        "payments": [
            {
                "amount_paise": row["amount_paise"],
                "direction": row["direction"],
                "status": row["status"],
                "payment_mode": row["payment_mode"],
                "utr_reference": row["utr_reference"],
                "occurred_at": row["occurred_at"],
            }
            for row in payments
            if row["status"] in ("verified", "claimed")
        ],
        "upi_link": upi_link,
        "merchant": {
            "slug": merchant["slug"],
            "display_name": merchant["display_name"],
            "legal_name": merchant.get("legal_name"),
            "gstin": merchant.get("gstin") if merchant.get("gst_enabled") else None,
            "timezone": merchant["timezone"],
            "full_address": (storefront or {}).get("full_address"),
            "location_label": (storefront or {}).get("location_label"),
            "google_review_url": (
                merchant.get("google_review_url")
                if order["payment_status"] == "paid"
                else None
            ),
            "whatsapp_number": (storefront or {}).get("whatsapp_number"),
            "tagline": (storefront or {}).get("tagline"),
            "logo_url": (storefront or {}).get("logo_key") and
            f"/media/{(storefront or {}).get('logo_key')}",
        },
        "created_at": order["created_at"],
        "accepted_at": order["accepted_at"],
    }


async def get_public_order(pool: Any, token: str) -> dict[str, Any]:
    resolved = await _resolve_public_token(pool, token)
    merchant_id = resolved["merchant_id"]
    order_id = resolved["order_id"]
    async with public_order_transaction(
        pool, merchant_id=merchant_id, order_id=order_id
    ) as conn:
        order = await (
            await conn.execute("SELECT * FROM orders WHERE id = %s", (order_id,))
        ).fetchone()
        if order is None:
            raise AppError(404, "ORDER_NOT_FOUND", "Order not found", "Check the link.")
        items = await (
            await conn.execute(
                "SELECT * FROM order_items WHERE order_id = %s ORDER BY sort_order, id",
                (order_id,),
            )
        ).fetchall()
        bookings = await (
            await conn.execute(
                "SELECT * FROM slot_bookings WHERE order_id = %s ORDER BY starts_at NULLS LAST",
                (order_id,),
            )
        ).fetchall()
        payments = await (
            await conn.execute(
                "SELECT * FROM order_payments WHERE order_id = %s ORDER BY created_at",
                (order_id,),
            )
        ).fetchall()
        merchant = await (
            await conn.execute(
                "SELECT id, slug, display_name, timezone, google_review_url "
                "FROM merchants WHERE id = %s",
                (merchant_id,),
            )
        ).fetchone()
        storefront = await (
            await conn.execute(
                "SELECT whatsapp_number, tagline, logo_key, full_address, location_label, show_upi_qr "
                "FROM merchant_storefronts WHERE merchant_id = %s",
                (merchant_id,),
            )
        ).fetchone()
        tax_profile = await (
            await conn.execute(
                "SELECT * FROM app.get_public_tax_profile(%s)", (merchant_id,)
            )
        ).fetchone()
        payee = await (
            await conn.execute(
                "SELECT * FROM app.get_public_upi_payee(%s)", (merchant_id,)
            )
        ).fetchone()
        upi_enabled = await platform_upi_on_bills_enabled(conn)
    merchant_payload = dict(merchant)
    if tax_profile:
        merchant_payload["gstin"] = tax_profile["gstin"]
        merchant_payload["legal_name"] = tax_profile["legal_name"]
        merchant_payload["gst_enabled"] = tax_profile["gst_enabled"]
    return _public_order_payload(
        dict(order),
        [dict(row) for row in items],
        [dict(row) for row in bookings],
        [dict(row) for row in payments],
        merchant_payload,
        dict(storefront) if storefront else None,
        dict(payee) if payee else None,
        upi_enabled=upi_enabled,
    )


async def claim_public_payment(
    pool: Any, token: str, payload: dict[str, Any]
) -> dict[str, Any]:
    resolved = await _resolve_public_token(pool, token)
    merchant_id = resolved["merchant_id"]
    order_id = resolved["order_id"]
    async with public_order_transaction(
        pool, merchant_id=merchant_id, order_id=order_id
    ) as conn:
        # The public_order RLS context can read the order but not lock it
        # (FOR UPDATE needs an UPDATE policy). Serialize claims per order with
        # an advisory lock instead, then read under the SELECT policy.
        await conn.execute(
            "SELECT pg_advisory_xact_lock(hashtext(%s))", (f"claim:{order_id}",)
        )
        order = await (
            await conn.execute(
                "SELECT id, order_number, order_status, customer_id FROM orders WHERE id = %s",
                (order_id,),
            )
        ).fetchone()
        if order is None:
            raise AppError(404, "ORDER_NOT_FOUND", "Order not found", "Check the link.")
        if order["order_status"] == "cancelled":
            raise AppError(409, "ORDER_CLOSED", "Order closed", "This order is no longer active.")
        pending = await (
            await conn.execute(
                "SELECT count(*) AS c FROM order_payments "
                "WHERE order_id = %s AND status = 'claimed'",
                (order_id,),
            )
        ).fetchone()
        if int(pending["c"] if pending else 0) >= 3:
            raise AppError(
                409,
                "TOO_MANY_PENDING_CLAIMS",
                "Claims pending",
                "The shop is already checking your earlier payment claims.",
            )
        await conn.execute(
            """
            INSERT INTO order_payments
                (merchant_id, order_id, direction, status, amount_paise, payment_mode,
                 utr_reference, claimed_by_customer, occurred_at, note)
            VALUES (%s, %s, 'inflow', 'claimed', %s, %s, %s, true, now(), %s)
            """,
            (
                merchant_id,
                order_id,
                int(payload["amount_paise"]),
                payload["payment_mode"],
                payload.get("utr_reference"),
                payload.get("note"),
            ),
        )
        customer_name = "A customer"
        if order.get("customer_id"):
            name_row = await (
                await conn.execute(
                    "SELECT name FROM customers WHERE id = %s", (order["customer_id"],)
                )
            ).fetchone()
            if name_row and name_row["name"]:
                customer_name = name_row["name"]
    await notify_merchant_members(
        get_app_settings(),
        pool,
        merchant_id=merchant_id,
        category="payment_claim",
        payload={
            "title": "Payment claim to verify",
            "body": render_push_template(
                "push_payment_claim",
                customer_name=customer_name,
                amount=format_inr(int(payload["amount_paise"])),
                order_no=order["order_number"],
            ),
            "url": f"/app/orders/{order_id}",
            "tag": f"claim-{order_id}",
        },
    )
    return {
        "message": "Payment claim submitted. The shop will verify it shortly.",
        "order_number": order["order_number"],
    }
