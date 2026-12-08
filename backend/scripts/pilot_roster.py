"""Freeze a consented Workshop roster and reconcile it after grading closes."""

from __future__ import annotations

import csv
import re
from datetime import datetime, timezone
from pathlib import Path
from uuid import UUID

from sqlalchemy import or_, select, text

from app.core.database import SessionLocal
from app.models.entities import (
    ActivityKind, LearningActivity, Profile, ReviewState, UserRole, Workshop, WorkshopActivity, WorkshopMember,
)
from app.services.attempt_visibility import activity_has_opened, activity_is_closed, workshop_shareable_activity_clause

ROSTER_COLUMNS = ("student_id", "course_id", "activity_id", "assigned_at", "deadline", "grading_cutoff")
LATEST_CONSENT_SQL = """
WITH latest_consent AS (
    SELECT DISTINCT ON (student_id) student_id, choice, document_version
    FROM public.research_consents
    ORDER BY student_id, event_order DESC
)
"""
CURRENT_CODES_SQL = LATEST_CONSENT_SQL + """
SELECT rc.student_id, rc.code
FROM bytequest_private.research_codes AS rc
JOIN latest_consent AS c ON c.student_id = rc.student_id
    AND c.choice = 'accepted' AND c.document_version = :current_consent_version
WHERE rc.student_id = ANY(:students)
"""
COVERAGE_SQL = LATEST_CONSENT_SQL + """
SELECT r.student_id, r.course_id, r.activity_id, a.language::text AS language,
       a.topic_concept, a.difficulty_level,
       r.assigned_at, r.deadline, r.grading_cutoff,
       CASE WHEN grade.id IS NOT NULL THEN 'graded'
            WHEN job.accepted IS NULL THEN 'no_submission'
            ELSE 'ungraded' END AS status,
       CASE WHEN grade.id IS NOT NULL THEN 'graded'
            WHEN job.accepted IS NULL THEN 'no_submission'
            WHEN job.failed_at_cutoff THEN 'failed'
            ELSE 'ungraded_at_cutoff' END AS grading_state,
       grade.id AS first_valid_attempt_id, grade.is_successful AS first_submission_passed,
       history.prior_graded_attempts, history.prior_graded_tasks
FROM jsonb_to_recordset(CAST(:roster AS jsonb)) AS r(
    student_id text, course_id uuid, activity_id uuid,
    assigned_at timestamptz, deadline timestamptz, grading_cutoff timestamptz)
JOIN bytequest_private.research_codes AS rc ON rc.code = r.student_id
JOIN latest_consent AS c ON c.student_id = rc.student_id
    AND c.choice = 'accepted' AND c.document_version = :current_consent_version
JOIN public.learning_activities AS a ON a.id = r.activity_id AND a.course_id = r.course_id
    AND a.activity_type = 'challenge' AND NOT a.exam_only
LEFT JOIN LATERAL (
    SELECT TRUE AS accepted,
           bool_and(j.status = 'failed' AND j.updated_at <= r.grading_cutoff) AS failed_at_cutoff
    FROM public.submission_jobs AS j
    WHERE j.student_id = rc.student_id AND j.activity_id = r.activity_id
        AND NOT j.dry_run_only AND j.created_at BETWEEN r.assigned_at AND r.deadline
    HAVING count(*) > 0
) AS job ON TRUE
LEFT JOIN LATERAL (
    SELECT md5(rc.code || ':' || aa.id::text) AS id, aa.is_successful
    FROM public.submission_jobs AS j
    JOIN public.activity_attempts AS aa ON aa.submission_job_id = j.id
        AND aa.student_id = j.student_id AND aa.activity_id = j.activity_id
    WHERE j.student_id = rc.student_id AND j.activity_id = r.activity_id
        AND NOT j.dry_run_only AND j.created_at BETWEEN r.assigned_at AND r.deadline
        AND aa.exam_attempt_id IS NULL AND aa.created_at BETWEEN j.created_at AND r.grading_cutoff
    ORDER BY j.created_at, aa.attempt_number, id
    LIMIT 1
) AS grade ON TRUE
LEFT JOIN LATERAL (
    SELECT count(*) AS prior_graded_attempts,
           count(DISTINCT prior.activity_id) AS prior_graded_tasks
    FROM public.activity_attempts AS prior
    JOIN public.learning_activities AS past ON past.id = prior.activity_id
    WHERE prior.student_id = rc.student_id AND prior.exam_attempt_id IS NULL
        AND past.course_id = r.course_id AND past.language = a.language
        AND prior.created_at < r.assigned_at
) AS history ON TRUE
ORDER BY r.course_id, r.activity_id, r.student_id
"""


def timestamp(value: str) -> datetime:
    result = datetime.fromisoformat(value)
    if result.utcoffset() is None:
        raise ValueError("Roster timestamps require an explicit timezone offset.")
    return result.astimezone(timezone.utc)


def freeze_roster(
    path: Path, *, activity_id: UUID, workshop_id: UUID, deadline: datetime,
    grading_cutoff: datetime, version: str, session_factory=SessionLocal,
    now: datetime | None = None,
) -> int:
    """Capture consenting Workshop members at challenge release."""
    assigned_at = now or datetime.now(timezone.utc)
    if not assigned_at < deadline <= grading_cutoff:
        raise ValueError("Use a future submission deadline and a grading cutoff at or after it.")
    with session_factory() as db:
        activity = db.get(LearningActivity, activity_id)
        if (activity is None or not activity.course_id or activity.exam_only or activity.archived_at
                or activity.activity_type != ActivityKind.challenge):
            raise ValueError("The pilot requires an active practice coding challenge linked to a course.")
        if (not activity_has_opened(activity, assigned_at) or activity_is_closed(activity, assigned_at)
                or (activity.closes_at and deadline > activity.closes_at)):
            raise ValueError("The pilot deadline must be within the challenge’s open submission window.")
        students = db.scalars(
            select(Profile.id)
            .join(WorkshopMember, WorkshopMember.profile_id == Profile.id)
            .join(Workshop, Workshop.id == WorkshopMember.workshop_id)
            .join(WorkshopActivity, WorkshopActivity.workshop_id == Workshop.id)
            .join(LearningActivity, LearningActivity.id == WorkshopActivity.activity_id)
            .where(
                Workshop.id == workshop_id, Workshop.archived_at.is_(None),
                Profile.role == UserRole.student, Profile.account_status == "active",
                LearningActivity.id == activity_id, LearningActivity.review_status == ReviewState.published,
                WorkshopMember.joined_at <= assigned_at, WorkshopActivity.added_at <= assigned_at,
                or_(LearningActivity.destination_workshop_id.is_(None),
                    LearningActivity.destination_workshop_id == workshop_id),
                workshop_shareable_activity_clause(Workshop.created_by),
            )
        ).all()
        rows = [
            (code, activity.course_id, activity_id, assigned_at.isoformat(), deadline.isoformat(),
             grading_cutoff.isoformat())
            for _, code in db.execute(
                text(CURRENT_CODES_SQL), {"current_consent_version": version, "students": students},
            )
        ] if students else []
    if not rows:
        raise ValueError("No current consenting learners can see this challenge in the selected Workshop.")
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("x", newline="", encoding="utf-8") as handle:
        writer = csv.writer(handle)
        writer.writerow(ROSTER_COLUMNS)
        writer.writerows(sorted(rows))
    return len(rows)


def read_rosters(paths: list[Path], *, now: datetime | None = None) -> list[dict[str, str]]:
    seen: set[tuple[str, ...]] = set()
    parsed = []
    moment = now or datetime.now(timezone.utc)
    for path in paths:
        with path.open(encoding="utf-8-sig", newline="") as handle:
            reader = csv.DictReader(handle)
            if reader.fieldnames != list(ROSTER_COLUMNS):
                raise ValueError("Use the fields written by --freeze-activity for every roster.")
            for row in reader:
                if None in row or any(not row[name] for name in ROSTER_COLUMNS):
                    raise ValueError("Every frozen roster row must have exactly six populated fields.")
                if not re.fullmatch(r"rs_[0-9a-f]{20}", row["student_id"]):
                    raise ValueError("The roster must contain research codes without direct identifiers.")
                ids = tuple(str(UUID(row[column])) for column in ("course_id", "activity_id"))
                key = (row["student_id"], *ids)
                assigned, deadline, cutoff = (timestamp(row[column]) for column in ROSTER_COLUMNS[3:])
                if key in seen or not assigned < deadline <= cutoff <= moment:
                    raise ValueError("Use one roster row per learner and challenge with a completed observation window.")
                seen.add(key)
                parsed.append(dict(zip(ROSTER_COLUMNS, (*key, *(t.isoformat() for t in (assigned, deadline, cutoff))))))
    if not parsed:
        raise ValueError("The supplied rosters contain no assignments.")
    return parsed
