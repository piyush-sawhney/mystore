"""Money cashflow/void and repeating task rollover."""

from __future__ import annotations

import uuid
from datetime import date, datetime, timedelta

from api_tests.accounts import Account
from api_tests.contracts import Cashflow, TaskOut, parse, problem
from api_tests.retry import eventually


def _cashflow(owner: Account) -> Cashflow:
    return parse(
        Cashflow,
        owner.client.get(f"/api/v1/m/{owner.merchant_id}/money/cashflow", expected=200),
    )


def _cashflow_with_out(owner: Account, expected_paise: int) -> Cashflow:
    def check() -> Cashflow | None:
        summary = _cashflow(owner)
        return summary if summary.total_cash_out_paise == expected_paise else None

    return eventually(check)


def test_expense_updates_cashflow_and_void_reverses_it(owner: Account) -> None:
    assert _cashflow(owner).total_cash_out_paise == 0

    expense = owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/money/entries",
        json={"entry_type": "expense", "amount_paise": 5000, "payment_mode": "cash"},
        expected=201,
    ).json()

    after = _cashflow_with_out(owner, 5000)
    assert after.net_cashflow_paise == -5000

    owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/money/entries/{expense['id']}/void",
        json={"reason": "Entered twice"},
        expected=200,
    )
    reverted = _cashflow_with_out(owner, 0)
    assert reverted.net_cashflow_paise == 0


def test_personal_withdrawal_is_excluded_from_profit(owner: Account) -> None:
    category = owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/money/categories",
        json={
            "entry_type": "expense",
            "name": f"Owner Drawings {uuid.uuid4().hex[:6]}",
            "accounting_kind": "non_operating",
        },
        expected=201,
    ).json()
    owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/money/entries",
        json={
            "entry_type": "expense",
            "amount_paise": 3000,
            "payment_mode": "cash",
            "category_id": category["id"],
        },
        expected=201,
    )

    def check() -> dict | None:
        payload = owner.client.get(
            f"/api/v1/m/{owner.merchant_id}/money/profit", expected=200
        ).json()
        return payload if payload.get("non_operating_outflows_paise") == 3000 else None

    payload = eventually(check)
    # The withdrawal is reported for transparency but never reduces profit.
    assert payload["estimated_net_profit_paise"] == 0


def test_repeating_task_rolls_over_and_snoozes(owner: Account) -> None:
    due = date.today()
    task = parse(
        TaskOut,
        owner.client.post(
            f"/api/v1/m/{owner.merchant_id}/tasks",
            json={
                "title": "Collect Sharma ji payment",
                "due_date": due.isoformat(),
                "repeat_cycle": "monthly",
            },
            expected=201,
        ),
    )
    completed = owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/tasks/{task.id}/complete", expected=200
    ).json()
    assert completed["task"]["status"] == "completed"
    next_task = completed["next_occurrence"]
    assert next_task["status"] == "open"
    assert next_task["due_date"] > due.isoformat()

    snoozed = parse(
        TaskOut,
        owner.client.post(
            f"/api/v1/m/{owner.merchant_id}/tasks/{next_task['id']}/snooze",
            json={"due_date": (date.today() + timedelta(days=3)).isoformat()},
            expected=200,
        ),
    )
    assert snoozed.due_date == date.today() + timedelta(days=3)


def test_repeating_task_requires_a_due_date(owner: Account) -> None:
    invalid = owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/tasks",
        json={"title": "No date", "repeat_cycle": "weekly"},
        expected=422,
    )
    assert problem(invalid).code == "VALIDATION_ERROR"


def test_snooze_preserves_reminder_time_and_allows_clearing_it(owner: Account) -> None:
    due = date(2030, 1, 7)
    reminder = "2030-01-07T10:30:00+00:00"
    task = owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/tasks",
        json={
            "title": "Call supplier",
            "due_date": due.isoformat(),
            "remind_at": reminder,
        },
        expected=201,
    ).json()

    snoozed = owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/tasks/{task['id']}/snooze",
        json={"due_date": date(2030, 1, 14).isoformat()},
        expected=200,
    ).json()
    assert snoozed["due_date"] == "2030-01-14"
    moved_reminder = datetime.fromisoformat(snoozed["remind_at"].replace("Z", "+00:00"))
    assert moved_reminder.date() == date(2030, 1, 14)
    assert (moved_reminder.hour, moved_reminder.minute) == (10, 30)

    cleared = owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/tasks/{task['id']}/snooze",
        json={"due_date": date(2030, 1, 15).isoformat(), "remind_at": None},
        expected=200,
    ).json()
    assert cleared["remind_at"] is None


def test_new_shop_starts_with_only_the_universal_core(owner: Account) -> None:
    rows = owner.client.get(
        f"/api/v1/m/{owner.merchant_id}/money/categories", expected=200
    ).json()
    assert {row["name"] for row in rows} == {
        "Stock / Raw Materials Purchase",
        "Rent",
        "Staff & Salaries",
        "Other Expense",
    }


def test_unused_category_can_be_deleted_but_a_used_one_must_be_hidden(
    owner: Account,
) -> None:
    base = f"/api/v1/m/{owner.merchant_id}/money/categories"
    categories = owner.client.get(base, expected=200).json()
    rent = next(row for row in categories if row["name"] == "Rent")
    other = next(row for row in categories if row["name"] == "Other Expense")

    # A home-based shop has no rent: delete the unused bucket outright.
    owner.client.request("DELETE", f"{base}/{rent['id']}", expected=204)

    # Once expenses point at it, deletion is refused so old reports keep labels.
    owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/money/entries",
        json={
            "entry_type": "expense",
            "amount_paise": 900,
            "payment_mode": "cash",
            "category_id": other["id"],
        },
        expected=201,
    )
    denied = owner.client.request("DELETE", f"{base}/{other['id']}", expected=409)
    assert problem(denied).code == "MONEY_CATEGORY_IN_USE"
    owner.client.patch(f"{base}/{other['id']}", json={"is_active": False}, expected=200)
