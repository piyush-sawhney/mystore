"""Digital Parchi: tracking, gated digital delivery, claim caps, printable bill."""

from __future__ import annotations

import uuid

from api_tests.accounts import Account, unique_phone
from api_tests.client import ApiClient
from api_tests.contracts import PublicOrder, parse, problem
from api_tests.retry import eventually


def _unique_upi() -> str:
    return f"parchi{uuid.uuid4().hex[:10]}@okaxis"


def _request_order(api: ApiClient, owner: Account, item: dict) -> dict:
    api.wait_for_status(
        "GET", f"/api/v1/public/s/{owner.slug}/items/{item['slug']}", 200
    )
    return api.post(
        f"/api/v1/public/s/{owner.slug}/orders",
        json={
            "buyer_name": "Asha Verma",
            "buyer_phone": unique_phone(),
            "lines": [{"item_id": item["id"], "qty": 1}],
        },
        expected=201,
    ).json()


def _workspace_order(owner: Account, order_number: str) -> dict:
    listing = owner.client.get(
        f"/api/v1/m/{owner.merchant_id}/orders",
        params={"q": order_number},
        expected=200,
    ).json()
    order_id = listing["items"][0]["id"]
    return owner.client.get(
        f"/api/v1/m/{owner.merchant_id}/orders/{order_id}", expected=200
    ).json()


def test_verified_payment_unlocks_digital_delivery(
    api: ApiClient, owner: Account, create_item
) -> None:
    file_url = "https://files.example.com/guide.pdf"
    owner.client.patch(
        f"/api/v1/m/{owner.merchant_id}/settings",
        json={"finance": {"upi_id": _unique_upi(), "upi_payee_name": "Sharma Kirana"}},
        expected=200,
    )
    item = create_item(
        name="Digital Guide",
        base_price_paise=49900,
        fulfillment_type="digital",
        digital_delivery_type="external_link",
        digital_delivery_url=file_url,
        digital_instructions="Download once after payment.",
    )
    created = _request_order(api, owner, item)
    token = created["public_token"]

    before = parse(PublicOrder, api.get(f"/api/v1/public/o/{token}", expected=200))
    assert before.payment_status == "unpaid"
    assert before.items[0]["digital_delivery"] is None
    assert before.upi_link and before.upi_link.startswith("upi://pay")

    claim = api.post(
        f"/api/v1/public/o/{token}/claim",
        json={
            "amount_paise": before.grand_total_paise,
            "payment_mode": "upi",
            "utr_reference": "UTR-TEST-0001",
        },
        expected=201,
    )
    assert claim.json()["order_number"] == before.order_number

    order = _workspace_order(owner, before.order_number)
    claimed = next(payment for payment in order["payments"] if payment["status"] == "claimed")
    owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/orders/{order['id']}/payments/{claimed['id']}/verify",
        json={"utr_reference": "UTR-TEST-0001"},
        expected=200,
    )

    def paid_order() -> PublicOrder | None:
        current = parse(PublicOrder, api.get(f"/api/v1/public/o/{token}", expected=200))
        return current if current.payment_status == "paid" else None

    after = eventually(paid_order)
    assert after.balance_due_paise == 0
    assert after.items[0]["digital_delivery"]["url"] == file_url

    bill = api.get(f"/o/{token}/bill", expected=200)
    assert bill.headers["content-type"].startswith("text/html")


def test_payment_claim_cap_is_enforced(api: ApiClient, owner: Account, create_item) -> None:
    item = create_item(name="Repair Deposit", base_price_paise=10000)
    created = _request_order(api, owner, item)
    token = created["public_token"]

    for index in range(3):
        api.post(
            f"/api/v1/public/o/{token}/claim",
            json={
                "amount_paise": 100 + index,
                "payment_mode": "upi",
                "utr_reference": f"UTR-CAP-{index}",
            },
            expected=201,
        )

    fourth = api.post(
        f"/api/v1/public/o/{token}/claim",
        json={"amount_paise": 100, "payment_mode": "upi"},
        expected=409,
    )
    assert problem(fourth).code == "TOO_MANY_PENDING_CLAIMS"
