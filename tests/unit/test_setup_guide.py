"""Shop setup guide persistence: server-side state merged into settings.

The guide must survive sign-out/sign-in, so its state lives in merchant
settings and is only cleared when marked done (active=False).
"""

from __future__ import annotations

from app.domains.merchants.service import clean_setup_guide_patch, merge_setup_guide


def test_clean_patch_keeps_only_recognised_choices() -> None:
    assert clean_setup_guide_patch(
        {
            "active": True,
            "hours": "skipped",
            "share": "shared",
            "bogus": "x",
            "payments": "done",
        }
    ) == {"active": True, "hours": "skipped", "share": "shared"}
    assert clean_setup_guide_patch("nope") == {}
    assert clean_setup_guide_patch({"active": "yes"}) == {}


def test_merge_sets_active_for_new_shop() -> None:
    merged = merge_setup_guide(None, {"active": True})
    assert merged["setup_guide"] == {"active": True}


def test_merge_keeps_other_settings_and_previous_choices() -> None:
    settings = {
        "message_templates": {"khata_reminder": "Hi"},
        "setup_guide": {"active": True, "hours": "skipped"},
    }
    merged = merge_setup_guide(settings, {"payments": "skipped"})
    assert merged["message_templates"] == {"khata_reminder": "Hi"}
    assert merged["setup_guide"] == {
        "active": True,
        "hours": "skipped",
        "payments": "skipped",
    }


def test_marked_done_only_clears_active() -> None:
    settings = {"setup_guide": {"active": True, "share": "skipped"}}
    merged = merge_setup_guide(settings, {"active": False})
    assert merged["setup_guide"]["active"] is False
    assert merged["setup_guide"]["share"] == "skipped"


def test_share_choice_finishes_the_guide() -> None:
    for choice in ("shared", "skipped"):
        settings = {"setup_guide": {"active": True, "payments": "skipped"}}
        merged = merge_setup_guide(settings, {"share": choice})
        assert merged["setup_guide"] == {
            "active": False,
            "payments": "skipped",
            "share": choice,
        }


def test_invalid_patch_leaves_settings_untouched() -> None:
    settings = {"setup_guide": {"active": True}}
    assert merge_setup_guide(settings, {"share": "later"}) == settings
