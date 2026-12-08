"""Export the de-identified training dataset for the two forecast models.

Writes, under ml_pipeline/:

    data/attempts.csv                        raw graded attempts (training input)
    data/hints.csv                           raw hint reveals (training input)
    data/assignment_coverage.csv             status of each frozen pilot assignment
    ten_model_inputs/ten_model_inputs.csv    one row per learner and challenge: the
                                             outcome and the ten manuscript inputs

The ten inputs are calculated by the trainer's own ten_model_input_table, which
calls the live predictor's feature code, so the table always matches what the
models are trained and served on. It is the readable copy; training reads the
raw files.

Only learners whose latest consent event accepts the current
RESEARCH_CONSENT_VERSION appear, keyed by their research code. Students answer
at sign-up (an optional checkbox in the Terms step) or once on the Dashboard.
Needs the database owner's DATABASE_URL and institutional approval. Run from backend/:

    .venv\\Scripts\\python -m scripts.export_ml_dataset --research-approved

then train from the repository root:

    python ml_pipeline/train_compare.py --data-csv <attempts> --hints-csv <hints> --coverage-csv <coverage> --research-approved
"""

from __future__ import annotations

import argparse
import csv
import json
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import UUID

import pandas as pd

from sqlalchemy import text

from app.core.config import settings
from app.core.database import SessionLocal
from scripts.pilot_roster import (
    COVERAGE_SQL, LATEST_CONSENT_SQL, freeze_roster, read_rosters, record_roster_change, timestamp,
)

ML_PIPELINE = Path(__file__).resolve().parents[2] / "ml_pipeline"
sys.path.insert(0, str(ML_PIPELINE.parent))
from ml_pipeline.train_compare import ten_model_input_table  # noqa: E402

ATTEMPTS_SQL = LATEST_CONSENT_SQL + """
SELECT
    md5(rc.code || ':' || aa.id::text) AS id,
    rc.code AS student_id,
    aa.activity_id::text AS activity_id,
    la.course_id::text AS course_id,
    aa.exam_attempt_id::text AS exam_attempt_id,
    aa.attempt_number,
    aa.created_at,
    sj.created_at AS submitted_at,
    la.language::text AS language,
    la.activity_type::text AS activity_type,
    aa.is_successful,
    aa.score_percentage,
    aa.error_category,
    aa.compiler_status_id
FROM public.activity_attempts AS aa
JOIN latest_consent AS consent ON consent.student_id = aa.student_id
    AND consent.choice = 'accepted'
    AND consent.document_version = :current_consent_version
JOIN bytequest_private.research_codes AS rc ON rc.student_id = aa.student_id
JOIN public.learning_activities AS la ON la.id = aa.activity_id
LEFT JOIN public.submission_jobs AS sj ON sj.id = aa.submission_job_id
    AND sj.student_id = aa.student_id AND sj.activity_id = aa.activity_id
    AND NOT sj.dry_run_only
WHERE aa.exam_attempt_id IS NULL AND la.course_id IS NOT NULL
ORDER BY rc.code, aa.created_at, aa.attempt_number, aa.id
"""

# Who, where and when only: never the hint text, its source or the request key.
HINTS_SQL = LATEST_CONSENT_SQL + """
SELECT
    md5(rc.code || ':' || hu.id::text) AS id,
    rc.code AS student_id,
    hu.activity_id::text AS activity_id,
    la.course_id::text AS course_id,
    la.language::text AS language,
    hu.created_at
FROM public.hint_uses AS hu
JOIN latest_consent AS consent ON consent.student_id = hu.student_id
    AND consent.choice = 'accepted'
    AND consent.document_version = :current_consent_version
JOIN bytequest_private.research_codes AS rc ON rc.student_id = hu.student_id
JOIN public.learning_activities AS la ON la.id = hu.activity_id
WHERE la.course_id IS NOT NULL
ORDER BY rc.code, hu.created_at, hu.id
"""


def _write(db, sql: str, version: str, path: Path, **parameters) -> int:
    result = db.execute(text(sql), {"current_consent_version": version, **parameters})
    rows = result.all()
    with path.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.writer(handle)
        writer.writerow(result.keys())  # headers even when empty: the trainer accepts a hint file with no rows
        writer.writerows(rows)
    return len(rows)


def export(root: Path, *, version: str, rosters: list[Path] | None = None, session_factory=SessionLocal) -> tuple[int, int, int]:
    """Write the three CSVs under root (normally ml_pipeline/); returns attempt, hint and table row counts."""
    if not version.strip():
        raise ValueError("RESEARCH_CONSENT_VERSION is empty, so no learner can have consented.")
    roster = read_rosters(rosters) if rosters else None
    data, inputs = root / "data", root / "ten_model_inputs"
    if roster is None and (data / "assignment_coverage.csv").exists():
        raise ValueError("Use a separate output directory for an export without the frozen pilot rosters.")
    data.mkdir(parents=True, exist_ok=True)
    inputs.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=root, prefix=".research-export-") as directory:
        staging = Path(directory)
        paths = {name: staging / name for name in ("attempts.csv", "hints.csv", "assignment_coverage.csv")}
        with session_factory() as db:
            if session_factory is SessionLocal:
                db.connection(execution_options={"isolation_level": "REPEATABLE READ"})
            attempts = _write(db, ATTEMPTS_SQL, version, paths["attempts.csv"])
            hints = _write(db, HINTS_SQL, version, paths["hints.csv"])
            if roster is not None:
                _write(db, COVERAGE_SQL, version, paths["assignment_coverage.csv"], roster=json.dumps(roster))
        coverage = (
            pd.read_csv(paths["assignment_coverage.csv"], dtype={"first_valid_attempt_id": str})
            if roster is not None else None
        )
        table = ten_model_input_table(
            pd.read_csv(paths["attempts.csv"], dtype={"id": str}),
            pd.read_csv(paths["hints.csv"]), coverage_df=coverage,
        )
        output = staging / "ten_model_inputs.csv"
        table.to_csv(output, index=False)
        for name, path in paths.items():
            if path.is_file():
                path.replace(data / name)
        output.replace(inputs / output.name)
    return attempts, hints, len(table)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--research-approved", action="store_true",
                        help="attest that institutional approval and consent are in place")
    parser.add_argument("--out", type=Path, default=ML_PIPELINE, help=f"root folder (default {ML_PIPELINE})")
    parser.add_argument("--freeze-activity", type=UUID, help="Capture this challenge’s roster when it opens.")
    parser.add_argument("--workshop-id", type=UUID, help="Workshop receiving the challenge.")
    parser.add_argument("--deadline", type=timestamp, help="ISO 8601 submission cutoff with timezone.")
    parser.add_argument("--grading-cutoff", type=timestamp, help="ISO 8601 grading review cutoff with timezone.")
    parser.add_argument("--roster", type=Path, action="append", help="Reconcile a frozen roster CSV. Repeat for each challenge.")
    parser.add_argument("--record-roster-change", type=Path, help="Append an addition or withdrawal to a frozen roster CSV.")
    parser.add_argument("--student-code", help="Research code (rs_...) for --record-roster-change.")
    parser.add_argument("--roster-event", choices=("added", "withdrawn"), help="Roster change type.")
    parser.add_argument("--effective-at", type=timestamp, help="ISO 8601 effective time with timezone for --record-roster-change.")
    args = parser.parse_args()
    if not args.research_approved:
        parser.error("Real student data needs --research-approved after institutional approval.")
    if not settings.RESEARCH_CONSENT_ACTIVE:
        parser.error("RESEARCH_CONSENT_ACTIVE is off, so the study is closed.")
    change_fields = (args.record_roster_change, args.student_code, args.roster_event, args.effective_at)
    capture_fields = (args.freeze_activity, args.workshop_id, args.deadline, args.grading_cutoff)
    if any(change_fields):
        if not all(change_fields) or any(capture_fields) or args.roster:
            parser.error("Recording a roster change needs --record-roster-change, --student-code, --roster-event, and --effective-at together.")
        record_roster_change(
            args.record_roster_change, student_code=args.student_code,
            event=args.roster_event, effective_at=args.effective_at,
        )
        print(f"Recorded roster {args.roster_event} for {args.student_code} in {args.record_roster_change}.")
        return
    if any(capture_fields):
        if not all(capture_fields) or args.roster:
            parser.error("Freezing needs activity, Workshop, deadline and grading cutoff together.")
        path = args.out / "data" / f"roster-{args.freeze_activity}-{args.workshop_id}.csv"
        count = freeze_roster(path, activity_id=args.freeze_activity, workshop_id=args.workshop_id,
                              deadline=args.deadline, grading_cutoff=args.grading_cutoff,
                              version=settings.RESEARCH_CONSENT_VERSION)
        print(f"Captured {count} consenting learners in {path}.")
        return
    attempts, hints, rows = export(args.out, version=settings.RESEARCH_CONSENT_VERSION, rosters=args.roster)
    print(f"Wrote {attempts} attempt rows and {hints} hint rows to {args.out / 'data'}, and "
          f"{rows} ten-input rows to {args.out / 'ten_model_inputs' / 'ten_model_inputs.csv'} "
          f"(consent version {settings.RESEARCH_CONSENT_VERSION}).")


if __name__ == "__main__":
    main()
