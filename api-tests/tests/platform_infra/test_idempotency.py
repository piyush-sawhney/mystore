"""Zero-Redis idempotency: replay, payload mismatch, concurrent duplicates."""

from __future__ import annotations

import uuid
from concurrent.futures import ThreadPoolExecutor

from api_tests.accounts import Account, unique_phone
from api_tests.contracts import problem


def test_idempotency_key_replays_and_rejects_a_different_payload(
    owner: Account, cleanup
) -> None:
    key = f"idem-{uuid.uuid4().hex}"
    path = f"/api/v1/m/{owner.merchant_id}/customers"
    payload = {"name": f"Idem {uuid.uuid4().hex[:6]}", "phone": unique_phone()}

    first = owner.client.post(
        path, json=payload, headers={"Idempotency-Key": key}, expected=201
    )
    cleanup.add(owner.client.delete, f"{path}/{first.json()['id']}", expected={200, 404})

    second = owner.client.post(
        path, json=payload, headers={"Idempotency-Key": key}, expected=201
    )
    assert second.headers.get("idempotency-replayed") == "true"
    assert second.json()["id"] == first.json()["id"]

    mismatch = owner.client.post(
        path,
        json={**payload, "name": "Different payload"},
        headers={"Idempotency-Key": key},
        expected=422,
    )
    assert problem(mismatch).code == "IDEMPOTENCY_KEY_REUSED"


def test_concurrent_same_key_creates_one_customer(owner: Account, cleanup) -> None:
    key = f"idem-{uuid.uuid4().hex}"
    path = f"/api/v1/m/{owner.merchant_id}/customers"
    payload = {"name": f"Race {uuid.uuid4().hex[:6]}", "phone": unique_phone()}

    clients = [owner.client.fork(owner.tokens.access_token) for _ in range(2)]
    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            responses = list(
                pool.map(
                    lambda client: client.post(
                        path, json=payload, headers={"Idempotency-Key": key}
                    ),
                    clients,
                )
            )
    finally:
        for client in clients:
            client.close()

    assert all(response.status_code in {201, 409} for response in responses), [
        response.text for response in responses
    ]
    winners = [response for response in responses if response.status_code == 201]
    assert winners
    created_ids = {response.json()["id"] for response in winners}
    assert len(created_ids) == 1
    cleanup.add(owner.client.delete, f"{path}/{created_ids.pop()}", expected={200, 404})

    listing = owner.client.get(
        path, params={"q": payload["name"]}, expected=200
    ).json()
    assert listing["total"] == 1
