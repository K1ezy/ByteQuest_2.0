"""Quiz tier mapping (10 / 15 / 20 / 30 items) and idempotent in-place expansion helpers."""

from __future__ import annotations

import re
from typing import Any

from app.models.entities import ProgrammingLang

from .quiz_bank_cpp import CPP_POOLS
from .quiz_bank_java import JAVA_POOLS
from .quiz_bank_python import PYTHON_POOLS

QuestionTuple = tuple[str, list[str], int, str]

XP_BY_QUIZ_LENGTH: dict[int, int] = {
    10: 40,
    15: 55,
    20: 75,
    30: 100,
}

POOLS_BY_LANG: dict[ProgrammingLang, dict[str, list[QuestionTuple]]] = {
    ProgrammingLang.cpp: CPP_POOLS,
    ProgrammingLang.python: PYTHON_POOLS,
    ProgrammingLang.java: JAVA_POOLS,
}

# (language, exact title) -> (target_question_count, ordered pool keys to draw from)
QUIZ_TIER_MAP: dict[tuple[ProgrammingLang, str], tuple[int, tuple[str, ...]]] = {
    # --- C++ (21 published non-synthetic quizzes) ---
    (ProgrammingLang.cpp, "C++ Starter Check"): (10, ("variables", "io", "conditionals")),
    (ProgrammingLang.cpp, "C++ Comments and Program Structure"): (10, ("structure", "io")),
    (ProgrammingLang.cpp, "C++ Variables and Data Types"): (10, ("variables", "constants_casting")),
    (ProgrammingLang.cpp, "C++ Input and Output"): (10, ("io", "structure")),
    (ProgrammingLang.cpp, "C++ Constants and Type Casting"): (10, ("constants_casting", "variables")),
    (ProgrammingLang.cpp, "C++ Arithmetic Operators"): (15, ("arithmetic", "constants_casting")),
    (ProgrammingLang.cpp, "C++ Relational and Logical Operators"): (15, ("logical", "conditionals")),
    (ProgrammingLang.cpp, "C++ If and Else"): (15, ("conditionals", "logical")),
    (ProgrammingLang.cpp, "C++ Switch Statements"): (15, ("switch", "conditionals")),
    (ProgrammingLang.cpp, "C++ While Loops"): (15, ("while_loops", "break_continue")),
    (ProgrammingLang.cpp, "C++ For Loops"): (15, ("for_loops", "while_loops")),
    (ProgrammingLang.cpp, "C++ Break and Continue"): (15, ("break_continue", "for_loops")),
    (ProgrammingLang.cpp, "C++ Functions"): (15, ("functions", "params_return")),
    (ProgrammingLang.cpp, "C++ Parameters and Return Values"): (15, ("params_return", "functions")),
    (ProgrammingLang.cpp, "C++ Variable Scope"): (15, ("scope", "functions")),
    (ProgrammingLang.cpp, "C++ Arrays"): (20, ("arrays", "for_loops")),
    (ProgrammingLang.cpp, "C++ Strings"): (20, ("strings", "io")),
    (ProgrammingLang.cpp, "C++ Vectors"): (20, ("vectors", "arrays")),
    (ProgrammingLang.cpp, "Concept Check 1: Input and Decision Rules"): (20, ("lab1", "conditionals", "logical", "io")),
    (ProgrammingLang.cpp, "Concept Check 2: Tracing a Loop"): (20, ("lab2", "for_loops", "while_loops")),
    (ProgrammingLang.cpp, "C++ Fundamentals Check"): (
        30,
        ("variables", "io", "arithmetic", "logical", "conditionals", "for_loops", "while_loops", "arrays", "strings", "functions", "scope", "vectors"),
    ),
    # --- Python (26 published non-synthetic quizzes) ---
    (ProgrammingLang.python, "Python Variables and Types"): (10, ("variables", "expressions")),
    (ProgrammingLang.python, "Python Data Types Check"): (10, ("variables", "expressions")),
    (ProgrammingLang.python, "Expressions concept check"): (10, ("expressions", "variables")),
    (ProgrammingLang.python, "Python Arithmetic Operators"): (15, ("expressions", "variables")),
    (ProgrammingLang.python, "Python Comparison and Logical Operators"): (15, ("logical", "conditionals")),
    (ProgrammingLang.python, "Python If, Elif and Else"): (15, ("conditionals", "logical")),
    (ProgrammingLang.python, "Conditional concept check"): (15, ("conditionals", "logical")),
    (ProgrammingLang.python, "Python While Loops"): (15, ("while_loops", "break_continue")),
    (ProgrammingLang.python, "Python For Loops and range()"): (15, ("for_loops", "while_loops")),
    (ProgrammingLang.python, "Python Break and Continue"): (15, ("break_continue", "for_loops")),
    (ProgrammingLang.python, "Iterations concept check"): (15, ("for_loops", "while_loops", "break_continue")),
    (ProgrammingLang.python, "Iteration Quiz"): (15, ("while_loops", "for_loops", "break_continue")),
    (ProgrammingLang.python, "Python Functions"): (15, ("functions", "lab3_py")),
    (ProgrammingLang.python, "Functions concept check"): (15, ("functions", "lab3_py")),
    (ProgrammingLang.python, "Python Defining and Calling Functions Assessment (rev 36482)"): (15, ("functions", "lab3_py")),
    (ProgrammingLang.python, "Python Lists"): (20, ("lists", "for_loops")),
    (ProgrammingLang.python, "Python String Methods"): (20, ("strings", "lab3_py")),
    (ProgrammingLang.python, "Strings concept check"): (20, ("strings", "lists")),
    (ProgrammingLang.python, "Python Lists & Strings Check"): (20, ("lists", "strings")),
    (ProgrammingLang.python, "Python Dictionaries Basics"): (20, ("dictionaries", "lab4_py")),
    (ProgrammingLang.python, "Python Conditionals & Loops Check"): (20, ("conditionals", "for_loops", "while_loops")),
    (ProgrammingLang.python, "Files concept check"): (20, ("files", "strings")),
    (ProgrammingLang.python, "Reading Files in Python"): (20, ("files", "strings")),
    (ProgrammingLang.python, "Concept Check 3: Functions and Normalization"): (20, ("lab3_py", "functions", "strings")),
    (ProgrammingLang.python, "Concept Check 4: Dictionaries and Tie-Breaks"): (20, ("lab4_py", "dictionaries")),
    (ProgrammingLang.python, "Python Fundamentals Check"): (
        30,
        ("variables", "expressions", "logical", "conditionals", "for_loops", "while_loops", "lists", "strings", "dictionaries", "functions", "files"),
    ),
    # --- Java (20 published non-synthetic quizzes) ---
    (ProgrammingLang.java, "Java Program Structure"): (10, ("structure", "io")),
    (ProgrammingLang.java, "Java Variables and Data Types"): (10, ("variables", "constants_casting")),
    (ProgrammingLang.java, "Java Input and Output"): (10, ("io", "structure")),
    (ProgrammingLang.java, "Java Constants and Type Casting"): (10, ("constants_casting", "variables")),
    (ProgrammingLang.java, "Java Arithmetic Operators"): (15, ("arithmetic", "constants_casting")),
    (ProgrammingLang.java, "Java Relational and Logical Operators"): (15, ("logical", "conditionals")),
    (ProgrammingLang.java, "Java If and Else"): (15, ("conditionals", "logical")),
    (ProgrammingLang.java, "Java Switch Statements"): (15, ("switch", "conditionals")),
    (ProgrammingLang.java, "Java While Loops"): (15, ("while_loops", "break_continue")),
    (ProgrammingLang.java, "Java For Loops"): (15, ("for_loops", "while_loops")),
    (ProgrammingLang.java, "Java Break and Continue"): (15, ("break_continue", "for_loops")),
    (ProgrammingLang.java, "Java Methods"): (15, ("methods", "scope")),
    (ProgrammingLang.java, "Java Parameters and Return Values"): (15, ("methods", "scope")),
    (ProgrammingLang.java, "Java Variable Scope"): (15, ("scope", "methods")),
    (ProgrammingLang.java, "Java Arrays"): (20, ("arrays", "for_loops")),
    (ProgrammingLang.java, "Java Strings"): (20, ("strings", "logical")),
    (ProgrammingLang.java, "Java ArrayList Basics"): (20, ("arraylist", "arrays")),
    (ProgrammingLang.java, "Concept Check 3: Constructors and Encapsulation"): (20, ("lab3_java", "scope", "methods")),
    (ProgrammingLang.java, "Concept Check 4: Valid State Transitions"): (20, ("lab4_java", "switch", "conditionals")),
    (ProgrammingLang.java, "Java Fundamentals Check"): (
        30,
        ("structure", "variables", "io", "arithmetic", "logical", "conditionals", "for_loops", "while_loops", "arrays", "strings", "arraylist", "methods", "scope"),
    ),
}


def _normalize_prompt(prompt: str) -> str:
    return re.sub(r"\s+", " ", (prompt or "").strip()).casefold()


def build_question_pool(lang: ProgrammingLang, pool_keys: tuple[str, ...], *, interleave: bool = False) -> list[QuestionTuple]:
    """Assemble candidate questions from the language's topic pools."""
    lang_pools = POOLS_BY_LANG[lang]
    lists = [lang_pools[key] for key in pool_keys if key in lang_pools]
    if not interleave or len(lists) <= 1:
        combined: list[QuestionTuple] = []
        for items in lists:
            combined.extend(items)
        return combined

    # Round-robin interleaving for 30-item cumulative checks so all topics are represented evenly.
    combined = []
    max_len = max((len(items) for items in lists), default=0)
    for idx in range(max_len):
        for items in lists:
            if idx < len(items):
                combined.append(items[idx])
    return combined


def quiz_spec_for(lang: ProgrammingLang, title: str) -> tuple[int, list[QuestionTuple]]:
    """Return (target_count, candidate_pool) for a published quiz."""
    entry = QUIZ_TIER_MAP.get((lang, title))
    if entry is not None:
        target, pool_keys = entry
        return target, build_question_pool(lang, pool_keys, interleave=(target >= 30))

    # Safe fallback for any additional non-synthetic quiz: 15 questions drawn across the language bank.
    all_keys = tuple(POOLS_BY_LANG[lang].keys())
    return 15, build_question_pool(lang, all_keys, interleave=True)


def expand_quiz_questions(
    existing_json: dict[str, Any] | None,
    target_count: int,
    pool: list[QuestionTuple],
) -> tuple[dict[str, Any], bool]:
    """Preserve existing q1..qK untouched and append unique questions up to target_count.

    Returns (updated_json, changed).
    """
    existing = list((existing_json or {}).get("questions") or [])
    if len(existing) >= target_count:
        return {"questions": existing}, False

    used_prompts = {_normalize_prompt(q.get("prompt", "")) for q in existing}
    used_ids = {str(q.get("id", "")).casefold() for q in existing}

    # Find the next available numeric qN ID that doesn't collide with existing IDs.
    max_num = 0
    for q in existing:
        match = re.fullmatch(r"q(\d+)", str(q.get("id", "")).strip().lower())
        if match:
            max_num = max(max_num, int(match.group(1)))
    next_num = max(max_num, len(existing)) + 1

    updated = [dict(q) for q in existing]
    for prompt, options, answer_idx, explanation in pool:
        if len(updated) >= target_count:
            break
        norm = _normalize_prompt(prompt)
        if norm in used_prompts:
            continue
        while f"q{next_num}" in used_ids:
            next_num += 1
        qid = f"q{next_num}"
        used_ids.add(qid)
        used_prompts.add(norm)
        next_num += 1
        updated.append(
            {
                "id": qid,
                "prompt": prompt,
                "options": [{"key": k, "text": t} for k, t in zip("ABCD", options)],
                "correct_answer": "ABCD"[answer_idx],
                "explanation": explanation,
            }
        )

    if len(updated) < target_count:
        raise ValueError(f"Question pool exhausted: only reached {len(updated)} of {target_count} unique questions.")

    return {"questions": updated}, True
