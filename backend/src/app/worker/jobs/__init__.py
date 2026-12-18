"""Background jobs for the stateless worker process.

Every job receives an ``AsyncConnection`` that is already inside a
``worker_transaction`` (transaction-local RLS GUCs set by the runner).
"""

from __future__ import annotations

from app.worker.jobs.billing import billing_lifecycle, referral_rewards
from app.worker.jobs.reminders import task_reminders
from app.worker.jobs.sweeps import booking_hold_sweep, orphan_sweep, webhook_retention
from app.worker.jobs.usage import refresh_usage_snapshots

__all__ = [
    "billing_lifecycle",
    "booking_hold_sweep",
    "orphan_sweep",
    "referral_rewards",
    "refresh_usage_snapshots",
    "task_reminders",
    "webhook_retention",
]
