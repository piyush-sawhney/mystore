"""Order lifecycle: stock, Khata sync, payments, GST totals, invoice lock."""

from __future__ import annotations

from api_tests.accounts import Account, unique_phone
from api_tests.client import ApiClient
from api_tests.contracts import OrderOut, parse, problem
from api_tests.retry import eventually

ALL_WEEK = {
    day: {"open": "00:00", "close": "23:59"}
    for day in ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
}


def _create_order(owner: Account, payload: dict):
    return owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/orders", json=payload
    )


def test_order_flow_stock_khata_payment_and_invoice_lock(
    owner: Account, create_item, create_customer
) -> None:
    customer = create_customer(name="Meena")
    item = create_item(name="Steel Dabba", base_price_paise=10000, track_inventory=True, stock_qty=10)

    created = _create_order(
        owner,
        {
            "customer_id": customer["id"],
            "lines": [{"catalog_item_id": item["id"], "qty": 2}],
        },
    )
    assert created.status_code == 201, created.text
    order = parse(OrderOut, created)
    assert order.order_status == "accepted"
    assert order.grand_total_paise == 20000
    assert order.payment_status == "unpaid"

    item_path = f"/api/v1/m/{owner.merchant_id}/catalog/items/{item['id']}"
    assert owner.client.get(item_path, expected=200).json()["stock_qty"] == 8
    assert (
        owner.client.get(
            f"/api/v1/m/{owner.merchant_id}/customers/{customer['id']}", expected=200
        ).json()["balance_paise"]
        == 20000
    )

    payment = owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/orders/{order.id}/payments",
        json={"amount_paise": 20000, "payment_mode": "cash"},
        expected=200,
    ).json()
    assert payment["status"] == "verified"

    # The payment POST returns before its transaction commits (FastAPI
    # teardown), so poll until the committed payment_status is visible.
    paid = parse(
        OrderOut,
        owner.client.wait_for(
            "GET",
            f"/api/v1/m/{owner.merchant_id}/orders/{order.id}",
            lambda body: body.get("payment_status") == "paid",
        ),
    )
    assert paid.payment_status == "paid"
    assert paid.paid_paise == 20000
    assert paid.balance_due_paise == 0

    # Invoices can only be created through the mark-completed flow.
    completed = owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/orders/{order.id}/actions/complete",
        json={},
        expected=200,
    ).json()
    assert completed["order_status"] == "completed"

    invoiced = owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/orders/{order.id}/invoice",
        json={"is_gst_invoice": False},
        expected=200,
    ).json()
    assert invoiced["invoice_number"]

    locked = owner.client.patch(
        f"/api/v1/m/{owner.merchant_id}/orders/{order.id}",
        json={"buyer_name": "Changed After Invoice"},
        expected=409,
    )
    assert problem(locked).code == "ORDER_NOT_EDITABLE"

    # The Order Note is the one field that stays editable after invoicing.
    noted = owner.client.patch(
        f"/api/v1/m/{owner.merchant_id}/orders/{order.id}",
        json={"customer_note": "gate delivery"},
        expected=200,
    )
    assert noted.json()["customer_note"] == "gate delivery"
    assert noted.json()["invoice_number"] == invoiced["invoice_number"]


def test_cancel_restores_stock_and_khata(owner: Account, create_item, create_customer) -> None:
    customer = create_customer(name="Ganesh")
    item = create_item(name="Lunch Box", base_price_paise=8000, track_inventory=True, stock_qty=5)

    order = parse(
        OrderOut,
        _create_order(
            owner,
            {
                "customer_id": customer["id"],
                "lines": [{"catalog_item_id": item["id"], "qty": 2}],
            },
        ),
    )
    item_path = f"/api/v1/m/{owner.merchant_id}/catalog/items/{item['id']}"
    assert owner.client.get(item_path, expected=200).json()["stock_qty"] == 3

    canceled = owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/orders/{order.id}/actions/cancel",
        json={"reason": "Customer changed mind"},
        expected=200,
    )
    assert canceled.json()["order_status"] == "cancelled"
    assert owner.client.get(item_path, expected=200).json()["stock_qty"] == 5
    assert (
        owner.client.get(
            f"/api/v1/m/{owner.merchant_id}/customers/{customer['id']}", expected=200
        ).json()["balance_paise"]
        == 0
    )


def test_cancel_then_restore_reapplies_stock_and_khata(
    owner: Account, create_item, create_customer
) -> None:
    customer = create_customer(name="Rohit")
    item = create_item(
        name="Tiffin Box", base_price_paise=8000, track_inventory=True, stock_qty=6
    )
    order = parse(
        OrderOut,
        _create_order(
            owner,
            {
                "customer_id": customer["id"],
                "lines": [{"catalog_item_id": item["id"], "qty": 2}],
            },
        ),
    )
    order_path = f"/api/v1/m/{owner.merchant_id}/orders/{order.id}"
    item_path = f"/api/v1/m/{owner.merchant_id}/catalog/items/{item['id']}"
    customer_path = f"/api/v1/m/{owner.merchant_id}/customers/{customer['id']}"
    assert owner.client.get(item_path, expected=200).json()["stock_qty"] == 4

    cancelled = owner.client.post(
        f"{order_path}/actions/cancel",
        json={"reason": "Cancelled by mistake"},
        expected=200,
    ).json()
    assert cancelled["order_status"] == "cancelled"
    assert cancelled["cancelled_from_status"] == "accepted"
    assert cancelled["cancelled_khata_paise"] == 16000
    assert owner.client.get(item_path, expected=200).json()["stock_qty"] == 6
    assert owner.client.get(customer_path, expected=200).json()["balance_paise"] == 0

    restored = owner.client.post(
        f"{order_path}/actions/restore", json={}, expected=200
    ).json()
    assert restored["order_status"] == "accepted"
    assert restored["canceled_at"] is None
    assert restored["cancelled_from_status"] is None
    assert restored["cancelled_khata_paise"] == 0
    assert restored["billed_to_khata_paise"] == 16000
    assert owner.client.get(item_path, expected=200).json()["stock_qty"] == 4
    assert owner.client.get(customer_path, expected=200).json()["balance_paise"] == 16000

    again = owner.client.post(
        f"{order_path}/actions/restore", json={}, expected=409
    )
    assert problem(again).code == "ORDER_STATE_INVALID"


def test_restore_cancelled_request_returns_to_requested(
    owner: Account, create_item, create_customer
) -> None:
    customer = create_customer(name="Neha")
    item = create_item(
        name="Samosa Box", base_price_paise=5000, track_inventory=True, stock_qty=5
    )
    requested = parse(
        OrderOut,
        _create_order(
            owner,
            {
                "accepted": False,
                "customer_id": customer["id"],
                "lines": [{"catalog_item_id": item["id"], "qty": 1}],
            },
        ),
    )
    order_path = f"/api/v1/m/{owner.merchant_id}/orders/{requested.id}"
    item_path = f"/api/v1/m/{owner.merchant_id}/catalog/items/{item['id']}"

    owner.client.post(
        f"{order_path}/actions/cancel",
        json={"reason": "Request not needed"},
        expected=200,
    )
    restored = owner.client.post(
        f"{order_path}/actions/restore", json={}, expected=200
    ).json()
    assert restored["order_status"] == "requested"
    assert restored["accepted_at"] is None
    assert restored["canceled_at"] is None
    assert owner.client.get(item_path, expected=200).json()["stock_qty"] == 5


def test_credited_cancelled_order_cannot_be_restored(
    owner: Account, create_item, create_customer
) -> None:
    customer = create_customer(name="Vikas")
    item = create_item(
        name="Invoice Item", base_price_paise=7000, track_inventory=True, stock_qty=4
    )
    order = parse(
        OrderOut,
        _create_order(
            owner,
            {
                "customer_id": customer["id"],
                "lines": [{"catalog_item_id": item["id"], "qty": 1}],
            },
        ),
    )
    order_path = f"/api/v1/m/{owner.merchant_id}/orders/{order.id}"
    item_path = f"/api/v1/m/{owner.merchant_id}/catalog/items/{item['id']}"
    customer_path = f"/api/v1/m/{owner.merchant_id}/customers/{customer['id']}"

    owner.client.post(f"{order_path}/actions/complete", json={}, expected=200)
    invoiced = owner.client.post(
        f"{order_path}/invoice", json={"is_gst_invoice": False}, expected=200
    ).json()
    assert invoiced["invoice_number"]
    owner.client.post(f"{order_path}/actions/uncomplete", json={}, expected=200)
    cancelled = owner.client.post(
        f"{order_path}/actions/cancel",
        json={"reason": "Customer did not pay"},
        expected=200,
    ).json()
    assert cancelled["order_status"] == "cancelled"
    assert cancelled["credit_note_number"]

    refused = owner.client.post(
        f"{order_path}/actions/restore", json={}, expected=409
    )
    assert problem(refused).code == "ORDER_NOT_RESTORABLE"
    after = owner.client.get(order_path, expected=200).json()
    assert after["order_status"] == "cancelled"
    assert after["credit_note_number"] == cancelled["credit_note_number"]
    assert owner.client.get(item_path, expected=200).json()["stock_qty"] == 4
    assert owner.client.get(customer_path, expected=200).json()["balance_paise"] == 0


def test_restore_reacquires_slot_and_refuses_taken_slot(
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
        name="Consultation",
        base_price_paise=20000,
        fulfillment_type="service",
        timing_mode="exact_slot",
        duration_mins=30,
        max_bookings_per_slot=1,
    )

    def _slots():
        response = api.get(
            f"/api/v1/public/s/{owner.slug}/items/{item['slug']}/slots",
            params={"days": 2},
        )
        if response.status_code != 200:
            return None
        return response.json()["slots"] or None

    slot = eventually(_slots)[0]
    created = api.post(
        f"/api/v1/public/s/{owner.slug}/orders",
        json={
            "buyer_name": "Slot Customer",
            "buyer_phone": unique_phone(),
            "lines": [
                {
                    "item_id": item["id"],
                    "qty": 1,
                    "timing_mode": "exact_slot",
                    "starts_at": slot["starts_at"],
                    "ends_at": slot["ends_at"],
                }
            ],
        },
        expected=201,
    ).json()
    order_path = f"/api/v1/m/{owner.merchant_id}/orders/{created['order_id']}"
    accepted = owner.client.post(
        f"{order_path}/actions/accept", json={}, expected=200
    ).json()
    assert accepted["order_status"] == "accepted"
    assert accepted["bookings"][0]["booking_status"] == "confirmed"

    cancelled = owner.client.post(
        f"{order_path}/actions/cancel", json={"reason": "Mistake"}, expected=200
    ).json()
    assert cancelled["order_status"] == "cancelled"
    assert cancelled["bookings"][0]["booking_status"] == "released"

    restored = owner.client.post(
        f"{order_path}/actions/restore", json={}, expected=200
    ).json()
    assert restored["order_status"] == "accepted"
    assert restored["bookings"][0]["booking_status"] == "confirmed"

    # Once cancelled, the slot is released. If another order takes it, restore
    # must fail atomically instead of double-booking the resource.
    owner.client.post(
        f"{order_path}/actions/cancel", json={"reason": "Mistake again"}, expected=200
    )
    api.post(
        f"/api/v1/public/s/{owner.slug}/orders",
        json={
            "buyer_name": "Next Customer",
            "buyer_phone": unique_phone(),
            "lines": [
                {
                    "item_id": item["id"],
                    "qty": 1,
                    "timing_mode": "exact_slot",
                    "starts_at": slot["starts_at"],
                    "ends_at": slot["ends_at"],
                }
            ],
        },
        expected=201,
    )
    refused = owner.client.post(
        f"{order_path}/actions/restore", json={}, expected=409
    )
    assert problem(refused).code == "SLOT_UNAVAILABLE"
    after = owner.client.get(order_path, expected=200).json()
    assert after["order_status"] == "cancelled"
    assert after["bookings"][0]["booking_status"] == "released"


def test_complete_order_keeps_payment_and_invoice_independent(
    owner: Account, create_item, create_customer
) -> None:
    customer = create_customer(name="Meena")
    item = create_item(
        name="Steel Dabba", base_price_paise=10000, track_inventory=True, stock_qty=10
    )
    order = parse(
        OrderOut,
        _create_order(
            owner,
            {
                "customer_id": customer["id"],
                "lines": [{"catalog_item_id": item["id"], "qty": 2}],
            },
        ),
    )
    item_path = f"/api/v1/m/{owner.merchant_id}/catalog/items/{item['id']}"
    customer_path = f"/api/v1/m/{owner.merchant_id}/customers/{customer['id']}"
    order_path = f"/api/v1/m/{owner.merchant_id}/orders/{order.id}"
    assert owner.client.get(item_path, expected=200).json()["stock_qty"] == 8

    completed = owner.client.post(
        f"{order_path}/actions/complete", json={}, expected=200
    ).json()
    assert completed["order_status"] == "completed"
    assert completed["completed_at"] is not None
    assert completed["payment_status"] == "unpaid"
    assert completed["invoice_number"] is None

    # Completing is a fulfilment milestone, not a second stock or Khata event.
    assert owner.client.get(item_path, expected=200).json()["stock_qty"] == 8
    assert owner.client.get(customer_path, expected=200).json()["balance_paise"] == 20000

    listed = owner.client.get(
        f"/api/v1/m/{owner.merchant_id}/orders",
        params={"order_status": "completed"},
        expected=200,
    ).json()
    assert [row["id"] for row in listed["items"]] == [order.id]
    assert listed["counts"]["completed"] == 1
    assert listed["counts"]["accepted"] == 0

    # A completed order is closed for fulfilment edits and cancellation.
    locked = owner.client.patch(order_path, json={"buyer_name": "Changed"}, expected=409)
    assert problem(locked).code == "ORDER_NOT_EDITABLE"
    noted = owner.client.patch(order_path, json={"customer_note": "Delivered"}, expected=200)
    assert noted.json()["customer_note"] == "Delivered"
    not_cancellable = owner.client.post(
        f"{order_path}/actions/cancel", json={"reason": "Too late"}, expected=409
    )
    assert problem(not_cancellable).code == "ORDER_STATE_INVALID"

    # Money can arrive after completion, and a later void never rewrites the
    # completed status.
    payment = owner.client.post(
        f"{order_path}/payments",
        json={"amount_paise": 20000, "payment_mode": "cash"},
        expected=200,
    ).json()
    paid = owner.client.wait_for(
        "GET", order_path, lambda body: body.get("payment_status") == "paid"
    ).json()
    assert paid["order_status"] == "completed"
    assert paid["paid_paise"] == 20000

    owner.client.post(
        f"{order_path}/payments/{payment['id']}/void",
        json={"reason": "Wrong payment entry"},
        expected=200,
    )
    voided = owner.client.wait_for(
        "GET", order_path, lambda body: body.get("payment_status") == "unpaid"
    ).json()
    assert voided["order_status"] == "completed"
    assert voided["paid_paise"] == 0

    # Invoicing after completion is allowed and keeps the completed status and
    # frozen total.
    invoiced = owner.client.post(
        f"{order_path}/invoice", json={"is_gst_invoice": False}, expected=200
    ).json()
    assert invoiced["invoice_number"]
    assert invoiced["order_status"] == "completed"
    assert invoiced["grand_total_paise"] == 20000


def test_uncomplete_order_returns_to_accepted(owner: Account, create_item) -> None:
    item = create_item(
        name="Reopen Item", base_price_paise=6000, track_inventory=True, stock_qty=5
    )
    order = parse(
        OrderOut,
        _create_order(owner, {"lines": [{"catalog_item_id": item["id"], "qty": 1}]}),
    )
    order_path = f"/api/v1/m/{owner.merchant_id}/orders/{order.id}"
    item_path = f"/api/v1/m/{owner.merchant_id}/catalog/items/{item['id']}"

    completed = owner.client.post(
        f"{order_path}/actions/complete", json={}, expected=200
    ).json()
    assert completed["order_status"] == "completed"
    assert completed["completed_at"] is not None
    assert owner.client.get(item_path, expected=200).json()["stock_qty"] == 4

    reopened = owner.client.post(
        f"{order_path}/actions/uncomplete", json={}, expected=200
    ).json()
    assert reopened["order_status"] == "accepted"
    assert reopened["completed_at"] is None
    assert reopened["invoice_number"] is None
    assert owner.client.get(item_path, expected=200).json()["stock_qty"] == 4

    refused = owner.client.post(
        f"{order_path}/actions/uncomplete", json={}, expected=409
    )
    assert problem(refused).code == "ORDER_STATE_INVALID"


def test_cancel_invoiced_order_keeps_invoice_and_can_restore(
    owner: Account, create_item
) -> None:
    item = create_item(name="Active Invoice Item", base_price_paise=7000)
    order = parse(
        OrderOut,
        _create_order(owner, {"lines": [{"catalog_item_id": item["id"], "qty": 1}]}),
    )
    order_path = f"/api/v1/m/{owner.merchant_id}/orders/{order.id}"

    owner.client.post(f"{order_path}/actions/complete", json={}, expected=200)
    invoiced = owner.client.post(
        f"{order_path}/invoice", json={"is_gst_invoice": False}, expected=200
    ).json()
    assert invoiced["invoice_number"]
    owner.client.post(f"{order_path}/actions/uncomplete", json={}, expected=200)

    cancelled = owner.client.post(
        f"{order_path}/actions/cancel",
        json={"reason": "Customer changed mind", "cancel_invoice": False},
        expected=200,
    ).json()
    assert cancelled["order_status"] == "cancelled"
    assert cancelled["invoice_number"] == invoiced["invoice_number"]
    assert cancelled["credit_note_number"] is None

    restored = owner.client.post(
        f"{order_path}/actions/restore", json={}, expected=200
    ).json()
    assert restored["order_status"] == "accepted"
    assert restored["invoice_number"] == invoiced["invoice_number"]
    assert restored["credit_note_number"] is None
    assert restored["canceled_at"] is None


def test_complete_requires_accepted_status(owner: Account, create_item) -> None:
    item = create_item(name="Unaccepted Item", base_price_paise=5000)
    requested = parse(
        OrderOut,
        _create_order(
            owner,
            {
                "accepted": False,
                "lines": [{"catalog_item_id": item["id"], "qty": 1}],
            },
        ),
    )
    assert requested.order_status == "requested"
    order_path = f"/api/v1/m/{owner.merchant_id}/orders/{requested.id}"

    refused = owner.client.post(
        f"{order_path}/actions/complete", json={}, expected=409
    )
    assert problem(refused).code == "ORDER_STATE_INVALID"

    owner.client.post(
        f"{order_path}/actions/cancel",
        json={"reason": "Not needed"},
        expected=200,
    )
    cancelled = owner.client.post(
        f"{order_path}/actions/complete", json={}, expected=409
    )
    assert problem(cancelled).code == "ORDER_STATE_INVALID"


def test_edit_order_lines_and_notes(owner: Account, create_item) -> None:
    item = create_item(name="Editable Item", base_price_paise=5000)
    order = parse(
        OrderOut,
        _create_order(owner, {"lines": [{"catalog_item_id": item["id"], "qty": 2}]}),
    )
    raw = owner.client.get(
        f"/api/v1/m/{owner.merchant_id}/orders/{order.id}", expected=200
    ).json()
    line = raw["items"][0]

    edited = owner.client.patch(
        f"/api/v1/m/{owner.merchant_id}/orders/{order.id}",
        json={
            "customer_note": "Pack tightly",
            "lines": [
                {
                    "catalog_item_id": line["catalog_item_id"],
                    "qty": 3,
                    "item_type": line["item_type"],
                    "line_discount_paise": 0,
                    "timing_mode": "none",
                }
            ],
        },
        expected=200,
    ).json()

    assert edited["customer_note"] == "Pack tightly"
    assert edited["grand_total_paise"] == 15000
    assert len(edited["items"]) == 1
    assert edited["items"][0]["qty"] == 3


def test_order_fulfillment_date_and_delivery_charge(owner: Account, create_item) -> None:
    from datetime import date, timedelta

    item = create_item(name="Delivery Item", base_price_paise=5000)
    order = parse(
        OrderOut,
        _create_order(owner, {"lines": [{"catalog_item_id": item["id"], "qty": 1}]}),
    )
    order_path = f"/api/v1/m/{owner.merchant_id}/orders/{order.id}"
    delivery_date = (date.today() + timedelta(days=3)).isoformat()

    updated = owner.client.patch(
        order_path,
        json={
            "fulfillment_mode": "at_your_place",
            "fulfillment_date": delivery_date,
            "extra_charges": [
                {
                    "label": "Delivery",
                    "charge_type": "delivery",
                    "amount_paise": 4000,
                    "is_taxable": False,
                    "tax_rate_bps": 0,
                    "is_tax_inclusive": True,
                }
            ],
        },
        expected=200,
    ).json()
    assert updated["fulfillment_mode"] == "at_your_place"
    assert updated["fulfillment_date"] == delivery_date
    assert updated["extra_charges_paise"] == 4000
    assert updated["grand_total_paise"] == 9000
    assert updated["extra_charges"][0]["charge_type"] == "delivery"

    public = owner.client.get(
        f"/api/v1/public/o/{updated['public_token']}", expected=200
    ).json()
    assert public["fulfillment_date"] == delivery_date

    cleared = owner.client.patch(
        order_path,
        json={
            "fulfillment_mode": "at_my_place",
            "fulfillment_date": None,
            "extra_charges": [],
        },
        expected=200,
    ).json()
    assert cleared["fulfillment_mode"] == "at_my_place"
    assert cleared["fulfillment_date"] is None
    assert cleared["extra_charges"] == []
    assert cleared["extra_charges_paise"] == 0
    assert cleared["grand_total_paise"] == 5000


def test_gst_delivery_charge_saves_on_order(owner: Account, create_item) -> None:
    from datetime import date, timedelta

    owner.client.patch(
        f"/api/v1/m/{owner.merchant_id}/settings",
        json={
            "finance": {
                "gst_enabled": True,
                "gstin": "27AAPFU0939F1ZV",
                "legal_name": "Sharma Kirana",
                "state_code": "27",
            }
        },
        expected=200,
    )
    item = create_item(
        name="GST Delivery Item",
        base_price_paise=10000,
        tax_rate_bps=1800,
        is_tax_inclusive=True,
    )
    order = parse(
        OrderOut,
        _create_order(
            owner,
            {
                "buyer_state_code": "27",
                "lines": [{"catalog_item_id": item["id"], "qty": 1}],
            },
        ),
    )
    order_path = f"/api/v1/m/{owner.merchant_id}/orders/{order.id}"
    delivery_date = (date.today() + timedelta(days=2)).isoformat()
    updated = owner.client.patch(
        order_path,
        json={
            "fulfillment_mode": "at_your_place",
            "fulfillment_date": delivery_date,
            "discount_type": "none",
            "discount_value": 0,
            "discount_label": None,
            "extra_charges": [
                {
                    "label": "Delivery",
                    "charge_type": "delivery",
                    "amount_paise": 4000,
                    "is_taxable": True,
                    "tax_rate_bps": 1800,
                    "is_tax_inclusive": True,
                    "hsn_sac_code": "9968",
                }
            ],
        },
        expected=200,
    ).json()
    assert updated["fulfillment_mode"] == "at_your_place"
    assert updated["fulfillment_date"] == delivery_date
    assert updated["extra_charges_paise"] == 4000
    assert updated["extra_charges"][0]["hsn_sac_code"] == "9968"


def test_gst_totals_split_intra_state_and_igst_inter_state(
    owner: Account, create_item
) -> None:
    owner.client.patch(
        f"/api/v1/m/{owner.merchant_id}/settings",
        json={
            "finance": {
                "gst_enabled": True,
                "gstin": "27AAPFU0939F1ZV",
                "legal_name": "Sharma Kirana",
                "state_code": "27",
            }
        },
        expected=200,
    )
    item = create_item(
        name="GST Item", base_price_paise=11800, tax_rate_bps=1800, is_tax_inclusive=True
    )

    intra = parse(
        OrderOut,
        _create_order(
            owner,
            {
                "buyer_state_code": "27",
                "lines": [{"catalog_item_id": item["id"], "qty": 1}],
            },
        ),
    )
    raw_intra = owner.client.get(
        f"/api/v1/m/{owner.merchant_id}/orders/{intra.id}", expected=200
    ).json()
    assert raw_intra["total_tax_paise"] == 1800
    assert raw_intra["cgst_paise"] == 900
    assert raw_intra["sgst_paise"] == 900
    assert raw_intra["igst_paise"] == 0

    inter = parse(
        OrderOut,
        _create_order(
            owner,
            {
                "buyer_state_code": "29",
                "lines": [{"catalog_item_id": item["id"], "qty": 1}],
            },
        ),
    )
    raw_inter = owner.client.get(
        f"/api/v1/m/{owner.merchant_id}/orders/{inter.id}", expected=200
    ).json()
    assert raw_inter["igst_paise"] == 1800
    assert raw_inter["cgst_paise"] == 0
    assert raw_inter["sgst_paise"] == 0


def test_filtered_due_paise_follows_status_and_due_filters(
    owner: Account, create_item
) -> None:
    item = create_item(name="Filtered Due Item", base_price_paise=10000)

    requested = parse(
        OrderOut,
        _create_order(
            owner,
            {
                "accepted": False,
                "lines": [{"catalog_item_id": item["id"], "qty": 1}],
            },
        ),
    )
    accepted = parse(
        OrderOut,
        _create_order(
            owner,
            {
                "lines": [{"catalog_item_id": item["id"], "qty": 2}],
            },
        ),
    )
    assert requested.order_status == "requested"
    assert accepted.order_status == "accepted"

    owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/orders/{accepted.id}/payments",
        json={"amount_paise": 5000, "payment_mode": "cash"},
        expected=200,
    )
    owner.client.wait_for(
        "GET",
        f"/api/v1/m/{owner.merchant_id}/orders/{accepted.id}",
        lambda body: body.get("paid_paise") == 5000,
    )

    due = owner.client.get(
        f"/api/v1/m/{owner.merchant_id}/orders",
        params={"has_balance_due": True},
        expected=200,
    ).json()
    assert due["filtered_due_paise"] == 25000

    new_due = owner.client.get(
        f"/api/v1/m/{owner.merchant_id}/orders",
        params={"order_status": "requested", "has_balance_due": True},
        expected=200,
    ).json()
    assert new_due["filtered_due_paise"] == 10000

    accepted_due = owner.client.get(
        f"/api/v1/m/{owner.merchant_id}/orders",
        params={"order_status": "accepted", "has_balance_due": True},
        expected=200,
    ).json()
    assert accepted_due["filtered_due_paise"] == 15000
