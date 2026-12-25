"""Encrypt already-stored plaintext merchant UPI IDs (migration 0053 -> 0054).

Run from ``backend/`` after applying migration 0053 and deploying the app:

    uv run python scripts/backfill_upi_encryption.py [--dry-run]

Lists every finance row that still has a plaintext ``upi_id`` (via the
migrator-only definer), encrypts it with the application key and writes it
through ``app.set_upi_active`` in that shop's own tenant transaction, so
RLS and the bulk-update guard stay intact. Idempotent: rows already
encrypted are skipped. Exits 2 and lists the shops when two shops share one
UPI ID (the global blind-index uniqueness rule) so an operator can resolve
those by hand before migration 0054 drops the plaintext column.
"""

from __future__ import annotations

import argparse
import asyncio
import os
import sys
import uuid

import psycopg
from psycopg.errors import UniqueViolation
from psycopg.rows import dict_row

from app.config import get_settings
from app.db.context import tenant_transaction
from app.db.pools import build_pools
from app.field_crypto import encrypt_upi_id, upi_blind_index
from app.security import validate_upi_id


def _legacy_rows(dsn: str) -> list[dict]:
    with psycopg.connect(dsn, row_factory=dict_row) as conn:
        rows = conn.execute(
            "SELECT merchant_id, legacy_upi_id FROM app.list_merchants_needing_upi_backfill()"
        ).fetchall()
        owners = {
            row["merchant_id"]: row["user_id"]
            for row in conn.execute(
                """
                SELECT merchant_id, user_id FROM merchant_members
                 WHERE role = 'owner' AND is_active = true
                """
            ).fetchall()
        }
    return [
        {**row, "owner_user_id": owners.get(row["merchant_id"])} for row in rows
    ]


async def _run(dry_run: bool) -> int:
    settings = get_settings()
    dsn = (
        os.environ.get("UPI_BACKFILL_DSN")
        or os.environ.get("SEED_SUPERUSER_DSN")
        or os.environ.get("DATABASE_URL_MIGRATOR")
        or "postgresql://postgres:postgres@localhost:55432/mystore"
    )
    rows = _legacy_rows(dsn)
    print(f"{len(rows)} finance row(s) still hold a plaintext UPI ID")
    if dry_run:
        for row in rows:
            print(f"  would encrypt merchant {row['merchant_id']}")
        return 0

    pools = build_pools(settings)
    await pools.open()
    conflicts: list[str] = []
    done = 0
    try:
        for row in rows:
            merchant_id: uuid.UUID = row["merchant_id"]
            owner_id: uuid.UUID | None = row["owner_user_id"]
            if owner_id is None:
                print(f"  merchant {merchant_id}: no active owner, skipping")
                conflicts.append(str(merchant_id))
                continue
            normalized = validate_upi_id(row["legacy_upi_id"])
            nonce, ciphertext = encrypt_upi_id(normalized, merchant_id, settings)
            blind = upi_blind_index(normalized, settings)
            try:
                async with tenant_transaction(
                    pools.runtime, user_id=owner_id, merchant_id=merchant_id
                ) as conn:
                    await conn.execute(
                        "SELECT app.set_upi_active(%s, %s, %s, %s, NULL, %s, 'backfilled')",
                        (merchant_id, ciphertext, nonce, blind, owner_id),
                    )
                done += 1
            except UniqueViolation:
                print(f"  merchant {merchant_id}: UPI already in use on another shop")
                conflicts.append(str(merchant_id))
    finally:
        await pools.close()

    remaining = _legacy_rows(dsn)
    print(f"encrypted {done}; remaining plaintext rows: {len(remaining)}")
    if conflicts:
        print("needs manual resolution:", ", ".join(conflicts))
        return 2
    return 0 if not remaining else 2


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dry-run", action="store_true", help="list rows without writing")
    args = parser.parse_args()
    sys.exit(asyncio.run(_run(args.dry_run)))


if __name__ == "__main__":
    main()
