"""Pre-save content policy for listings and public shop text."""

from __future__ import annotations

import pytest

from app.content_policy import (
    check_text_fields,
    find_policy_violation,
)
from app.errors import AppError


@pytest.mark.parametrize(
    ("text", "category"),
    [
        ("Viagra 100mg tablets", "prescription_drugs"),
        ("Tramadol capsules", "prescription_drugs"),
        ("Ganja for sale", "narcotics"),
        ("Brand new pistol", "weapons"),
        ("XXX video collection", "sexual_content"),
        ("Call girl service", "sexual_content"),
        ("Fuck this shop", "vulgarity"),
        ("Fake passport available", "counterfeit_or_fraud"),
        ("Tiger skin for sale", "wildlife"),
    ],
)
def test_high_risk_terms_are_blocked(text: str, category: str) -> None:
    hit = find_policy_violation(text)
    assert hit is not None
    assert hit[0] == category


@pytest.mark.parametrize(
    "text",
    [
        "v.i.a.g.r.a tablets",
        "v\u200biagra tablets",
        "FUUCK tablets",
        "g4nj4",
        "CALL   GIRL service",
    ],
)
def test_common_evasions_still_match(text: str) -> None:
    assert find_policy_violation(text) is not None


@pytest.mark.parametrize(
    "text",
    [
        "Classic Cotton Shirt",
        "Grape Juice",
        "Ivory Colour Saree",
        "Bombay Bhelpuri",
        "Vitamin B12 Tablets",
        "Prescription glasses",
        "Sex education book",
        None,
        "",
    ],
)
def test_legitimate_text_is_not_blocked(text: str | None) -> None:
    assert find_policy_violation(text) is None


def test_check_text_fields_raises_problem_without_revealing_term() -> None:
    with pytest.raises(AppError) as caught:
        check_text_fields(
            {
                "name": "Night tablets",
                "description": "Contains sildenafil citrate",
            }
        )
    error = caught.value
    assert error.status_code == 422
    assert error.code == "CONTENT_POLICY_VIOLATION"
    assert error.extra["field"] == "description"
    assert error.extra["category"] == "prescription_drugs"
    assert "sildenafil" not in error.detail.lower()
    assert "viagra" not in error.detail.lower()


def test_check_text_fields_scans_nested_public_fields() -> None:
    with pytest.raises(AppError) as caught:
        check_text_fields(
            {
                "name": "Gift set",
                "highlights": [{"label": "Contents", "value": "Pistol shaped toy"}],
            }
        )
    assert caught.value.extra["field"] == "highlights"
    assert caught.value.extra["category"] == "weapons"


def test_check_text_fields_allows_clean_payload() -> None:
    check_text_fields(
        {
            "name": "Classic Cotton Shirt",
            "description": "Soft cotton, delivery available.",
            "tags": ["shirt", "cotton"],
            "media_alt_text": [None, "Front view of the shirt"],
        }
    )
