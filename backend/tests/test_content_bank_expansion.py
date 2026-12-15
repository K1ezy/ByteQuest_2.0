"""Verify expanded 10/15/20/30 quiz banks, publishing cap, and all 20 new coding challenges."""

from __future__ import annotations

import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from types import SimpleNamespace

import pytest

from app.models.entities import ActivityKind, ProgrammingLang
from app.services.activity_publishing import publication_issues
from app.services.gamification.quiz_content import parse_quiz_questions
from scripts.content_bank import (
    NEW_CHALLENGES,
    QUIZ_TIER_MAP,
    XP_BY_QUIZ_LENGTH,
    expand_quiz_questions,
    quiz_spec_for,
)


def _dummy_quiz_activity(count: int):
    questions = [
        {
            "id": f"q{i + 1}",
            "prompt": f"Sample question {i + 1}?",
            "options": [
                {"key": "A", "text": "Yes"},
                {"key": "B", "text": "No"},
            ],
            "correct_answer": "A",
            "explanation": "Explanation.",
        }
        for i in range(count)
    ]
    return SimpleNamespace(
        activity_type=ActivityKind.quiz,
        quiz_questions_json={"questions": questions},
        opens_at=None,
        closes_at=None,
    )


@pytest.mark.parametrize("count,expected_ok", [(2, False), (3, True), (10, True), (15, True), (20, True), (30, True), (31, False)])
def test_publication_issues_allows_3_to_30_quiz_questions(count: int, expected_ok: bool):
    issues = publication_issues(_dummy_quiz_activity(count))
    assert (len(issues) == 0) is expected_ok


def test_all_mapped_quizzes_expand_cleanly_across_10_15_20_30_tiers():
    tiers_seen = set()
    for (lang, title), (target, _pools) in QUIZ_TIER_MAP.items():
        tiers_seen.add(target)
        assert target in XP_BY_QUIZ_LENGTH
        resolved_target, pool = quiz_spec_for(lang, title)
        assert resolved_target == target

        # Simulate an existing 4-question quiz with q1..q4
        existing = {
            "questions": [
                {
                    "id": f"q{i + 1}",
                    "prompt": f"Original question {i + 1} for {title}?",
                    "options": [{"key": k, "text": f"Opt {k}"} for k in "ABCD"],
                    "correct_answer": "A",
                }
                for i in range(4)
            ]
        }
        expanded, changed = expand_quiz_questions(existing, target, pool)
        assert changed is True
        parsed = parse_quiz_questions(expanded)
        assert len(parsed) == target
        # Existing q1..q4 preserved intact in order
        assert [q.id for q in parsed[:4]] == ["q1", "q2", "q3", "q4"]
        assert parsed[0].prompt == f"Original question 1 for {title}?"
        # All newly appended questions include explanations
        for q in parsed[4:]:
            assert q.explanation and len(q.explanation.strip()) > 5
        # Running a second time is strictly idempotent
        again, changed_again = expand_quiz_questions(expanded, target, pool)
        assert changed_again is False
        assert again == expanded

    assert tiers_seen == {10, 15, 20, 30}


def test_new_challenges_metadata_uniqueness_and_cases():
    assert len(NEW_CHALLENGES) == 20
    keys = [c.key for c in NEW_CHALLENGES]
    titles = [c.title.casefold() for c in NEW_CHALLENGES]
    assert len(keys) == len(set(keys))
    assert len(titles) == len(set(titles))
    for spec in NEW_CHALLENGES:
        assert 1 <= spec.difficulty <= 4
        assert len(spec.cases) >= 5, f"{spec.key} must have at least 5 test cases (2 sample + 3 hidden)"
        for lang in (ProgrammingLang.python, ProgrammingLang.cpp, ProgrammingLang.java):
            assert spec.solution_for(lang).strip()


@pytest.mark.parametrize("spec", NEW_CHALLENGES, ids=lambda s: s.key)
def test_new_challenge_python_reference_passes_all_cases(spec):
    code = spec.solution_for(ProgrammingLang.python)
    for idx, (stdin, expected) in enumerate(spec.cases):
        proc = subprocess.run(
            [sys.executable, "-c", code],
            input=f"{stdin}\n",
            text=True,
            capture_output=True,
            timeout=5,
            check=False,
        )
        assert proc.returncode == 0, f"{spec.key} case {idx} stderr: {proc.stderr}"
        assert proc.stdout.strip() == expected.strip(), f"{spec.key} case {idx}: got {proc.stdout!r}, expected {expected!r}"


@pytest.mark.skipif(not (shutil.which("javac") and shutil.which("java")), reason="JDK not installed")
@pytest.mark.parametrize("spec", NEW_CHALLENGES, ids=lambda s: s.key)
def test_new_challenge_java_reference_passes_all_cases(spec):
    code = spec.solution_for(ProgrammingLang.java)
    with tempfile.TemporaryDirectory() as tmp:
        src = Path(tmp) / "Main.java"
        src.write_text(code, encoding="utf-8")
        comp = subprocess.run(["javac", str(src)], cwd=tmp, text=True, capture_output=True, timeout=15, check=False)
        assert comp.returncode == 0, f"{spec.key} javac failed: {comp.stderr}"
        for idx, (stdin, expected) in enumerate(spec.cases):
            proc = subprocess.run(
                ["java", "-cp", tmp, "Main"],
                input=f"{stdin}\n",
                text=True,
                capture_output=True,
                timeout=10,
                check=False,
            )
            assert proc.returncode == 0, f"{spec.key} Java case {idx} stderr: {proc.stderr}"
            assert proc.stdout.strip() == expected.strip(), (
                f"{spec.key} Java case {idx}: got {proc.stdout!r}, expected {expected!r}"
            )
