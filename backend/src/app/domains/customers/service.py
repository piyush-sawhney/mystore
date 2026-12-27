from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Any

from psycopg import AsyncConnection
from psycopg import errors as pg_errors

from app.config import get_settings as get_app_settings
from app.deps import WorkspaceContext
from app.domains.billing.entitlements import check_quarterly_cap
from app.errors import AppError
from app.field_crypto import decrypt_upi_from_row
from app.message_templates import render_template
from app.security import build_upi_link, build_whatsapp_url, format_inr

_ENTRY_TYPE_BY_KIND: dict[str, str] = {
    "you_gave": "manual_debit",
    "you_got": "payment_received",
    "waiver": "waiver_discount",
    "refund": "refund_given",
    "opening_balance": "opening_balance",
    "manual_credit": "manual_credit",
}

_KIND_PERMISSION: dict[str, str] = {
    "you_gave": "khata.manual_entry.write",
    "you_got": "khata.payment.collect",
    "waiver": "khata.waiver_and_refund.write",
    "refund": "khata.waiver_and_refund.write",
    "opening_balance": "khata.manual_entry.write",
    "manual_credit": "khata.manual_entry.write",
}

_POSITIVE_TYPES = frozenset(
    {"order_charge", "manual_debit", "refund_given", "opening_balance"}
)

_CUSTOMER_COLUMNS = frozenset(
    {
        "name", "phone", "email", "address", "notes", "tags", "lifecycle_status",
        "company_name", "legal_name", "gstin", "state_code",
        "address_line1", "address_line2", "locality", "city", "state", "country",
        "pincode",
    }
)

_ADDRESS_FIELDS = (
    "address_line1",
    "address_line2",
    "locality",
    "city",
    "state",
    "pincode",
    "country",
)

# Legacy free-text address column, hidden together with the structured fields.
_ADDRESS_COLUMNS = (*_ADDRESS_FIELDS, "address")


def customer_address_enabled(merchant: dict[str, Any]) -> bool:
    """Address capture is opt-out: merchants created before the flag keep it."""
    flags = merchant.get("feature_flags") or {}
    return flags.get("customer_address", True) is not False


def _gate_address(merchant: dict[str, Any], payload: dict[str, Any]) -> dict[str, Any]:
    """Drop address input when the merchant said the business does not store it."""
    if customer_address_enabled(merchant):
        return payload
    return {key: value for key, value in payload.items() if key not in _ADDRESS_COLUMNS}


# Customer GST bundle: everything captured only for B2B/GST bills. The
# company (trading) name is in here because it is asked for on the GST bill;
# the legal name is the registered name a tax invoice must carry.
_GST_FIELDS = ("gstin", "state_code", "legal_name", "company_name")


def customer_gst_enabled(merchant: dict[str, Any]) -> bool:
    """B2B/GST capture is opt-in: onboarding asks and defaults off, so only
    an explicit `customer_gst=true` captures GSTIN/legal name."""
    flags = merchant.get("feature_flags") or {}
    return flags.get("customer_gst") is True


def _gate_gst(merchant: dict[str, Any], payload: dict[str, Any]) -> dict[str, Any]:
    """Drop GST input when the merchant does no B2B billing. Values already
    stored stay stored (and hidden); they are just not accepted or cleared."""
    if customer_gst_enabled(merchant):
        return payload
    return {key: value for key, value in payload.items() if key not in _GST_FIELDS}


CUSTOMER_SELECT = """
    SELECT id, name, phone, email, address, notes, tags, lifecycle_status,
           company_name, legal_name, gstin, state_code, address_line1, address_line2,
           locality, city, state, country, pincode,
           balance_paise, last_activity_at, is_blocked, blocked_reason, blocked_at,
           merged_into_customer_id, created_at, updated_at
    FROM customers
"""


def entry_type_for_kind(kind: str) -> str:
    try:
        return _ENTRY_TYPE_BY_KIND[kind]
    except KeyError as exc:
        raise AppError(
            422, "LEDGER_KIND_INVALID", "Invalid ledger kind", "Choose a supported entry kind."
        ) from exc


def signed_amount_for_kind(kind: str, amount_paise: int, direction: str | None = None) -> int:
    entry_type = entry_type_for_kind(kind)
    amount = abs(int(amount_paise))
    if entry_type in _POSITIVE_TYPES:
        if entry_type == "opening_balance" and direction == "credit":
            return -amount
        return amount
    return -amount


async def _customer_row(
    conn: AsyncConnection, customer_id: uuid.UUID, *, for_update: bool = False
) -> dict[str, Any]:
    query = CUSTOMER_SELECT + " WHERE id = %s"
    if for_update:
        query += " FOR UPDATE"
    row = await (await conn.execute(query, (customer_id,))).fetchone()
    if row is None:
        raise AppError(404, "CUSTOMER_NOT_FOUND", "Customer not found", "They may have been removed.")
    return dict(row)


async def _assert_not_merged(customer: dict[str, Any]) -> None:
    if customer["merged_into_customer_id"] is not None:
        raise AppError(
            409,
            "CUSTOMER_MERGED",
            "Customer was merged",
            "This customer record was merged into another profile.",
        )


def _compose_address(values: dict[str, Any]) -> str | None:
    """Single-line display address for legacy consumers (orders, invoices)."""
    parts = [
        values.get(key)
        for key in ("address_line1", "address_line2", "locality", "city", "state", "pincode")
    ]
    text = ", ".join(str(part).strip() for part in parts if part and str(part).strip())
    country = str(values.get("country") or "").strip()
    if country and country.lower() != "india":
        text = f"{text}, {country}" if text else country
    return text or None


def _with_composed_address(
    payload: dict[str, Any], existing: dict[str, Any] | None = None
) -> dict[str, Any]:
    """Keep the legacy `address` column in sync with the structured fields."""
    if not any(key in payload for key in _ADDRESS_FIELDS) or "address" in payload:
        return payload
    merged = {key: (existing or {}).get(key) for key in _ADDRESS_FIELDS}
    merged.update({key: payload[key] for key in _ADDRESS_FIELDS if key in payload})
    return {**payload, "address": _compose_address(merged)}


def _clean_values(payload: dict[str, Any]) -> dict[str, Any]:
    values = {
        key: value
        for key, value in payload.items()
        if key in _CUSTOMER_COLUMNS and value is not None
    }
    if "notes" in payload:
        values["notes"] = payload["notes"]
    if "address" in payload:
        values["address"] = payload["address"]
    if "company_name" in payload:
        values["company_name"] = payload["company_name"]
    if "legal_name" in payload:
        values["legal_name"] = payload["legal_name"]
    if "gstin" in payload:
        values["gstin"] = payload["gstin"]
    for key in _ADDRESS_FIELDS:
        if key not in payload:
            continue
        raw = payload[key]
        cleaned = raw.strip() if isinstance(raw, str) else raw
        if key == "country" and not cleaned:
            continue  # never null out the NOT NULL country column
        values[key] = cleaned or None
    return values


# ---------------------------------------------------------------------------
# CRUD
# ---------------------------------------------------------------------------
async def list_customers(
    ctx: WorkspaceContext,
    *,
    q: str | None,
    lifecycle_status: str | None,
    has_dues: bool | None,
    has_advance: bool | None,
    is_blocked: bool | None,
    exclude_archived: bool,
    sort: str,
    limit: int,
    offset: int,
    filter: str | None = None,
) -> dict[str, Any]:
    clauses = ["merged_into_customer_id IS NULL"]
    params: list[Any] = []
    if filter == "winback":
        clauses.append(
            """
            (SELECT count(*) FROM orders o
              WHERE o.merchant_id = customers.merchant_id
                AND o.customer_id = customers.id
                AND o.order_status <> 'cancelled') >= 2
            AND COALESCE(
                (SELECT max(o.created_at) FROM orders o
                  WHERE o.merchant_id = customers.merchant_id
                    AND o.customer_id = customers.id
                    AND o.order_status <> 'cancelled'),
                last_activity_at
            ) < now() - interval '30 days'
            """
        )
    if q:
        clauses.append("(name ILIKE %s OR phone ILIKE %s OR email ILIKE %s OR company_name ILIKE %s)")
        like = f"%{q.strip()}%"
        params.extend([like, like, like, like])
    if lifecycle_status:
        clauses.append("lifecycle_status = %s")
        params.append(lifecycle_status)
    if has_dues is True:
        clauses.append("balance_paise > 0")
    elif has_dues is False:
        clauses.append("balance_paise = 0")
    if has_advance is True:
        clauses.append("balance_paise < 0")
    elif has_advance is False:
        clauses.append("balance_paise = 0")
    if is_blocked is not None:
        clauses.append("is_blocked = %s")
        params.append(is_blocked)
    if exclude_archived and lifecycle_status is None:
        clauses.append("lifecycle_status <> 'archived'")
    where = " AND ".join(clauses)
    order = {
        "recent": "last_activity_at DESC, id DESC",
        "name": "name ASC, id ASC",
        "dues": "balance_paise DESC, name ASC",
        "advances": "balance_paise ASC, name ASC",
    }.get(sort, "last_activity_at DESC, id DESC")
    rows = await (
        await ctx.conn.execute(
            CUSTOMER_SELECT
            + f" WHERE {where} ORDER BY {order} LIMIT %s OFFSET %s",
            [*params, limit, offset],
        )
    ).fetchall()
    total = await (
        await ctx.conn.execute(
            f"SELECT count(*) AS c FROM customers WHERE {where}", params
        )
    ).fetchone()
    summary = await khata_summary(ctx)
    return {
        "items": [dict(row) for row in rows],
        "total": int(total["c"] if total else 0),
        "limit": limit,
        "offset": offset,
        "summary": summary,
    }


async def _insert_customer(ctx: WorkspaceContext, payload: dict[str, Any]) -> Any:
    """One INSERT; UniqueViolation/CheckViolation propagate to the caller."""
    values = _clean_values(
        _with_composed_address(_gate_gst(ctx.merchant, _gate_address(ctx.merchant, payload)))
    )
    values["merchant_id"] = ctx.merchant_id
    values["created_by"] = ctx.user.user_id
    values.setdefault("lifecycle_status", "active")
    columns = list(values)
    from psycopg import sql

    row = await (
        await ctx.conn.execute(
            sql.SQL("INSERT INTO customers ({}) VALUES ({}) RETURNING id").format(
                sql.SQL(", ").join(sql.Identifier(column) for column in columns),
                sql.SQL(", ").join(sql.Placeholder() for _ in columns),
            ),
            list(values.values()),
        )
    ).fetchone()
    return row["id"]


async def create_customer(ctx: WorkspaceContext, payload: dict[str, Any]) -> dict[str, Any]:
    ctx.require("customers.write")
    try:
        customer_id = await _insert_customer(ctx, payload)
    except pg_errors.UniqueViolation as exc:
        raise AppError(
            409,
            "CUSTOMER_PHONE_EXISTS",
            "Phone already saved",
            "Another customer in this shop already uses that phone number.",
        ) from exc
    except pg_errors.CheckViolation as exc:
        raise AppError(
            422, "CUSTOMER_INVALID", "Invalid customer", exc.diag.message_primary or "Check the fields."
        ) from exc
    return await _customer_row(ctx.conn, customer_id)


async def bulk_create_customers(
    ctx: WorkspaceContext, payloads: list[dict[str, Any]]
) -> dict[str, Any]:
    """Contacts import: each row lands or is reported skipped — never fatal.

    A row whose phone already exists in this shop (or collides with an
    earlier row in the same batch) is skipped with reason ``phone_exists``;
    other constraint violations are skipped with the database message.
    """
    ctx.require("customers.write")
    created: list[dict[str, Any]] = []
    skipped: list[dict[str, Any]] = []
    for payload in payloads:
        label = str(payload.get("name") or "")
        phone = payload.get("phone")
        try:
            # Savepoint per row so one violation doesn't poison the batch.
            async with ctx.conn.transaction():
                customer_id = await _insert_customer(ctx, payload)
        except pg_errors.UniqueViolation:
            skipped.append({"name": label, "phone": phone, "reason": "phone_exists"})
            continue
        except pg_errors.CheckViolation as exc:
            skipped.append(
                {
                    "name": label,
                    "phone": phone,
                    "reason": exc.diag.message_primary or "invalid",
                }
            )
            continue
        created.append(await _customer_row(ctx.conn, customer_id))
    return {"created": created, "skipped": skipped}


async def get_customer(ctx: WorkspaceContext, customer_id: uuid.UUID) -> dict[str, Any]:
    return await _customer_row(ctx.conn, customer_id)


async def update_customer(
    ctx: WorkspaceContext, customer_id: uuid.UUID, payload: dict[str, Any]
) -> dict[str, Any]:
    ctx.require("customers.write")
    existing = await _customer_row(ctx.conn, customer_id)
    values = _clean_values(
        _with_composed_address(
            _gate_gst(ctx.merchant, _gate_address(ctx.merchant, payload)), existing
        )
    )
    if values:
        from psycopg import sql

        columns = list(values)
        adapted = [*values.values(), customer_id]
        try:
            await ctx.conn.execute(
                sql.SQL("UPDATE customers SET {} WHERE id = {}").format(
                    sql.SQL(", ").join(
                        sql.SQL("{} = {}").format(sql.Identifier(column), sql.Placeholder())
                        for column in columns
                    ),
                    sql.Placeholder(),
                ),
                adapted,
            )
        except pg_errors.UniqueViolation as exc:
            raise AppError(
                409,
                "CUSTOMER_PHONE_EXISTS",
                "Phone already saved",
                "Another customer in this shop already uses that phone number.",
            ) from exc
    return await _customer_row(ctx.conn, customer_id)


async def archive_customer(ctx: WorkspaceContext, customer_id: uuid.UUID) -> dict[str, Any]:
    ctx.require("customers.write")
    await _customer_row(ctx.conn, customer_id)
    await ctx.conn.execute(
        "UPDATE customers SET lifecycle_status = 'archived' WHERE id = %s", (customer_id,)
    )
    return {"message": "Customer archived."}


async def restore_customer(ctx: WorkspaceContext, customer_id: uuid.UUID) -> dict[str, Any]:
    ctx.require("customers.write")
    customer = await _customer_row(ctx.conn, customer_id)
    await _assert_not_merged(customer)
    if customer["lifecycle_status"] == "archived":
        await ctx.conn.execute(
            "UPDATE customers SET lifecycle_status = 'active' WHERE id = %s", (customer_id,)
        )
    return await _customer_row(ctx.conn, customer_id)


async def delete_customer_permanent(
    ctx: WorkspaceContext, customer_id: uuid.UUID
) -> dict[str, Any]:
    """Permanently remove an archived customer with no history.

    Khata entries are append-only and orders/recurring plans reference the
    customer with ON DELETE RESTRICT, so a customer who has ever transacted
    keeps the archived profile (with its history) instead of being deleted.
    Tasks are the one exception: their FK is ON DELETE SET NULL.
    """
    ctx.require("customers.write")
    customer = await _customer_row(ctx.conn, customer_id, for_update=True)
    await _assert_not_merged(customer)
    if customer["lifecycle_status"] != "archived":
        raise AppError(
            409,
            "CUSTOMER_NOT_ARCHIVED",
            "Archive the customer first",
            "Only an archived customer can be deleted permanently.",
        )
    has_history = await (
        await ctx.conn.execute(
            """
            SELECT
                EXISTS (SELECT 1 FROM customer_ledger_entries WHERE customer_id = %s) AS ledger,
                EXISTS (SELECT 1 FROM orders WHERE customer_id = %s) AS orders,
                EXISTS (SELECT 1 FROM recurring_plans WHERE customer_id = %s) AS plans,
                EXISTS (SELECT 1 FROM customers WHERE merged_into_customer_id = %s) AS merged_in
            """,
            (customer_id, customer_id, customer_id, customer_id),
        )
    ).fetchone()
    if (
        int(customer["balance_paise"]) != 0
        or has_history["ledger"]
        or has_history["orders"]
        or has_history["plans"]
        or has_history["merged_in"]
    ):
        raise AppError(
            409,
            "CUSTOMER_DELETE_BLOCKED",
            "Customer has history",
            "This customer has orders or khata history, so it cannot be deleted "
            "permanently. Keep it archived to preserve the record.",
        )
    await ctx.conn.execute("DELETE FROM customers WHERE id = %s", (customer_id,))
    return {"message": "Customer deleted permanently."}


async def block_customer(
    ctx: WorkspaceContext, customer_id: uuid.UUID, payload: dict[str, Any]
) -> dict[str, Any]:
    ctx.require("customers.merge_and_block")
    customer = await _customer_row(ctx.conn, customer_id)
    if customer["phone"] is None and payload.get("blocked", True):
        raise AppError(
            422,
            "BLOCK_REQUIRES_PHONE",
            "Phone required to block",
            "Storefront blocks work by phone number.",
        )
    blocked = bool(payload.get("blocked", True))
    await ctx.conn.execute(
        "UPDATE customers SET is_blocked = %s, blocked_reason = %s, blocked_at = %s WHERE id = %s",
        (
            blocked,
            payload.get("reason") if blocked else None,
            datetime.now(UTC) if blocked else None,
            customer_id,
        ),
    )
    return await _customer_row(ctx.conn, customer_id)


# ---------------------------------------------------------------------------
# Ledger posting (shared with the orders domain).
# ---------------------------------------------------------------------------
async def post_ledger_entry_tx(
    conn: AsyncConnection,
    *,
    merchant_id: uuid.UUID,
    customer_id: uuid.UUID,
    entry_type: str,
    signed_amount_paise: int,
    actor_user_id: uuid.UUID | None,
    payment_mode: str | None = None,
    payment_reference: str | None = None,
    reference_order_id: uuid.UUID | None = None,
    occurred_at: datetime | None = None,
    note: str | None = None,
    promote_customer: bool = True,
) -> dict[str, Any]:
    if signed_amount_paise == 0:
        raise AppError(422, "LEDGER_AMOUNT_ZERO", "Amount required", "Enter a non-zero amount.")
    customer = await _customer_row(conn, customer_id, for_update=True)
    await _assert_not_merged(customer)
    if customer["is_blocked"] and entry_type in ("order_charge",):
        raise AppError(
            409, "CUSTOMER_BLOCKED", "Customer blocked", "Unblock the customer first."
        )
    occurred = occurred_at or datetime.now(UTC)
    new_balance = int(customer["balance_paise"]) + int(signed_amount_paise)
    row = await (
        await conn.execute(
            """
            INSERT INTO customer_ledger_entries
                (merchant_id, customer_id, entry_type, signed_amount_paise,
                 balance_after_paise, payment_mode, payment_reference,
                 reference_order_id, occurred_at, note, created_by)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            RETURNING id
            """,
            (
                merchant_id,
                customer_id,
                entry_type,
                signed_amount_paise,
                new_balance,
                payment_mode,
                payment_reference,
                reference_order_id,
                occurred,
                note,
                actor_user_id,
            ),
        )
    ).fetchone()
    await conn.execute(
        """
        UPDATE customers
           SET balance_paise = %s,
               last_activity_at = GREATEST(last_activity_at, %s),
               lifecycle_status = CASE
                   WHEN lifecycle_status = 'lead' AND %s THEN 'active'
                   ELSE lifecycle_status END
         WHERE id = %s
        """,
        (new_balance, occurred, promote_customer, customer_id),
    )
    return await (
        await conn.execute(
            "SELECT * FROM customer_ledger_entries WHERE id = %s", (row["id"],)
        )
    ).fetchone()


async def _monthly_manual_debits(ctx: WorkspaceContext) -> int:
    row = await (
        await ctx.conn.execute(
            """
            SELECT count(*) AS c
            FROM customer_ledger_entries
            WHERE entry_type = 'manual_debit'
              AND voided_by_entry_id IS NULL
              AND occurred_at >= date_trunc('month', now() AT TIME ZONE %s) AT TIME ZONE %s
            """,
            (ctx.merchant["timezone"], ctx.merchant["timezone"]),
        )
    ).fetchone()
    return int(row["c"] if row else 0)


async def post_ledger_entry(
    ctx: WorkspaceContext, customer_id: uuid.UUID, payload: dict[str, Any]
) -> dict[str, Any]:
    kind = payload["kind"]
    entry_type = entry_type_for_kind(kind)
    ctx.require(_KIND_PERMISSION[kind])
    signed = signed_amount_for_kind(kind, payload["amount_paise"], payload.get("direction"))
    if entry_type in ("payment_received", "refund_given") and not payload.get("payment_mode"):
        raise AppError(
            422,
            "LEDGER_PAYMENT_MODE_REQUIRED",
            "Payment mode required",
            "Choose UPI, cash, bank transfer, card or other.",
        )
    if entry_type == "manual_debit" and ctx.entitlements.is_micro_free:
        check_quarterly_cap(
            ctx.entitlements, "max_khata_debits_mo", await _monthly_manual_debits(ctx)
        )
    return await post_ledger_entry_tx(
        ctx.conn,
        merchant_id=ctx.merchant_id,
        customer_id=customer_id,
        entry_type=entry_type,
        signed_amount_paise=signed,
        actor_user_id=ctx.user.user_id,
        payment_mode=payload.get("payment_mode"),
        payment_reference=payload.get("payment_reference"),
        reference_order_id=payload.get("reference_order_id"),
        occurred_at=payload.get("occurred_at"),
        note=payload.get("note"),
    )


async def void_ledger_entry(
    ctx: WorkspaceContext,
    customer_id: uuid.UUID,
    entry_id: uuid.UUID,
    payload: dict[str, Any],
    *,
    from_order_workflow: bool = False,
) -> dict[str, Any]:
    # `from_order_workflow` is an internal, server-side capability only. It is
    # never accepted from an HTTP payload: a client could otherwise void an
    # order-linked charge and desync `orders.billed_to_khata_paise`.
    ctx.require("khata.entry.void")
    customer = await _customer_row(ctx.conn, customer_id, for_update=True)
    await _assert_not_merged(customer)
    entry = await (
        await ctx.conn.execute(
            "SELECT * FROM customer_ledger_entries WHERE id = %s AND customer_id = %s",
            (entry_id, customer_id),
        )
    ).fetchone()
    if entry is None:
        raise AppError(
            404, "LEDGER_ENTRY_NOT_FOUND", "Entry not found", "It may already be cancelled."
        )
    if entry["voided_by_entry_id"] is not None:
        raise AppError(
            409, "LEDGER_ENTRY_ALREADY_VOIDED", "Already cancelled", "This entry was cancelled."
        )
    if entry["entry_type"] in ("void_reversal", "merge_transfer"):
        raise AppError(
            409,
            "LEDGER_ENTRY_NOT_VOIDABLE",
            "Entry cannot be cancelled",
            "System correction and merge entries cannot be cancelled manually.",
        )
    if entry["reference_order_id"] is not None and not from_order_workflow:
        raise AppError(
            409,
            "ORDER_LINKED_ENTRY",
            "Entry is linked to an order",
            "Adjust order-linked entries through the order workflow.",
        )
    return await revert_ledger_entry_tx(
        ctx.conn,
        merchant_id=ctx.merchant_id,
        customer_id=customer_id,
        entry=entry,
        actor_user_id=ctx.user.user_id,
        note=payload.get("note"),
    )


async def revert_ledger_entry_tx(
    conn: AsyncConnection,
    *,
    merchant_id: uuid.UUID,
    customer_id: uuid.UUID,
    entry: dict[str, Any],
    actor_user_id: uuid.UUID | None,
    note: str | None,
) -> dict[str, Any]:
    """Atomic mirror reversal; assumes the caller locked the customer row."""
    customer = await _customer_row(conn, customer_id, for_update=True)
    reversal_amount = -int(entry["signed_amount_paise"])
    new_balance = int(customer["balance_paise"]) + reversal_amount
    reversal = await (
        await conn.execute(
            """
            INSERT INTO customer_ledger_entries
                (merchant_id, customer_id, entry_type, signed_amount_paise,
                 balance_after_paise, reversal_of_entry_id, occurred_at, note, created_by)
            VALUES (%s, %s, 'void_reversal', %s, %s, %s, now(), %s, %s)
            RETURNING id
            """,
            (
                merchant_id,
                customer_id,
                reversal_amount,
                new_balance,
                entry["id"],
                note,
                actor_user_id,
            ),
        )
    ).fetchone()
    await conn.execute(
        "UPDATE customer_ledger_entries SET voided_by_entry_id = %s WHERE id = %s",
        (reversal["id"], entry["id"]),
    )
    await conn.execute(
        "UPDATE customers SET balance_paise = %s, last_activity_at = now() WHERE id = %s",
        (new_balance, customer_id),
    )
    return {
        "voided_entry_id": entry["id"],
        "reversal_entry_id": reversal["id"],
        "balance_after_paise": new_balance,
    }


async def ledger_statement(
    ctx: WorkspaceContext,
    customer_id: uuid.UUID,
    *,
    limit: int,
    offset: int,
) -> dict[str, Any]:
    ctx.require("customers.read")
    customer = await _customer_row(ctx.conn, customer_id)
    clauses = ["customer_id = %s"]
    params: list[Any] = [customer_id]
    history_days = ctx.entitlements.limits.get("history_window_days")
    if history_days is not None:
        clauses.append("occurred_at >= now() - make_interval(days => %s)")
        params.append(int(history_days))
    where = " AND ".join(clauses)
    rows = await (
        await ctx.conn.execute(
            "SELECT * FROM customer_ledger_entries "
            f"WHERE {where} ORDER BY created_at DESC, id DESC LIMIT %s OFFSET %s",
            [*params, limit, offset],
        )
    ).fetchall()
    total = await (
        await ctx.conn.execute(
            f"SELECT count(*) AS c FROM customer_ledger_entries WHERE {where}", params
        )
    ).fetchone()
    return {
        "customer": customer,
        "entries": [dict(row) for row in rows],
        "total": int(total["c"] if total else 0),
        "limit": limit,
        "offset": offset,
    }


# ---------------------------------------------------------------------------
# Merge.
# ---------------------------------------------------------------------------
async def merge_customers(ctx: WorkspaceContext, payload: dict[str, Any]) -> dict[str, Any]:
    ctx.require("customers.merge_and_block")
    source_id = payload["source_customer_id"]
    target_id = payload["target_customer_id"]
    if source_id == target_id:
        raise AppError(
            422, "MERGE_SAME_CUSTOMER", "Cannot merge a customer with itself", "Pick two records."
        )
    ids = sorted([source_id, target_id])
    rows = await (
        await ctx.conn.execute(
            CUSTOMER_SELECT + " WHERE id = ANY(%s) ORDER BY id ASC FOR UPDATE",
            (ids,),
        )
    ).fetchall()
    if len(rows) != 2:
        raise AppError(404, "CUSTOMER_NOT_FOUND", "Customer not found", "One record is missing.")
    by_id = {row["id"]: dict(row) for row in rows}
    source = by_id[source_id]
    target = by_id[target_id]
    if source["merged_into_customer_id"] is not None or target["merged_into_customer_id"] is not None:
        raise AppError(
            409,
            "CUSTOMER_ALREADY_MERGED",
            "Customer already merged",
            "Choose an active customer record.",
        )
    if source["is_blocked"] and not payload.get("override_blocked"):
        raise AppError(
            409,
            "MERGE_SOURCE_BLOCKED",
            "Source is blocked",
            "Confirm the block override to merge a blocked customer.",
        )

    merged: dict[str, Any] = {}
    for column in ("phone", "email", "address", "company_name", "legal_name", "gstin", "state_code"):
        if target.get(column) is None and source.get(column) is not None:
            merged[column] = source[column]
    tags = list(dict.fromkeys([*(target.get("tags") or []), *(source.get("tags") or [])]))[:8]
    merged["tags"] = tags
    notes = "\n".join(
        part for part in (target.get("notes"), source.get("notes")) if part and part.strip()
    )[:4000]
    if notes:
        merged["notes"] = notes
    if target["lifecycle_status"] == "lead":
        merged["lifecycle_status"] = "active"

    if merged:
        from psycopg import sql

        columns = list(merged)
        params = [*merged.values()]
        params.append(target_id)
        await ctx.conn.execute(
            sql.SQL("UPDATE customers SET {} WHERE id = {}").format(
                sql.SQL(", ").join(
                    sql.SQL("{} = {}").format(sql.Identifier(column), sql.Placeholder())
                    for column in columns
                ),
                sql.Placeholder(),
            ),
            params,
        )

    source_balance = int(source["balance_paise"])
    merged_entries = 0
    if source_balance != 0:
        source_transfer = await (
            await ctx.conn.execute(
                """
                INSERT INTO customer_ledger_entries
                    (merchant_id, customer_id, entry_type, signed_amount_paise,
                     balance_after_paise, occurred_at, note, created_by)
                VALUES (%s, %s, 'merge_transfer', %s, 0, now(), %s, %s)
                RETURNING id
                """,
                (
                    ctx.merchant_id,
                    source_id,
                    -source_balance,
                    f"Merged into {target['name']}",
                    ctx.user.user_id,
                ),
            )
        ).fetchone()
        target_balance = int(target["balance_paise"]) + source_balance
        target_transfer = await (
            await ctx.conn.execute(
                """
                INSERT INTO customer_ledger_entries
                    (merchant_id, customer_id, entry_type, signed_amount_paise,
                     balance_after_paise, occurred_at, note, created_by)
                VALUES (%s, %s, 'merge_transfer', %s, %s, now(), %s, %s)
                RETURNING id
                """,
                (
                    ctx.merchant_id,
                    target_id,
                    source_balance,
                    target_balance,
                    f"Transferred from {source['name']}",
                    ctx.user.user_id,
                ),
            )
        ).fetchone()
        await ctx.conn.execute(
            "UPDATE customer_ledger_entries SET merge_counterpart_entry_id = %s WHERE id = %s",
            (target_transfer["id"], source_transfer["id"]),
        )
        await ctx.conn.execute(
            "UPDATE customer_ledger_entries SET merge_counterpart_entry_id = %s WHERE id = %s",
            (source_transfer["id"], target_transfer["id"]),
        )
        await ctx.conn.execute(
            "UPDATE customers SET balance_paise = 0 WHERE id = %s", (source_id,)
        )
        await ctx.conn.execute(
            "UPDATE customers SET balance_paise = %s WHERE id = %s", (target_balance, target_id)
        )
        merged_entries = 2

    await ctx.conn.execute(
        "UPDATE orders SET customer_id = %s WHERE customer_id = %s", (target_id, source_id)
    )
    await ctx.conn.execute(
        "UPDATE recurring_plans SET customer_id = %s WHERE customer_id = %s",
        (target_id, source_id),
    )
    await ctx.conn.execute(
        "UPDATE tasks SET customer_id = %s WHERE customer_id = %s", (target_id, source_id)
    )
    await ctx.conn.execute(
        """
        UPDATE customers
           SET merged_into_customer_id = %s, merged_at = now(),
               lifecycle_status = 'archived', is_blocked = false,
               blocked_reason = NULL, blocked_at = NULL, updated_at = now()
         WHERE id = %s
        """,
        (target_id, source_id),
    )
    return {
        "target_customer_id": target_id,
        "merged_entries": merged_entries,
        "source_balance_paise": source_balance,
        "message": f"{source['name']} merged into {target['name']}.",
    }


# ---------------------------------------------------------------------------
# Summary, history, reminders.
# ---------------------------------------------------------------------------
async def khata_summary(ctx: WorkspaceContext) -> dict[str, Any]:
    row = await (
        await ctx.conn.execute(
            """
            SELECT
                COALESCE(SUM(balance_paise) FILTER (WHERE balance_paise > 0), 0) AS receivable,
                COALESCE(SUM(ABS(balance_paise)) FILTER (WHERE balance_paise < 0), 0) AS advances,
                COUNT(*) FILTER (WHERE balance_paise > 0) AS with_dues,
                COUNT(*) FILTER (WHERE balance_paise < 0) AS with_advances,
                COUNT(*) AS total
            FROM customers
            WHERE merged_into_customer_id IS NULL
            """
        )
    ).fetchone()
    return {
        "total_receivable_paise": int(row["receivable"]),
        "total_advances_held_paise": int(row["advances"]),
        "customers_with_dues_count": int(row["with_dues"]),
        "customers_with_advances_count": int(row["with_advances"]),
        "customers_count": int(row["total"]),
    }


async def customer_orders(
    ctx: WorkspaceContext, customer_id: uuid.UUID, *, limit: int, offset: int
) -> dict[str, Any]:
    await _customer_row(ctx.conn, customer_id)
    rows = await (
        await ctx.conn.execute(
            """
            SELECT id, order_number, order_status, payment_status, grand_total_paise,
                   paid_paise, balance_due_paise, created_at
            FROM orders
            WHERE customer_id = %s
            ORDER BY created_at DESC, id DESC
            LIMIT %s OFFSET %s
            """,
            (customer_id, limit, offset),
        )
    ).fetchall()
    total = await (
        await ctx.conn.execute(
            "SELECT count(*) AS c FROM orders WHERE customer_id = %s", (customer_id,)
        )
    ).fetchone()
    stats = await (
        await ctx.conn.execute(
            """
            SELECT count(*) AS order_count,
                   COALESCE(SUM(grand_total_paise), 0) AS total_value_paise,
                   COALESCE(SUM(paid_paise), 0) AS paid_paise,
                   MAX(created_at) AS last_order_at
            FROM orders
            WHERE customer_id = %s AND order_status <> 'cancelled'
            """,
            (customer_id,),
        )
    ).fetchone()
    return {
        "items": [dict(row) for row in rows],
        "total": int(total["c"] if total else 0),
        "stats": {
            "order_count": int(stats["order_count"]) if stats else 0,
            "total_value_paise": int(stats["total_value_paise"]) if stats else 0,
            "paid_paise": int(stats["paid_paise"]) if stats else 0,
            "last_order_at": stats["last_order_at"] if stats else None,
        },
    }


async def build_reminder(ctx: WorkspaceContext, customer_id: uuid.UUID) -> dict[str, Any]:
    ctx.require("customers.read")
    customer = await _customer_row(ctx.conn, customer_id)
    if customer["balance_paise"] <= 0:
        raise AppError(
            409,
            "NO_DUES_TO_REMIND",
            "No pending dues",
            "Reminders are only for customers who owe money.",
        )
    if not customer["phone"]:
        raise AppError(
            409, "CUSTOMER_PHONE_MISSING", "Phone missing", "Add a phone number to send a reminder."
        )
    payee = await (
        await ctx.conn.execute(
            "SELECT * FROM app.get_public_upi_payee(%s)", (ctx.merchant_id,)
        )
    ).fetchone()
    upi_link = None
    active_upi = None
    if payee and not payee.get("upi_qr_paused"):
        active_upi = decrypt_upi_from_row(payee, ctx.merchant_id, get_app_settings())
    if payee and active_upi:
        upi_link = build_upi_link(
            active_upi,
            payee.get("upi_payee_name") or ctx.merchant["display_name"],
            int(customer["balance_paise"]),
            note=f"{ctx.merchant['display_name']} dues",
        )
    amount = format_inr(int(customer["balance_paise"]))
    text = render_template(
        ctx.merchant.get("settings"),
        "khata_reminder",
        customer_name=customer["name"],
        shop_name=ctx.merchant["display_name"],
        due_amount=amount,
        upi_or_store_note=f"Pay via UPI: {upi_link}" if upi_link else "",
    )
    return {
        "customer_id": customer_id,
        "whatsapp_url": build_whatsapp_url(customer["phone"], text),
        "upi_link": upi_link,
        "message": text,
    }
