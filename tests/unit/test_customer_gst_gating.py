"""Customer GST/address opt-outs: payload gating and order snapshots."""

from __future__ import annotations

from app.deps import appointments_enabled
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


def test_gst_is_opt_in_and_address_defaults_on() -> None:
    # B2B billing defaults off (onboarding asks, default No); addresses are
    # asked at onboarding too but default on there.
    assert customer_gst_enabled({}) is False
    assert customer_gst_enabled({"feature_flags": None}) is False
    assert customer_gst_enabled({"feature_flags": {"customer_gst": True}}) is True
    assert customer_address_enabled({}) is True
    assert customer_address_enabled({"feature_flags": {"customer_address": False}}) is False


def test_appointments_require_services_and_slots() -> None:
    assert appointments_enabled({"services": True, "slots": True}) is True
    assert appointments_enabled({"services": False, "slots": True}) is False
    assert appointments_enabled({"services": True, "slots": False}) is False
    assert appointments_enabled({}) is False
    assert appointments_enabled(None) is False


def test_gate_gst_drops_only_the_gst_bundle() -> None:
    merchant = {"feature_flags": {"customer_gst": False}}
    payload = {"name": "A", "gstin": GSTIN, "legal_name": "A LLP", "company_name": "A", "state_code": "27"}
    assert _gate_gst(merchant, payload) == {"name": "A"}
    b2b = {"feature_flags": {"customer_gst": True}}
    assert _gate_gst(b2b, payload) == payload
    # Missing flag means B2B off (opt-in), so the bundle is dropped too.
    assert _gate_gst({}, payload) == {"name": "A"}


def test_gate_address_and_gst_compose() -> None:
    merchant = {"feature_flags": {"customer_gst": False, "customer_address": False}}
    payload = {"name": "A", "city": "Pune", "address": "x", "gstin": GSTIN}
    assert _gate_address(merchant, _gate_gst(merchant, payload)) == {"name": "A"}


def test_snapshot_copies_gst_and_address_when_enabled() -> None:
    header: dict = {}
    _apply_customer_snapshot(header, CUSTOMER, {"feature_flags": {"customer_gst": True}})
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
    # Place of supply is not part of the B2B bundle: still snapshotted.
    assert header["buyer_state_code"] == "27"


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
        {"buyer_company_name", "buyer_legal_name", "buyer_gstin"}
    )
    address_off = {"feature_flags": {"customer_address": False, "customer_gst": True}}
    assert _gated_order_fields(address_off) == frozenset({"buyer_address"})
    # No flags at all: B2B is opt-in, so the GST bundle is gated.
    assert _gated_order_fields({}) == frozenset(
        {"buyer_company_name", "buyer_legal_name", "buyer_gstin"}
    )
