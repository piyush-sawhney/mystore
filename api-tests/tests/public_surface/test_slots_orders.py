"""Slot availability, public order requests, blocklist and double-booking."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor

from api_tests.accounts import Account, unique_phone
from api_tests.client import ApiClient
from api_tests.contracts import PublicOrder, parse, problem
from api_tests.retry import eventually

ALL_WEEK = {
    day: {"open": "00:00", "close": "23:59"}
    for day in ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
}


def _place_order(client: ApiClient, slug: str, phone: str, lines: list[dict]):
    return client.post(
        f"/api/v1/public/s/{slug}/orders",
        json={"buyer_name": "Ravi Kumar", "buyer_phone": phone, "lines": lines},
    )


def test_public_order_request_and_tracking(
    api: ApiClient, owner: Account, create_item
) -> None:
    item = create_item(name="Chai Flask", base_price_paise=25000)
    phone = unique_phone()

    created = api.post(
        f"/api/v1/public/s/{owner.slug}/orders",
        json={
            "buyer_name": "Ravi Kumar",
            "buyer_phone": phone,
            "customer_note": "Less sugar",
            "lines": [{"item_id": item["id"], "qty": 2}],
        },
        expected=201,
    )
    payload = created.json()
    assert payload["order_status"] == "requested"
    assert payload["grand_total_paise"] == 50000
    assert payload["merchant"]["slug"] == owner.slug

    tracking = parse(
        PublicOrder,
        api.get(f"/api/v1/public/o/{payload['public_token']}", expected=200),
    )
    assert tracking.order_number == payload["order_number"]
    assert tracking.payment_status == "unpaid"
    assert tracking.balance_due_paise == tracking.grand_total_paise
    assert tracking.items[0]["name"] == "Chai Flask"
    assert tracking.items[0]["qty"] == 2.0
    assert tracking.merchant["slug"] == owner.slug


def test_blocked_customer_cannot_order(api: ApiClient, owner: Account, create_item) -> None:
    item = create_item(name="Gift Wrap", base_price_paise=2000)
    phone = unique_phone()
    customer = owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/customers",
        json={"name": "Blocked Buyer", "phone": phone},
        expected=201,
    ).json()
    owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/customers/{customer['id']}/block",
        json={"blocked": True, "reason": "Repeated non-payment"},
        expected=200,
    )

    rejected = api.post(
        f"/api/v1/public/s/{owner.slug}/orders",
        json={
            "buyer_name": "Blocked Buyer",
            "buyer_phone": phone,
            "lines": [{"item_id": item["id"], "qty": 1}],
        },
        expected=409,
    )
    assert problem(rejected).code == "ORDER_REJECTED"


def test_concurrent_double_booking_only_one_wins(
    api: ApiClient, owner: Account, create_item
) -> None:
    owner.client.patch(
        f"/api/v1/m/{owner.merchant_id}/settings",
        json={
            "merchant": {"feature_flags": {"services": True, "slots": True}},
            "storefront": {"weekly_hours": ALL_WEEK},
        },
        expected=200,
    )
    item = create_item(
        name="Haircut",
        base_price_paise=20000,
        fulfillment_type="service",
        timing_mode="exact_slot",
        duration_mins=30,
        max_bookings_per_slot=1,
    )
    def _slots():
        response = api.get(f"/api/v1/public/s/{owner.slug}/items/{item['slug']}/slots", params={"days": 2})
        if response.status_code != 200:
            return None
        return response.json()["slots"] or None

    slots = eventually(_slots)
    assert slots, "expected at least one generated slot"
    slot = slots[0]

    phone = unique_phone()
    line = {
        "item_id": item["id"],
        "qty": 1,
        "timing_mode": "exact_slot",
        "starts_at": slot["starts_at"],
        "ends_at": slot["ends_at"],
    }

    clients = [api.fork(), api.fork()]
    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            responses = list(
                pool.map(
                    lambda client: _place_order(client, owner.slug, phone, [line]),
                    clients,
                )
            )
    finally:
        for client in clients:
            client.close()

    statuses = sorted(response.status_code for response in responses)
    assert statuses == [201, 409], [response.text for response in responses]
    loser = next(response for response in responses if response.status_code == 409)
    assert problem(loser).code == "SLOT_UNAVAILABLE"
