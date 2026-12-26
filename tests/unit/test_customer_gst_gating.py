"""Customer GST/address opt-outs: payload gating and order snapshots."""

from __future__ import annotations

from app.domains.customers.service import (
    _gate_address,
    _gate_gst,
    customer_address_enabled,
    customer_gst_enabled,
)
from app.domains.orders.service import _apply_customer_snapshot, _gated_order_fields

GSTIN = "27AAPFU0939F1ZV"

CUSTOMER = {
    "name": "Ramesh Traders",
    "phone": "+919811122334",
    "company_name": "Ramesh Traders",
    "legal_name": "Ramesh Traders LLP",
    "gstin": GSTIN,
    "state_code": "27",
    "address_line1": "12 Gandhi Road",
    "city": "Pune",
    "pincode": "411038",
    "country": "India",
}


def test_flags_default_on_for_legacy_shops() -> None:
    assert customer_gst_enabled({}) is True
    assert customer_gst_enabled({"feature_flags": None}) is True
    assert customer_address_enabled({}) is True
    assert customer_gst_enabled({"feature_flags": {"customer_gst": False}}) is False


def test_gate_gst_drops_only_the_gst_bundle() -> None:
    merchant = {"feature_flags": {"customer_gst": False}}
    payload = {"name": "A", "gstin": GSTIN, "legal_name": "A LLP", "company_name": "A", "state_code": "27"}
    assert _gate_gst(merchant, payload) == {"name": "A"}
    assert _gate_gst({}, payload) == payload


def test_gate_address_and_gst_compose() -> None:
    merchant = {"feature_flags": {"customer_gst": False, "customer_address": False}}
    payload = {"name": "A", "city": "Pune", "address": "x", "gstin": GSTIN}
    assert _gate_address(merchant, _gate_gst(merchant, payload)) == {"name": "A"}


def test_snapshot_copies_gst_and_address_when_enabled() -> None:
    header: dict = {}
    _apply_customer_snapshot(header, CUSTOMER, {})
    assert header["buyer_gstin"] == GSTIN
    assert header["buyer_legal_name"] == "Ramesh Traders LLP"
    assert header["buyer_company_name"] == "Ramesh Traders"
    assert header["buyer_state_code"] == "27"
    assert "12 Gandhi Road" in header["buyer_address"]


def test_snapshot_skips_gated_fields_when_opted_out() -> None:
    merchant = {"feature_flags": {"customer_gst": False, "customer_address": False}}
    header: dict = {"buyer_gstin": GSTIN, "buyer_address": "12 Gandhi Road"}
    _apply_customer_snapshot(header, CUSTOMER, merchant)
    assert header["buyer_gstin"] is None
    assert header["buyer_address"] is None
    assert header["buyer_legal_name"] is None
    assert header["buyer_name"] == "Ramesh Traders"


def test_snapshot_gates_payload_fields_even_without_customer() -> None:
    merchant = {"feature_flags": {"customer_gst": False}}
    header: dict = {"buyer_name": "Walk-in", "buyer_gstin": GSTIN, "buyer_legal_name": "Walk-in LLP"}
    _apply_customer_snapshot(header, {}, merchant)
    assert header["buyer_gstin"] is None
    assert header["buyer_legal_name"] is None
    assert header["buyer_name"] == "Walk-in"


def test_gated_order_fields_follow_each_flag_independently() -> None:
    gst_off = {"feature_flags": {"customer_gst": False}}
    assert _gated_order_fields(gst_off) == frozenset(
        {"buyer_company_name", "buyer_legal_name", "buyer_gstin", "buyer_state_code"}
    )
    address_off = {"feature_flags": {"customer_address": False}}
    assert _gated_order_fields(address_off) == frozenset({"buyer_address"})
    assert _gated_order_fields({}) == frozenset()
