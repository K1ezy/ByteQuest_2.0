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

LEGACY_ROSTER_COLUMNS = ("student_id", "course_id", "activity_id", "assigned_at", "deadline", "grading_cutoff")
ROSTER_COLUMNS = (
    "student_id", "course_id", "activity_id",
    "topic_concept", "difficulty_level",
    "assigned_at", "deadline", "grading_cutoff",
    "roster_event", "effective_at",
)
ROSTER_EVENTS = ("assigned", "added", "withdrawn")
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
       COALESCE(NULLIF(r.topic_concept, ''), a.topic_concept) AS topic_concept,
       COALESCE(r.difficulty_level, a.difficulty_level) AS difficulty_level,
       r.assigned_at, r.deadline, r.grading_cutoff,
       r.roster_event, r.effective_at,
       CASE WHEN grade.id IS NOT NULL THEN 'graded'
            WHEN job.accepted IS NULL THEN 'no_submission'
            ELSE 'ungraded' END AS status,
       CASE WHEN grade.id IS NOT NULL THEN 'graded'
            WHEN job.accepted IS NULL THEN 'no_submission'
            WHEN job.failed_at_cutoff THEN 'failed'
            ELSE 'ungraded_at_cutoff' END AS grading_state,
       CASE WHEN grade.id IS NOT NULL OR job.accepted IS NOT NULL THEN 'submitted'
            WHEN doc_start.started THEN 'abandoned'
            ELSE 'unknown' END AS start_status,
       grade.id AS first_valid_attempt_id, grade.is_successful AS first_submission_passed,
       history.prior_graded_attempts, history.prior_graded_tasks
FROM jsonb_to_recordset(CAST(:roster AS jsonb)) AS r(
    student_id text, course_id uuid, activity_id uuid,
    topic_concept text, difficulty_level integer,
    assigned_at timestamptz, deadline timestamptz, grading_cutoff timestamptz,
    roster_event text, effective_at timestamptz)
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
        AND NOT j.dry_run_only AND j.created_at BETWEEN r.effective_at AND r.deadline
    HAVING count(*) > 0
) AS job ON TRUE
LEFT JOIN LATERAL (
    SELECT TRUE AS started
    WHERE EXISTS (
        SELECT 1 FROM public.submission_jobs AS dj
        WHERE dj.student_id = rc.student_id AND dj.activity_id = r.activity_id
            AND dj.dry_run_only AND dj.created_at BETWEEN r.effective_at AND r.deadline
    ) OR EXISTS (
        SELECT 1 FROM public.hint_uses AS hu
        WHERE hu.student_id = rc.student_id AND hu.activity_id = r.activity_id
            AND hu.created_at BETWEEN r.effective_at AND r.deadline
    ) OR EXISTS (
        SELECT 1 FROM public.activity_drafts AS ad
        WHERE ad.student_id = rc.student_id AND ad.activity_id = r.activity_id
            AND ad.updated_at BETWEEN r.effective_at AND r.deadline
    )
) AS doc_start ON TRUE
LEFT JOIN LATERAL (
    SELECT md5(rc.code || ':' || aa.id::text) AS id, aa.is_successful
    FROM public.submission_jobs AS j
    JOIN public.activity_attempts AS aa ON aa.submission_job_id = j.id
        AND aa.student_id = j.student_id AND aa.activity_id = j.activity_id
    WHERE j.student_id = rc.student_id AND j.activity_id = r.activity_id
        AND NOT j.dry_run_only AND j.created_at BETWEEN r.effective_at AND r.deadline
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
        AND prior.created_at < r.effective_at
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
        topic = (activity.topic_concept or "").strip()
        difficulty = "" if activity.difficulty_level is None else str(int(activity.difficulty_level))
        assigned_iso = assigned_at.isoformat()
        rows = [
            (
                code, activity.course_id, activity_id, topic, difficulty,
                assigned_iso, deadline.isoformat(), grading_cutoff.isoformat(),
                "assigned", assigned_iso,
            )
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


def record_roster_change(
    path: Path, *, student_code: str, event: str, effective_at: datetime,
) -> None:
    """Append an auditable mid-pilot roster addition or withdrawal with its effective time."""
    if event not in ("added", "withdrawn"):
        raise ValueError("Roster changes must use event 'added' or 'withdrawn'.")
    if not re.fullmatch(r"rs_[0-9a-f]{20}", student_code):
        raise ValueError("Roster changes must use a research code without direct identifiers.")
    if effective_at.utcoffset() is None:
        raise ValueError("Roster change timestamps require an explicit timezone offset.")
    effective = effective_at.astimezone(timezone.utc)
    with path.open(encoding="utf-8-sig", newline="") as handle:
        reader = csv.DictReader(handle)
        if reader.fieldnames != list(ROSTER_COLUMNS):
            raise ValueError("Roster changes require a roster CSV written by --freeze-activity.")
        existing = list(reader)
    if not existing:
        raise ValueError("Cannot record a roster change on an empty roster CSV.")
    base = existing[0]
    assigned = timestamp(base["assigned_at"])
    deadline = timestamp(base["deadline"])
    cutoff = timestamp(base["grading_cutoff"])
    if event == "added" and not (assigned <= effective < deadline):
        raise ValueError("A roster addition must occur at or after release and before the deadline.")
    if event == "withdrawn" and not (assigned <= effective <= cutoff):
        raise ValueError("A roster withdrawal must occur between release and the grading cutoff.")
    new_row = [
        student_code, base["course_id"], base["activity_id"],
        base["topic_concept"], base["difficulty_level"],
        base["assigned_at"], base["deadline"], base["grading_cutoff"],
        event, effective.isoformat(),
    ]
    with path.open("a", newline="", encoding="utf-8") as handle:
        csv.writer(handle).writerow(new_row)


def _parse_difficulty(raw: str | None) -> int | None:
    text_val = (raw or "").strip()
    if not text_val:
        return None
    if not text_val.isdigit() or int(text_val) < 1:
        raise ValueError("Roster difficulty_level must be a positive whole number or blank.")
    return int(text_val)


def read_rosters(paths: list[Path], *, now: datetime | None = None) -> list[dict[str, object]]:
    event_order = {"assigned": 0, "added": 1, "withdrawn": 2}
    events_by_key: dict[tuple[str, str, str], list[tuple[datetime, int, dict[str, object]]]] = {}
    seen_events: set[tuple[str, str, str, str, str]] = set()
    moment = now or datetime.now(timezone.utc)
    for path in paths:
        with path.open(encoding="utf-8-sig", newline="") as handle:
            reader = csv.DictReader(handle)
            if reader.fieldnames == list(ROSTER_COLUMNS):
                legacy = False
            elif reader.fieldnames == list(LEGACY_ROSTER_COLUMNS):
                legacy = True
            else:
                raise ValueError("Use the fields written by --freeze-activity for every roster.")
            required = LEGACY_ROSTER_COLUMNS if legacy else (
                "student_id", "course_id", "activity_id",
                "assigned_at", "deadline", "grading_cutoff",
                "roster_event", "effective_at",
            )
            for row in reader:
                if None in row or any(not (row[name] or "").strip() for name in required):
                    raise ValueError("Every frozen roster row must populate all required fields.")
                if not re.fullmatch(r"rs_[0-9a-f]{20}", row["student_id"]):
                    raise ValueError("The roster must contain research codes without direct identifiers.")
                ids = tuple(str(UUID(row[column])) for column in ("course_id", "activity_id"))
                key = (row["student_id"], *ids)
                assigned, deadline, cutoff = (timestamp(row[column]) for column in ("assigned_at", "deadline", "grading_cutoff"))
                if not assigned < deadline <= cutoff <= moment:
                    raise ValueError("Every roster row must have a completed observation window.")
                if legacy:
                    topic, difficulty, roster_event, effective = None, None, "assigned", assigned
                else:
                    topic = (row["topic_concept"] or "").strip() or None
                    difficulty = _parse_difficulty(row["difficulty_level"])
                    roster_event = row["roster_event"].strip()
                    if roster_event not in ROSTER_EVENTS:
                        raise ValueError("Roster rows must use roster_event 'assigned', 'added', or 'withdrawn'.")
                    effective = timestamp(row["effective_at"])
                    if roster_event == "assigned" and effective != assigned:
                        raise ValueError("Initial assigned rows must have effective_at equal to assigned_at.")
                    if roster_event == "added" and not (assigned <= effective < deadline):
                        raise ValueError("Roster additions must have effective_at between assigned_at and deadline.")
                    if roster_event == "withdrawn" and not (assigned <= effective <= cutoff):
                        raise ValueError("Roster withdrawals must have effective_at between assigned_at and grading_cutoff.")
                dedup = (*key, roster_event, effective.isoformat())
                if dedup in seen_events:
                    raise ValueError("Duplicate roster event for the same learner, challenge, and timestamp.")
                seen_events.add(dedup)
                record: dict[str, object] = {
                    "student_id": key[0],
                    "course_id": key[1],
                    "activity_id": key[2],
                    "topic_concept": topic,
                    "difficulty_level": difficulty,
                    "assigned_at": assigned.isoformat(),
                    "deadline": deadline.isoformat(),
                    "grading_cutoff": cutoff.isoformat(),
                    "roster_event": roster_event,
                    "effective_at": effective.isoformat(),
                }
                events_by_key.setdefault(key, []).append((effective, event_order[roster_event], record))
    parsed: list[dict[str, object]] = []
    for key, timeline in events_by_key.items():
        if sum(1 for _, _, rec in timeline if rec["roster_event"] == "assigned") > 1:
            raise ValueError("Use one initial assigned row per learner and challenge.")
        timeline.sort(key=lambda item: (item[0], item[1]))
        latest_time, _, latest = timeline[-1]
        if latest["roster_event"] == "withdrawn":
            if latest_time <= timestamp(str(latest["deadline"])):
                continue
            active = [rec for _, _, rec in timeline if rec["roster_event"] != "withdrawn"]
            if not active:
                continue
            latest = {**active[-1], "roster_event": "withdrawn"}
        parsed.append(latest)
    if not parsed:
        raise ValueError("The supplied rosters contain no active assignments.")
    return parsed
