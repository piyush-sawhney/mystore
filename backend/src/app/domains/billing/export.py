from __future__ import annotations

import csv
import io
import uuid
import zipfile
from datetime import UTC, date, datetime, time, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from psycopg import AsyncConnection

from app.config import get_settings
from app.deps import WorkspaceContext
from app.errors import AppError

_RISKY_PREFIXES = ("=", "+", "-", "@", "\t", "\r", "\n")


def _cell(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    if isinstance(value, uuid.UUID):
        return str(value)
    if isinstance(value, (list, tuple)):
        return "; ".join(_cell(item) for item in value)
    if isinstance(value, dict):
        return "; ".join(f"{key}={_cell(item)}" for key, item in value.items())
    text = str(value)
    # Prevent spreadsheet formula injection without corrupting normal values.
    if text and text[0] in _RISKY_PREFIXES:
        return "'" + text
    return text


def _write_csv(
    archive: zipfile.ZipFile,
    filename: str,
    headers: list[str],
    rows: list[dict[str, Any]],
) -> None:
    buffer = io.StringIO()
    writer = csv.writer(buffer, lineterminator="\n")
    writer.writerow(headers)
    for row in rows:
        writer.writerow([_cell(row.get(header)) for header in headers])
    archive.writestr(filename, buffer.getvalue().encode("utf-8"))


async def _rows(conn: AsyncConnection, query: str, params: Any = None) -> list[dict[str, Any]]:
    cursor = await conn.execute(query, params)
    return [dict(row) for row in await cursor.fetchall()]


def _range_bounds(
    timezone: str,
    date_from: date | None,
    date_to: date | None,
) -> tuple[datetime | None, datetime | None]:
    """Inclusive local dates to a half-open UTC window in the shop's timezone."""
    tz = ZoneInfo(timezone)
    start = (
        datetime.combine(date_from, time.min, tzinfo=tz).astimezone(UTC)
        if date_from
        else None
    )
    end = (
        datetime.combine(date_to + timedelta(days=1), time.min, tzinfo=tz).astimezone(UTC)
        if date_to
        else None
    )
    return start, end


def _window(
    column: str, start: datetime | None, end: datetime | None
) -> tuple[str, list[Any]]:
    """WHERE fragment + params for a half-open [start, end) window."""
    clauses: list[str] = []
    params: list[Any] = []
    if start is not None:
        clauses.append(f"{column} >= %s")
        params.append(start)
    if end is not None:
        clauses.append(f"{column} < %s")
        params.append(end)
    return (f" WHERE {' AND '.join(clauses)}" if clauses else ""), params


async def build_export(
    ctx: WorkspaceContext,
    date_from: date | None = None,
    date_to: date | None = None,
) -> tuple[bytes, str]:
    """Build the free UTF-8 CSV ZIP export for this merchant.

    Optional inclusive local dates (shop timezone) filter the transactional
    files; master data (customers, items) is always exported in full so the
    order rows keep their matching names and prices.
    """
    ctx.require("subscription.manage")
    if date_from and date_to and date_from > date_to:
        raise AppError(
            422,
            "INVALID_DATE_RANGE",
            "Invalid date range",
            "Choose a start date on or before the end date.",
        )

    timezone = str(ctx.merchant.get("timezone") or "Asia/Kolkata")
    start, end = _range_bounds(timezone, date_from, date_to)

    customers = await _rows(
        ctx.conn,
        """
        SELECT id, name, phone, email, address, company_name, gstin, state_code,
               lifecycle_status, tags, notes, balance_paise, is_blocked,
               merged_into_customer_id, last_activity_at, created_at, updated_at
        FROM customers
        ORDER BY created_at ASC
        """,
    )
    khata_where, khata_params = _window("e.occurred_at", start, end)
    khata = await _rows(
        ctx.conn,
        f"""
        SELECT e.id, e.customer_id, c.name AS customer_name, e.entry_type,
               e.signed_amount_paise, e.balance_after_paise, e.payment_mode,
               e.payment_reference, e.reference_order_id, e.reversal_of_entry_id,
               e.voided_by_entry_id, e.merge_counterpart_entry_id, e.occurred_at,
               e.note, e.created_at
        FROM customer_ledger_entries e
        JOIN customers c ON c.id = e.customer_id
        {khata_where}
        ORDER BY e.occurred_at ASC, e.id ASC
        """,
        khata_params,
    )
    items = await _rows(
        ctx.conn,
        """
        SELECT i.id, i.slug, c.name AS category_name, i.name, i.description,
               i.fulfillment_type, i.pricing_mode, i.recurring_interval, i.timing_mode,
               i.base_price_paise, i.compare_at_price_paise, i.cost_price_paise,
               i.unit_label, i.min_order_qty, i.max_order_qty, i.qty_step,
               i.tax_rate_bps, i.hsn_sac_code, i.is_tax_inclusive, i.track_inventory,
               i.stock_qty, i.low_stock_threshold, i.is_out_of_stock, i.visibility,
               i.is_featured, i.archived_at, i.deleted_at, i.sort_order,
               i.created_at, i.updated_at
        FROM catalog_items i
        LEFT JOIN catalog_categories c ON c.id = i.category_id
        ORDER BY i.sort_order ASC, i.created_at ASC
        """,
    )
    orders_where, orders_params = _window("orders.created_at", start, end)
    orders = await _rows(
        ctx.conn,
        f"""
        SELECT id, order_number, public_token, source, customer_id, buyer_name,
               buyer_phone, buyer_address, buyer_company_name, buyer_gstin,
               buyer_state_code, fulfillment_mode, order_status, payment_status,
               subtotal_paise, discount_paise, extra_charges_paise, taxable_paise,
               cgst_paise, sgst_paise, igst_paise, total_tax_paise,
               round_off_paise, grand_total_paise, paid_paise, balance_due_paise,
               billed_to_khata_paise, is_gst_invoice, invoice_number,
               customer_note, created_at, accepted_at,
               completed_at, canceled_at
        FROM orders
        {orders_where}
        ORDER BY created_at ASC, id ASC
        """,
        orders_params,
    )
    order_items_where, order_items_params = _window("o.created_at", start, end)
    order_items = await _rows(
        ctx.conn,
        f"""
        SELECT oi.id, oi.order_id, o.order_number, oi.catalog_item_id,
               oi.variant_id, oi.item_type, oi.name, oi.variant_label,
               oi.selected_modifiers, oi.unit_label, oi.qty, oi.unit_price_paise,
               oi.cost_price_paise, oi.line_discount_paise, oi.is_tax_inclusive,
               oi.tax_rate_bps, oi.hsn_sac_code, oi.taxable_value_paise,
               oi.tax_amount_paise, oi.line_total_paise, oi.recurring_interval,
               oi.customer_note, oi.stock_deducted_qty, oi.sort_order,
               oi.timing_mode_snapshot, oi.preferred_date, oi.preferred_window,
               oi.duration_mins_snapshot, oi.pricing_mode_snapshot,
               oi.is_price_finalized, oi.tax_breakdown, oi.created_at, oi.updated_at
        FROM order_items oi
        JOIN orders o ON o.id = oi.order_id
        {order_items_where}
        ORDER BY o.created_at ASC, oi.sort_order ASC, oi.id ASC
        """,
        order_items_params,
    )
    payments_where, payments_params = _window("p.occurred_at", start, end)
    payments = await _rows(
        ctx.conn,
        f"""
        SELECT p.id, p.order_id, o.order_number, p.direction, p.status,
               p.amount_paise, p.payment_mode, p.utr_reference,
               p.claimed_by_customer, p.occurred_at, p.verified_at,
               p.rejected_reason, p.note, p.created_at
        FROM order_payments p
        JOIN orders o ON o.id = p.order_id
        {payments_where}
        ORDER BY p.occurred_at ASC, p.id ASC
        """,
        payments_params,
    )
    money_where, money_params = _window("me.occurred_at", start, end)
    money = await _rows(
        ctx.conn,
        f"""
        SELECT me.id, me.entry_type, mc.name AS category_name,
               COALESCE(mc.accounting_kind, 'operating') AS accounting_kind,
               me.order_id, o.order_number, me.customer_id, c.name AS customer_name,
               me.amount_paise, me.payment_mode, me.party_name, me.bill_ref,
               me.party_gstin, me.gst_amount_paise, me.occurred_at, me.note,
               me.status, me.voided_at, me.void_reason, me.created_at
        FROM money_entries me
        LEFT JOIN money_categories mc ON mc.id = me.category_id
        LEFT JOIN orders o ON o.id = me.order_id
        LEFT JOIN customers c ON c.id = me.customer_id
        {money_where}
        ORDER BY me.occurred_at ASC, me.id ASC
        """,
        money_params,
    )
    tasks_where, tasks_params = _window("tasks.created_at", start, end)
    tasks = await _rows(
        ctx.conn,
        f"""
        SELECT id, title, notes, status, priority, due_date, remind_at,
               reminder_sent_at, repeat_cycle, repeat_series_id, customer_id,
               order_id, assigned_to_user_id, completed_at, created_at, updated_at
        FROM tasks
        {tasks_where}
        ORDER BY created_at ASC, id ASC
        """,
        tasks_params,
    )
    bookings_where, bookings_params = _window("b.starts_at", start, end)
    appointments = await _rows(
        ctx.conn,
        f"""
        SELECT b.id, b.order_id, o.order_number, b.order_item_id,
               oi.name AS item_name, b.catalog_item_id, b.variant_id,
               b.resource_id, r.name AS resource_name, b.timing_mode,
               b.starts_at, b.ends_at, b.service_ends_at, b.preferred_label,
               b.schedule_label, b.booking_status, b.seats_booked,
               b.created_at, b.updated_at
        FROM slot_bookings b
        JOIN orders o ON o.id = b.order_id
        LEFT JOIN order_items oi ON oi.id = b.order_item_id
        LEFT JOIN booking_resources r ON r.id = b.resource_id
        {bookings_where}
        ORDER BY b.starts_at ASC, b.id ASC
        """,
        bookings_params,
    )

    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        _write_csv(
            archive,
            "customers.csv",
            [
                "id", "name", "phone", "email", "address", "company_name", "gstin",
                "state_code", "lifecycle_status", "tags", "notes", "balance_paise",
                "is_blocked", "merged_into_customer_id", "last_activity_at",
                "created_at", "updated_at",
            ],
            customers,
        )
        _write_csv(
            archive,
            "khata.csv",
            [
                "id", "customer_id", "customer_name", "entry_type",
                "signed_amount_paise", "balance_after_paise", "payment_mode",
                "payment_reference", "reference_order_id", "reversal_of_entry_id",
                "voided_by_entry_id", "merge_counterpart_entry_id", "occurred_at",
                "note", "created_at",
            ],
            khata,
        )
        _write_csv(
            archive,
            "items.csv",
            [
                "id", "slug", "category_name", "name", "description", "fulfillment_type",
                "pricing_mode", "recurring_interval", "timing_mode",
                "base_price_paise", "compare_at_price_paise", "cost_price_paise",
                "unit_label", "min_order_qty", "max_order_qty", "qty_step",
                "tax_rate_bps", "hsn_sac_code", "is_tax_inclusive", "track_inventory",
                "stock_qty", "low_stock_threshold", "is_out_of_stock", "visibility",
                "is_featured", "archived_at", "deleted_at", "sort_order",
                "created_at", "updated_at",
            ],
            items,
        )
        _write_csv(
            archive,
            "orders.csv",
            [
                "id", "order_number", "public_token", "source", "customer_id",
                "buyer_name", "buyer_phone", "buyer_address", "buyer_company_name",
                "buyer_gstin", "buyer_state_code", "fulfillment_mode", "order_status",
                "payment_status", "subtotal_paise", "discount_paise",
                "extra_charges_paise", "taxable_paise", "cgst_paise", "sgst_paise",
                "igst_paise", "total_tax_paise", "round_off_paise",
                "grand_total_paise", "paid_paise", "balance_due_paise",
                "billed_to_khata_paise", "is_gst_invoice", "invoice_number",
                "customer_note", "created_at", "accepted_at",
                "completed_at", "canceled_at",
            ],
            orders,
        )
        _write_csv(
            archive,
            "order_items.csv",
            [
                "id", "order_id", "order_number", "catalog_item_id", "variant_id",
                "item_type", "name", "variant_label", "selected_modifiers",
                "unit_label", "qty", "unit_price_paise", "cost_price_paise",
                "line_discount_paise", "is_tax_inclusive", "tax_rate_bps",
                "hsn_sac_code", "taxable_value_paise", "tax_amount_paise",
                "line_total_paise", "recurring_interval", "customer_note",
                "stock_deducted_qty", "sort_order", "timing_mode_snapshot",
                "preferred_date", "preferred_window", "duration_mins_snapshot",
                "pricing_mode_snapshot", "is_price_finalized", "tax_breakdown",
                "created_at", "updated_at",
            ],
            order_items,
        )
        _write_csv(
            archive,
            "payments.csv",
            [
                "id", "order_id", "order_number", "direction", "status",
                "amount_paise", "payment_mode", "utr_reference",
                "claimed_by_customer", "occurred_at", "verified_at",
                "rejected_reason", "note", "created_at",
            ],
            payments,
        )
        _write_csv(
            archive,
            "money.csv",
            [
                "id", "entry_type", "category_name", "accounting_kind",
                "order_id", "order_number", "customer_id", "customer_name",
                "amount_paise", "payment_mode", "party_name", "bill_ref", "party_gstin",
                "gst_amount_paise", "occurred_at", "note", "status", "voided_at",
                "void_reason", "created_at",
            ],
            money,
        )
        _write_csv(
            archive,
            "tasks.csv",
            [
                "id", "title", "notes", "status", "priority", "due_date", "remind_at",
                "reminder_sent_at", "repeat_cycle", "repeat_series_id", "customer_id",
                "order_id", "assigned_to_user_id", "completed_at", "created_at",
                "updated_at",
            ],
            tasks,
        )
        _write_csv(
            archive,
            "appointments.csv",
            [
                "id", "order_id", "order_number", "order_item_id", "item_name",
                "catalog_item_id", "variant_id", "resource_id", "resource_name",
                "timing_mode", "starts_at", "ends_at", "service_ends_at",
                "preferred_label", "schedule_label", "booking_status",
                "seats_booked", "created_at", "updated_at",
            ],
            appointments,
        )
        if date_from or date_to:
            period = (
                f"{date_from.isoformat() if date_from else 'beginning'}"
                f" to {date_to.isoformat() if date_to else 'today'}"
            )
            period_note = (
                f"Period: {period} ({timezone})\n"
                "Transactional files (khata, orders, order_items, payments, money, "
                "tasks, appointments) include only rows dated within the period. "
                "Master data (customers, items) is exported in full.\n"
            )
        else:
            period_note = "Period: all time\n"
        archive.writestr(
            "README.txt",
            (
                f"{get_settings().app_name} data export\n"
                f"Merchant: {ctx.merchant['display_name']} ({ctx.merchant['slug']})\n"
                f"Generated: {datetime.now(UTC).isoformat().replace('+00:00', 'Z')}\n"
                f"{period_note}\n"
                "Files are UTF-8 CSV. All money values are integer paise.\n"
                "Dates ending in Z are UTC; timestamps without Z match the shop timezone.\n"
                "This export is free on every plan.\n"
            ).encode(),
        )

    slug = ctx.merchant["slug"]
    if date_from or date_to:
        start_label = date_from.isoformat() if date_from else "start"
        end_label = date_to.isoformat() if date_to else "today"
        filename = f"{slug}-export-{start_label}_to_{end_label}.zip"
    else:
        filename = f"{slug}-export-{date.today().isoformat()}.zip"
    return buffer.getvalue(), filename
