"""Khata: phone normalization, immutable ledger, reversal, merge and blocking."""

from __future__ import annotations

from api_tests.accounts import Account
from api_tests.contracts import KhataSummary, LedgerStatement, parse, problem


def _ledger(owner: Account, customer_id: str, **payload: object):
    return owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/customers/{customer_id}/ledger",
        json=payload,
    )


def test_phone_normalization_duplicate_and_ledger_math(owner: Account, create_customer) -> None:
    customer = create_customer(name="Ramesh", phone="98111 22334")
    assert customer["phone"] == "+919811122334"

    duplicate = owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/customers",
        json={"name": "Other Ramesh", "phone": "+919811122334"},
        expected=409,
    )
    assert problem(duplicate).code == "CUSTOMER_PHONE_EXISTS"

    gave = _ledger(
        owner, customer["id"], kind="you_gave", amount_paise=10000, payment_mode="cash"
    )
    assert gave.status_code == 201, gave.text
    got = _ledger(
        owner, customer["id"], kind="you_got", amount_paise=4000, payment_mode="upi"
    )
    assert got.status_code == 201, got.text

    statement = parse(
        LedgerStatement,
        owner.client.wait_for(
            "GET",
            f"/api/v1/m/{owner.merchant_id}/customers/{customer['id']}/ledger",
            lambda body: (body.get("customer") or {}).get("balance_paise") == 6000,
        ),
    )
    assert statement.customer.balance_paise == 6000
    assert statement.total == 2
    assert sorted(entry.signed_amount_paise for entry in statement.entries) == [-4000, 10000]

    khata = parse(
        KhataSummary,
        owner.client.get(f"/api/v1/m/{owner.merchant_id}/khata/summary", expected=200),
    )
    assert khata.total_receivable_paise == 6000
    assert khata.customers_with_dues_count == 1

    voided = owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/customers/{customer['id']}/ledger/{got.json()['id']}/void",
        json={"note": "Wrong entry"},
        expected=200,
    )
    assert voided.json()["balance_after_paise"] == 10000

    again = owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/customers/{customer['id']}/ledger/{got.json()['id']}/void",
        json={"note": "Wrong entry"},
        expected=409,
    )
    assert problem(again).code == "LEDGER_ENTRY_ALREADY_VOIDED"

    after_void = owner.client.wait_for(
        "GET",
        f"/api/v1/m/{owner.merchant_id}/customers/{customer['id']}",
        lambda body: body.get("balance_paise") == 10000,
    )
    assert after_void.json()["balance_paise"] == 10000


def test_merge_moves_balance_and_archives_source(owner: Account, create_customer) -> None:
    source = create_customer(name="Source")
    target = create_customer(name="Target")
    _ledger(owner, source["id"], kind="you_gave", amount_paise=5000)
    owner.client.wait_for(
        "GET",
        f"/api/v1/m/{owner.merchant_id}/customers/{source['id']}",
        lambda body: body.get("balance_paise") == 5000,
    )

    merged = owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/customers/merge",
        json={"source_customer_id": source["id"], "target_customer_id": target["id"]},
        expected=200,
    ).json()
    assert merged["target_customer_id"] == target["id"]
    assert merged["source_balance_paise"] == 5000
    assert merged["merged_entries"] >= 1

    target_after = owner.client.wait_for(
        "GET",
        f"/api/v1/m/{owner.merchant_id}/customers/{target['id']}",
        lambda body: body.get("balance_paise") == 5000,
    ).json()
    assert target_after["balance_paise"] == 5000

    source_after = owner.client.get(
        f"/api/v1/m/{owner.merchant_id}/customers/{source['id']}", expected=200
    ).json()
    assert source_after["merged_into_customer_id"] == target["id"]


def test_block_toggle_and_whatsapp_reminder(owner: Account, create_customer) -> None:
    customer = create_customer(name="Suresh")
    gave = _ledger(owner, customer["id"], kind="you_gave", amount_paise=2500)
    assert gave.status_code == 201, gave.text

    # The ledger write commits after its response is sent; poll until the
    # reminder endpoint sees the dues instead of racing the commit.
    reminder = owner.client.wait_for_status(
        "GET",
        f"/api/v1/m/{owner.merchant_id}/customers/{customer['id']}/reminder",
        200,
    ).json()
    assert reminder["whatsapp_url"].startswith("https://wa.me/")
    assert "25" in reminder["message"]

    blocked = owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/customers/{customer['id']}/block",
        json={"blocked": True, "reason": "No response"},
        expected=200,
    )
    assert blocked.json()["is_blocked"] is True

    unblocked = owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/customers/{customer['id']}/block",
        json={"blocked": False},
        expected=200,
    )
    assert unblocked.json()["is_blocked"] is False
