from __future__ import annotations

import uuid
from datetime import UTC, date, datetime, time, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from psycopg import AsyncConnection
from psycopg import errors as pg_errors

from app.deps import WorkspaceContext
from app.errors import AppError
from app.message_templates import render_push_template
from app.worker.jobs.push import notify_merchant_members


# ---------------------------------------------------------------------------
# Shared helpers.
# ---------------------------------------------------------------------------
def _require_any(ctx: WorkspaceContext, *permissions: str) -> None:
    if not any(permission in ctx.permissions for permission in permissions):
        raise AppError(
            403,
            "PERMISSION_DENIED",
            "Permission denied",
            f"Your role does not include any of: {', '.join(permissions)}.",
        )


def _merchant_today(ctx: WorkspaceContext) -> date:
    return datetime.now(ZoneInfo(ctx.merchant["timezone"])).date()


def _month_bounds(ctx: WorkspaceContext) -> tuple[datetime, datetime]:
    tz = ZoneInfo(ctx.merchant["timezone"])
    now_local = datetime.now(tz)
    start_local = datetime.combine(now_local.date().replace(day=1), time.min, tzinfo=tz)
    if start_local.month == 12:
        end_local = datetime.combine(
            start_local.date().replace(year=start_local.year + 1, month=1),
            time.min,
            tzinfo=tz,
        )
    else:
        end_local = datetime.combine(
            start_local.date().replace(month=start_local.month + 1),
            time.min,
            tzinfo=tz,
        )
    return start_local.astimezone(UTC), end_local.astimezone(UTC)


def _month_range(ctx: WorkspaceContext, month: str) -> tuple[datetime, datetime]:
    """Bounds for a `YYYY-MM` month, interpreted in the shop's timezone."""
    tz = ZoneInfo(ctx.merchant["timezone"])
    year, month_number = (int(part) for part in month.split("-"))
    start_local = datetime(year, month_number, 1, tzinfo=tz)
    if month_number == 12:
        end_local = datetime(year + 1, 1, 1, tzinfo=tz)
    else:
        end_local = datetime(year, month_number + 1, 1, tzinfo=tz)
    return start_local.astimezone(UTC), end_local.astimezone(UTC)


def _range(
    ctx: WorkspaceContext,
    date_from: datetime | None,
    date_to: datetime | None,
    month: str | None = None,
) -> tuple[datetime, datetime]:
    if month:
        return _month_range(ctx, month)
    default_start, default_end = _month_bounds(ctx)
    return date_from or default_start, date_to or default_end


async def _scalar(conn: AsyncConnection, query: str, params: Any) -> int:
    row = await (await conn.execute(query, params)).fetchone()
    if row is None:
        return 0
    return int(next(iter(dict(row).values())) or 0)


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


def _permission_for_kind(kind: str, *, write: bool = False) -> str:
    if kind == "non_operating":
        return "money.non_operating.manage"
    return "money.ledger.manage_operating" if write else "money.ledger.read_operating"


async def _category_kind(
    ctx: WorkspaceContext, category_id: uuid.UUID | None
) -> str:
    if category_id is None:
        return "operating"
    row = await (
        await ctx.conn.execute(
            "SELECT entry_type, accounting_kind FROM money_categories WHERE id = %s",
            (category_id,),
        )
    ).fetchone()
    if row is None:
        raise AppError(
            404, "MONEY_CATEGORY_NOT_FOUND", "Category not found", "Pick another category."
        )
    return row["accounting_kind"]


# ---------------------------------------------------------------------------
# Money categories.
# ---------------------------------------------------------------------------
async def seed_categories(ctx: WorkspaceContext) -> list[dict[str, Any]]:
    _require_any(ctx, "money.ledger.manage_operating", "money.non_operating.manage")
    await ctx.conn.execute("SELECT app.seed_default_money_categories(%s)", (ctx.merchant_id,))
    return await list_categories(ctx)


async def list_categories(ctx: WorkspaceContext) -> list[dict[str, Any]]:
    _require_any(
        ctx,
        "money.ledger.read_operating",
        "money.non_operating.manage",
        "money.expense.create_operating",
    )
    clauses = ["merchant_id = %s"]
    params: list[Any] = [ctx.merchant_id]
    if "money.non_operating.manage" not in ctx.permissions:
        clauses.append("accounting_kind <> 'non_operating'")
    rows = await (
        await ctx.conn.execute(
            "SELECT * FROM money_categories WHERE "
            + " AND ".join(clauses)
            + " ORDER BY entry_type ASC, sort_order ASC, name ASC",
            params,
        )
    ).fetchall()
    return [dict(row) for row in rows]


async def create_category(ctx: WorkspaceContext, payload: dict[str, Any]) -> dict[str, Any]:
    ctx.require(_permission_for_kind(payload.get("accounting_kind", "operating"), write=True))
    try:
        row = await (
            await ctx.conn.execute(
                """
                INSERT INTO money_categories
                    (merchant_id, entry_type, name, accounting_kind, sort_order, is_active)
                VALUES (%s, %s, %s, %s, %s, %s)
                RETURNING *
                """,
                (
                    ctx.merchant_id,
                    payload["entry_type"],
                    payload["name"].strip(),
                    payload.get("accounting_kind", "operating"),
                    payload.get("sort_order", 0),
                    payload.get("is_active", True),
                ),
            )
        ).fetchone()
    except pg_errors.UniqueViolation as exc:
        raise AppError(
            409,
            "MONEY_CATEGORY_EXISTS",
            "Category already exists",
            "A category with this name already exists for this type.",
        ) from exc
    except pg_errors.CheckViolation as exc:
        raise AppError(
            422,
            "MONEY_CATEGORY_INVALID",
            "Invalid category",
            exc.diag.message_primary or "Check the category fields.",
        ) from exc
    return dict(row)


async def update_category(
    ctx: WorkspaceContext, category_id: uuid.UUID, payload: dict[str, Any]
) -> dict[str, Any]:
    existing = await (
        await ctx.conn.execute(
            "SELECT * FROM money_categories WHERE id = %s", (category_id,)
        )
    ).fetchone()
    if existing is None:
        raise AppError(
            404, "MONEY_CATEGORY_NOT_FOUND", "Category not found", "It may have been removed."
        )
    target_kind = payload.get("accounting_kind") or existing["accounting_kind"]
    ctx.require(_permission_for_kind(existing["accounting_kind"], write=True))
    ctx.require(_permission_for_kind(target_kind, write=True))
    values = {key: value for key, value in payload.items() if value is not None}
    if "name" in values:
        values["name"] = values["name"].strip()
    if values:
        from psycopg import sql

        columns = list(values)
        params = list(values.values()) + [category_id]
        try:
            await ctx.conn.execute(
                sql.SQL("UPDATE money_categories SET {} WHERE id = {}").format(
                    sql.SQL(", ").join(
                        sql.SQL("{} = {}").format(sql.Identifier(column), sql.Placeholder())
                        for column in columns
                    ),
                    sql.Placeholder(),
                ),
                params,
            )
        except pg_errors.UniqueViolation as exc:
            raise AppError(
                409,
                "MONEY_CATEGORY_EXISTS",
                "Category already exists",
                "A category with this name already exists for this type.",
            ) from exc
    row = await (
        await ctx.conn.execute(
            "SELECT * FROM money_categories WHERE id = %s", (category_id,)
        )
    ).fetchone()
    return dict(row) if row else {}


async def delete_category(ctx: WorkspaceContext, category_id: uuid.UUID) -> None:
    """Delete an unused bucket. Used ones must be hidden so old reports keep their labels."""
    row = await (
        await ctx.conn.execute(
            "SELECT accounting_kind FROM money_categories WHERE id = %s", (category_id,)
        )
    ).fetchone()
    if row is None:
        raise AppError(
            404, "MONEY_CATEGORY_NOT_FOUND", "Category not found", "It may have been removed."
        )
    ctx.require(_permission_for_kind(row["accounting_kind"], write=True))
    used = await (
        await ctx.conn.execute(
            "SELECT count(*) AS c FROM money_entries WHERE category_id = %s",
            (category_id,),
        )
    ).fetchone()
    if used and int(used["c"]):
        raise AppError(
            409,
            "MONEY_CATEGORY_IN_USE",
            "Category is in use",
            "Expenses already use it. Hide it instead so old reports keep their labels.",
        )
    await ctx.conn.execute("DELETE FROM money_categories WHERE id = %s", (category_id,))


# ---------------------------------------------------------------------------
# Money entries.
# ---------------------------------------------------------------------------
_ENTRY_SELECT = (
    "SELECT me.*, mc.name AS category_name,"
    " COALESCE(mc.accounting_kind, 'operating') AS accounting_kind,"
    " o.order_number AS order_number, o.order_status AS order_status,"
    " c.name AS customer_name"
)
_ENTRY_FROM = (
    " FROM money_entries me"
    " LEFT JOIN money_categories mc ON mc.id = me.category_id"
    " LEFT JOIN orders o ON o.id = me.order_id"
    " LEFT JOIN customers c ON c.id = me.customer_id"
)


async def _resolve_entry_links(
    ctx: WorkspaceContext, payload: dict[str, Any]
) -> tuple[uuid.UUID | None, uuid.UUID | None]:
    """Validate optional entry links and default customer from the order."""
    order_id = payload.get("order_id")
    customer_id = payload.get("customer_id")
    if order_id is not None:
        order = await (
            await ctx.conn.execute(
                "SELECT customer_id FROM orders WHERE id = %s AND merchant_id = %s",
                (order_id, ctx.merchant_id),
            )
        ).fetchone()
        if order is None:
            raise AppError(404, "ORDER_NOT_FOUND", "Order not found", "Pick another order.")
        if customer_id is None:
            customer_id = order["customer_id"]
        elif order["customer_id"] is not None and order["customer_id"] != customer_id:
            raise AppError(
                422,
                "MONEY_ENTRY_CUSTOMER_MISMATCH",
                "Customer does not match order",
                "Pick the order's customer, or clear one of the links.",
            )
    if customer_id is not None:
        customer = await (
            await ctx.conn.execute(
                "SELECT id FROM customers WHERE id = %s AND merchant_id = %s",
                (customer_id, ctx.merchant_id),
            )
        ).fetchone()
        if customer is None:
            raise AppError(
                404, "CUSTOMER_NOT_FOUND", "Customer not found", "Pick another customer."
            )
    return order_id, customer_id


async def list_entries(
    ctx: WorkspaceContext,
    *,
    date_from: datetime | None,
    date_to: datetime | None,
    entry_type: str | None,
    accounting_kind: str | None,
    category_id: uuid.UUID | None,
    order_id: uuid.UUID | None,
    customer_id: uuid.UUID | None,
    status: str,
    q: str | None,
    limit: int,
    offset: int,
) -> dict[str, Any]:
    _require_any(ctx, "money.ledger.read_operating", "money.non_operating.manage")
    start, end = _range(ctx, date_from, date_to)
    clauses = ["me.merchant_id = %s", "me.occurred_at >= %s", "me.occurred_at < %s"]
    params: list[Any] = [ctx.merchant_id, start, end]
    if entry_type:
        clauses.append("me.entry_type = %s")
        params.append(entry_type)
    if status:
        clauses.append("me.status = %s")
        params.append(status)
    if category_id:
        clauses.append("me.category_id = %s")
        params.append(category_id)
    if order_id:
        clauses.append("me.order_id = %s")
        params.append(order_id)
    if customer_id:
        clauses.append("me.customer_id = %s")
        params.append(customer_id)
    if accounting_kind:
        clauses.append("COALESCE(mc.accounting_kind, 'operating') = %s")
        params.append(accounting_kind)
    if q:
        clauses.append(
            "(me.party_name ILIKE %s OR me.note ILIKE %s OR me.bill_ref ILIKE %s"
            " OR o.order_number ILIKE %s OR c.name ILIKE %s)"
        )
        like = f"%{q.strip()}%"
        params.extend([like, like, like, like, like])
    if "money.non_operating.manage" not in ctx.permissions:
        clauses.append("COALESCE(mc.accounting_kind, 'operating') <> 'non_operating'")
    where = " AND ".join(clauses)
    base = _ENTRY_FROM + f" WHERE {where}"
    rows = await (
        await ctx.conn.execute(
            _ENTRY_SELECT
            + base
            + " ORDER BY me.occurred_at DESC, me.id DESC LIMIT %s OFFSET %s",
            [*params, limit, offset],
        )
    ).fetchall()
    total = await (
        await ctx.conn.execute("SELECT count(*) AS c " + base, params)
    ).fetchone()
    return {
        "items": [dict(row) for row in rows],
        "total": int(total["c"] if total else 0),
        "limit": limit,
        "offset": offset,
    }


async def create_entry(ctx: WorkspaceContext, payload: dict[str, Any]) -> dict[str, Any]:
    kind = await _category_kind(ctx, payload.get("category_id"))
    if payload["entry_type"] == "expense":
        if kind == "non_operating":
            ctx.require("money.non_operating.manage")
        else:
            ctx.require("money.expense.create_operating")
    elif kind == "non_operating":
        ctx.require("money.non_operating.manage")
    else:
        ctx.require("money.ledger.manage_operating")

    order_id, customer_id = await _resolve_entry_links(ctx, payload)

    try:
        row = await (
            await ctx.conn.execute(
                """
                INSERT INTO money_entries
                    (merchant_id, entry_type, category_id, amount_paise, payment_mode,
                     party_name, bill_ref, party_gstin, gst_amount_paise, occurred_at,
                     note, created_by, order_id, customer_id)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                RETURNING id
                """,
                (
                    ctx.merchant_id,
                    payload["entry_type"],
                    payload.get("category_id"),
                    int(payload["amount_paise"]),
                    payload["payment_mode"],
                    payload.get("party_name"),
                    payload.get("bill_ref"),
                    payload.get("party_gstin"),
                    payload.get("gst_amount_paise"),
                    payload.get("occurred_at") or datetime.now(UTC),
                    payload.get("note"),
                    ctx.user.user_id,
                    order_id,
                    customer_id,
                ),
            )
        ).fetchone()
    except pg_errors.ForeignKeyViolation as exc:
        raise AppError(
            404, "MONEY_CATEGORY_NOT_FOUND", "Category not found", "Pick another category."
        ) from exc
    except pg_errors.RaiseException as exc:
        message = str(exc).splitlines()[0] if str(exc) else "MONEY_ENTRY_INVALID"
        raise AppError(422, message, "Invalid entry", "Check the category and type.") from exc
    inserted = await (
        await ctx.conn.execute(
            _ENTRY_SELECT + _ENTRY_FROM + " WHERE me.id = %s",
            (row["id"],),
        )
    ).fetchone()
    return dict(inserted) if inserted else {}


async def void_entry(
    ctx: WorkspaceContext, entry_id: uuid.UUID, payload: dict[str, Any]
) -> dict[str, Any]:
    row = await (
        await ctx.conn.execute(
            """
            SELECT me.*, COALESCE(mc.accounting_kind, 'operating') AS accounting_kind
            FROM money_entries me LEFT JOIN money_categories mc ON mc.id = me.category_id
            WHERE me.id = %s FOR UPDATE OF me
            """,
            (entry_id,),
        )
    ).fetchone()
    if row is None:
        raise AppError(404, "MONEY_ENTRY_NOT_FOUND", "Entry not found", "It may have been removed.")
    ctx.require(_permission_for_kind(row["accounting_kind"], write=True))
    if row["status"] == "voided":
        raise AppError(
            409, "MONEY_ENTRY_ALREADY_VOID", "Already cancelled", "This entry is cancelled."
        )
    await ctx.conn.execute(
        """
        UPDATE money_entries
           SET status = 'voided', voided_at = now(), voided_by = %s, void_reason = %s
         WHERE id = %s
        """,
        (ctx.user.user_id, payload["reason"], entry_id),
    )
    updated = await (
        await ctx.conn.execute(
            "SELECT * FROM money_entries WHERE id = %s", (entry_id,)
        )
    ).fetchone()
    return dict(updated) if updated else {}


# ---------------------------------------------------------------------------
# Reports.
# ---------------------------------------------------------------------------
async def cashflow_summary(
    ctx: WorkspaceContext,
    *,
    date_from: datetime | None,
    date_to: datetime | None,
    month: str | None = None,
) -> dict[str, Any]:
    ctx.require("money.cashflow.read")
    start, end = _range(ctx, date_from, date_to, month)
    show_non_operating = "money.non_operating.manage" in ctx.permissions
    params = (ctx.merchant_id, start, end)

    khata_net = await _scalar(
        ctx.conn,
        """
        SELECT COALESCE(SUM(-signed_amount_paise), 0)
        FROM customer_ledger_entries
        WHERE merchant_id = %s AND occurred_at >= %s AND occurred_at < %s
          AND voided_by_entry_id IS NULL
          AND entry_type IN ('payment_received', 'refund_given')
        """,
        params,
    )
    walkin_net = await _scalar(
        ctx.conn,
        """
        SELECT COALESCE(SUM(CASE WHEN direction = 'inflow' THEN amount_paise
                                 ELSE -amount_paise END), 0)
        FROM order_payments
        WHERE merchant_id = %s AND occurred_at >= %s AND occurred_at < %s
          AND status = 'verified' AND ledger_entry_id IS NULL
        """,
        params,
    )
    other_income = await _scalar(
        ctx.conn,
        """
        SELECT COALESCE(SUM(amount_paise), 0)
        FROM money_entries
        WHERE merchant_id = %s AND occurred_at >= %s AND occurred_at < %s
          AND status = 'active' AND entry_type = 'other_income'
        """,
        params,
    )
    total_out = await _scalar(
        ctx.conn,
        """
        SELECT COALESCE(SUM(amount_paise), 0)
        FROM money_entries
        WHERE merchant_id = %s AND occurred_at >= %s AND occurred_at < %s
          AND status = 'active' AND entry_type = 'expense'
        """,
        params,
    )

    inflow_rows = await (
        await ctx.conn.execute(
            """
            WITH inflows AS (
                SELECT payment_mode, SUM(-signed_amount_paise) AS amount
                FROM customer_ledger_entries
                WHERE merchant_id = %s AND occurred_at >= %s AND occurred_at < %s
                  AND voided_by_entry_id IS NULL
                  AND entry_type IN ('payment_received', 'refund_given')
                GROUP BY payment_mode
                UNION ALL
                SELECT payment_mode,
                       SUM(CASE WHEN direction = 'inflow' THEN amount_paise
                                ELSE -amount_paise END) AS amount
                FROM order_payments
                WHERE merchant_id = %s AND occurred_at >= %s AND occurred_at < %s
                  AND status = 'verified' AND ledger_entry_id IS NULL
                GROUP BY payment_mode
                UNION ALL
                SELECT payment_mode, SUM(amount_paise) AS amount
                FROM money_entries
                WHERE merchant_id = %s AND occurred_at >= %s AND occurred_at < %s
                  AND status = 'active' AND entry_type = 'other_income'
                GROUP BY payment_mode
            )
            SELECT payment_mode, SUM(amount) AS amount
            FROM inflows GROUP BY payment_mode ORDER BY payment_mode
            """,
            (*params, *params, *params),
        )
    ).fetchall()
    outflow_rows = await (
        await ctx.conn.execute(
            """
            SELECT payment_mode, SUM(amount_paise) AS amount
            FROM money_entries
            WHERE merchant_id = %s AND occurred_at >= %s AND occurred_at < %s
              AND status = 'active' AND entry_type = 'expense'
            GROUP BY payment_mode ORDER BY payment_mode
            """,
            params,
        )
    ).fetchall()

    kind_clause = "" if show_non_operating else "AND COALESCE(mc.accounting_kind, 'operating') <> 'non_operating'"
    kind_rows = await (
        await ctx.conn.execute(
            f"""
            SELECT COALESCE(mc.accounting_kind, 'operating') AS accounting_kind,
                   COALESCE(SUM(me.amount_paise), 0) AS amount_paise,
                   COALESCE(SUM(me.gst_amount_paise), 0) AS gst_paise
            FROM money_entries me
            LEFT JOIN money_categories mc ON mc.id = me.category_id
            WHERE me.merchant_id = %s AND me.occurred_at >= %s AND me.occurred_at < %s
              AND me.status = 'active' AND me.entry_type = 'expense' {kind_clause}
            GROUP BY COALESCE(mc.accounting_kind, 'operating')
            """,
            params,
        )
    ).fetchall()
    category_rows = await (
        await ctx.conn.execute(
            f"""
            SELECT COALESCE(mc.name, 'Uncategorised') AS category_name,
                   COALESCE(mc.accounting_kind, 'operating') AS accounting_kind,
                   COALESCE(SUM(me.amount_paise), 0) AS amount_paise
            FROM money_entries me
            LEFT JOIN money_categories mc ON mc.id = me.category_id
            WHERE me.merchant_id = %s AND me.occurred_at >= %s AND me.occurred_at < %s
              AND me.status = 'active' AND me.entry_type = 'expense' {kind_clause}
            GROUP BY COALESCE(mc.name, 'Uncategorised'),
                     COALESCE(mc.accounting_kind, 'operating')
            ORDER BY amount_paise DESC
            """,
            params,
        )
    ).fetchall()

    breakdown = {
        row["accounting_kind"]: {
            "amount_paise": int(row["amount_paise"]),
            "gst_paise": int(row["gst_paise"]),
        }
        for row in kind_rows
    }
    total_in = khata_net + walkin_net + other_income
    return {
        "period": {"from": start, "to": end, "timezone": ctx.merchant["timezone"]},
        "khata_net_collected_paise": khata_net,
        "walkin_net_collected_paise": walkin_net,
        "other_income_paise": other_income,
        "total_cash_in_paise": total_in,
        "total_cash_out_paise": total_out,
        "net_cashflow_paise": total_in - total_out,
        "inflows_by_mode": [
            {"payment_mode": row["payment_mode"], "amount_paise": int(row["amount"])}
            for row in inflow_rows
        ],
        "outflows_by_mode": [
            {"payment_mode": row["payment_mode"], "amount_paise": int(row["amount"])}
            for row in outflow_rows
        ],
        "expense_breakdown": breakdown,
        "expenses_by_category": [dict(row) for row in category_rows],
    }


async def profit_summary(
    ctx: WorkspaceContext,
    *,
    date_from: datetime | None,
    date_to: datetime | None,
    month: str | None = None,
) -> dict[str, Any]:
    ctx.require("money.profit.read")
    start, end = _range(ctx, date_from, date_to, month)
    params = (ctx.merchant_id, start, end)
    finance = await (
        await ctx.conn.execute(
            "SELECT gst_enabled FROM merchant_finance_profiles WHERE merchant_id = %s",
            (ctx.merchant_id,),
        )
    ).fetchone()
    gst_enabled = bool(finance["gst_enabled"]) if finance else False

    sales_net = await _scalar(
        ctx.conn,
        """
        SELECT COALESCE(SUM(
                   o.grand_total_paise - o.total_tax_paise
                   - COALESCE((
                       SELECT SUM((charge->>'amount_paise')::bigint)
                       FROM jsonb_array_elements(o.extra_charges) AS charge
                       WHERE charge->>'charge_type' = 'security_deposit'
                     ), 0)
               ), 0)
        FROM orders o
        WHERE o.merchant_id = %s
          AND COALESCE(o.accepted_at, o.created_at) >= %s
          AND COALESCE(o.accepted_at, o.created_at) < %s
          AND o.order_status IN ('accepted', 'completed')
        """,
        params,
    )
    cogs = await _scalar(
        ctx.conn,
        """
        SELECT COALESCE(SUM(ROUND(oi.qty * oi.cost_price_paise)), 0)
        FROM order_items oi
        JOIN orders o ON o.id = oi.order_id
        WHERE o.merchant_id = %s
          AND COALESCE(o.accepted_at, o.created_at) >= %s
          AND COALESCE(o.accepted_at, o.created_at) < %s
          AND o.order_status IN ('accepted', 'completed')
          AND oi.cost_price_paise IS NOT NULL
        """,
        params,
    )
    coverage = await (
        await ctx.conn.execute(
            """
            SELECT COALESCE(SUM(oi.line_total_paise), 0) AS total,
                   COALESCE(SUM(oi.line_total_paise) FILTER (WHERE oi.cost_price_paise IS NOT NULL), 0)
                       AS covered
            FROM order_items oi
            JOIN orders o ON o.id = oi.order_id
            WHERE o.merchant_id = %s
              AND COALESCE(o.accepted_at, o.created_at) >= %s
              AND COALESCE(o.accepted_at, o.created_at) < %s
              AND o.order_status IN ('accepted', 'completed')
            """,
            params,
        )
    ).fetchone()
    covered_total = int(coverage["total"] or 0) if coverage else 0
    covered = int(coverage["covered"] or 0) if coverage else 0
    coverage_pct = int(round(covered * 100 / covered_total)) if covered_total else 0

    net_expr = (
        "me.amount_paise - COALESCE(me.gst_amount_paise, 0)"
        if gst_enabled
        else "me.amount_paise"
    )
    money_rows = await (
        await ctx.conn.execute(
            f"""
            SELECT
                COALESCE(SUM(CASE WHEN me.entry_type = 'other_income'
                                   AND COALESCE(mc.accounting_kind, 'operating') = 'operating'
                                  THEN {net_expr} ELSE 0 END), 0) AS operating_income,
                COALESCE(SUM(CASE WHEN me.entry_type = 'expense'
                                   AND COALESCE(mc.accounting_kind, 'operating') = 'operating'
                                  THEN {net_expr} ELSE 0 END), 0) AS operating_expense,
                COALESCE(SUM(CASE WHEN me.entry_type = 'expense'
                                   AND COALESCE(mc.accounting_kind, 'operating') = 'inventory_purchase'
                                  THEN {net_expr} ELSE 0 END), 0) AS inventory_purchase,
                COALESCE(SUM(CASE WHEN me.entry_type = 'expense'
                                   AND COALESCE(mc.accounting_kind, 'operating') = 'non_operating'
                                  THEN {net_expr} ELSE 0 END), 0) AS non_operating_outflow,
                COALESCE(SUM(CASE WHEN me.entry_type = 'other_income'
                                   AND COALESCE(mc.accounting_kind, 'operating') = 'non_operating'
                                  THEN {net_expr} ELSE 0 END), 0) AS non_operating_inflow,
                COALESCE(SUM(CASE WHEN me.entry_type = 'expense'
                                  THEN me.gst_amount_paise ELSE 0 END), 0) AS gst_input
            FROM money_entries me
            LEFT JOIN money_categories mc ON mc.id = me.category_id
            WHERE me.merchant_id = %s AND me.occurred_at >= %s AND me.occurred_at < %s
              AND me.status = 'active'
            """,
            params,
        )
    ).fetchone()
    gst_collected = await _scalar(
        ctx.conn,
        """
        SELECT COALESCE(SUM(o.total_tax_paise), 0)
        FROM orders o
        WHERE o.merchant_id = %s
          AND COALESCE(o.accepted_at, o.created_at) >= %s
          AND COALESCE(o.accepted_at, o.created_at) < %s
          AND o.order_status IN ('accepted', 'completed')
        """,
        params,
    )

    money = dict(money_rows or {})
    gross_profit = sales_net - cogs
    operating_income = int(money.get("operating_income") or 0)
    operating_expense = int(money.get("operating_expense") or 0)
    return {
        "period": {"from": start, "to": end, "timezone": ctx.merchant["timezone"]},
        "gst_enabled": gst_enabled,
        "accepted_sales_net_paise": sales_net,
        "cogs_paise": cogs,
        "cogs_coverage_pct": coverage_pct,
        "operating_other_income_net_paise": operating_income,
        "operating_expenses_net_paise": operating_expense,
        "gross_profit_paise": gross_profit,
        "estimated_net_profit_paise": gross_profit + operating_income - operating_expense,
        "inventory_purchases_paise": int(money.get("inventory_purchase") or 0),
        "non_operating_outflows_paise": int(money.get("non_operating_outflow") or 0),
        "non_operating_inflows_paise": int(money.get("non_operating_inflow") or 0),
        "gst_collected_paise": gst_collected,
        "gst_input_paid_paise": int(money.get("gst_input") or 0),
    }


# ---------------------------------------------------------------------------
# Tasks.
# ---------------------------------------------------------------------------
def _can_manage_task(ctx: WorkspaceContext, task: dict[str, Any]) -> bool:
    if "tasks.team.manage" in ctx.permissions:
        return True
    assignee = task["assigned_to_user_id"]
    return assignee is None or assignee == ctx.user.user_id


async def _validate_assignee(
    ctx: WorkspaceContext, assigned_to_user_id: uuid.UUID | None
) -> None:
    if assigned_to_user_id is None:
        return
    row = await (
        await ctx.conn.execute(
            "SELECT 1 FROM merchant_members WHERE merchant_id = %s AND user_id = %s AND is_active = true",
            (ctx.merchant_id, assigned_to_user_id),
        )
    ).fetchone()
    if row is None:
        raise AppError(
            422,
            "TASK_ASSIGNEE_INVALID",
            "Assignee not on the team",
            "Choose an active team member.",
        )


async def _validate_links(ctx: WorkspaceContext, payload: dict[str, Any]) -> None:
    if payload.get("customer_id"):
        row = await (
            await ctx.conn.execute(
                "SELECT 1 FROM customers WHERE id = %s AND merged_into_customer_id IS NULL",
                (payload["customer_id"],),
            )
        ).fetchone()
        if row is None:
            raise AppError(404, "CUSTOMER_NOT_FOUND", "Customer not found", "Pick another customer.")
    if payload.get("order_id"):
        row = await (
            await ctx.conn.execute(
                "SELECT 1 FROM orders WHERE id = %s", (payload["order_id"],)
            )
        ).fetchone()
        if row is None:
            raise AppError(404, "ORDER_NOT_FOUND", "Order not found", "Pick another order.")


async def _task_row(
    ctx: WorkspaceContext, task_id: uuid.UUID, *, for_update: bool = False
) -> dict[str, Any]:
    query = "SELECT * FROM tasks WHERE id = %s"
    if for_update:
        query += " FOR UPDATE"
    row = await (await ctx.conn.execute(query, (task_id,))).fetchone()
    if row is None:
        raise AppError(404, "TASK_NOT_FOUND", "Task not found", "It may have been removed.")
    return dict(row)


async def get_task(ctx: WorkspaceContext, task_id: uuid.UUID) -> dict[str, Any]:
    ctx.require("tasks.own.manage")
    task = await _task_row(ctx, task_id)
    if not _can_manage_task(ctx, task):
        raise AppError(403, "PERMISSION_DENIED", "Permission denied", "This task belongs to someone else.")
    return task


async def list_tasks(
    ctx: WorkspaceContext,
    *,
    status: str,
    scope: str,
    due_on: date | None,
    limit: int,
    offset: int,
) -> dict[str, Any]:
    ctx.require("tasks.own.manage")
    clauses = ["merchant_id = %s"]
    params: list[Any] = [ctx.merchant_id]
    if status:
        clauses.append("status = %s")
        params.append(status)
    if due_on:
        clauses.append("due_date <= %s")
        params.append(due_on)
    if scope == "mine" or "tasks.team.manage" not in ctx.permissions:
        clauses.append("(assigned_to_user_id = %s OR assigned_to_user_id IS NULL)")
        params.append(ctx.user.user_id)
    where = " AND ".join(clauses)
    rows = await (
        await ctx.conn.execute(
            "SELECT * FROM tasks WHERE "
            + where
            + " ORDER BY due_date ASC NULLS LAST, priority DESC, created_at DESC LIMIT %s OFFSET %s",
            [*params, limit, offset],
        )
    ).fetchall()
    total = await (
        await ctx.conn.execute(f"SELECT count(*) AS c FROM tasks WHERE {where}", params)
    ).fetchone()
    return {
        "items": [dict(row) for row in rows],
        "total": int(total["c"] if total else 0),
        "limit": limit,
        "offset": offset,
    }


async def notify_task_assigned(
    settings: Any,
    pool: Any,
    merchant_id: uuid.UUID,
    assigned_to_user_id: uuid.UUID,
    assigned_by: str,
    task_title: str,
    task_id: uuid.UUID,
) -> None:
    """Post-commit push to the assignee (scheduled by the router)."""
    await notify_merchant_members(
        settings,
        pool,
        merchant_id=merchant_id,
        category="task_reminder",
        user_ids=[assigned_to_user_id],
        payload={
            "title": "Task assigned",
            "body": render_push_template(
                "push_task_assigned", assigned_by=assigned_by, task_title=task_title
            ),
            "url": f"/m/{merchant_id}/tasks",
            "tag": f"task-assigned-{task_id}",
            "data": {"task_id": str(task_id)},
        },
    )


async def create_task(
    ctx: WorkspaceContext,
    payload: dict[str, Any],
    assigned_notify: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    ctx.require("tasks.own.manage")
    assigned = payload.get("assigned_to_user_id")
    if assigned is not None and assigned != ctx.user.user_id:
        ctx.require("tasks.team.manage")
    await _validate_assignee(ctx, assigned)
    await _validate_links(ctx, payload)
    try:
        row = await (
            await ctx.conn.execute(
                """
                INSERT INTO tasks
                    (merchant_id, title, notes, priority, due_date, remind_at,
                     repeat_cycle, customer_id, order_id, assigned_to_user_id, created_by)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                RETURNING *
                """,
                (
                    ctx.merchant_id,
                    payload["title"].strip(),
                    payload.get("notes"),
                    payload.get("priority", "normal"),
                    payload.get("due_date"),
                    payload.get("remind_at"),
                    payload.get("repeat_cycle", "none"),
                    payload.get("customer_id"),
                    payload.get("order_id"),
                    assigned,
                    ctx.user.user_id,
                ),
            )
        ).fetchone()
    except pg_errors.ForeignKeyViolation as exc:
        raise AppError(
            422, "TASK_LINK_INVALID", "Invalid link", "The linked record is unavailable."
        ) from exc
    created = dict(row)
    if assigned_notify is not None and assigned and assigned != ctx.user.user_id:
        assigned_notify.append(
            {
                "assigned_to_user_id": assigned,
                "assigned_by": ctx.user.full_name,
                "task_title": created["title"],
                "task_id": created["id"],
            }
        )
    return created


async def update_task(
    ctx: WorkspaceContext,
    task_id: uuid.UUID,
    payload: dict[str, Any],
    assigned_notify: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    ctx.require("tasks.own.manage")
    task = await _task_row(ctx, task_id, for_update=True)
    if task["status"] != "open":
        raise AppError(409, "TASK_CLOSED", "Task closed", "Reopen or create a new task.")
    if not _can_manage_task(ctx, task):
        raise AppError(403, "PERMISSION_DENIED", "Permission denied", "This task belongs to someone else.")
    values = {key: value for key, value in payload.items() if value is not None}
    assigned = values.get("assigned_to_user_id")
    if assigned is not None and assigned != task["assigned_to_user_id"]:
        ctx.require("tasks.team.manage")
        await _validate_assignee(ctx, assigned)
    if values.get("repeat_cycle") not in (None, "none") and not (
        values.get("due_date") or task["due_date"]
    ):
        raise AppError(
            422, "TASK_DUE_REQUIRED", "Due date required", "Repeating tasks need a due date."
        )
    await _validate_links(ctx, values)
    if "title" in values:
        values["title"] = values["title"].strip()
    if values:
        from psycopg import sql

        columns = list(values)
        params = list(values.values()) + [task_id]
        await ctx.conn.execute(
            sql.SQL("UPDATE tasks SET {} WHERE id = {}").format(
                sql.SQL(", ").join(
                    sql.SQL("{} = {}").format(sql.Identifier(column), sql.Placeholder())
                    for column in columns
                ),
                sql.Placeholder(),
            ),
            params,
        )
    if (
        assigned_notify is not None
        and assigned is not None
        and assigned != task["assigned_to_user_id"]
        and assigned != ctx.user.user_id
    ):
        assigned_notify.append(
            {
                "assigned_to_user_id": assigned,
                "assigned_by": ctx.user.full_name,
                "task_title": values.get("title") or task["title"],
                "task_id": task_id,
            }
        )
    return await _task_row(ctx, task_id)


async def complete_task(ctx: WorkspaceContext, task_id: uuid.UUID) -> dict[str, Any]:
    ctx.require("tasks.own.manage")
    task = await _task_row(ctx, task_id, for_update=True)
    if task["status"] != "open":
        raise AppError(409, "TASK_NOT_OPEN", "Task is not open", "Only open tasks can be completed.")
    if not _can_manage_task(ctx, task):
        raise AppError(403, "PERMISSION_DENIED", "Permission denied", "This task belongs to someone else.")
    await ctx.conn.execute(
        """
        UPDATE tasks
           SET status = 'completed', completed_at = now(), completed_by = %s
         WHERE id = %s
        """,
        (ctx.user.user_id, task_id),
    )
    next_task = None
    if task["repeat_cycle"] != "none" and task["due_date"] is not None:
        next_due = _advance_date(task["due_date"], task["repeat_cycle"])
        next_remind = None
        if task["remind_at"] is not None:
            # Shift by the same calendar offset (not fixed days) so a monthly
            # rollover Jan 31 -> Feb 28 keeps the reminder on the new due day,
            # in the merchant's timezone.
            tz = ZoneInfo(ctx.merchant["timezone"])
            remind_local = task["remind_at"].astimezone(tz)
            delta = next_due - task["due_date"]
            shifted_date = remind_local.date() + delta
            try:
                next_remind = remind_local.replace(
                    year=shifted_date.year, month=shifted_date.month, day=shifted_date.day
                ).astimezone(UTC)
            except ValueError:
                next_remind = None
        series_id = task["repeat_series_id"] or task["id"]
        row = await (
            await ctx.conn.execute(
                """
                INSERT INTO tasks
                    (merchant_id, title, notes, priority, due_date, remind_at,
                     repeat_cycle, repeat_series_id, customer_id, order_id,
                     assigned_to_user_id, created_by)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                RETURNING *
                """,
                (
                    ctx.merchant_id,
                    task["title"],
                    task["notes"],
                    task["priority"],
                    next_due,
                    next_remind,
                    task["repeat_cycle"],
                    series_id,
                    task["customer_id"],
                    task["order_id"],
                    task["assigned_to_user_id"],
                    ctx.user.user_id,
                ),
            )
        ).fetchone()
        next_task = dict(row)
    completed = await _task_row(ctx, task_id)
    return {"task": completed, "next_occurrence": next_task}


async def snooze_task(
    ctx: WorkspaceContext, task_id: uuid.UUID, payload: dict[str, Any]
) -> dict[str, Any]:
    ctx.require("tasks.own.manage")
    task = await _task_row(ctx, task_id, for_update=True)
    if task["status"] != "open":
        raise AppError(409, "TASK_NOT_OPEN", "Task is not open", "Only open tasks can be snoozed.")
    if not _can_manage_task(ctx, task):
        raise AppError(403, "PERMISSION_DENIED", "Permission denied", "This task belongs to someone else.")
    if task["repeat_cycle"] != "none" and payload.get("due_date") is None:
        raise AppError(422, "TASK_DUE_REQUIRED", "Due date required", "Repeating tasks need a due date.")
    remind_at = payload.get("remind_at")
    if "remind_at" not in payload and task["remind_at"] is not None:
        tz = ZoneInfo(ctx.merchant["timezone"])
        local_remind = task["remind_at"].astimezone(tz)
        target_date = payload["due_date"]
        remind_at = local_remind.replace(
            year=target_date.year, month=target_date.month, day=target_date.day
        )
        now = datetime.now(tz)
        if target_date == _merchant_today(ctx) and remind_at <= now:
            # Avoid immediately refiring a reminder snoozed after its scheduled time.
            remind_at = now + timedelta(minutes=30)
        remind_at = remind_at.astimezone(UTC)
    await ctx.conn.execute(
        """
        UPDATE tasks
           SET due_date = %s, remind_at = %s, reminder_sent_at = NULL
         WHERE id = %s
        """,
        (payload["due_date"], remind_at, task_id),
    )
    return await _task_row(ctx, task_id)


async def cancel_task(
    ctx: WorkspaceContext, task_id: uuid.UUID, payload: dict[str, Any]
) -> dict[str, Any]:
    ctx.require("tasks.own.manage")
    task = await _task_row(ctx, task_id, for_update=True)
    if task["status"] != "open":
        raise AppError(409, "TASK_NOT_OPEN", "Task is not open", "Only open tasks can be canceled.")
    if not _can_manage_task(ctx, task):
        raise AppError(403, "PERMISSION_DENIED", "Permission denied", "This task belongs to someone else.")
    await ctx.conn.execute(
        "UPDATE tasks SET status = 'canceled' WHERE id = %s", (task_id,)
    )
    return await _task_row(ctx, task_id)


async def today_queue(
    ctx: WorkspaceContext, *, scope: str, due_on: date | None
) -> dict[str, Any]:
    ctx.require("tasks.own.manage")
    today = due_on or _merchant_today(ctx)
    tz = ZoneInfo(ctx.merchant["timezone"])
    start_local = datetime.combine(today, time.min, tzinfo=tz)
    end_local = start_local + timedelta(days=1)
    start_utc, end_utc = start_local.astimezone(UTC), end_local.astimezone(UTC)

    task_clause = "(due_date <= %s OR priority = 'high')"
    task_params: list[Any] = [ctx.merchant_id, today]
    if scope == "mine" or "tasks.team.manage" not in ctx.permissions:
        task_clause += " AND (assigned_to_user_id = %s OR assigned_to_user_id IS NULL)"
        task_params.append(ctx.user.user_id)

    pending_orders = await (
        await ctx.conn.execute(
            """
            SELECT count(*) AS c FROM orders
            WHERE merchant_id = %s AND order_status = 'requested'
            """,
            (ctx.merchant_id,),
        )
    ).fetchone()
    claims = await (
        await ctx.conn.execute(
            """
            SELECT count(*) AS c FROM order_payments
            WHERE merchant_id = %s AND status = 'claimed'
            """,
            (ctx.merchant_id,),
        )
    ).fetchone()
    orders_today = await (
        await ctx.conn.execute(
            """
            SELECT
                count(*) AS c,
                count(*) FILTER (WHERE order_status = 'cancelled') AS closed,
                COALESCE(SUM(grand_total_paise) FILTER (
                    WHERE order_status IN ('accepted', 'completed')), 0)
                    AS sales_paise
            FROM orders
            WHERE merchant_id = %s AND created_at >= %s AND created_at < %s
            """,
            (ctx.merchant_id, start_utc, end_utc),
        )
    ).fetchone()
    bookings = await (
        await ctx.conn.execute(
            """
            SELECT count(*) AS c FROM slot_bookings
            WHERE merchant_id = %s AND booking_status IN ('soft_held', 'confirmed')
              AND slot_range && tstzrange(%s, %s, '[)')
            """,
            (ctx.merchant_id, start_utc, end_utc),
        )
    ).fetchone()
    recurring = await (
        await ctx.conn.execute(
            """
            SELECT count(*) AS c FROM recurring_plans
            WHERE merchant_id = %s AND status = 'active' AND next_due_date <= %s
            """,
            (ctx.merchant_id, today),
        )
    ).fetchone()
    task_count = await (
        await ctx.conn.execute(
            f"SELECT count(*) AS c FROM tasks WHERE merchant_id = %s AND status = 'open' AND {task_clause}",
            task_params,
        )
    ).fetchone()

    order_items = await (
        await ctx.conn.execute(
            """
            SELECT id, order_number, buyer_name, buyer_phone, grand_total_paise,
                   customer_note, created_at
            FROM orders WHERE merchant_id = %s AND order_status = 'requested'
            ORDER BY created_at ASC LIMIT 5
            """,
            (ctx.merchant_id,),
        )
    ).fetchall()
    claim_items = await (
        await ctx.conn.execute(
            """
            SELECT p.id, p.order_id, p.amount_paise, p.payment_mode, p.utr_reference,
                   p.note, p.occurred_at, o.order_number, o.buyer_name, o.buyer_phone,
                   o.grand_total_paise, o.balance_due_paise,
                   (
                       SELECT string_agg(s.name, ', ')
                         FROM (
                             SELECT name FROM order_items
                              WHERE order_id = o.id
                              ORDER BY sort_order
                              LIMIT 3
                         ) s
                   ) AS item_names,
                   (
                       SELECT count(*) FROM order_items oi2 WHERE oi2.order_id = o.id
                   ) AS item_count
            FROM order_payments p JOIN orders o ON o.id = p.order_id
            WHERE p.merchant_id = %s AND p.status = 'claimed'
            ORDER BY p.created_at ASC LIMIT 5
            """,
            (ctx.merchant_id,),
        )
    ).fetchall()
    booking_items = await (
        await ctx.conn.execute(
            """
            SELECT b.id, b.order_id, b.catalog_item_id, b.starts_at, b.ends_at,
                   b.schedule_label, o.order_number
            FROM slot_bookings b JOIN orders o ON o.id = b.order_id
            WHERE b.merchant_id = %s AND b.booking_status IN ('soft_held', 'confirmed')
              AND b.slot_range && tstzrange(%s, %s, '[)')
            ORDER BY b.starts_at ASC LIMIT 5
            """,
            (ctx.merchant_id, start_utc, end_utc),
        )
    ).fetchall()
    recurring_items = await (
        await ctx.conn.execute(
            """
            SELECT r.id, r.customer_id, c.name AS customer_name, r.title,
                   r.next_due_date, r.unit_price_paise, r.recurring_interval
            FROM recurring_plans r JOIN customers c ON c.id = r.customer_id
            WHERE r.merchant_id = %s AND r.status = 'active' AND r.next_due_date <= %s
            ORDER BY r.next_due_date ASC LIMIT 5
            """,
            (ctx.merchant_id, today),
        )
    ).fetchall()
    task_items = await (
        await ctx.conn.execute(
            f"""
            SELECT * FROM tasks
            WHERE merchant_id = %s AND status = 'open' AND {task_clause}
            ORDER BY due_date ASC NULLS LAST, priority DESC LIMIT 5
            """,
            task_params,
        )
    ).fetchall()

    return {
        "date": today,
        "timezone": ctx.merchant["timezone"],
        "counts": {
            "pending_orders": int(pending_orders["c"] if pending_orders else 0),
            "unverified_claims": int(claims["c"] if claims else 0),
            "today_bookings": int(bookings["c"] if bookings else 0),
            "due_recurring": int(recurring["c"] if recurring else 0),
            "open_tasks": int(task_count["c"] if task_count else 0),
            "orders_today": int(orders_today["c"] if orders_today else 0),
            "orders_today_closed": int(orders_today["closed"] if orders_today else 0),
            "orders_today_sales_paise": int(
                orders_today["sales_paise"] if orders_today else 0
            ),
        },
        "pending_orders": [dict(row) for row in order_items],
        "unverified_claims": [dict(row) for row in claim_items],
        "today_bookings": [dict(row) for row in booking_items],
        "due_recurring": [dict(row) for row in recurring_items],
        "open_tasks": [dict(row) for row in task_items],
    }
