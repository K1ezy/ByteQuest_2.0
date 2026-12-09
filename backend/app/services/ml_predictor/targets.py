"""Select a learner's next published programming challenge inside one course, in any language (ADR 0001)."""

from __future__ import annotations

from collections import defaultdict
from datetime import datetime, timezone
import uuid

from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.models.entities import (
    ActivityAttempt,
    ActivityKind,
    CourseMember,
    LearningActivity,
    Profile,
    ReviewState,
    Workshop,
    WorkshopActivity,
    WorkshopMember,
)
from app.services.attempt_visibility import (
    activity_accepts_submissions_clause,
    course_open_clause,
    learner_visible_attempt_clause,
    student_visible_activity_clause,
    workshop_shareable_activity_clause,
)


def next_course_activity(db: Session, student: Profile, course_id: uuid.UUID) -> LearningActivity | None:
    successful = db.query(ActivityAttempt.id).filter(
        ActivityAttempt.student_id == student.id,
        ActivityAttempt.activity_id == LearningActivity.id,
        ActivityAttempt.is_successful.is_(True),
        learner_visible_attempt_clause(),
    ).exists()
    return db.query(LearningActivity).filter(
        LearningActivity.course_id == course_id,
        # Models predict challenge outcomes; quizzes are history, never targets.
        LearningActivity.activity_type == ActivityKind.challenge,
        LearningActivity.review_status == ReviewState.published,
        student_visible_activity_clause(student.id),
        activity_accepts_submissions_clause(),
        ~successful,
    ).order_by(LearningActivity.sequence_order, LearningActivity.id).first()


def visible_open_course_challenges_by_student(
    db: Session,
    student_ids: list[uuid.UUID],
    course_id: uuid.UUID,
    now: datetime | None = None,
) -> dict[uuid.UUID, set[uuid.UUID]]:
    """Batch-resolve open, published challenge IDs visible to each learner in ``course_id``.

    Applies the same visibility and open-submission rules as ``next_course_activity()``,
    including Workshop-only ``destination_workshop_id`` scoping and scheduled close times,
    without per-student N+1 queries.
    """
    visible: dict[uuid.UUID, set[uuid.UUID]] = defaultdict(set)
    if not student_ids:
        return visible
    moment = now or datetime.now(timezone.utc)
    open_challenge_filters = (
        LearningActivity.course_id == course_id,
        LearningActivity.activity_type == ActivityKind.challenge,
        LearningActivity.review_status == ReviewState.published,
        LearningActivity.archived_at.is_(None),
        or_(LearningActivity.opens_at.is_(None), LearningActivity.opens_at <= moment),
        course_open_clause(),
        activity_accepts_submissions_clause(moment),
    )
    # 1. Course-wide challenges (destination_workshop_id IS NULL) visible to active course members.
    course_wide_ids = [
        row[0]
        for row in db.query(LearningActivity.id)
        .filter(*open_challenge_filters, LearningActivity.destination_workshop_id.is_(None))
        .all()
    ]
    if course_wide_ids:
        active_members = [
            row[0]
            for row in db.query(CourseMember.profile_id)
            .filter(
                CourseMember.course_id == course_id,
                CourseMember.profile_id.in_(student_ids),
                CourseMember.status == "active",
            )
            .all()
        ]
        for student_id in active_members:
            visible[student_id].update(course_wide_ids)

    # 2. Workshop-shared challenges (including destination_workshop_id-scoped challenges).
    workshop_pairs = (
        db.query(WorkshopMember.profile_id, WorkshopActivity.activity_id)
        .join(Workshop, Workshop.id == WorkshopMember.workshop_id)
        .join(WorkshopActivity, WorkshopActivity.workshop_id == Workshop.id)
        .join(LearningActivity, LearningActivity.id == WorkshopActivity.activity_id)
        .filter(
            *open_challenge_filters,
            WorkshopMember.profile_id.in_(student_ids),
            Workshop.archived_at.is_(None),
            or_(
                LearningActivity.destination_workshop_id.is_(None),
                LearningActivity.destination_workshop_id == Workshop.id,
            ),
            workshop_shareable_activity_clause(Workshop.created_by),
        )
        .distinct()
        .all()
    )
    for student_id, activity_id in workshop_pairs:
        visible[student_id].add(activity_id)
    return visible
