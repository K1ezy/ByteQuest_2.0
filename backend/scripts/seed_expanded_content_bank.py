r"""Idempotently expand published concept-check quizzes to 10/15/20/30 items and top up
C++, Python, and Java main Workshops to 50 coding challenges each.

Run from the repository root:
    .\backend\.venv\Scripts\python.exe .\backend\scripts\seed_expanded_content_bank.py

Flags:
    --allow-remote      Allow running against a non-local DATABASE_URL (hosted pilot DB).
    --quizzes-only      Only expand existing published concept-check quizzes.
    --challenges-only   Only add/verify/publish coding challenges up to 50 per language.
    --dry-run           Preview changes without committing to the database.
"""

from __future__ import annotations

import argparse
import asyncio
import sys
import urllib.request
import uuid
from pathlib import Path

from sqlalchemy import text
from sqlalchemy.engine import make_url

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.api.workshops import AddWorkshopActivities, add_workshop_activities  # noqa: E402
from app.core.config import settings  # noqa: E402
from app.core.database import SessionLocal  # noqa: E402
from app.models.entities import (  # noqa: E402
    ActivityKind,
    LearningActivity,
    Profile,
    ProgrammingLang,
    ReviewState,
    TestCase,
    Workshop,
    WorkshopActivity,
)
from app.services.activity_publishing import apply_publish_rules, publication_issues  # noqa: E402
from app.services.challenge_verification import challenge_is_verified, verify_saved_challenge  # noqa: E402
from app.services.gamification.quiz_content import parse_quiz_questions  # noqa: E402
from scripts.content_bank import (  # noqa: E402
    NEW_CHALLENGES,
    STARTER_CODE,
    XP_BY_QUIZ_LENGTH,
    ChallengeSpec,
    expand_quiz_questions,
    quiz_spec_for,
)

INSTRUCTOR_EMAIL = "instructor@gmail.com"
TARGET_CHALLENGES_PER_LANGUAGE = 50
LABELS = {
    ProgrammingLang.python: "Python",
    ProgrammingLang.cpp: "C++",
    ProgrammingLang.java: "Java",
}


def _challenge_uuid(lang: ProgrammingLang, key: str) -> uuid.UUID:
    return uuid.uuid5(uuid.NAMESPACE_URL, f"bytequest:expanded-bank:{lang.value}:{key}:v1")


def _judge0_is_reachable() -> bool:
    base = (getattr(settings, "JUDGE0_URL", "") or getattr(settings, "JUDGE0_BASE_URL", "")).rstrip("/")
    if not base:
        return False
    try:
        with urllib.request.urlopen(f"{base}/about", timeout=3) as response:
            return response.status < 500
    except Exception:
        return False


def _enforce_db_guard(allow_remote: bool) -> None:
    url = make_url(settings.DATABASE_URL)
    is_local = (
        settings.ENVIRONMENT.lower() == "development"
        and url.host in {"localhost", "127.0.0.1"}
        and url.port in {54322, 15432}
    )
    if not is_local and not allow_remote:
        raise SystemExit(
            "Refusing to run against a non-local database without --allow-remote."
        )


def expand_published_quizzes(db, *, dry_run: bool) -> dict[str, int]:
    quizzes = (
        db.query(LearningActivity)
        .filter(
            LearningActivity.activity_type == ActivityKind.quiz,
            LearningActivity.review_status == ReviewState.published,
            LearningActivity.archived_at.is_(None),
            LearningActivity.exam_only.is_(False),
            ~LearningActivity.title.like("Synthetic %"),
        )
        .order_by(LearningActivity.language.asc(), LearningActivity.title.asc())
        .all()
    )
    stats = {"checked": len(quizzes), "expanded": 0, "unchanged": 0}
    for quiz in quizzes:
        target, pool = quiz_spec_for(quiz.language, quiz.title or "")
        updated_json, changed = expand_quiz_questions(quiz.quiz_questions_json, target, pool)
        parse_quiz_questions(updated_json)

        expected_xp = XP_BY_QUIZ_LENGTH.get(target, 55)
        needs_meta_update = (quiz.xp_reward != expected_xp)
        if not changed and not needs_meta_update:
            stats["unchanged"] += 1
            continue

        if dry_run:
            before = len((quiz.quiz_questions_json or {}).get("questions") or [])
            print(f"[dry-run] {quiz.language.value} | {quiz.title}: {before} -> {len(updated_json['questions'])} questions ({expected_xp} XP)")
            stats["expanded"] += 1
            continue

        quiz.quiz_questions_json = updated_json
        quiz.xp_reward = expected_xp
        quiz.problem_statement = (
            f"Answer {len(updated_json['questions'])} {LABELS[quiz.language]} concept-check questions "
            f"about {(quiz.topic_concept or 'programming fundamentals').lower()}."
        )
        if changed:
            quiz.content_version = (quiz.content_version or 1) + 1

        issues = publication_issues(quiz)
        if issues:
            raise SystemExit(f"Quiz '{quiz.title}' failed validation: {issues}")
        stats["expanded"] += 1

    if not dry_run:
        db.commit()
    return stats


def _published_workshop_challenges(db, workshop_id: uuid.UUID) -> list[LearningActivity]:
    return (
        db.query(LearningActivity)
        .join(WorkshopActivity, WorkshopActivity.activity_id == LearningActivity.id)
        .filter(
            WorkshopActivity.workshop_id == workshop_id,
            LearningActivity.activity_type == ActivityKind.challenge,
            LearningActivity.review_status == ReviewState.published,
        )
        .all()
    )


def _upsert_challenge(db, lang: ProgrammingLang, spec: ChallengeSpec, owner: Profile, workshop: Workshop) -> LearningActivity:
    cid = _challenge_uuid(lang, spec.key)
    activity = db.get(LearningActivity, cid)
    if activity is None:
        sample_in, sample_out = spec.cases[0]
        activity = LearningActivity(
            id=cid,
            created_by=owner.id,
            activity_type=ActivityKind.challenge,
            language=lang,
            topic_concept=spec.topic,
            title=spec.title,
            difficulty_level=spec.difficulty,
            sequence_order=1,
            xp_reward=spec.xp_reward,
            problem_statement=f"{spec.statement}\n\nExample input:\n{sample_in}\nExample output:\n{sample_out}",
            starter_code=STARTER_CODE[lang],
            reference_solution_code=spec.solution_for(lang),
            review_status=ReviewState.draft,
            destination_workshop_id=workshop.id,
            test_cases=[
                TestCase(
                    order_index=idx,
                    stdin=f"{stdin}\n",
                    expected_stdout=f"{stdout}\n",
                    is_hidden=idx >= 2,
                )
                for idx, (stdin, stdout) in enumerate(spec.cases)
            ],
        )
        db.add(activity)
        db.commit()
    return activity


def expand_coding_challenges(db, owner: Profile, *, dry_run: bool) -> dict[str, int]:
    judge0_ok = _judge0_is_reachable()
    stats = {"published": 0, "staged_drafts": 0, "already_at_target": 0}
    if not judge0_ok:
        print("Notice: Judge0 is currently unreachable — new challenges will be staged as drafts (never marked verified without Judge0).")

    for lang in (ProgrammingLang.cpp, ProgrammingLang.python, ProgrammingLang.java):
        workshop = (
            db.query(Workshop)
            .filter(
                Workshop.created_by == owner.id,
                Workshop.language == lang,
                Workshop.archived_at.is_(None),
            )
            .order_by(Workshop.created_at.asc())
            .first()
        )
        if workshop is None:
            print(f"Skipping {LABELS[lang]}: no active Workshop owned by {INSTRUCTOR_EMAIL}.")
            continue

        published_list = _published_workshop_challenges(db, workshop.id)
        existing_titles = {a.title.casefold() for a in published_list if a.title}
        current_count = len(published_list)
        needed = max(0, TARGET_CHALLENGES_PER_LANGUAGE - current_count)
        if needed == 0:
            stats["already_at_target"] += 1
            print(f"{workshop.name}: already has {current_count} published coding challenges.")
            continue

        added_here = 0
        for spec in NEW_CHALLENGES:
            if added_here >= needed:
                break
            if spec.title.casefold() in existing_titles:
                continue
            if dry_run:
                print(f"[dry-run] Would add {LABELS[lang]} challenge '{spec.title}' (diff {spec.difficulty}) to {workshop.name}")
                added_here += 1
                continue

            activity = _upsert_challenge(db, lang, spec, owner, workshop)
            if activity.review_status == ReviewState.published:
                if not db.query(WorkshopActivity).filter_by(workshop_id=workshop.id, activity_id=activity.id).first():
                    add_workshop_activities(workshop.id, AddWorkshopActivities(activity_ids=[activity.id]), owner, db)
                added_here += 1
                continue

            if judge0_ok:
                if not challenge_is_verified(activity):
                    checked = asyncio.run(verify_saved_challenge(db, activity))
                    db.commit()
                    if checked is None or not checked.judge0_verified:
                        raise SystemExit(f"Judge0 failed to verify {LABELS[lang]} '{spec.title}'; left as draft.")
                    activity = checked
                activity.reviewed_by = owner.id
                apply_publish_rules(db, activity, owner)
                db.commit()
                if not db.query(WorkshopActivity).filter_by(workshop_id=workshop.id, activity_id=activity.id).first():
                    add_workshop_activities(workshop.id, AddWorkshopActivities(activity_ids=[activity.id]), owner, db)
                stats["published"] += 1
            else:
                stats["staged_drafts"] += 1
            added_here += 1

        final_published = len(_published_workshop_challenges(db, workshop.id))
        print(
            f"{workshop.name}: {final_published} published coding challenges "
            f"({'+' + str(added_here) + ' staged as drafts pending Judge0' if not judge0_ok and not dry_run else 'target ' + str(TARGET_CHALLENGES_PER_LANGUAGE)})"
        )

    return stats


def main() -> None:
    parser = argparse.ArgumentParser(description="Expand ByteQuest quizzes (10/15/20/30) and coding challenges (50 per language).")
    parser.add_argument("--allow-remote", action="store_true", help="Allow running against a non-local database.")
    parser.add_argument("--quizzes-only", action="store_true", help="Only expand published concept-check quizzes.")
    parser.add_argument("--challenges-only", action="store_true", help="Only expand coding challenges.")
    parser.add_argument("--dry-run", action="store_true", help="Print planned changes without committing.")
    args = parser.parse_args()

    _enforce_db_guard(args.allow_remote)
    db = SessionLocal()
    try:
        if not args.challenges_only:
            q_stats = expand_published_quizzes(db, dry_run=args.dry_run)
            print(f"Quizzes: {q_stats['checked']} checked, {q_stats['expanded']} expanded/updated, {q_stats['unchanged']} unchanged.")

        if not args.quizzes_only:
            owner_id = db.execute(
                text("SELECT id FROM auth.users WHERE email = :email"),
                {"email": INSTRUCTOR_EMAIL},
            ).scalar_one_or_none()
            if owner_id is None:
                raise SystemExit(f"Instructor account '{INSTRUCTOR_EMAIL}' not found.")
            owner = db.get(Profile, owner_id)
            c_stats = expand_coding_challenges(db, owner, dry_run=args.dry_run)
            print(
                f"Challenges: {c_stats['published']} published, {c_stats['staged_drafts']} staged as drafts, "
                f"{c_stats['already_at_target']} workshops already at target."
            )
    finally:
        db.close()


if __name__ == "__main__":
    main()
