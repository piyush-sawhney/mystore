"""Order lifecycle: stock, Khata sync, payments, GST totals, invoice lock."""

from __future__ import annotations

from api_tests.accounts import Account
from api_tests.contracts import OrderOut, parse, problem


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
    assert problem(locked).code == "INVOICE_LOCKED"

    # The Order Note is the one field that stays editable after invoicing.
    noted = owner.client.patch(
        f"/api/v1/m/{owner.merchant_id}/orders/{order.id}",
        json={"customer_note": "gate delivery"},
        expected=200,
    )
    assert noted.json()["customer_note"] == "gate delivery"

    # Credit note: the invoice number stays, a credit note is issued once.
    credited = owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/orders/{order.id}/invoice/credit-note",
        json={},
        expected=200,
    )
    assert credited.json()["credit_note_number"]
    assert credited.json()["invoice_number"]

    again = owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/orders/{order.id}/invoice/credit-note",
        json={},
        expected=409,
    )
    assert problem(again).code == "INVOICE_ALREADY_CREDITED"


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
