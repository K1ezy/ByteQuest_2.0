"""Authenticated profile and student preferences endpoints."""

import uuid
from collections import Counter
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import and_, case, func
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.quotas import reserve
from app.core.security import get_current_user
from app.services.storage.supabase_storage import StorageError, avatar_storage
from app.services.profile_attention import (
    instructor_course_ids,
    personal_audit,
)
from app.services.gamification.badges import student_badge_catalog
from app.services.gamification.progression import XP_PER_LEVEL, first_try_passes, quest_completion
from app.services.gamification.sequencer import determine_recommendation
from app.services.gamification.solve_quality import help_pattern
from app.services.attempt_visibility import published_student_clause, ranked_practice_attempts
from app.services.usernames import normalize_username
from sqlalchemy.exc import IntegrityError
from app.models.entities import (
    ActivityAttempt,
    Badge,
    Course,
    CourseMember,
    InstructionalDocument,
    LearningActivity,
    Profile,
    ProgrammingLang,
    StudentBadge,
    UserRole,
)

router = APIRouter(prefix="/api/v1/profile", tags=["Profile"])


class OnboardingRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    year_level: int = Field(default=1, ge=1, le=4)
    semester: int = Field(default=1, ge=1, le=2)


class ProfileResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    pseudonym_id: str
    username: str
    role: UserRole
    workshop_languages: list[ProgrammingLang] = []
    year_level: int
    semester: int
    xp_points: int
    current_level: int
    display_name: str | None = None
    bio: str | None = None
    avatar_url: str | None = None
    email: str | None = None
    created_at: datetime | None = None
    needs_track_setup: bool = False  # Kept for older clients. Track setup is optional.
    handle_chosen: bool = True


class ProfileUpdateRequest(BaseModel):
    """Presentation fields any authenticated user may edit on their own profile."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    display_name: str | None = Field(default=None, max_length=120)
    bio: str | None = Field(default=None, max_length=500)
    username: str | None = None


class StaffSetupRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    school_id: str = Field(min_length=1, max_length=64)


@router.put("/staff-setup", status_code=204)
def complete_staff_setup(
    payload: StaffSetupRequest,
    current_user: Profile = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> None:
    profile = db.query(Profile).filter(Profile.id == current_user.id).with_for_update().populate_existing().one()
    if profile.role not in (UserRole.instructor, UserRole.admin) or profile.account_status != "active":
        raise HTTPException(status_code=403, detail="Staff setup requires an active Faculty or Admin account.")
    if profile.school_id is not None and profile.school_id != payload.school_id:
        raise HTTPException(status_code=409, detail="A School ID is already saved for this account. Enter the same ID or contact your ByteQuest administrator.")
    profile.school_id = payload.school_id
    db.commit()


def _require_student(profile: Profile) -> None:
    if profile.role != UserRole.student:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Academic details are only available to student accounts.",
        )


@router.get("/me", response_model=ProfileResponse)
def get_my_profile(
    current_user: Profile = Depends(get_current_user),
) -> ProfileResponse:
    """Return the authenticated user's application profile."""
    return current_user


@router.get("/username-availability")
def username_availability(username: str, db: Session = Depends(get_db)) -> dict[str, bool]:
    """Public signup hint; the unique database index remains authoritative."""
    try:
        normalized = normalize_username(username)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    taken = db.query(Profile.id).filter(func.lower(Profile.username) == normalized).first()
    return {"available": taken is None}


class SchoolIdCheck(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    school_id: str = Field(min_length=1, max_length=64)


@router.post("/school-id-availability")
def school_id_availability(payload: SchoolIdCheck, db: Session = Depends(get_db)) -> dict[str, bool]:
    """Public signup hint; the signup trigger and unique index stay authoritative.

    POST keeps the School ID out of URLs and server logs.
    """
    reserve("signup_check")
    taken = db.query(Profile.id).filter(Profile.school_id == payload.school_id).first()
    return {"available": taken is None}


@router.patch("/me", response_model=ProfileResponse)
def update_my_profile(
    payload: ProfileUpdateRequest,
    current_user: Profile = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ProfileResponse:
    """Update presentation fields (display name, bio) on the caller's own profile.

    Available to every role. Only fields present in the request are changed; an
    empty string clears the field back to null.
    """
    fields = payload.model_dump(exclude_unset=True)
    if "display_name" in fields:
        display_name = (fields["display_name"] or "").strip()
        current_user.display_name = display_name or None
    if "bio" in fields:
        bio = (fields["bio"] or "").strip()
        current_user.bio = bio or None

    if "username" in fields:
        if not fields["username"]:
            raise HTTPException(status_code=422, detail="Username is required.")
        try:
            current_user.username = normalize_username(fields["username"])
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        constraint = getattr(getattr(exc.orig, "diag", None), "constraint_name", None)
        if constraint == "profiles_username_lower_unique":
            raise HTTPException(status_code=409, detail="That username is already taken.") from exc
        raise
    db.refresh(current_user)
    return current_user


@router.put("/onboarding", response_model=ProfileResponse)
def complete_student_onboarding(
    payload: OnboardingRequest,
    current_user: Profile = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ProfileResponse:
    """Save the student's academic context. Workshops, not a chosen language, set what they study."""
    _require_student(current_user)
    current_user.year_level = payload.year_level
    current_user.semester = payload.semester

    db.commit()
    db.refresh(current_user)
    return current_user


# ---------------------------------------------------------------------------
# Avatar upload (all roles)
# ---------------------------------------------------------------------------

_AVATAR_TYPES = {"image/png": "png", "image/jpeg": "jpg", "image/webp": "webp"}
_AVATAR_MAX_BYTES = 1_048_576  # 1 MiB; matches the storage bucket limit.


def _detect_avatar_content_type(content: bytes) -> str | None:
    """Recognize the formats accepted by the avatar decoder from file bytes.

    Upload metadata is controlled by the client, so it cannot be the only
    format check.  This lightweight signature validation avoids adding an
    image-processing dependency to the API; the browser still performs the
    resize and re-encode before upload.
    """
    if content.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if content.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if len(content) >= 12 and content[:4] == b"RIFF" and content[8:12] == b"WEBP":
        return "image/webp"
    return None


@router.post("/me/avatar", response_model=ProfileResponse)
async def upload_my_avatar(
    file: UploadFile = File(...),
    current_user: Profile = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ProfileResponse:
    """Upload (or replace) the caller's avatar image."""
    content_type = (file.content_type or "").lower()
    if content_type not in _AVATAR_TYPES:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail="Avatar must be a PNG, JPEG or WebP image.",
        )
    content = await file.read(_AVATAR_MAX_BYTES + 1)
    if not content:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="The image file is empty.")
    if len(content) > _AVATAR_MAX_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Avatar images must be 1 MB or smaller.",
        )
    detected_type = _detect_avatar_content_type(content)
    if detected_type is None or detected_type != content_type:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail="The file contents do not match a supported PNG, JPEG or WebP image.",
        )

    # Fixed per-user object path (overwritten on re-upload); a cache-busting
    # query param on the stored URL keeps browsers from showing a stale image.
    object_path = str(current_user.id)
    try:
        url = await avatar_storage.upload(object_path, content, detected_type)
    except StorageError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc

    current_user.avatar_url = f"{url}?v={int(datetime.utcnow().timestamp())}"
    db.commit()
    db.refresh(current_user)
    return current_user


@router.delete("/me/avatar", response_model=ProfileResponse)
async def delete_my_avatar(
    current_user: Profile = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ProfileResponse:
    """Remove the caller's avatar image, falling back to the monogram."""
    if current_user.avatar_url:
        try:
            await avatar_storage.delete(str(current_user.id))
        except StorageError:
            # The object may already be gone; clear the profile reference regardless.
            pass
    current_user.avatar_url = None
    db.commit()
    db.refresh(current_user)
    return current_user


# ---------------------------------------------------------------------------
# Self-service analytics
#
# Every section only ever reads the caller's own records; no other user's data
# is queried or returned.
# ---------------------------------------------------------------------------


class TypeBreakdown(BaseModel):
    activity_type: str
    attempts: int
    average_score: float
    pass_rate: float


class TopicBreakdown(BaseModel):
    language: ProgrammingLang  # a topic is tracked per Workshop language (ADR 0001)
    topic: str
    attempts: int
    average_score: float


class FirstTry(BaseModel):
    """An activity's first attempt: one point per activity on the student's first-try chart."""
    activity_id: uuid.UUID
    title: str
    language: ProgrammingLang
    created_at: datetime
    score_percentage: float
    passed: bool


class TrendPoint(BaseModel):
    created_at: datetime
    score_percentage: float
    title: str | None = None


class ExamHistoryEntry(BaseModel):
    exam_id: uuid.UUID
    title: str
    status: str
    score: float | None = None
    max_score: float | None = None
    submitted_at: datetime | None = None
    results_released: bool


class BadgeEntry(BaseModel):
    code: str
    name: str
    description: str | None = None
    icon_url: str
    xp_bonus: int
    awarded_at: datetime | None = None


class BadgeProgressEntry(BaseModel):
    code: str
    name: str
    description: str | None = None
    icon_url: str
    xp_bonus: int
    category: str = "milestones"
    tier: str = "bronze"
    current: int = 0
    target: int = 1
    earned: bool = False
    awarded_at: datetime | None = None


class ActivityDay(BaseModel):
    date: date
    attempts: int


class NextAction(BaseModel):
    recommended_action: str
    rationale: str
    activity_id: uuid.UUID | None = None
    title: str | None = None
    kind: str | None = None


class HelpPattern(BaseModel):
    """How the student solves challenges and seeks help; descriptive, never scored."""

    challenges_solved: int
    self_solved: int
    three_star: int
    hinted_challenges: int
    tried_before_hint: int


class RecentAttempt(BaseModel):
    attempt_id: uuid.UUID
    activity_id: uuid.UUID
    title: str | None
    activity_type: str
    score_percentage: float
    is_successful: bool
    created_at: datetime
    can_open_quest: bool
    is_exam: bool


class StudentAnalytics(BaseModel):
    total_attempts: int
    successful_attempts: int
    pass_rate: float
    average_score: float
    best_score: float
    total_time_seconds: int
    xp_points: int
    current_level: int
    xp_per_level: int
    xp_into_level: int
    xp_to_next_level: int
    level_progress_percent: float
    quests_completed: int
    quests_total: int
    first_try_passes: int = 0  # of quests_completed, how many passed on the first attempt
    active_days_30: int
    current_streak: int
    longest_streak: int
    activity_days: list[ActivityDay]
    activity_calendar: list[ActivityDay] = Field(default_factory=list)
    next_action: NextAction
    badge_count: int
    by_type: list[TypeBreakdown]
    by_topic: list[TopicBreakdown]
    score_trend: list[TrendPoint]
    first_tries: list[FirstTry] = []  # oldest first, the latest 20
    recent_attempts: list[RecentAttempt]
    exam_history: list[ExamHistoryEntry]
    badges: list[BadgeEntry]
    badge_catalog: list[BadgeProgressEntry] = Field(default_factory=list)
    help_pattern: HelpPattern


class AuditEntry(BaseModel):
    action: str
    entity_type: str
    summary: str
    created_at: datetime


class InstructorAnalytics(BaseModel):
    courses: int
    activities_created: int
    activities_published: int
    drafts_reviewed: int
    materials_uploaded: int
    learners_taught: int
    recent_activity: list[AuditEntry] = []


class AdminAnalytics(BaseModel):
    total_accounts: int
    accounts_by_role: dict[str, int]
    total_courses: int
    total_activities: int
    total_materials: int
    # Platform-wide audit, kept separate from the personal timeline below.
    recent_activity: list[AuditEntry] = []


class AnalyticsResponse(BaseModel):
    role: UserRole
    student: StudentAnalytics | None = None
    instructor: InstructorAnalytics | None = None
    admin: AdminAnalytics | None = None


def _enum_value(value: object) -> str:
    return getattr(value, "value", None) or str(value)


def _student_analytics(db: Session, user: Profile) -> StudentAnalytics:
    student_filter = ActivityAttempt.student_id == user.id

    visible_attempt_filter = and_(
        student_filter,
        ActivityAttempt.exam_attempt_id.is_(None),
    )

    total_attempts = db.query(func.count(ActivityAttempt.id)).filter(visible_attempt_filter).scalar() or 0
    successful = (
        db.query(func.count(ActivityAttempt.id))
        .filter(visible_attempt_filter, ActivityAttempt.is_successful.is_(True))
        .scalar()
        or 0
    )
    avg_score, best_score, total_time = db.query(
        func.coalesce(func.avg(ActivityAttempt.score_percentage), 0.0),
        func.coalesce(func.max(ActivityAttempt.score_percentage), 0.0),
        func.coalesce(func.sum(ActivityAttempt.time_spent_seconds), 0),
    ).filter(visible_attempt_filter).one()

    type_rows = (
        db.query(
            LearningActivity.activity_type,
            func.count(ActivityAttempt.id),
            func.coalesce(func.avg(ActivityAttempt.score_percentage), 0.0),
            func.coalesce(func.sum(case((ActivityAttempt.is_successful, 1), else_=0)), 0),
        )
        .join(LearningActivity, LearningActivity.id == ActivityAttempt.activity_id)
        .filter(visible_attempt_filter)
        .group_by(LearningActivity.activity_type)
        .all()
    )
    by_type = [
        TypeBreakdown(
            activity_type=_enum_value(atype),
            attempts=int(count),
            average_score=round(float(avg), 1),
            pass_rate=round(100.0 * int(passed) / int(count), 1) if count else 0.0,
        )
        for atype, count, avg, passed in type_rows
    ]

    topic_rows = (
        db.query(
            LearningActivity.language,
            LearningActivity.topic_concept,
            func.count(ActivityAttempt.id),
            func.coalesce(func.avg(ActivityAttempt.score_percentage), 0.0),
        )
        .join(LearningActivity, LearningActivity.id == ActivityAttempt.activity_id)
        .filter(visible_attempt_filter)
        .group_by(LearningActivity.language, LearningActivity.topic_concept)
        .order_by(func.count(ActivityAttempt.id).desc())
        .limit(8)
        .all()
    )
    by_topic = [
        TopicBreakdown(language=language, topic=topic or "General", attempts=int(count), average_score=round(float(avg), 1))
        for language, topic, count, avg in topic_rows
    ]

    attempt_rows = (
        db.query(
            ActivityAttempt.id.label("attempt_id"),
            ActivityAttempt.score_percentage,
            ActivityAttempt.is_successful,
            ActivityAttempt.created_at,
            ActivityAttempt.exam_attempt_id,
            LearningActivity.id.label("activity_id"),
            LearningActivity.title,
            LearningActivity.topic_concept,
            LearningActivity.activity_type,
            case((published_student_clause(user), True), else_=False).label("quest_available"),
        )
        .join(LearningActivity, LearningActivity.id == ActivityAttempt.activity_id)
        .filter(visible_attempt_filter)
        .order_by(ActivityAttempt.created_at.desc(), ActivityAttempt.id.desc())
        .limit(20)
        .all()
    )
    recent_attempts = [
        RecentAttempt(
            attempt_id=row.attempt_id,
            activity_id=row.activity_id,
            title=row.title or row.topic_concept,
            activity_type=_enum_value(row.activity_type),
            score_percentage=float(row.score_percentage or 0.0),
            is_successful=row.is_successful,
            created_at=row.created_at,
            can_open_quest=row.quest_available and row.exam_attempt_id is None,
            is_exam=row.exam_attempt_id is not None,
        )
        for row in attempt_rows
    ]
    ranked = ranked_practice_attempts(student_filter)
    first_try_rows = (
        db.query(ActivityAttempt, LearningActivity)
        .join(ranked, ranked.c.attempt_id == ActivityAttempt.id)
        .join(LearningActivity, LearningActivity.id == ActivityAttempt.activity_id)
        .filter(ranked.c.practice_number == 1)
        .order_by(ActivityAttempt.created_at.desc(), ActivityAttempt.id.desc())
        .limit(20)
        .all()
    )
    first_tries = [
        FirstTry(activity_id=activity.id, title=activity.title or activity.topic_concept, language=activity.language,
                 created_at=attempt.created_at, score_percentage=float(attempt.score_percentage or 0.0),
                 passed=bool(attempt.is_successful))
        for attempt, activity in reversed(first_try_rows)
    ]
    score_trend = [
        TrendPoint(created_at=row.created_at, score_percentage=float(row.score_percentage or 0.0), title=row.title)
        for row in reversed(attempt_rows[:15])
    ]

    badge_rows = (
        db.query(Badge, StudentBadge.awarded_at)
        .join(StudentBadge, StudentBadge.badge_id == Badge.id)
        .filter(StudentBadge.student_id == user.id)
        .order_by(StudentBadge.awarded_at.desc(), Badge.name.asc())
        .all()
    )
    badges = [
        BadgeEntry(
            code=badge.code,
            name=badge.name,
            description=badge.description,
            icon_url=badge.icon_url,
            xp_bonus=badge.xp_bonus,
            awarded_at=awarded_at,
        )
        for badge, awarded_at in badge_rows
    ]

    manila = ZoneInfo("Asia/Manila")
    attempt_datetimes = [
        created_at if created_at.tzinfo is not None else created_at.replace(tzinfo=timezone.utc)
        for (created_at,) in db.query(ActivityAttempt.created_at).filter(visible_attempt_filter).all()
    ]
    activity_counts = Counter(value.astimezone(manila).date() for value in attempt_datetimes)
    today = datetime.now(timezone.utc).astimezone(manila).date()
    activity_days = [
        ActivityDay(date=day, attempts=activity_counts.get(day, 0))
        for day in (today - timedelta(days=offset) for offset in range(29, -1, -1))
    ]
    activity_calendar = [
        ActivityDay(date=day, attempts=activity_counts.get(day, 0))
        for day in (today - timedelta(days=offset) for offset in range(364, -1, -1))
    ]
    active_dates = sorted(activity_counts)
    longest_streak = 0
    run = 0
    previous: date | None = None
    for active_date in active_dates:
        run = run + 1 if previous is not None and active_date == previous + timedelta(days=1) else 1
        longest_streak = max(longest_streak, run)
        previous = active_date
    streak_cursor = today if today in activity_counts else today - timedelta(days=1)
    current_streak = 0
    while streak_cursor in activity_counts:
        current_streak += 1
        streak_cursor -= timedelta(days=1)

    xp_into_level = max(0, int(user.xp_points or 0)) % XP_PER_LEVEL
    completed, total = quest_completion(db, user)
    recommendation = determine_recommendation(db, user)
    target = db.get(LearningActivity, recommendation["target_activity_id"]) if recommendation["target_activity_id"] else None

    return StudentAnalytics(
        total_attempts=int(total_attempts),
        successful_attempts=int(successful),
        pass_rate=round(100.0 * int(successful) / int(total_attempts), 1) if total_attempts else 0.0,
        average_score=round(float(avg_score), 1),
        best_score=round(float(best_score), 1),
        total_time_seconds=int(total_time),
        xp_points=user.xp_points,
        current_level=user.current_level,
        xp_per_level=XP_PER_LEVEL,
        xp_into_level=xp_into_level,
        xp_to_next_level=XP_PER_LEVEL - xp_into_level,
        level_progress_percent=round(100.0 * xp_into_level / XP_PER_LEVEL, 1),
        quests_completed=completed,
        quests_total=total,
        first_try_passes=first_try_passes(db, user),
        active_days_30=sum(1 for item in activity_days if item.attempts > 0),
        current_streak=current_streak,
        longest_streak=longest_streak,
        activity_days=activity_days,
        activity_calendar=activity_calendar,
        next_action=NextAction(
            recommended_action=recommendation["recommended_action"],
            rationale=recommendation["rationale"],
            activity_id=target.id if target else None,
            title=(target.title or target.topic_concept) if target else None,
            kind=_enum_value(target.activity_type) if target else None,
        ),
        badge_count=len(badges),
        help_pattern=HelpPattern(**help_pattern(db, user.id)),
        by_type=by_type,
        by_topic=by_topic,
        score_trend=score_trend,
        first_tries=first_tries,
        recent_attempts=recent_attempts,
        exam_history=[],
        badges=badges,
        badge_catalog=[BadgeProgressEntry(**entry) for entry in student_badge_catalog(db, user)],
    )


def _personal_audit_entries(db: Session, user: Profile) -> list[AuditEntry]:
    """Audit events this user personally performed (never anyone else)."""
    return [
        AuditEntry(
            action=event.action,
            entity_type=event.entity_type,
            summary=event.summary,
            created_at=event.created_at,
        )
        for event in personal_audit(db, user.id)
    ]


def _instructor_analytics(db: Session, user: Profile) -> InstructorAnalytics:
    course_ids = instructor_course_ids(db, user)

    activities_created = (
        db.query(func.count(LearningActivity.id)).filter(LearningActivity.created_by == user.id).scalar() or 0
    )
    activities_published = (
        db.query(func.count(LearningActivity.id))
        .filter(LearningActivity.created_by == user.id, LearningActivity.published_at.isnot(None))
        .scalar()
        or 0
    )
    drafts_reviewed = (
        db.query(func.count(LearningActivity.id)).filter(LearningActivity.reviewed_by == user.id).scalar() or 0
    )
    materials_uploaded = (
        db.query(func.count(InstructionalDocument.id))
        .filter(InstructionalDocument.uploaded_by == user.id)
        .scalar()
        or 0
    )
    learners_taught = 0
    if course_ids:
        learners_taught = (
            db.query(func.count(func.distinct(CourseMember.profile_id)))
            .filter(
                CourseMember.course_id.in_(course_ids),
                CourseMember.member_role == "student",
                CourseMember.status == "active",
            )
            .scalar()
            or 0
        )


    return InstructorAnalytics(
        courses=len(course_ids),
        activities_created=int(activities_created),
        activities_published=int(activities_published),
        drafts_reviewed=int(drafts_reviewed),
        materials_uploaded=int(materials_uploaded),
        learners_taught=int(learners_taught),
        recent_activity=_personal_audit_entries(db, user),
    )


def _admin_analytics(db: Session, user: Profile) -> AdminAnalytics:
    total_accounts = db.query(func.count(Profile.id)).scalar() or 0
    role_rows = db.query(Profile.role, func.count(Profile.id)).group_by(Profile.role).all()
    accounts_by_role = {_enum_value(role): int(count) for role, count in role_rows}

    total_courses = db.query(func.count(Course.id)).scalar() or 0
    total_activities = db.query(func.count(LearningActivity.id)).scalar() or 0
    total_materials = (
        db.query(func.count(InstructionalDocument.id))
        .filter(InstructionalDocument.is_current.is_(True))
        .scalar()
        or 0
    )
    return AdminAnalytics(
        total_accounts=int(total_accounts),
        accounts_by_role=accounts_by_role,
        total_courses=int(total_courses),
        total_activities=int(total_activities),
        total_materials=int(total_materials),
        recent_activity=_personal_audit_entries(db, user),
    )


@router.get("/me/analytics", response_model=AnalyticsResponse)
def get_my_analytics(
    current_user: Profile = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AnalyticsResponse:
    """Return role-appropriate analytics for the authenticated user's own activity."""
    if current_user.role == UserRole.student:
        return AnalyticsResponse(role=current_user.role, student=_student_analytics(db, current_user))
    if current_user.role == UserRole.instructor:
        return AnalyticsResponse(role=current_user.role, instructor=_instructor_analytics(db, current_user))
    return AnalyticsResponse(role=current_user.role, admin=_admin_analytics(db, current_user))
