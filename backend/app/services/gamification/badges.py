"""Idempotent badge evaluation, awarding, and live progress catalog for students."""

import logging
from datetime import date, timedelta, timezone
from typing import Any, Optional
from zoneinfo import ZoneInfo

from pydantic import BaseModel
from sqlalchemy import func
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session

from app.models.entities import (
    ActivityAttempt,
    ActivityKind,
    Badge,
    ConceptReview,
    LearningActivity,
    Profile,
    ProgrammingLang,
    StudentBadge,
)
from app.services.attempt_visibility import learner_visible_attempt_clause
from app.services.gamification.codex import recoveries
from app.services.gamification.progression import first_try_passes, grant_xp
from app.services.gamification.solve_quality import help_pattern

logger = logging.getLogger(__name__)

MANILA = ZoneInfo("Asia/Manila")

BADGE_RULES: dict[str, tuple[str, int]] = {
    "FIRST_BLOOD": ("successful_attempts", 1),
    "CODE_WARRIOR": ("successful_attempts", 5),
    "QUEST_VETERAN": ("successful_attempts", 15),
    "XP_MASTER": ("xp_points", 250),
    "XP_LEGEND": ("xp_points", 1000),
    "FIRST_TRY_PRO": ("first_try_passes", 3),
    "SELF_SOLVER": ("self_solved", 3),
    "THREE_STAR_SOLVER": ("three_star", 3),
    "COMEBACK": ("comebacks", 1),
    "BUG_HUNTER": ("recoveries_total", 5),
    "DEBUG_MASTER": ("recovery_categories", 3),
    "STREAK_3": ("longest_streak", 3),
    "ACTIVE_WEEK": ("active_days_total", 10),
    "STREAK_7": ("longest_streak", 7),
    "MEMORY_KEEPER": ("passed_reviews", 3),
    "QUIZ_SCHOLAR": ("passed_quizzes", 5),
    "PERFECT_QUIZ": ("perfect_quizzes", 3),
    "PYTHON_BUILDER": ("python_passed", 5),
    "CPP_BUILDER": ("cpp_passed", 5),
    "JAVA_BUILDER": ("java_passed", 5),
    "POLYGLOT_CODER": ("languages_passed", 3),
    "CHALLENGE_ACE": ("passed_challenges", 10),
    "HARD_MODE_HERO": ("hard_challenges_passed", 3),
    "QUEST_LEGEND": ("distinct_passed_activities", 30),
    "STREAK_14": ("longest_streak", 14),
}

BADGE_META_DEFAULTS: dict[str, dict[str, Any]] = {
    "FIRST_BLOOD": {"category": "milestones", "tier": "bronze", "sort_order": 1},
    "CODE_WARRIOR": {"category": "milestones", "tier": "silver", "sort_order": 2},
    "QUEST_VETERAN": {"category": "milestones", "tier": "gold", "sort_order": 3},
    "XP_MASTER": {"category": "milestones", "tier": "silver", "sort_order": 4},
    "XP_LEGEND": {"category": "milestones", "tier": "gold", "sort_order": 5},
    "FIRST_TRY_PRO": {"category": "problem_solving", "tier": "bronze", "sort_order": 6},
    "SELF_SOLVER": {"category": "problem_solving", "tier": "silver", "sort_order": 7},
    "THREE_STAR_SOLVER": {"category": "problem_solving", "tier": "gold", "sort_order": 8},
    "COMEBACK": {"category": "debugging", "tier": "bronze", "sort_order": 9},
    "BUG_HUNTER": {"category": "debugging", "tier": "silver", "sort_order": 10},
    "DEBUG_MASTER": {"category": "debugging", "tier": "gold", "sort_order": 11},
    "STREAK_3": {"category": "consistency", "tier": "bronze", "sort_order": 12},
    "ACTIVE_WEEK": {"category": "consistency", "tier": "silver", "sort_order": 13},
    "STREAK_7": {"category": "consistency", "tier": "gold", "sort_order": 14},
    "MEMORY_KEEPER": {"category": "consistency", "tier": "silver", "sort_order": 15},
    "QUIZ_SCHOLAR": {"category": "language_quizzes", "tier": "bronze", "sort_order": 16},
    "PERFECT_QUIZ": {"category": "language_quizzes", "tier": "silver", "sort_order": 17},
    "PYTHON_BUILDER": {"category": "language_quizzes", "tier": "silver", "sort_order": 18},
    "CPP_BUILDER": {"category": "language_quizzes", "tier": "silver", "sort_order": 19},
    "JAVA_BUILDER": {"category": "language_quizzes", "tier": "silver", "sort_order": 20},
    "POLYGLOT_CODER": {"category": "language_quizzes", "tier": "platinum", "sort_order": 21},
    "CHALLENGE_ACE": {"category": "problem_solving", "tier": "gold", "sort_order": 22},
    "HARD_MODE_HERO": {"category": "problem_solving", "tier": "platinum", "sort_order": 23},
    "QUEST_LEGEND": {"category": "milestones", "tier": "platinum", "sort_order": 24},
    "STREAK_14": {"category": "consistency", "tier": "platinum", "sort_order": 25},
}

METRIC_ALIASES = {
    "successful_attempts": "successful_attempts",
    "successful_activities": "successful_attempts",
    "activity_successes": "successful_attempts",
    "xp": "xp_points",
    "total_xp": "xp_points",
    "xp_points": "xp_points",
    "recoveries_total": "recoveries_total",
    "comebacks": "comebacks",
    "recovery_categories": "recovery_categories",
    "first_try_passes": "first_try_passes",
    "self_solved": "self_solved",
    "three_star": "three_star",
    "longest_streak": "longest_streak",
    "active_days_total": "active_days_total",
    "passed_reviews": "passed_reviews",
    "distinct_passed_activities": "distinct_passed_activities",
    "passed_quizzes": "passed_quizzes",
    "perfect_quizzes": "perfect_quizzes",
    "passed_challenges": "passed_challenges",
    "hard_challenges_passed": "hard_challenges_passed",
    "python_passed": "python_passed",
    "cpp_passed": "cpp_passed",
    "java_passed": "java_passed",
    "languages_passed": "languages_passed",
}

VALID_CATEGORIES = {"milestones", "language_quizzes", "problem_solving", "debugging", "consistency"}
VALID_TIERS = {"bronze", "silver", "gold", "platinum"}


class UnlockedBadgeDetail(BaseModel):
    code: str
    name: str
    description: str | None = None
    icon_url: str
    xp_bonus: int
    category: str = "milestones"
    tier: str = "bronze"


def _requirement_for(badge: Badge) -> Optional[tuple[str, int]]:
    criteria: Any = badge.criteria_json
    code = (badge.code or "").strip().upper()

    if isinstance(criteria, dict):
        metric_name = criteria.get("metric") or criteria.get("type")
        metric = METRIC_ALIASES.get(str(metric_name or "").strip().lower())
        threshold = criteria.get("threshold", criteria.get("value"))
        if metric is not None and not isinstance(threshold, bool):
            try:
                required = int(threshold)
            except (TypeError, ValueError):
                required = -1
            if required >= 0:
                return metric, required

        criteria_code = str(criteria.get("code") or "").strip().upper()
        if criteria_code in BADGE_RULES:
            return BADGE_RULES[criteria_code]

    if code in BADGE_RULES:
        return BADGE_RULES[code]

    return None


def _badge_meta(badge: Badge) -> dict[str, Any]:
    code = (badge.code or "").strip().upper()
    defaults = BADGE_META_DEFAULTS.get(code, {"category": "milestones", "tier": "bronze", "sort_order": 99})
    criteria: Any = badge.criteria_json if isinstance(badge.criteria_json, dict) else {}

    raw_category = str(criteria.get("category") or defaults["category"]).strip().lower()
    category = raw_category if raw_category in VALID_CATEGORIES else defaults["category"]

    raw_tier = str(criteria.get("tier") or defaults["tier"]).strip().lower()
    tier = raw_tier if raw_tier in VALID_TIERS else defaults["tier"]

    raw_order = criteria.get("sort_order", defaults["sort_order"])
    try:
        sort_order = int(raw_order)
    except (TypeError, ValueError):
        sort_order = defaults["sort_order"]

    return {"category": category, "tier": tier, "sort_order": sort_order}


def _longest_streak_from_dates(active_dates: list[date]) -> int:
    longest = 0
    run = 0
    previous: date | None = None
    for active_date in sorted(set(active_dates)):
        run = run + 1 if previous is not None and active_date == previous + timedelta(days=1) else 1
        longest = max(longest, run)
        previous = active_date
    return longest


def compute_badge_metrics(
    db: Session,
    student: Profile,
    needed: Optional[set[str]] = None,
) -> dict[str, int]:
    """Compute requested student metrics for badge evaluation or progress display."""
    all_metrics = set(METRIC_ALIASES.values())
    targets = all_metrics if needed is None else (needed & all_metrics)
    metrics: dict[str, int] = {"xp_points": int(student.xp_points or 0)}

    if "successful_attempts" in targets:
        metrics["successful_attempts"] = int(
            db.query(func.count(ActivityAttempt.id))
            .filter(
                ActivityAttempt.student_id == student.id,
                ActivityAttempt.is_successful.is_(True),
                learner_visible_attempt_clause(),
            )
            .scalar()
            or 0
        )

    if targets & {"recoveries_total", "comebacks", "recovery_categories"}:
        challenges = recoveries(db, student.id)
        distinct_categories = {
            category for entry in challenges.values() for category in entry.categories
        }
        metrics["recoveries_total"] = sum(len(entry.categories) for entry in challenges.values())
        metrics["comebacks"] = sum(entry.comeback for entry in challenges.values())
        metrics["recovery_categories"] = len(distinct_categories)

    if "first_try_passes" in targets:
        metrics["first_try_passes"] = int(first_try_passes(db, student))

    if targets & {"self_solved", "three_star"}:
        pattern = help_pattern(db, student.id)
        metrics["self_solved"] = int(pattern.get("self_solved", 0))
        metrics["three_star"] = int(pattern.get("three_star", 0))

    if targets & {"longest_streak", "active_days_total"}:
        attempt_datetimes = [
            created_at if created_at.tzinfo is not None else created_at.replace(tzinfo=timezone.utc)
            for (created_at,) in db.query(ActivityAttempt.created_at)
            .filter(
                ActivityAttempt.student_id == student.id,
                learner_visible_attempt_clause(),
            )
            .all()
        ]
        active_dates = sorted({dt.astimezone(MANILA).date() for dt in attempt_datetimes})
        metrics["active_days_total"] = len(active_dates)
        metrics["longest_streak"] = _longest_streak_from_dates(active_dates)

    if "passed_reviews" in targets:
        metrics["passed_reviews"] = int(
            db.query(func.count(ConceptReview.id))
            .filter(
                ConceptReview.student_id == student.id,
                ConceptReview.status == "passed",
            )
            .scalar()
            or 0
        )

    activity_metrics = {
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
    if targets & activity_metrics:
        passed_rows = (
            db.query(
                LearningActivity.id,
                LearningActivity.activity_type,
                LearningActivity.language,
                LearningActivity.difficulty_level,
                func.max(ActivityAttempt.score_percentage).label("max_score"),
            )
            .join(ActivityAttempt, ActivityAttempt.activity_id == LearningActivity.id)
            .filter(
                ActivityAttempt.student_id == student.id,
                ActivityAttempt.is_successful.is_(True),
                learner_visible_attempt_clause(),
            )
            .group_by(
                LearningActivity.id,
                LearningActivity.activity_type,
                LearningActivity.language,
                LearningActivity.difficulty_level,
            )
            .all()
        )
        metrics["distinct_passed_activities"] = len(passed_rows)
        metrics["passed_quizzes"] = sum(
            1 for row in passed_rows if row.activity_type == ActivityKind.quiz
        )
        metrics["perfect_quizzes"] = sum(
            1
            for row in passed_rows
            if row.activity_type == ActivityKind.quiz and float(row.max_score or 0.0) >= 99.99
        )
        metrics["passed_challenges"] = sum(
            1 for row in passed_rows if row.activity_type == ActivityKind.challenge
        )
        metrics["hard_challenges_passed"] = sum(
            1
            for row in passed_rows
            if row.activity_type == ActivityKind.challenge and int(row.difficulty_level or 0) >= 3
        )
        metrics["python_passed"] = sum(
            1 for row in passed_rows if row.language == ProgrammingLang.python
        )
        metrics["cpp_passed"] = sum(
            1 for row in passed_rows if row.language == ProgrammingLang.cpp
        )
        metrics["java_passed"] = sum(
            1 for row in passed_rows if row.language == ProgrammingLang.java
        )
        metrics["languages_passed"] = len(
            {row.language for row in passed_rows if row.language is not None}
        )

    return metrics


def _qualifies(requirement: tuple[str, int], metrics: dict[str, int]) -> bool:
    metric, threshold = requirement
    return metrics.get(metric, 0) >= threshold


def _badge_detail_dict(badge: Badge) -> dict[str, Any]:
    meta = _badge_meta(badge)
    return {
        "code": badge.code,
        "name": badge.name,
        "description": badge.description,
        "icon_url": badge.icon_url,
        "xp_bonus": int(badge.xp_bonus or 0),
        "category": meta["category"],
        "tier": meta["tier"],
    }


def _evaluate_and_award(db: Session, student: Profile) -> list[Badge]:
    """Award all newly qualified badges within the caller's transaction.

    This function deliberately does not commit. The profile row lock and the
    student/badge unique index make concurrent submissions safe and idempotent.
    """
    locked_student = (
        db.query(Profile)
        .filter(Profile.id == student.id)
        .with_for_update()
        .populate_existing()
        .one()
    )
    badges = (
        db.query(Badge)
        .order_by(Badge.code.asc(), Badge.name.asc(), Badge.id.asc())
        .all()
    )
    awarded_ids = {
        badge_id
        for (badge_id,) in db.query(StudentBadge.badge_id)
        .filter(StudentBadge.student_id == locked_student.id)
        .all()
    }
    pending = [
        (badge, requirement)
        for badge in badges
        if badge.id not in awarded_ids and (requirement := _requirement_for(badge)) is not None
    ]
    if not pending:
        return []

    needed_metrics = {rule[0] for _, rule in pending}
    metrics = compute_badge_metrics(db, locked_student, needed=needed_metrics)
    awarded_badges: list[Badge] = []

    # XP badges can become eligible after a different badge's bonus is granted.
    while True:
        awarded_this_pass = False
        for badge, requirement in pending:
            metrics["xp_points"] = int(locked_student.xp_points or 0)
            if badge.id in awarded_ids or not _qualifies(requirement, metrics):
                continue

            statement = (
                pg_insert(StudentBadge)
                .values(student_id=locked_student.id, badge_id=badge.id)
                .on_conflict_do_nothing(
                    index_elements=[StudentBadge.student_id, StudentBadge.badge_id]
                )
                .returning(StudentBadge.id)
            )
            inserted_id = db.execute(statement).scalar_one_or_none()
            awarded_ids.add(badge.id)
            if inserted_id is None:
                continue

            bonus = grant_xp(locked_student, badge.xp_bonus or 0)
            awarded_badges.append(badge)
            logger.info(
                "Awarded badge %s to student %s (XP bonus: %s)",
                badge.code or badge.id,
                locked_student.pseudonym_id,
                bonus,
            )
            awarded_this_pass = True

        if not awarded_this_pass:
            break

    if awarded_badges:
        db.flush()
    return awarded_badges


def evaluate_and_award_badges(db: Session, student: Profile) -> list[str]:
    """Return names of newly awarded badges."""
    return [badge.name for badge in _evaluate_and_award(db, student)]


def award_badges_detailed(
    db: Session, student: Profile
) -> tuple[list[str], int, list[dict[str, Any]]]:
    """New badge names, bonus XP granted, and structured badge metadata."""
    xp_before = int(student.xp_points or 0)
    awarded = _evaluate_and_award(db, student)
    xp_after = int(db.get(Profile, student.id).xp_points or 0)
    names = [badge.name for badge in awarded]
    details = [_badge_detail_dict(badge) for badge in awarded]
    return names, max(0, xp_after - xp_before), details


def award_badges(db: Session, student: Profile) -> tuple[list[str], int]:
    """New badge names and the bonus XP they granted.

    Reward screens show XP earned next to the new total; without the badge bonus
    the two numbers would not add up.
    """
    names, bonus_xp, _ = award_badges_detailed(db, student)
    return names, bonus_xp


def student_badge_catalog(db: Session, student: Profile) -> list[dict[str, Any]]:
    """Return every badge with earned status and live current/target progress."""
    badges = (
        db.query(Badge)
        .order_by(Badge.code.asc(), Badge.name.asc(), Badge.id.asc())
        .all()
    )
    if not badges:
        return []

    awarded_map = {
        badge_id: awarded_at
        for badge_id, awarded_at in db.query(StudentBadge.badge_id, StudentBadge.awarded_at)
        .filter(StudentBadge.student_id == student.id)
        .all()
    }
    requirements = {badge.id: _requirement_for(badge) for badge in badges}
    needed_metrics = {rule[0] for rule in requirements.values() if rule is not None}
    metrics = compute_badge_metrics(db, student, needed=needed_metrics) if needed_metrics else {}

    catalog: list[tuple[int, str, dict[str, Any]]] = []
    for badge in badges:
        meta = _badge_meta(badge)
        requirement = requirements[badge.id]
        earned = badge.id in awarded_map
        target = requirement[1] if requirement is not None else 1
        raw_current = metrics.get(requirement[0], 0) if requirement is not None else (1 if earned else 0)
        current = target if earned else min(raw_current, target)
        catalog.append(
            (
                meta["sort_order"],
                badge.name.lower(),
                {
                    "code": badge.code,
                    "name": badge.name,
                    "description": badge.description,
                    "icon_url": badge.icon_url,
                    "xp_bonus": int(badge.xp_bonus or 0),
                    "category": meta["category"],
                    "tier": meta["tier"],
                    "current": int(current),
                    "target": max(1, int(target)),
                    "earned": earned,
                    "awarded_at": awarded_map.get(badge.id),
                },
            )
        )

    catalog.sort(key=lambda item: (item[0], item[1]))
    return [entry for _, _, entry in catalog]
