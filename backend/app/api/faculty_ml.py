"""Course-scoped faculty history, advisory forecasts and model evaluation.

Every endpoint here is read-only. They report shadow predictions that were
already saved after a committed student event; they never train a model, run
inference, or backfill a prediction once its outcome is known. Rule-based
sequencing stays authoritative for students.
"""

from __future__ import annotations

import uuid
from collections import defaultdict
from datetime import date, datetime, time, timedelta, timezone
from typing import Literal, Annotated

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import func
from sqlalchemy.orm import Session, aliased

from app.api.workshops import workshop_report_scope
from app.core.config import settings
from app.core.database import get_db
from app.core.security import get_current_user
from app.models.entities import (
    ActivityAttempt,
    ActivityKind,
    LearningActivity,
    MLPrediction,
    Profile,
    ReviewState,
)
from app.services.attempt_visibility import learner_visible_attempt_clause, ranked_practice_attempts
from app.services.course_access import (
    require_course_instructor,
    resolve_workspace_course,
)
from app.services.ml_predictor.consent import consented_student_ids
from app.services.ml_predictor.demo_predictions import local_demo_predictions
from app.services.ml_predictor.targets import visible_open_course_challenges_by_student
from app.services.ml_predictor.thresholds import (
    ADVANCE_PROBABILITY,
    DECISION_THRESHOLD,
    REMEDIAL_PROBABILITY,
    classify_success,
    recommended_action,
)
from app.services.settings_service import get_setting_int
from app.services.workspace_common import course_reference, iso
from app.services.workspace_queries import enrolled_students

router = APIRouter(prefix="/api/v1/faculty/ml", tags=["Faculty Machine Learning"])

SELECTABLE_MODELS = {"logreg", "random_forest"}
PERIOD_DAYS: dict[str, int | None] = {"7d": 7, "30d": 30, "90d": 90, "all": None}
BAND_LABELS = {
    "advance_next_level": "Likely to pass",
    "standard_next": "Continue practicing",
    "remedial_practice": "May need support",
}
SUPPORT_LABEL = BAND_LABELS["remedial_practice"]
# Daily trend buckets are cut from the UTC ISO timestamps below. The UI states
# this, so a reader never has to guess which midnight a point belongs to.
AGGREGATION_TIMEZONE = "UTC"


def _faculty(user: Annotated[Profile, Depends(get_current_user)]) -> Profile:
    return require_course_instructor(user)


def _period_cutoff(period: str) -> str | None:
    """Return the inclusive ISO lower bound for a validated historical period."""
    if period not in PERIOD_DAYS:
        raise HTTPException(422, "Unknown historical period.")
    days = PERIOD_DAYS[period]
    return None if days is None else iso(datetime.now(timezone.utc) - timedelta(days=days))


def _forecast(prediction: MLPrediction | None, target: LearningActivity | None) -> dict | None:
    if prediction is None or target is None or prediction.selected_model not in SELECTABLE_MODELS:
        return None
    probability = float(
        prediction.logreg_prob if prediction.selected_model == "logreg" else prediction.rf_prob
    )
    return {
        "id": str(prediction.id),
        "target_activity_id": str(target.id),
        "target_activity": target.title or target.topic_concept,
        "target_topic": target.topic_concept,
        "probability": round(probability, 3),
        "probabilities": {
            "logreg": round(float(prediction.logreg_prob), 3),
            "random_forest": round(float(prediction.rf_prob), 3),
        },
        "label": BAND_LABELS[recommended_action(probability)],
        "predicted_pass": classify_success(probability),
        "model_version": prediction.model_version,
        "selected_model": prediction.selected_model,
        "as_of": iso(prediction.created_at),
        "actual_outcome": prediction.actual_outcome,
        "advisory": "Advisory only; grades, rewards and access are unchanged.",
    }


def _trend(events: list[dict], *, first_tries_only: bool = False, scale: str = "daily") -> list[dict]:
    """Average scores per day, or per Monday-starting week, by activity type.

    The class trend uses first tries only, so retries of one hard activity can't swing it (spec #15).
    """
    daily: dict[str, dict[str, list[float]]] = defaultdict(lambda: defaultdict(list))
    for event in events:
        if not event["at"] or (first_tries_only and not event.get("first_try")):
            continue
        day = date.fromisoformat(event["at"][:10])
        bucket = day - timedelta(days=day.weekday()) if scale == "weekly" else day
        daily[bucket.isoformat()][event["kind"]].append(event["score_percentage"])
    return [
        {
            "date": day,
            **{
                kind: round(sum(kinds[kind]) / len(kinds[kind]), 1) if kinds[kind] else None
                for kind in ("quiz", "challenge", "exam")
            },
            # How many results each average is built from, so a chart can say "0% from 2 attempts".
            **{f"{kind}_count": len(kinds[kind]) for kind in ("quiz", "challenge", "exam")},
        }
        for day, kinds in sorted(daily.items())
    ]


def _course_activities(db: Session, course_id: uuid.UUID) -> list[LearningActivity]:
    return (
        db.query(LearningActivity)
        .filter(LearningActivity.course_id == course_id)
        .order_by(LearningActivity.sequence_order, LearningActivity.id)
        .all()
    )


def _snapshot(
    db: Session,
    request: Request,
    user: Profile,
    course_id: uuid.UUID | None,
    period: str,
    *,
    only_student: uuid.UUID | None = None,
    scale: str = "weekly",
) -> dict:
    """Build course rows, or one enrolled learner's full detail.

    ``only_student`` scopes every attempt, exam and prediction query to that
    learner, so opening a drawer never rebuilds the whole course.
    """
    course = resolve_workspace_course(db, user, course_id, allow_admin=False)
    roster = enrolled_students(db, course.id)
    enrolled_count = len(roster)
    students = [s for s in roster if s.id == only_student] if only_student is not None else roster
    if only_student is not None and not students:
        raise HTTPException(404, "Student is not actively enrolled in this course.")

    cutoff = _period_cutoff(period)
    want_detail = only_student is not None
    student_ids = [student.id for student in students]

    course_activities = _course_activities(db, course.id)
    activity_by_id = {activity.id: activity for activity in course_activities}
    activities = [
        activity
        for activity in course_activities
        if activity.review_status == ReviewState.published
        and activity.closed_at is None
        and activity.archived_at is None
    ]

    ranked = ranked_practice_attempts(
        ActivityAttempt.student_id.in_(student_ids),
        ActivityAttempt.activity_id.in_(activity_by_id),
    )
    attempts = (
        db.query(ActivityAttempt, ranked.c.practice_number)
        .join(ranked, ranked.c.attempt_id == ActivityAttempt.id)
        .order_by(ActivityAttempt.created_at, ActivityAttempt.id)
        .all()
        if student_ids and course_activities
        else []
    )
    by_student: dict[uuid.UUID, list[dict]] = defaultdict(list)
    # Distinct graded tasks per learner and language: the live forecast gate.
    course_history: dict[tuple, set[uuid.UUID]] = defaultdict(set)
    for attempt, practice_number in attempts:
        activity = activity_by_id[attempt.activity_id]
        by_student[attempt.student_id].append(
            {
                "kind": getattr(activity.activity_type, "value", activity.activity_type),
                "title": activity.title or activity.topic_concept,
                "score_percentage": round(float(attempt.score_percentage), 1),
                "at": iso(attempt.created_at),
                "activity_id": str(activity.id),
                "first_try": practice_number == 1,
            }
        )
        course_history[(attempt.student_id, activity.language)].add(activity.id)

    # Only learner-visible successes retire an activity, matching
    # next_course_activity(). A row therefore names the same target the shadow
    # predictor scored, so a saved forecast is found instead of looking absent.
    successful: dict[uuid.UUID, set[uuid.UUID]] = defaultdict(set)
    if student_ids and activities:
        visible = (
            db.query(ActivityAttempt.student_id, ActivityAttempt.activity_id)
            .filter(
                ActivityAttempt.student_id.in_(student_ids),
                ActivityAttempt.activity_id.in_(list(activity_by_id)),
                ActivityAttempt.is_successful.is_(True),
                learner_visible_attempt_clause(),
            )
            .distinct()
            .all()
        )
        for student_id, activity_id in visible:
            successful[student_id].add(activity_id)

    predictions = (
        db.query(MLPrediction)
        .filter(
            MLPrediction.student_id.in_(student_ids),
            MLPrediction.target_activity_id.in_(list(activity_by_id)),
        )
        .order_by(MLPrediction.created_at.desc(), MLPrediction.id.desc())
        .all()
        if student_ids and course_activities
        else []
    )
    predictions_by_student: dict[uuid.UUID, list[MLPrediction]] = defaultdict(list)
    for prediction in predictions:
        predictions_by_student[prediction.student_id].append(prediction)

    consented = consented_student_ids(db, student_ids)
    visible_challenges = visible_open_course_challenges_by_student(db, student_ids, course.id)
    readiness = forecast_readiness(request)
    ready = readiness["forecasts_available"]
    active_version = readiness["active_model_version"]
    required_history = get_setting_int(db, "prediction_min_history", 3)

    rows: list[dict] = []
    details: dict[uuid.UUID, dict] = {}
    all_events: list[dict] = []
    for student in students:
        full_history = list(by_student[student.id])
        full_history.sort(
            key=lambda item: (
                item["at"] or "",
                item.get("activity_id", item.get("exam_attempt_id", "")),
            )
        )
        # The period narrows what is reported. Eligibility, target selection and
        # model inputs deliberately keep reading the unfiltered history.
        history = [
            event for event in full_history if cutoff is None or (event["at"] or "") >= cutoff
        ]
        all_events.extend(history)

        target = next(
            (
                activity
                for activity in activities
                if activity.id in visible_challenges[student.id]
                and activity.id not in successful[student.id]
            ),
            None,
        )
        current = next(
            (
                prediction
                for prediction in predictions_by_student[student.id]
                if target
                and prediction.target_activity_id == target.id
                and prediction.actual_outcome is None
                and prediction.selected_model in SELECTABLE_MODELS
                and (active_version is None or prediction.model_version == active_version)
            ),
            None,
        )
        if not full_history:
            status = "no_graded_history"
        elif target is None:
            status = "no_next_activity"
        elif student.id not in consented:
            status = "missing_consent"
        elif len(course_history[(student.id, target.language)]) < required_history:
            status = "insufficient_history"
        elif not ready:
            status = "model_unavailable"
        elif current is None and target.id in course_history[(student.id, target.language)]:
            # Forecasts predict a first submission; none follows once it is made.
            status = "first_submission_made"
        elif current is None:
            status = "no_saved_prediction"
        else:
            status = "saved"
        forecast = _forecast(current, target) if status == "saved" else None
        scores = [event["score_percentage"] for event in history]
        row = {
            "student_id": str(student.id),
            "display_name": student.display_name,
            "username": student.username,
            "average_score": round(sum(scores) / len(scores), 1) if scores else None,
            "latest_score": history[-1]["score_percentage"] if history else None,
            "quiz_count": sum(event["kind"] == "quiz" for event in history),
            "challenge_count": sum(event["kind"] == "challenge" for event in history),
            "exam_count": sum(event["kind"] == "exam" for event in history),
            "result_count": len(history),
            "forecast_status": status,
            "forecast": forecast,
            "target_activity": (target.title or target.topic_concept) if target else None,
            "target_activity_id": str(target.id) if target else None,
            "target_topic": target.topic_concept if target else None,
        }
        rows.append(row)
        if not want_detail:
            continue

        prediction_history: list[dict] = []
        if student.id in consented:
            for prediction in predictions_by_student[student.id]:
                item = _forecast(prediction, activity_by_id.get(prediction.target_activity_id))
                if item:
                    item["is_current"] = bool(current is not None and prediction.id == current.id)
                    item["from_active_model"] = bool(
                        active_version is not None and prediction.model_version == active_version
                    )
                    prediction_history.append(item)
                elif prediction.selected_model is None:
                    target_activity = activity_by_id.get(prediction.target_activity_id)
                    if target_activity:
                        prediction_history.append(
                            {
                                "id": str(prediction.id),
                                "status": "legacy",
                                "target_activity": target_activity.title
                                or target_activity.topic_concept,
                                "probability": None,
                                "model_version": prediction.model_version,
                                "as_of": iso(prediction.created_at),
                                "actual_outcome": prediction.actual_outcome,
                                "label": "Legacy prediction — selected model unknown",
                                "is_current": False,
                                "from_active_model": False,
                            }
                        )
        prior_tasks = len(course_history[(student.id, target.language)]) if target else 0
        details[student.id] = {
            "course": course_reference(course),
            "student": row,
            "history": history,
            "trend": _trend(history),
            "predictions": prediction_history,
            "evidence": {
                "topic": target.topic_concept if target else None,
                "prior_tasks_attempted": prior_tasks,
                "prior_tasks_required": required_history,
                "result_count": len(history),
                "period": period,
            },
        }

    forecast_count = sum(row["forecast_status"] == "saved" for row in rows)
    scores = [event["score_percentage"] for event in all_events]
    return {
        "course": course_reference(course),
        "period": period,
        "aggregation_timezone": AGGREGATION_TIMEZONE,
        "students": rows,
        "details": details,
        "readiness": readiness,
        "summary": {
            "active_learners": enrolled_count,
            "graded_events": len(all_events),
            "average_score": round(sum(scores) / len(scores), 1) if scores else None,
            "forecast_count": forecast_count,
            "forecast_denominator": enrolled_count,
            "need_support": (
                sum(
                    row["forecast"] is not None and row["forecast"]["label"] == SUPPORT_LABEL
                    for row in rows
                )
                if ready
                else None
            ),
        },
        "trend": _trend(all_events, first_tries_only=True, scale=scale),
        "trend_scale": scale,
        "thresholds": {
            "support_below": REMEDIAL_PROBABILITY,
            "likely_at_or_above": ADVANCE_PROBABILITY,
            "decision": DECISION_THRESHOLD,
        },
    }


def forecast_readiness(request: Request) -> dict:
    status = getattr(request.app.state, "ml_shadow_status", "disabled")
    return {"status": status, "forecasts_available": status == "ready",
            "active_model_version": getattr(request.app.state, "model_version", None)}


@router.get("")
def dashboard(
    request: Request,
    user: Annotated[Profile, Depends(_faculty)],
    db: Annotated[Session, Depends(get_db)],
    course_id: uuid.UUID | None = None,
    period: str = "all",
    scale: Literal["weekly", "daily"] = "weekly",
):
    result = _snapshot(db, request, user, course_id, period, scale=scale)
    result.pop("details")
    return result


@router.get("/students/{student_id}")
def student_detail(
    student_id: uuid.UUID,
    request: Request,
    user: Annotated[Profile, Depends(_faculty)],
    db: Annotated[Session, Depends(get_db)],
    course_id: uuid.UUID | None = None,
    period: str = "all",
):
    result = _snapshot(db, request, user, course_id, period, only_student=student_id)
    return result["details"][student_id]


@router.get("/predictions")
def assignment_predictions(
    request: Request,
    user: Annotated[Profile, Depends(_faculty)],
    db: Annotated[Session, Depends(get_db)],
    course_id: uuid.UUID | None = None,
    student_id: uuid.UUID | None = None,
    from_date: date | None = None,
    through_date: date | None = None,
    workshop_id: uuid.UUID | None = None,
):
    if workshop_id is not None:
        if course_id is not None:
            raise HTTPException(422, "Choose either a course or a Workshop.")
        students, activity_ids = workshop_report_scope(db, workshop_id, user)
        target_scope = LearningActivity.id.in_(activity_ids)
    else:
        course = resolve_workspace_course(db, user, course_id, allow_admin=False)
        students = enrolled_students(db, course.id)
        target_scope = LearningActivity.course_id == course.id
    if student_id is not None and not any(student.id == student_id for student in students):
        raise HTTPException(404, "Student is not in the selected Workshop." if workshop_id else
                            "Student is not actively enrolled in this course.")
    if from_date and through_date and through_date < from_date:
        raise HTTPException(422, "The end date must be on or after the start date.")
    response = {
        "workshop_id": workshop_id,
        "readiness": forecast_readiness(request),
        "selected_model": getattr(request.app.state, "selected_model", None),
        "decision_threshold": DECISION_THRESHOLD,
        "students": [{"id": str(student.id), "school_id": student.school_id or student.pseudonym_id,
                      "name": student.display_name or student.username} for student in students],
    }
    if workshop_id is not None and settings.ML_DEMO_SNAPSHOTS_FILE is not None:
        demo = local_demo_predictions(workshop_id, students, db.query(LearningActivity).filter(target_scope).all(),
                                      student_id=student_id, from_date=from_date, through_date=through_date)
        if demo is not None:
            return {**response, **demo}
    consented = consented_student_ids(db, [student.id for student in students if student.account_status == "active"])
    historical_activity = aliased(LearningActivity)
    prior_completed = db.query(func.count(func.distinct(ActivityAttempt.activity_id))).join(
        historical_activity, historical_activity.id == ActivityAttempt.activity_id,
    ).filter(
        historical_activity.course_id == LearningActivity.course_id, historical_activity.language == LearningActivity.language,
        ActivityAttempt.student_id == MLPrediction.student_id, ActivityAttempt.is_successful.is_(True),
        ActivityAttempt.exam_attempt_id.is_(None), ActivityAttempt.created_at < MLPrediction.assigned_at,
    ).correlate(MLPrediction, LearningActivity).scalar_subquery()
    query = db.query(MLPrediction, LearningActivity, Profile, prior_completed).join(
        LearningActivity, LearningActivity.id == MLPrediction.target_activity_id,
    ).join(Profile, Profile.id == MLPrediction.student_id).filter(
        target_scope, MLPrediction.student_id.in_(consented),
        MLPrediction.assigned_at.is_not(None), MLPrediction.selected_model.in_(SELECTABLE_MODELS),
    )
    manila = timezone(timedelta(hours=8))
    if student_id is not None:
        query = query.filter(MLPrediction.student_id == student_id)
    if from_date:
        query = query.filter(MLPrediction.assigned_at >= datetime.combine(from_date, time.min, manila))
    if through_date:
        query = query.filter(MLPrediction.assigned_at <= datetime.combine(through_date, time.max, manila))
    rows = query.order_by(MLPrediction.assigned_at.desc(), MLPrediction.id).all() if consented else []
    return {
        **response,
        "rows": [{
            "snapshot_id": str(prediction.id), "assigned_at": iso(prediction.assigned_at),
            "school_id": student.school_id or student.pseudonym_id,
            "student_name": student.display_name or student.username,
            "task": activity.title or activity.topic_concept, "prior_completed": completed,
            "prob_lr": prediction.logreg_prob, "label_lr": prediction.logreg_pred,
            "prob_rf": prediction.rf_prob, "label_rf": prediction.rf_pred,
            "advisory_band": prediction.recommended_action or recommended_action(
                prediction.logreg_prob if prediction.selected_model == "logreg" else prediction.rf_prob),
            "model_version": prediction.model_version, "selected_model": prediction.selected_model,
            "features": prediction.features_snapshot_json,
        } for prediction, activity, student, completed in rows],
    }


def _accuracy(rows: list[MLPrediction], field: str) -> dict:
    scored = [row for row in rows if getattr(row, field) is not None]
    if not scored:
        return {"labeled": 0, "correct": 0, "accuracy_percent": None}
    correct = sum(bool(getattr(row, field)) == bool(row.actual_outcome) for row in scored)
    return {
        "labeled": len(scored),
        "correct": correct,
        "accuracy_percent": round(correct / len(scored) * 100, 1),
    }


@router.get("/evaluation")
def evaluation(
    request: Request,
    user: Annotated[Profile, Depends(_faculty)],
    db: Annotated[Session, Depends(get_db)],
    course_id: uuid.UUID | None = None,
    model_version: str | None = None,
):
    """Observed outcomes in this course, beside the approved offline report."""
    course = resolve_workspace_course(db, user, course_id, allow_admin=False)
    students = enrolled_students(db, course.id)
    student_ids = [student.id for student in students]
    consented = consented_student_ids(db, student_ids)
    activity_ids = [activity.id for activity in _course_activities(db, course.id)]

    saved = (
        db.query(MLPrediction)
        .filter(
            MLPrediction.student_id.in_(list(consented)),
            MLPrediction.target_activity_id.in_(activity_ids),
            MLPrediction.selected_model.in_(sorted(SELECTABLE_MODELS)),
        )
        .order_by(MLPrediction.created_at.desc(), MLPrediction.id.desc())
        .all()
        if consented and activity_ids
        else []
    )
    versions: list[str] = []
    for prediction in saved:
        if prediction.model_version and prediction.model_version not in versions:
            versions.append(prediction.model_version)

    active_version = getattr(request.app.state, "model_version", None)
    if model_version is not None:
        if model_version not in versions:
            raise HTTPException(404, "No saved predictions for that model version in this course.")
        selected_version = model_version
    elif active_version in versions:
        selected_version = active_version
    else:
        selected_version = versions[0] if versions else None

    # Versions are never pooled: a mixed count would compare models that were
    # fitted on different data. Each learner and challenge counts once, through
    # its latest snapshot (rows are newest first), so repeated snapshots before
    # one first submission cannot inflate the accuracy.
    latest: dict[tuple, MLPrediction] = {}
    for row in saved:
        if row.model_version == selected_version:
            latest.setdefault((row.student_id, row.target_activity_id), row)
    rows = list(latest.values())
    labeled = [row for row in rows if row.actual_outcome is not None]

    report = getattr(request.app.state, "ml_model_report", None)
    return {
        "course": course_reference(course),
        "readiness": forecast_readiness(request),
        "observed": {
            "unit": "learner-challenge predictions",
            "versions": versions,
            "selected_version": selected_version,
            "active_version": active_version,
            "total_predictions": len(rows),
            "awaiting_outcome": len(rows) - len(labeled),
            "labeled_predictions": len(labeled),
            "models": {
                "logreg": _accuracy(labeled, "logreg_pred"),
                "random_forest": _accuracy(labeled, "rf_pred"),
            },
        },
        "offline": {
            "status": "available" if report else "unavailable",
            "report": report,
        },
        "thresholds": {
            "decision": DECISION_THRESHOLD,
            "support_below": REMEDIAL_PROBABILITY,
            "likely_at_or_above": ADVANCE_PROBABILITY,
        },
    }
