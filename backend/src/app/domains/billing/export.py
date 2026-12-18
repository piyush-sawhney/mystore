from __future__ import annotations

import csv
import io
import uuid
import zipfile
from datetime import UTC, date, datetime
from typing import Any

from psycopg import AsyncConnection

from app.config import get_settings
from app.deps import WorkspaceContext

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


async def build_export(ctx: WorkspaceContext) -> tuple[bytes, str]:
    """Build the free 1-tap UTF-8 CSV ZIP export for this merchant."""
    ctx.require("subscription.manage")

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
    khata = await _rows(
        ctx.conn,
        """
        SELECT e.id, e.customer_id, c.name AS customer_name, e.entry_type,
               e.signed_amount_paise, e.balance_after_paise, e.payment_mode,
               e.payment_reference, e.reference_order_id, e.reversal_of_entry_id,
               e.voided_by_entry_id, e.merge_counterpart_entry_id, e.occurred_at,
               e.note, e.created_at
        FROM customer_ledger_entries e
        JOIN customers c ON c.id = e.customer_id
        ORDER BY e.occurred_at ASC, e.id ASC
        """,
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
    orders = await _rows(
        ctx.conn,
        """
        SELECT id, order_number, public_token, source, customer_id, buyer_name,
               buyer_phone, buyer_address, buyer_company_name, buyer_gstin,
               buyer_state_code, fulfillment_mode, order_status, payment_status,
               subtotal_paise, discount_paise, extra_charges_paise, taxable_paise,
               cgst_paise, sgst_paise, igst_paise, total_tax_paise,
               round_off_paise, grand_total_paise, paid_paise, balance_due_paise,
               billed_to_khata_paise, is_gst_invoice, invoice_number,
               customer_note, internal_note, created_at, confirmed_at,
               completed_at, canceled_at
        FROM orders
        ORDER BY created_at ASC, id ASC
        """,
    )
    payments = await _rows(
        ctx.conn,
        """
        SELECT p.id, p.order_id, o.order_number, p.direction, p.status,
               p.amount_paise, p.payment_mode, p.utr_reference,
               p.claimed_by_customer, p.occurred_at, p.verified_at,
               p.rejected_reason, p.note, p.created_at
        FROM order_payments p
        JOIN orders o ON o.id = p.order_id
        ORDER BY p.occurred_at ASC, p.id ASC
        """,
    )
    money = await _rows(
        ctx.conn,
        """
        SELECT me.id, me.entry_type, mc.name AS category_name,
               COALESCE(mc.accounting_kind, 'operating') AS accounting_kind,
               me.amount_paise, me.payment_mode, me.party_name, me.bill_ref,
               me.party_gstin, me.gst_amount_paise, me.occurred_at, me.note,
               me.status, me.voided_at, me.void_reason, me.created_at
        FROM money_entries me
        LEFT JOIN money_categories mc ON mc.id = me.category_id
        ORDER BY me.occurred_at ASC, me.id ASC
        """,
    )
    tasks = await _rows(
        ctx.conn,
        """
        SELECT id, title, notes, status, priority, due_date, remind_at,
               reminder_sent_at, repeat_cycle, repeat_series_id, customer_id,
               order_id, assigned_to_user_id, completed_at, created_at, updated_at
        FROM tasks
        ORDER BY created_at ASC, id ASC
        """,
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
                "customer_note", "internal_note", "created_at", "confirmed_at",
                "completed_at", "canceled_at",
            ],
            orders,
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
                "id", "entry_type", "category_name", "accounting_kind", "amount_paise",
                "payment_mode", "party_name", "bill_ref", "party_gstin",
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
        archive.writestr(
            "README.txt",
            (
                f"{get_settings().app_name} data export\n"
                f"Merchant: {ctx.merchant['display_name']} ({ctx.merchant['slug']})\n"
                f"Generated: {datetime.now(UTC).isoformat().replace('+00:00', 'Z')}\n\n"
                "Files are UTF-8 CSV. All money values are integer paise.\n"
                "Dates ending in Z are UTC; timestamps without Z match the shop timezone.\n"
                "This export is free on every plan.\n"
            ).encode(),
        )

    filename = f"{ctx.merchant['slug']}-export-{date.today().isoformat()}.zip"
    return buffer.getvalue(), filename
