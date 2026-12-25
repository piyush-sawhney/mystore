"""Lightweight async scheduler — no Celery, no Redis.

Each tick opens one `worker_transaction` (transaction-local RLS context) and
runs the job inside it, so a crash rolls the whole unit back. Runs are
sequential by design: the worker is a single cheap process at micro scale.

    python -m app.worker.runner            # loop forever
    python -m app.worker.runner --once     # one pass, useful in tests/cron
"""

from __future__ import annotations

import argparse
import asyncio
import contextlib
import logging
import signal
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any

from psycopg import AsyncConnection

from app.config import Settings, get_settings
from app.db.context import worker_transaction
from app.db.pools import DatabasePools, build_pools
from app.errors import configure_logging
from app.worker.jobs import (
    account_deletions,
    activate_pending_upis,
    billing_lifecycle,
    booking_hold_sweep,
    daily_shop_summary,
    invoice_deliveries,
    orphan_sweep,
    referral_rewards,
    refresh_usage_snapshots,
    task_reminders,
    webhook_retention,
)

logger = logging.getLogger("app.worker")

Job = Callable[[AsyncConnection, Settings], Awaitable[dict[str, Any]]]


@dataclass(slots=True)
class ScheduledJob:
    name: str
    job: Job
    interval_seconds: float
    run_on_start: bool = True


SCHEDULE: tuple[ScheduledJob, ...] = (
    ScheduledJob("task_reminders", task_reminders, 60),
    ScheduledJob("usage_rollups", refresh_usage_snapshots, 900, run_on_start=False),
    ScheduledJob("billing_lifecycle", billing_lifecycle, 3600, run_on_start=False),
    ScheduledJob("referral_rewards", referral_rewards, 3600, run_on_start=False),
    ScheduledJob("account_deletions", account_deletions, 3600, run_on_start=False),
    ScheduledJob("invoice_deliveries", invoice_deliveries, 3600, run_on_start=False),
    ScheduledJob("daily_shop_summary", daily_shop_summary, 900, run_on_start=False),
    ScheduledJob("booking_hold_sweep", booking_hold_sweep, 900, run_on_start=False),
    ScheduledJob("upi_activation", activate_pending_upis, 300, run_on_start=False),
    ScheduledJob("orphan_sweep", orphan_sweep, 3600, run_on_start=False),
    ScheduledJob("webhook_retention", webhook_retention, 86_400, run_on_start=False),
)


async def run_job(pools: DatabasePools, settings: Settings, scheduled: ScheduledJob) -> None:
    try:
        async with worker_transaction(pools.worker) as conn:
            result = await scheduled.job(conn, settings)
    except Exception:  # noqa: BLE001 - a job failure must not stop the scheduler
        logger.exception("worker.job_failed", extra={"job": scheduled.name})
        return
    logger.info("worker.job_ok", extra={"job": scheduled.name, "result": result})


async def _loop(pools: DatabasePools, settings: Settings) -> None:
    stop = asyncio.Event()

    def _handle_signal() -> None:
        stop.set()

    loop = asyncio.get_running_loop()
    for sig in (signal.SIGINT, signal.SIGTERM):
        with contextlib.suppress(NotImplementedError):
            loop.add_signal_handler(sig, _handle_signal)

    next_due: dict[str, float] = {}
    now = loop.time()
    for scheduled in SCHEDULE:
        next_due[scheduled.name] = now if scheduled.run_on_start else now + scheduled.interval_seconds

    while not stop.is_set():
        now = loop.time()
        for scheduled in SCHEDULE:
            if now >= next_due[scheduled.name]:
                await run_job(pools, settings, scheduled)
                next_due[scheduled.name] = loop.time() + scheduled.interval_seconds
        delay = min(next_due.values()) - loop.time()
        with contextlib.suppress(TimeoutError):
            await asyncio.wait_for(stop.wait(), timeout=max(0.1, delay))


async def run_once(settings: Settings | None = None) -> None:
    settings = settings or get_settings()
    configure_logging(settings.log_level)
    pools = build_pools(settings)
    await pools.open()
    try:
        for scheduled in SCHEDULE:
            await run_job(pools, settings, scheduled)
    finally:
        await pools.close()


async def main(argv: list[str] | None = None) -> None:
    settings = get_settings()
    settings.ensure_production_safe()
    parser = argparse.ArgumentParser(description=f"{settings.app_name} background worker")
    parser.add_argument("--once", action="store_true", help="run every job once and exit")
    args = parser.parse_args(argv)

    configure_logging(settings.log_level)
    if args.once:
        await run_once(settings)
        return

    pools = build_pools(settings)
    await pools.open()
    logger.info("worker.started", extra={"jobs": [job.name for job in SCHEDULE]})
    try:
        await _loop(pools, settings)
    finally:
        await pools.close()
        logger.info("worker.stopped")


if __name__ == "__main__":
    asyncio.run(main())
