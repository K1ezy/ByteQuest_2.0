"""Execute the research export script's queries against rollback-only synthetic rows."""

from __future__ import annotations

import csv
import os
import sys
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pandas as pd
import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url
from sqlalchemy.exc import StatementError
from sqlalchemy.orm import Session

from app.core.config import settings
from app.services.usernames import starter_username
from scripts import destroy_research_link, export_ml_dataset, pilot_roster

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from ml_pipeline.train_compare import (  # noqa: E402
    _coverage_report, _validate_coverage, _validate_hint_frame, _validate_training_frame,
)


pytestmark = pytest.mark.integration


def test_documented_exports_require_latest_current_consent(tmp_path: Path) -> None:
    database_url = os.getenv("BYTEQUEST_TEST_DATABASE_URL") or settings.DATABASE_URL
    parsed = make_url(database_url)
    if parsed.get_backend_name() != "postgresql" or parsed.host not in {"localhost", "127.0.0.1", "::1"}:
        pytest.fail("This integration test requires a loopback PostgreSQL URL.")
    if parsed.drivername == "postgresql":
        parsed = parsed.set(drivername="postgresql+psycopg2")

    queries = [text(export_ml_dataset.ATTEMPTS_SQL), text(export_ml_dataset.HINTS_SQL)]
    current_version = f"synthetic-current-{uuid.uuid4().hex}"
    old_version = f"synthetic-old-{uuid.uuid4().hex}"
    now = datetime.now(timezone.utc)
    engine = create_engine(parsed)
    try:
        with engine.connect() as connection:
            transaction = connection.begin()
            try:
                students: dict[str, tuple[uuid.UUID, str]] = {}
                for label in ("accepted", "withdrawn", "old", "none", "renewed"):
                    student_id = uuid.uuid4()
                    pseudonym = f"synthetic-export-{student_id.hex}"
                    connection.execute(text("INSERT INTO auth.users (id) VALUES (:id)"), {"id": student_id})
                    connection.execute(
                        text(
                            "INSERT INTO public.profiles (id, pseudonym_id, username) "
                            "VALUES (:id, :pseudonym, :username)"
                        ),
                        {"id": student_id, "pseudonym": pseudonym,
                         "username": starter_username(student_id)},
                    )
                    students[label] = (student_id, pseudonym)

                course_id = uuid.uuid4()
                activity_id = uuid.uuid4()
                exam_id = uuid.uuid4()
                connection.execute(
                    text("INSERT INTO public.courses (id, code, title) VALUES (:id, :code, 'Synthetic export course')"),
                    {"id": course_id, "code": f"EX{uuid.uuid4().hex[:16]}"},
                )
                connection.execute(
                    text(
                        "INSERT INTO public.learning_activities "
                        "(id, activity_type, language, topic_concept, course_id) "
                        "VALUES (:id, 'quiz', 'python', 'loops', :course_id)"
                    ),
                    {"id": activity_id, "course_id": course_id},
                )
                connection.execute(
                    text(
                        "INSERT INTO public.exams "
                        "(id, created_by, title, opens_at, closes_at, duration_minutes) "
                        "VALUES (:id, :created_by, 'Synthetic export exam', :opens_at, :closes_at, 60)"
                    ),
                    {"id": exam_id, "created_by": students["accepted"][0],
                     "opens_at": now - timedelta(days=1), "closes_at": now + timedelta(days=1)},
                )
                connection.execute(
                    text(
                        "INSERT INTO public.exam_items "
                        "(exam_id, activity_id, position, points, snapshot_json) "
                        "VALUES (:exam_id, :activity_id, 1, 10, '{}'::jsonb)"
                    ),
                    {"exam_id": exam_id, "activity_id": activity_id},
                )
                for student_id, _ in students.values():
                    connection.execute(
                        text(
                            "INSERT INTO public.activity_attempts "
                            "(student_id, activity_id, attempt_number, score_percentage, is_successful, created_at) "
                            "VALUES (:student_id, :activity_id, 1, 80, true, :created_at)"
                        ),
                        {"student_id": student_id, "activity_id": activity_id,
                         "created_at": now - timedelta(hours=1)},
                    )
                    connection.execute(
                        text(
                            "INSERT INTO public.hint_uses "
                            "(student_id, activity_id, request_key, source, body, created_at) "
                            "VALUES (:student_id, :activity_id, 'synthetic-hint', 'reviewed', "
                            "'Never exported hint text', :created_at)"
                        ),
                        {"student_id": student_id, "activity_id": activity_id,
                         "created_at": now - timedelta(hours=2)},
                    )
                    connection.execute(
                        text(
                            "INSERT INTO public.exam_attempts "
                            "(exam_id, student_id, attempt_number, status, started_at, due_at, "
                            "submitted_at, result_released_at, score, max_score) "
                            "VALUES (:exam_id, :student_id, 1, 'submitted', :started_at, :due_at, "
                            ":submitted_at, :released_at, 8, 10)"
                        ),
                        {"exam_id": exam_id, "student_id": student_id,
                         "started_at": now - timedelta(hours=2),
                         "due_at": now - timedelta(minutes=30),
                         "submitted_at": now - timedelta(hours=1),
                         "released_at": now - timedelta(minutes=15)},
                    )

                def consent(label: str, choice: str, version: str) -> None:
                    connection.execute(
                        text(
                            "INSERT INTO public.research_consents "
                            "(student_id, document_version, choice) VALUES (:student_id, :version, :choice)"
                        ),
                        {"student_id": students[label][0], "version": version, "choice": choice},
                    )

                consent("accepted", "accepted", current_version)
                consent("withdrawn", "accepted", current_version)
                consent("withdrawn", "withdrawn", current_version)
                consent("old", "accepted", old_version)
                consent("renewed", "accepted", current_version)
                consent("renewed", "withdrawn", current_version)
                consent("renewed", "accepted", current_version)

                # Accepting consent issues a random research code; never declining-only students.
                codes = dict(connection.execute(
                    text("SELECT student_id, code FROM bytequest_private.research_codes "
                         "WHERE student_id = ANY(:ids)"),
                    {"ids": [student_id for student_id, _ in students.values()]},
                ).all())
                assert students["none"][0] not in codes
                account_hexes = [student_id.hex for student_id, _ in students.values()]

                for query in queries:
                    with pytest.raises(StatementError):
                        connection.execute(query).all()
                    current = connection.execute(
                        query, {"current_consent_version": current_version}
                    ).mappings().all()
                    assert {row["student_id"] for row in current} == {
                        codes[students["accepted"][0]], codes[students["renewed"][0]]
                    }
                    # No account id, pseudonym or raw row id survives into the export.
                    exported = " ".join(str(value) for row in current for value in row.values())
                    assert all(hexed not in exported.replace("-", "") for hexed in account_hexes)
                    assert all(pseudonym not in exported for _, pseudonym in students.values())
                    assert "Never exported hint text" not in exported
                    old = connection.execute(
                        query, {"current_consent_version": old_version}
                    ).mappings().all()
                    assert {row["student_id"] for row in old} == {codes[students["old"][0]]}
                    assert connection.execute(
                        query, {"current_consent_version": "no-approved-version"}
                    ).all() == []

                def session_factory():
                    return Session(bind=connection, join_transaction_mode="create_savepoint")

                # The script writes the same rows as CSVs the trainer reads.
                assert export_ml_dataset.export(
                    tmp_path, version=current_version, session_factory=session_factory
                ) == (2, 2, 0)  # quiz-only fixture: history rows, no challenge to predict
                with (tmp_path / "data" / "attempts.csv").open(encoding="utf-8") as handle:
                    exported_rows = list(csv.DictReader(handle))
                assert {row["student_id"] for row in exported_rows} == {
                    codes[students["accepted"][0]], codes[students["renewed"][0]]
                }
                # The trainer's own validation accepts the files as written.
                assert len(_validate_training_frame(pd.read_csv(tmp_path / "data" / "attempts.csv"))) == 2
                assert len(_validate_hint_frame(pd.read_csv(tmp_path / "data" / "hints.csv"))) == 2
                assert export_ml_dataset.export(
                    tmp_path, version="no-approved-version", session_factory=session_factory
                ) == (0, 0, 0)
                assert (tmp_path / "data" / "hints.csv").read_text(encoding="utf-8").startswith("id,student_id")
                assert (tmp_path / "ten_model_inputs" / "ten_model_inputs.csv").read_text(
                    encoding="utf-8").startswith("student_id,course_id,language,activity_id,first_submission_passed,")

                # Capture a roster with no-submit (abandoned vs unknown start), failed, pending, and graded assignments,
                # plus mid-pilot roster addition and withdrawal and post-release metadata mutation.
                late_student, dropped_student = uuid.uuid4(), uuid.uuid4()
                for extra_id, tag in ((late_student, "late"), (dropped_student, "dropped")):
                    connection.execute(text("INSERT INTO auth.users (id) VALUES (:id)"), {"id": extra_id})
                    connection.execute(
                        text("INSERT INTO public.profiles (id, pseudonym_id, username) VALUES (:id, :pseudonym, :username)"),
                        {"id": extra_id, "pseudonym": f"synthetic-{tag}-{extra_id.hex}", "username": starter_username(extra_id)},
                    )
                    connection.execute(
                        text("INSERT INTO public.research_consents (student_id, document_version, choice) VALUES (:id, :v, 'accepted')"),
                        {"id": extra_id, "v": current_version},
                    )
                extra_codes = dict(connection.execute(
                    text("SELECT student_id, code FROM bytequest_private.research_codes WHERE student_id = ANY(:ids)"),
                    {"ids": [late_student, dropped_student]},
                ).all())

                owner, workshop, challenge = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
                connection.execute(text("INSERT INTO auth.users (id) VALUES (:id)"), {"id": owner})
                connection.execute(text("""
                    INSERT INTO public.profiles (id, pseudonym_id, username, role)
                    VALUES (:id, :pseudonym, :username, 'admin')
                """), {"id": owner, "pseudonym": f"synthetic-owner-{owner.hex}", "username": starter_username(owner)})
                connection.execute(text("""
                    INSERT INTO public.workshops (id, name, language, join_code, created_by)
                    VALUES (:id, 'Synthetic pilot Workshop', 'python', :code, :owner)
                """), {"id": workshop, "code": uuid.uuid4().hex[:8].upper(), "owner": owner})
                release = now - timedelta(minutes=20)
                deadline = now - timedelta(minutes=3)
                cutoff = now - timedelta(minutes=1)
                connection.execute(text("""
                    INSERT INTO public.learning_activities
                    (id, activity_type, language, topic_concept, difficulty_level, course_id, review_status, opens_at, closes_at)
                    VALUES (:id, 'challenge', 'python', 'loops', 1, :course, 'published', :release, :deadline)
                """), {"id": challenge, "course": course_id, "release": release, "deadline": deadline})
                connection.execute(text("""
                    INSERT INTO public.workshop_activities (workshop_id, activity_id, added_at)
                    VALUES (:workshop, :challenge, :release)
                """), {"workshop": workshop, "challenge": challenge, "release": release})
                for label, (student, _) in students.items():
                    consent(label, "accepted", current_version)
                    connection.execute(text("""
                        INSERT INTO public.workshop_members (workshop_id, profile_id, joined_at)
                        VALUES (:workshop, :student, :release)
                    """), {"workshop": workshop, "student": student, "release": release})
                connection.execute(text("""
                    INSERT INTO public.workshop_members (workshop_id, profile_id, joined_at)
                    VALUES (:workshop, :student, :release)
                """), {"workshop": workshop, "student": dropped_student, "release": release})
                roster = tmp_path / "roster.csv"
                assert pilot_roster.freeze_roster(
                    roster, activity_id=challenge, workshop_id=workshop, deadline=deadline,
                    grading_cutoff=cutoff, now=release, version=current_version, session_factory=session_factory,
                ) == 6
                # Mutate challenge metadata after release; reconciliation must keep the frozen at-assignment values.
                connection.execute(text("""
                    UPDATE public.learning_activities
                    SET topic_concept = 'recursion', difficulty_level = 3
                    WHERE id = :challenge
                """), {"challenge": challenge})
                # Record mid-pilot roster addition (never starts) and withdrawal (excluded before deadline).
                pilot_roster.record_roster_change(
                    roster, student_code=extra_codes[late_student], event="added",
                    effective_at=release + timedelta(minutes=5),
                )
                pilot_roster.record_roster_change(
                    roster, student_code=extra_codes[dropped_student], event="withdrawn",
                    effective_at=release + timedelta(minutes=6),
                )
                consent("withdrawn", "withdrawn", current_version)
                accepted_at = release + timedelta(minutes=2)
                for label, status, sample in (
                    ("accepted", "completed", False), ("renewed", "completed", True),
                    ("old", "failed", False), ("none", "queued", False),
                ):
                    job = uuid.uuid4()
                    connection.execute(text("""
                        INSERT INTO public.submission_jobs
                        (id, student_id, activity_id, idempotency_key, source_code,
                         dry_run_only, status, created_at, updated_at)
                        VALUES (:id, :student, :challenge, :key, 'synthetic', :sample, :status, :accepted, :cutoff)
                    """), {"id": job, "student": students[label][0], "challenge": challenge, "key": str(job),
                           "sample": sample, "status": status, "accepted": accepted_at, "cutoff": cutoff})
                    if label == "accepted":
                        connection.execute(text("""
                            INSERT INTO public.activity_attempts
                            (student_id, activity_id, submission_job_id, attempt_number,
                             score_percentage, is_successful, created_at)
                            VALUES (:student, :challenge, :job, 1, 100, true, :cutoff)
                        """), {"student": students[label][0], "job": job, "challenge": challenge, "cutoff": cutoff})
                assert export_ml_dataset.export(
                    tmp_path, version=current_version, rosters=[roster], session_factory=session_factory
                ) == (5, 4, 1)
                coverage = pd.read_csv(tmp_path / "data" / "assignment_coverage.csv")
                assert sorted(coverage["grading_state"]) == [
                    "failed", "graded", "no_submission", "no_submission", "ungraded_at_cutoff",
                ]
                assert sorted(coverage["start_status"]) == [
                    "abandoned", "submitted", "submitted", "submitted", "unknown",
                ]
                assert extra_codes[dropped_student] not in set(coverage["student_id"])
                late_row = coverage.loc[coverage["student_id"].eq(extra_codes[late_student])].iloc[0]
                assert late_row["roster_event"] == "added"
                assert late_row["start_status"] == "unknown"
                assert coverage["first_valid_attempt_id"].notna().sum() == 1
                assert set(coverage["topic_concept"]) == {"loops"}
                assert set(coverage["difficulty_level"]) == {1}
                summary = _coverage_report(_validate_coverage(coverage))
                assert summary["overall"]["no_submission_breakdown"] == {
                    "abandoned": 1, "start_status_unknown": 1,
                }
                exported = pd.read_csv(tmp_path / "data" / "attempts.csv")
                recorded = exported.loc[exported["activity_type"].eq("challenge")].iloc[0]
                assert pd.Timestamp(recorded["submitted_at"]) == accepted_at
                assert pd.Timestamp(recorded["created_at"]) == cutoff

                assert destroy_research_link.destroy(confirm=False, session_factory=session_factory) >= len(codes)
                assert connection.execute(text("SELECT count(*) FROM bytequest_private.research_codes")).scalar_one() >= len(codes)
                destroy_research_link.destroy(confirm=True, session_factory=session_factory)
                assert connection.execute(text("SELECT count(*) FROM bytequest_private.research_codes")).scalar_one() == 0
                assert connection.execute(queries[0], {"current_consent_version": current_version}).all() == []
            finally:
                transaction.rollback()
    finally:
        engine.dispose()
