"""Unit tests for the expanded 25-badge catalog, criteria parsing, and progress logic."""

from datetime import date
from types import SimpleNamespace
import uuid

from app.models.entities import ActivityKind, ProgrammingLang
from app.services.gamification.badges import (
    BADGE_META_DEFAULTS,
    BADGE_RULES,
    VALID_CATEGORIES,
    VALID_TIERS,
    UnlockedBadgeDetail,
    _badge_detail_dict,
    _badge_meta,
    _longest_streak_from_dates,
    _qualifies,
    _requirement_for,
    compute_badge_metrics,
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


def test_all_twenty_five_default_badge_rules_and_metadata_exist():
    assert len(BADGE_RULES) == 25
    assert set(BADGE_RULES.keys()) == set(BADGE_META_DEFAULTS.keys())
    platinum_codes = {
        code for code, meta in BADGE_META_DEFAULTS.items() if meta["tier"] == "platinum"
    }
    assert platinum_codes == {"POLYGLOT_CODER", "HARD_MODE_HERO", "QUEST_LEGEND", "STREAK_14"}
    for code, (metric, threshold) in BADGE_RULES.items():
        badge = _fake_badge(code, code.title(), {})
        assert _requirement_for(badge) == (metric, threshold)
        meta = _badge_meta(badge)
        assert meta["category"] in VALID_CATEGORIES
        assert meta["tier"] in VALID_TIERS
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
        "POLYGLOT_CODER",
        "Polyglot Coder",
        {"metric": "languages_passed", "threshold": 3, "category": "language_quizzes", "tier": "platinum", "sort_order": 21},
        xp_bonus=150,
        icon_url="/badges/polyglot-coder.svg",
    )
    detail = UnlockedBadgeDetail(**_badge_detail_dict(badge))
    assert detail.code == "POLYGLOT_CODER"
    assert detail.category == "language_quizzes"
    assert detail.tier == "platinum"
    assert detail.xp_bonus == 150
    assert detail.icon_url == "/badges/polyglot-coder.svg"


class _FakeGroupedQuery:
    def __init__(self, rows):
        self._rows = rows

    def join(self, *_args, **_kwargs):
        return self

    def filter(self, *_args, **_kwargs):
        return self

    def group_by(self, *_args, **_kwargs):
        return self

    def all(self):
        return self._rows


class _FakeSession:
    def __init__(self, rows):
        self._rows = rows

    def query(self, *_args, **_kwargs):
        return _FakeGroupedQuery(self._rows)


def test_compute_badge_metrics_aggregates_languages_quizzes_and_hard_challenges():
    rows = [
        SimpleNamespace(id=uuid.uuid4(), activity_type=ActivityKind.quiz, language=ProgrammingLang.python, difficulty_level=1, max_score=100.0),
        SimpleNamespace(id=uuid.uuid4(), activity_type=ActivityKind.quiz, language=ProgrammingLang.python, difficulty_level=2, max_score=85.0),
        SimpleNamespace(id=uuid.uuid4(), activity_type=ActivityKind.quiz, language=ProgrammingLang.java, difficulty_level=1, max_score=100.0),
        SimpleNamespace(id=uuid.uuid4(), activity_type=ActivityKind.challenge, language=ProgrammingLang.cpp, difficulty_level=3, max_score=100.0),
        SimpleNamespace(id=uuid.uuid4(), activity_type=ActivityKind.challenge, language=ProgrammingLang.python, difficulty_level=2, max_score=100.0),
        SimpleNamespace(id=uuid.uuid4(), activity_type=ActivityKind.challenge, language=ProgrammingLang.java, difficulty_level=4, max_score=90.0),
    ]
    student = SimpleNamespace(id=uuid.uuid4(), xp_points=420)
    needed = {
        "distinct_passed_activities",
        "passed_quizzes",
        "perfect_quizzes",
        "passed_challenges",
        "hard_challenges_passed",
        "python_passed",
        "cpp_passed",
        "java_passed",
        "languages_passed",
    }
    metrics = compute_badge_metrics(_FakeSession(rows), student, needed=needed)
    assert metrics["distinct_passed_activities"] == 6
    assert metrics["passed_quizzes"] == 3
    assert metrics["perfect_quizzes"] == 2
    assert metrics["passed_challenges"] == 3
    assert metrics["hard_challenges_passed"] == 2
    assert metrics["python_passed"] == 3
    assert metrics["cpp_passed"] == 1
    assert metrics["java_passed"] == 2
    assert metrics["languages_passed"] == 3
