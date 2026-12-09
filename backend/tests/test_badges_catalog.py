"""Unit tests for the expanded 15-badge catalog, criteria parsing, and progress logic."""

from datetime import date, datetime, timezone
from types import SimpleNamespace
import uuid

from app.services.gamification.badges import (
    BADGE_META_DEFAULTS,
    BADGE_RULES,
    UnlockedBadgeDetail,
    _badge_detail_dict,
    _badge_meta,
    _longest_streak_from_dates,
    _qualifies,
    _requirement_for,
)


def _fake_badge(
    code: str,
    name: str,
    criteria_json: dict,
    xp_bonus: int = 50,
    icon_url: str = "/badges/first-steps.svg",
):
    return SimpleNamespace(
        id=uuid.uuid4(),
        code=code,
        name=name,
        description=f"Criteria for {name}",
        icon_url=icon_url,
        xp_bonus=xp_bonus,
        criteria_json=criteria_json,
    )


def test_all_fifteen_default_badge_rules_and_metadata_exist():
    assert len(BADGE_RULES) == 15
    assert set(BADGE_RULES.keys()) == set(BADGE_META_DEFAULTS.keys())
    for code, (metric, threshold) in BADGE_RULES.items():
        badge = _fake_badge(code, code.title(), {})
        assert _requirement_for(badge) == (metric, threshold)
        meta = _badge_meta(badge)
        assert meta["category"] in {"milestones", "problem_solving", "debugging", "consistency"}
        assert meta["tier"] in {"bronze", "silver", "gold"}
        assert isinstance(meta["sort_order"], int)


def test_criteria_json_overrides_default_threshold_and_meta():
    badge = _fake_badge(
        "CUSTOM_STREAK",
        "Custom Streak",
        {"metric": "longest_streak", "threshold": 14, "category": "consistency", "tier": "gold", "sort_order": 42},
        xp_bonus=150,
    )
    assert _requirement_for(badge) == ("longest_streak", 14)
    assert _badge_meta(badge) == {"category": "consistency", "tier": "gold", "sort_order": 42}
    assert not _qualifies(("longest_streak", 14), {"longest_streak": 13})
    assert _qualifies(("longest_streak", 14), {"longest_streak": 14})


def test_longest_streak_helper_handles_gaps_and_duplicates():
    dates = [
        date(2026, 11, 1),
        date(2026, 11, 2),
        date(2026, 11, 2),
        date(2026, 11, 5),
        date(2026, 11, 6),
        date(2026, 11, 7),
        date(2026, 11, 8),
    ]
    assert _longest_streak_from_dates(dates) == 4
    assert _longest_streak_from_dates([]) == 0


def test_unlocked_badge_detail_schema_serializes_cleanly():
    badge = _fake_badge(
        "MEMORY_KEEPER",
        "Memory Keeper",
        {"metric": "passed_reviews", "threshold": 3, "category": "consistency", "tier": "silver", "sort_order": 15},
        xp_bonus=50,
        icon_url="/badges/memory-keeper.svg",
    )
    detail = UnlockedBadgeDetail(**_badge_detail_dict(badge))
    assert detail.code == "MEMORY_KEEPER"
    assert detail.category == "consistency"
    assert detail.tier == "silver"
    assert detail.xp_bonus == 50
    assert detail.icon_url == "/badges/memory-keeper.svg"
