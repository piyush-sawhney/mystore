"""Money cashflow/void and repeating task rollover."""

from __future__ import annotations

import uuid
from datetime import date, datetime, timedelta

from api_tests.accounts import Account
from api_tests.contracts import Cashflow, OrderOut, TaskOut, parse, problem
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


def _cashflow_with_in(owner: Account, expected_paise: int) -> Cashflow:
    def check() -> Cashflow | None:
        summary = _cashflow(owner)
        return summary if summary.total_cash_in_paise == expected_paise else None

    return eventually(check)


def _create_order_for_links(owner: Account, customer: dict, item: dict) -> OrderOut:
    """Create an order once its customer/item writes are visible."""
    # POSTs commit after the response is sent, so wait until the order insert
    # can actually see the freshly created customer and item.
    owner.client.wait_for_status(
        "GET", f"/api/v1/m/{owner.merchant_id}/customers/{customer['id']}", 200
    )
    owner.client.wait_for_status(
        "GET", f"/api/v1/m/{owner.merchant_id}/catalog/items/{item['id']}", 200
    )
    order = parse(
        OrderOut,
        owner.client.post(
            f"/api/v1/m/{owner.merchant_id}/orders",
            json={
                "customer_id": customer["id"],
                "lines": [{"catalog_item_id": item["id"], "qty": 1}],
            },
            expected=201,
        ),
    )
    owner.client.wait_for_status(
        "GET", f"/api/v1/m/{owner.merchant_id}/orders/{order.id}", 200
    )
    return order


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


def test_expense_can_link_order_and_customer_and_shows_on_order(
    owner: Account, staff: Account, create_item, create_customer
) -> None:
    customer = create_customer(name="Ravi Link")
    other_customer = create_customer(name="Sita Link")
    item = create_item(name="Link Item", base_price_paise=10000)
    order = _create_order_for_links(owner, customer, item)

    # Linking an order fills the customer from that order.
    created = owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/money/entries",
        json={
            "entry_type": "expense",
            "amount_paise": 2500,
            "payment_mode": "cash",
            "order_id": order.id,
        },
        expected=201,
    ).json()
    assert created["entry_type"] == "expense"
    assert created["order_id"] == order.id
    assert created["customer_id"] == customer["id"]
    assert created["order_number"] == order.order_number
    assert created["order_status"] == order.order_status
    assert created["customer_name"] == "Ravi Link"

    # A customer that does not match the order is rejected.
    mismatch = owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/money/entries",
        json={
            "entry_type": "expense",
            "amount_paise": 1000,
            "payment_mode": "cash",
            "order_id": order.id,
            "customer_id": other_customer["id"],
        },
        expected=422,
    )
    assert problem(mismatch).code == "MONEY_ENTRY_CUSTOMER_MISMATCH"

    # Unknown links are rejected.
    assert (
        problem(
            owner.client.post(
                f"/api/v1/m/{owner.merchant_id}/money/entries",
                json={
                    "entry_type": "expense",
                    "amount_paise": 1000,
                    "payment_mode": "cash",
                    "order_id": str(uuid.uuid4()),
                },
                expected=404,
            )
        ).code
        == "ORDER_NOT_FOUND"
    )
    assert (
        problem(
            owner.client.post(
                f"/api/v1/m/{owner.merchant_id}/money/entries",
                json={
                    "entry_type": "expense",
                    "amount_paise": 1000,
                    "payment_mode": "cash",
                    "customer_id": str(uuid.uuid4()),
                },
                expected=404,
            )
        ).code
        == "CUSTOMER_NOT_FOUND"
    )

    # A customer-only expense links without an order.
    customer_only = owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/money/entries",
        json={
            "entry_type": "expense",
            "amount_paise": 1500,
            "payment_mode": "upi",
            "customer_id": customer["id"],
        },
        expected=201,
    ).json()
    assert customer_only["order_id"] is None
    assert customer_only["customer_id"] == customer["id"]
    assert customer_only["customer_name"] == "Ravi Link"

    # Listing filters by the linked order and returns the joined labels.
    listed = owner.client.wait_for(
        "GET",
        f"/api/v1/m/{owner.merchant_id}/money/entries",
        lambda body: [row["id"] for row in body.get("items", [])] == [created["id"]],
        params={"order_id": order.id},
    ).json()
    assert [row["id"] for row in listed["items"]] == [created["id"]]

    # Owner sees linked expenses on the order for reconciliation.
    detail = owner.client.get(
        f"/api/v1/m/{owner.merchant_id}/orders/{order.id}", expected=200
    ).json()
    assert [row["id"] for row in detail["expenses"]] == [created["id"]]
    assert detail["expenses"][0]["amount_paise"] == 2500

    # Staff can read the order but not the money ledger: no expenses leak.
    staff_detail = staff.client.get(
        f"/api/v1/m/{owner.merchant_id}/orders/{order.id}", expected=200
    ).json()
    assert staff_detail["expenses"] == []


def test_expense_can_link_a_cancelled_order(
    owner: Account, create_item, create_customer
) -> None:
    customer = create_customer(name="Cancel Link")
    item = create_item(name="Cancel Link Item", base_price_paise=5000)
    order = _create_order_for_links(owner, customer, item)
    order_path = f"/api/v1/m/{owner.merchant_id}/orders/{order.id}"
    owner.client.post(
        f"{order_path}/actions/cancel",
        json={"reason": "Customer changed mind"},
        expected=200,
    )
    owner.client.wait_for(
        "GET", order_path, lambda body: body.get("order_status") == "cancelled"
    )

    # Cancelled orders are allowed; the UI shows a warning instead of blocking.
    created = owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/money/entries",
        json={
            "entry_type": "expense",
            "amount_paise": 700,
            "payment_mode": "cash",
            "order_id": order.id,
        },
        expected=201,
    ).json()
    assert created["order_id"] == order.id
    assert created["order_status"] == "cancelled"


def test_money_in_can_link_order_and_customer_and_shows_on_order(
    owner: Account, create_item, create_customer
) -> None:
    customer = create_customer(name="Meera Income")
    item = create_item(name="Income Link Item", base_price_paise=10000)
    order = _create_order_for_links(owner, customer, item)

    created = owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/money/entries",
        json={
            "entry_type": "other_income",
            "amount_paise": 3000,
            "payment_mode": "upi",
            "order_id": order.id,
        },
        expected=201,
    ).json()
    assert created["entry_type"] == "other_income"
    assert created["order_id"] == order.id
    assert created["customer_id"] == customer["id"]
    assert created["order_number"] == order.order_number
    assert created["customer_name"] == "Meera Income"

    detail = owner.client.get(
        f"/api/v1/m/{owner.merchant_id}/orders/{order.id}", expected=200
    ).json()
    assert [row["id"] for row in detail["expenses"]] == [created["id"]]
    assert detail["expenses"][0]["entry_type"] == "other_income"


def test_money_category_must_match_entry_direction(owner: Account) -> None:
    category = owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/money/categories",
        json={"entry_type": "expense", "name": f"Out only {uuid.uuid4().hex[:6]}"},
        expected=201,
    ).json()
    rejected = owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/money/entries",
        json={
            "entry_type": "other_income",
            "amount_paise": 1000,
            "payment_mode": "cash",
            "category_id": category["id"],
        },
        expected=422,
    )
    assert problem(rejected).code == "MONEY_CATEGORY_TYPE_MISMATCH"


def test_money_categories_are_separate_per_direction(owner: Account) -> None:
    name = f"Delivery {uuid.uuid4().hex[:6]}"
    base = f"/api/v1/m/{owner.merchant_id}/money/categories"

    out_category = owner.client.post(
        base,
        json={"entry_type": "expense", "name": name},
        expected=201,
    ).json()
    in_category = owner.client.post(
        base,
        json={"entry_type": "other_income", "name": name},
        expected=201,
    ).json()

    assert out_category["entry_type"] == "expense"
    assert in_category["entry_type"] == "other_income"
    assert out_category["id"] != in_category["id"]

    duplicate_out = owner.client.post(
        base,
        json={"entry_type": "expense", "name": name},
        expected=409,
    )
    assert problem(duplicate_out).code == "MONEY_CATEGORY_EXISTS"

    rows = owner.client.get(base, expected=200).json()
    matching = {row["entry_type"] for row in rows if row["name"] == name}
    assert matching == {"expense", "other_income"}


def test_money_in_is_separate_and_counts_as_cash_in(owner: Account) -> None:
    income = owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/money/entries",
        json={"entry_type": "other_income", "amount_paise": 4000, "payment_mode": "cash"},
        expected=201,
    ).json()
    assert income["entry_type"] == "other_income"

    cashflow = _cashflow_with_in(owner, 4000)
    assert cashflow.other_income_paise == 4000
    assert cashflow.total_cash_in_paise == 4000
    assert cashflow.total_cash_out_paise == 0

    owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/money/entries",
        json={"entry_type": "expense", "amount_paise": 1500, "payment_mode": "cash"},
        expected=201,
    )
    after = _cashflow_with_out(owner, 1500)
    assert after.other_income_paise == 4000
    assert after.total_cash_in_paise == 4000
    assert after.total_cash_out_paise == 1500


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
