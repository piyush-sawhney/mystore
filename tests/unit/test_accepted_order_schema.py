"""Orders are requested/accepted/cancelled only.

The create payload's canonical flag is ``accepted`` (default True, matching
the old confirmed default). The old ``confirmed`` key is gone — a stale
client sending it is ignored rather than honoured.
"""

from __future__ import annotations

import uuid

from app.domains.orders.schemas import OrderCreate


def _line() -> dict:
    return {"catalog_item_id": uuid.uuid4(), "qty": 1}


def test_order_create_accepted_defaults_true_and_confirmed_is_gone() -> None:
    assert "accepted" in OrderCreate.model_fields
    assert "confirmed" not in OrderCreate.model_fields
    assert OrderCreate(lines=[_line()]).accepted is True


def test_order_create_accepted_false_creates_requested() -> None:
    assert OrderCreate(lines=[_line()], accepted=False).accepted is False


def test_stale_confirmed_key_is_ignored() -> None:
    payload = OrderCreate(lines=[_line()], **{"confirmed": False})
    assert payload.accepted is True
