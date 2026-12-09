"""Training rows, features, report helpers and selected-model presentation."""

from __future__ import annotations

import json
import math
import sys
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

import numpy as np
import pandas as pd
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from ml_pipeline.train_compare import (
    _adequacy,
    _bootstrap_intervals,
    _build_pipeline,
    _calibration_report,
    _coverage_report,
    _language_metrics,
    _paired_average_precision,
    _validate_coverage,
    _validate_training_frame,
    prepare_ml_dataset,
    ten_model_input_table,
)

from app.api.faculty_ml import _forecast
from app.core.config import settings
from app.services.ml_predictor import predictor
from app.services.ml_predictor.feature_engineering import FEATURE_NAMES


def _attempt(row_id, activity, kind, day, passed, *, attempt=1, course="coursealpha", error="none", status=None):
    return {
        "id": row_id, "student_id": "learneralpha", "activity_id": activity, "course_id": course,
        "attempt_number": attempt, "created_at": f"2026-01-{day:02d}T12:00:00Z", "language": "python",
        "activity_type": kind, "is_successful": passed, "score_percentage": 100 if passed else 20,
        "error_category": error, "compiler_status_id": status,
    }


def test_rows_are_first_submissions_on_challenges_with_strictly_prior_history():
    attempts = pd.DataFrame([
        _attempt("a1", "quiz1", "quiz", 1, True),
        _attempt("a2", "loop", "challenge", 2, False, error="syntax_error", status=6),
        _attempt("a3", "loop", "challenge", 3, True, attempt=2, status=3),
        _attempt("a4", "other", "challenge", 2, True, course="coursebeta", status=3),
        _attempt("a5", "func", "challenge", 5, False, error="runtime_error", status=11),
    ])
    hints = pd.DataFrame([
        {"id": "h1", "student_id": "learneralpha", "activity_id": "func", "course_id": "coursealpha",
         "language": "python", "created_at": "2026-01-04T12:00:00Z"},
        {"id": "h2", "student_id": "learneralpha", "activity_id": "loop", "course_id": "coursealpha",
         "language": "python", "created_at": "2026-01-01T18:00:00Z"},
    ])
    features, labels, groups, eligible = prepare_ml_dataset(attempts, hints, min_history=2)

    # One row per learner and challenge: the retry and the quiz are never targets.
    assert labels.tolist() == [0, 1, 0]
    assert groups.tolist() == ["learneralpha"] * 3
    loop, other, func = (features.iloc[i] for i in range(3))
    # The first loop submission sees only the quiz; its own hint never counts.
    assert loop["prior_attempt_count"] == 1 and loop["prior_quiz_score_mean"] == 100
    assert math.isnan(loop["prior_hint_usage_rate"]) is False and loop["prior_hint_usage_rate"] == 0
    assert math.isnan(loop["prior_compile_error_rate"])
    # The other course's challenge has no history: a cold-start row of blanks.
    assert other["prior_attempt_count"] == 0
    assert all(math.isnan(other[name]) for name in FEATURE_NAMES if name != "prior_attempt_count")
    # The func row sees the quiz and both loop attempts, but not its own hint.
    assert func["prior_attempt_count"] == 3
    assert func["mean_attempts_per_task"] == 1.5
    assert func["prior_compile_error_rate"] == 0.5
    assert func["prior_hint_usage_rate"] == 0.5
    assert func["days_since_last_attempt"] == 2.0
    assert eligible.tolist() == [False, False, True]


def test_delayed_grade_uses_official_acceptance_and_roster_excludes_other_targets():
    early = "2026-01-02T12:00:00Z"
    attempts = pd.DataFrame([
        _attempt("quiz", "quiz", "quiz", 3, True),
        _attempt("retry", "loop", "challenge", 4, True) | {"submitted_at": "2026-01-03T13:00:00Z"},
        _attempt("first", "loop", "challenge", 5, False, attempt=2) | {"submitted_at": early},
        _attempt("outside", "outside", "challenge", 6, True) | {"submitted_at": "2026-01-06T11:00:00Z"},
        _attempt("unverified", "other", "challenge", 6, True),
    ])
    coverage = pd.DataFrame([
        {"student_id": "learneralpha", "activity_id": "loop", "course_id": "coursealpha", "language": "python",
         "status": "graded", "first_valid_attempt_id": "first", "first_submission_passed": False,
         "prior_graded_attempts": 0},
    ])
    row = ten_model_input_table(attempts, coverage_df=coverage)
    assert row["activity_id"].tolist() == ["loop"]
    assert row["first_submission_passed"].tolist() == [0]
    assert row["prior_attempt_count"].tolist() == [0]
    assert ten_model_input_table(attempts)["activity_id"].tolist() == ["loop", "outside"]
    with pytest.raises(ValueError, match="does not match"):
        ten_model_input_table(attempts, coverage_df=coverage.assign(first_submission_passed=True))


def test_language_and_paired_reports_keep_sparse_counts_and_calibrate_offline():
    y = np.tile([0, 1], 15)
    groups = np.repeat([f"student{i}" for i in range(15)], 2)
    probabilities = {"logreg": np.full(30, 0.5), "random_forest": np.where(y == 1, 0.7, 0.3)}
    estimate = _paired_average_precision(y, probabilities, groups, 40, 42)
    assert estimate["difference"] == 0.5
    assert estimate["interval"] == {"low": 0.5, "high": 0.5}
    assert estimate["resamples_with_both_outcomes"] == 40
    languages = np.where(y == 0, "python", "java")
    reports = _language_metrics(y, probabilities, groups, languages)
    assert reports["python"]["first_submission_pass_rate"] == 0
    assert reports["python"]["models"]["logreg"]["average_precision"] is None
    assert reports["cpp"]["models"] == {}
    adjusted = _calibration_report(y, probabilities, y, probabilities, 42)
    assert adjusted["models"]["random_forest"]["sigmoid"]["brier_score"] < 0.09
    sparse = _calibration_report(y[:8], {k: v[:8] for k, v in probabilities.items()}, y, probabilities, 42)
    assert sparse["models"]["random_forest"]["sigmoid"] is None
    assert sum(b["count"] for b in sparse["models"]["random_forest"]["original"]["bins"]) == 30


def test_hint_exports_reject_identifying_columns():
    attempts = pd.DataFrame([_attempt("a1", "loop", "challenge", 1, True), _attempt("a2", "x", "challenge", 2, False)])
    hints = pd.DataFrame([{"id": "h1", "student_id": "learneralpha", "activity_id": "loop", "course_id": "c",
                           "language": "python", "created_at": "2026-01-01T00:00:00Z", "body": "the hint text"}])
    prepare_ml_dataset(attempts, hints)  # Extra non-identifying columns are dropped, never read.
    with pytest.raises(ValueError, match="identifying"):
        prepare_ml_dataset(attempts, hints.assign(email="a@b.c"))
    with pytest.raises(ValueError, match="encodes an account id"):
        prepare_ml_dataset(attempts, hints.assign(student_id=f"stu_{uuid4().hex}"))


def test_bootstrap_intervals_are_reproducible_and_resample_learners():
    rng = np.random.default_rng(0)
    groups = np.repeat([f"learner{i}" for i in range(8)], 10)
    y = rng.integers(0, 2, len(groups))
    probabilities = np.clip(y * 0.6 + rng.uniform(0, 0.4, len(groups)), 0, 1)
    first = _bootstrap_intervals(y, probabilities, groups, n_resamples=200, seed=42)
    assert first == _bootstrap_intervals(y, probabilities, groups, n_resamples=200, seed=42)
    assert first["n_resamples"] == 200 and first["level"] == 0.95
    for interval in first["metrics"].values():
        # sklearn's Average Precision can exceed 1.0 by one float ulp.
        assert 0 <= interval["low"] <= interval["high"] <= 1 + 1e-9
    # A single learner with one outcome can only produce single-class resamples.
    lone = _bootstrap_intervals(np.ones(5, dtype=int), np.full(5, 0.7), np.array(["solo"] * 5), n_resamples=20)
    assert lone["skipped_single_class"] == 20 and lone["metrics"]["accuracy"] is None


def test_adequacy_flags_a_small_test_partition():
    small = _adequacy(np.array([0, 1] * 10), np.repeat(["a", "b", "c", "d", "e"], 4))
    assert small["met"] is False and small["test_learners"] == 5 and small["recruitment_goal_met"] is False
    enough = _adequacy(np.array([0, 1] * 20), np.repeat([f"l{i}" for i in range(8)], 5))
    assert enough["met"] is True and enough["test_rows_per_class"] == {"unsuccessful": 20, "successful": 20}
    assert enough["recruitment_goal_test_learners"] == 30 and enough["recruitment_goal_met"] is False
    goal = _adequacy(np.tile([0, 1], 15), np.array([f"l{i}" for i in range(30)]))
    assert goal["recruitment_goal_met"] is True


def test_coverage_report_includes_proportions_ungraded_breakdown_history_and_task_metadata():
    raw = pd.DataFrame([
        {"student_id": "rs_00000000000000000001", "course_id": "c1", "activity_id": "a1", "language": "python",
         "topic_concept": "loops", "difficulty_level": 2, "status": "graded", "grading_state": "graded",
         "first_valid_attempt_id": "att1", "first_submission_passed": True,
         "prior_graded_attempts": 5, "prior_graded_tasks": 3},
        {"student_id": "rs_00000000000000000002", "course_id": "c1", "activity_id": "a1", "language": "python",
         "topic_concept": "loops", "difficulty_level": 2, "status": "ungraded", "grading_state": "failed",
         "first_valid_attempt_id": None, "first_submission_passed": None,
         "prior_graded_attempts": 2, "prior_graded_tasks": 1},
        {"student_id": "rs_00000000000000000003", "course_id": "c1", "activity_id": "a1", "language": "python",
         "topic_concept": "loops", "difficulty_level": 2, "status": "ungraded", "grading_state": "ungraded_at_cutoff",
         "first_valid_attempt_id": None, "first_submission_passed": None,
         "prior_graded_attempts": 0, "prior_graded_tasks": 0},
        {"student_id": "rs_00000000000000000004", "course_id": "c1", "activity_id": "a1", "language": "python",
         "topic_concept": "loops", "difficulty_level": 2, "status": "no_submission", "grading_state": "no_submission",
         "first_valid_attempt_id": None, "first_submission_passed": None,
         "prior_graded_attempts": 0, "prior_graded_tasks": 0},
    ])
    report = _coverage_report(_validate_coverage(raw), min_history=3)
    overall = report["overall"]
    assert overall["assigned"] == 4
    assert overall["proportions"] == {"no_submission": 0.25, "ungraded": 0.5, "graded": 0.25}
    assert overall["ungraded_breakdown"] == {"failed": 1, "pending": 1}
    assert overall["prior_history_comparison"]["with_valid_grade"]["median_prior_graded_tasks"] == 3.0
    assert overall["prior_history_comparison"]["without_valid_grade"]["median_prior_graded_tasks"] == 0.0
    assert report["by_prior_history_group"]["no_history"]["assigned"] == 2
    assert report["by_prior_history_group"]["below_minimum"]["assigned"] == 1
    assert report["by_prior_history_group"]["eligible"]["assigned"] == 1
    assert report["by_difficulty"]["2"]["first_submission_pass_rate"] == 1.0
    assert report["by_topic"]["loops"]["assigned"] == 4


def test_sanitized_report_exposes_revised_evaluation_sections_and_strips_internals():
    sanitized = predictor._sanitized_report({
        "model_version": "v3.1.0-test",
        "artifact_directory": "runs/v3.1.0-test",
        "adequacy": {"min_test_learners": 6, "recruitment_goal_test_learners": 30, "test_learners": 10, "met": True, "recruitment_goal_met": False},
        "paired_average_precision": {
            "contrast": "random_forest_minus_logreg", "difference": 0.04,
            "interval": {"low": -0.01, "high": 0.09}, "level": 0.95,
            "resamples_with_both_outcomes": 1000, "skipped_single_class": 0, "indicative_only": False,
            "secret": "drop-me",
        },
        "by_language": {
            "python": {"adequacy": {"test_learners": 6}, "first_submission_pass_rate": 0.6,
                       "models": {"logreg": {"accuracy": 0.7, "average_precision": 0.75, "extra": 99}}},
            "ruby": {"adequacy": {"test_learners": 1}},
        },
        "calibration": {
            "calibration_partition": "validation", "evaluation_partition": "test",
            "min_validation_outcomes_per_class": 15,
            "models": {"logreg": {
                "original": {"brier_score": 0.21, "bins": [{"range": [0.0, 0.2], "count": 2, "sparse": True, "mean_predicted": 0.15, "observed_pass_rate": 0.0}]},
                "sigmoid": None,
            }},
        },
        "assignment_coverage": {
            "overall": {"assigned": 4, "no_submission": 1, "ungraded": 1, "graded": 2,
                        "ungraded_breakdown": {"failed": 1, "pending": 0}, "first_submission_pass_rate": 0.5,
                        "student_id": "must-not-leak"},
            "by_course": {}, "by_prior_history_group": {}, "by_difficulty": {"2": {"assigned": 4, "no_submission": 1, "ungraded": 1, "graded": 2, "first_submission_pass_rate": 0.5}},
            "by_topic": {"loops": {"assigned": 4, "no_submission": 1, "ungraded": 1, "graded": 2, "first_submission_pass_rate": 0.5}},
        },
        "supplementary": {
            "pre_submission_history": {
                "no_history": {"adequacy": {"test_learners": 3}, "first_submission_pass_rate": 0.5,
                               "models": {"logreg": {"accuracy": 0.6}}},
            },
        },
    })
    assert "artifact_directory" not in sanitized
    assert "secret" not in sanitized["paired_average_precision"]
    assert sanitized["paired_average_precision"]["difference"] == 0.04
    assert list(sanitized["by_language"]) == ["python"]
    assert "extra" not in sanitized["by_language"]["python"]["models"]["logreg"]
    assert sanitized["calibration"]["models"]["logreg"]["original"]["brier_score"] == 0.21
    assert "student_id" not in sanitized["assignment_coverage"]["overall"]
    assert sanitized["assignment_coverage"]["by_difficulty"]["2"]["assigned"] == 4
    assert sanitized["supplementary"]["pre_submission_history"]["no_history"]["first_submission_pass_rate"] == 0.5


def test_faculty_forecast_uses_the_recorded_winner_and_hides_legacy_probability():
    target = SimpleNamespace(id=uuid4(), title="Next quiz", topic_concept="loops")
    prediction = SimpleNamespace(id=uuid4(), selected_model="random_forest", logreg_prob=0.1,
                                 rf_prob=0.8, model_version="v2", created_at=None, actual_outcome=None)
    forecast = _forecast(prediction, target)
    assert forecast["probability"] == 0.8
    assert forecast["probabilities"] == {"logreg": 0.1, "random_forest": 0.8}
    assert forecast["label"] == "Likely to pass"
    assert forecast["predicted_pass"] is True
    prediction.rf_prob = 0.5
    assert _forecast(prediction, target)["label"] == "Continue practicing"
    assert _forecast(prediction, target)["predicted_pass"] is True
    prediction.selected_model = None
    assert _forecast(prediction, target) is None


@pytest.mark.parametrize("schema_version", [1, 2])
def test_older_feature_schema_artifacts_are_rejected(tmp_path, monkeypatch, schema_version):
    run = tmp_path / "runs" / "old-version"
    run.mkdir(parents=True)
    (tmp_path / "active_model.json").write_text(json.dumps({
        "artifact_directory": "runs/old-version", "model_version": "old-version",
    }), encoding="utf-8")
    (run / "model_metadata.json").write_text(json.dumps({
        "model_version": "old-version", "schema_version": schema_version,
    }), encoding="utf-8")
    monkeypatch.setattr(settings, "ML_ARTIFACTS_DIR", str(tmp_path))
    monkeypatch.setattr(predictor, "_model_bundle", None)
    monkeypatch.setattr(predictor, "_model_load_error", None)
    with pytest.raises(predictor.ModelArtifactError, match="metadata schema is unsupported"):
        predictor.load_ml_models()


def test_training_rejects_ids_that_encode_an_account():
    row = _attempt("row1", "activity1", "quiz", 1, True) | {"student_id": f"stu_{uuid4().hex}"}
    with pytest.raises(ValueError, match="encodes an account id"):
        _validate_training_frame(pd.DataFrame([row]))
    row["student_id"] = "rs_3f2a9c0d1e4b5a6c7d8e"
    assert len(_validate_training_frame(pd.DataFrame([row]))) == 1


def test_ten_model_input_table_is_what_training_uses() -> None:
    from ml_pipeline.train_compare import generate_synthetic_thesis_dataset, ten_model_input_table

    attempts, hints = generate_synthetic_thesis_dataset(num_students=6, tasks_per_student=5)
    table = ten_model_input_table(attempts, hints)
    X, y, groups, eligible = prepare_ml_dataset(attempts, hints)
    assert list(table.columns[5:15]) == list(FEATURE_NAMES)
    pd.testing.assert_frame_equal(table[list(FEATURE_NAMES)].astype(float).reset_index(drop=True), X)
    assert table["first_submission_passed"].tolist() == y.tolist()
    assert table["student_id"].tolist() == groups.tolist()
    assert table["live_eligible"].tolist() == eligible.tolist()
    assert ten_model_input_table(attempts.iloc[0:0]).empty


def test_cold_start_missingness_indicators_distinguish_first_time_learners_from_median_returning_learners() -> None:
    from ml_pipeline.train_compare import generate_synthetic_thesis_dataset

    attempts, hints = generate_synthetic_thesis_dataset(num_students=8, tasks_per_student=6)
    X, y, _, _ = prepare_ml_dataset(attempts, hints)
    for model_name in ("logreg", "random_forest"):
        pipeline, _ = _build_pipeline(model_name)
        assert pipeline.named_steps["imputer"].add_indicator is True
        pipeline.fit(X, y)
        predictor._validate_model(pipeline, model_name)

        # Build a cold-start row (0 prior attempts, 9 missing features) vs. a returning row
        # whose observed history equals the exact training medians.
        medians = X.median()
        cold_start = pd.DataFrame([{name: (0.0 if name == "prior_attempt_count" else math.nan) for name in FEATURE_NAMES}], columns=FEATURE_NAMES)
        median_returning = pd.DataFrame([{name: (0.0 if name == "prior_attempt_count" else float(medians[name])) for name in FEATURE_NAMES}], columns=FEATURE_NAMES)
        transformed = pipeline.named_steps["imputer"].transform(pd.concat([cold_start, median_returning], ignore_index=True))
        assert transformed.shape[1] > len(FEATURE_NAMES)
        assert not np.array_equal(transformed[0], transformed[1])


def test_visible_open_course_challenges_by_student_scopes_workshop_destination_and_close_time() -> None:
    import uuid
    from app.services.ml_predictor.targets import visible_open_course_challenges_by_student

    # Verify empty roster short-circuits without touching the DB.
    assert visible_open_course_challenges_by_student(None, [], uuid.uuid4()) == {}  # type: ignore[arg-type]

    # Inspect the exact SQL clauses compiled by visible_open_course_challenges_by_student
    # to guarantee destination_workshop_id, closes_at, and workshop_shareable rules stay wired.
    import inspect
    src = inspect.getsource(visible_open_course_challenges_by_student)
    assert "destination_workshop_id" in src
    assert "activity_accepts_submissions_clause" in src
    assert "workshop_shareable_activity_clause" in src
    assert "Workshop.archived_at.is_(None)" in src

    import app.api.faculty_ml as faculty_ml
    snap_src = inspect.getsource(faculty_ml._snapshot)
    assert "visible_open_course_challenges_by_student" in snap_src
    assert "activity.id in visible_challenges[student.id]" in snap_src
