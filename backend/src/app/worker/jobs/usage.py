"""Nightly-ish usage snapshot refresh used by entitlements and the admin view."""

from __future__ import annotations

from typing import Any

from psycopg import AsyncConnection

from app.config import Settings

_CONFIRMED = "('confirmed', 'in_progress', 'completed')"


async def refresh_usage_snapshots(
    conn: AsyncConnection, settings: Settings
) -> dict[str, Any]:
    rows = await (
        await conn.execute(
            f"""
            WITH order_stats AS (
                SELECT merchant_id,
                       count(*) AS total,
                       count(*) FILTER (WHERE created_at >= now() - interval '30 days') AS last30,
                       COALESCE(SUM(grand_total_paise), 0) AS gmv,
                       max(created_at) AS last_order_at,
                       count(*) FILTER (
                           WHERE source = 'workspace'
                             AND created_at >= date_trunc('month', now())
                       ) AS manual_this_month
                FROM orders
                WHERE order_status IN {_CONFIRMED}
                GROUP BY merchant_id
            ),
            item_stats AS (
                SELECT merchant_id, count(*) AS active_items
                FROM catalog_items
                WHERE visibility <> 'archived'
                  AND deleted_at IS NULL
                GROUP BY merchant_id
            ),
            khata_stats AS (
                SELECT merchant_id, count(*) AS debits_this_month
                FROM customer_ledger_entries
                WHERE entry_type = 'debit'
                  AND voided_by_entry_id IS NULL
                  AND occurred_at >= date_trunc('month', now())
                GROUP BY merchant_id
            )
            INSERT INTO merchant_usage_snapshots
                (merchant_id, orders_confirmed_total, orders_confirmed_30d,
                 gmv_paise_total, active_items, manual_orders_this_month,
                 khata_debits_this_month, last_order_at, updated_at)
            SELECT s.merchant_id,
                   COALESCE(o.total, 0),
                   COALESCE(o.last30, 0),
                   COALESCE(o.gmv, 0),
                   COALESCE(i.active_items, 0),
                   COALESCE(o.manual_this_month, 0),
                   COALESCE(k.debits_this_month, 0),
                   o.last_order_at,
                   now()
            FROM merchant_subscriptions s
            JOIN merchants m ON m.id = s.merchant_id
            LEFT JOIN order_stats o ON o.merchant_id = s.merchant_id
            LEFT JOIN item_stats i ON i.merchant_id = s.merchant_id
            LEFT JOIN khata_stats k ON k.merchant_id = s.merchant_id
            ON CONFLICT (merchant_id) DO UPDATE
               SET orders_confirmed_total = EXCLUDED.orders_confirmed_total,
                   orders_confirmed_30d = EXCLUDED.orders_confirmed_30d,
                   gmv_paise_total = EXCLUDED.gmv_paise_total,
                   active_items = EXCLUDED.active_items,
                   manual_orders_this_month = EXCLUDED.manual_orders_this_month,
                   khata_debits_this_month = EXCLUDED.khata_debits_this_month,
                   last_order_at = EXCLUDED.last_order_at,
                   updated_at = now()
            RETURNING merchant_id
            """
        )
    ).fetchall()
    return {"merchants": len(rows)}
