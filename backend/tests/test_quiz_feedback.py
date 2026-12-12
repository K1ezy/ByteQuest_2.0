import pytest

from app.services.gamification.quiz_content import parse_quiz_questions, public_question, review_submitted_choices


@pytest.fixture
def questions():
    return parse_quiz_questions({"questions": [
        {"id": "one", "prompt": "Choose a keyword.", "options": [{"key": "A", "text": "def"}, {"key": "B", "text": "print"}],
         "correct_answer": "A", "explanation": "The keyword appears before the function name."},
        {"id": "two", "prompt": "Choose a number.", "options": [{"key": "A", "text": "1"}, {"key": "B", "text": "2"}],
         "correct_answer": "B"},
    ]})


def test_review_returns_selected_options_and_only_gradable_feedback(questions):
    assert set(public_question(questions[0]).model_dump()) == {"id", "prompt", "options"}
    review = review_submitted_choices(questions, {"one": "b"})
    assert [item.model_dump() for item in review] == [
        {"question_id": "one", "selected_option_key": "B", "is_correct": False,
         "explanation": "The keyword appears before the function name."},
        {"question_id": "two", "selected_option_key": None, "is_correct": False, "explanation": None},
    ]
    assert review_submitted_choices(questions, {"one": "a", "two": "b"})[1].is_correct


@pytest.mark.parametrize("answers, message", [
    ({"other": "A"}, "unknown question ID"),
    ({"one": "C"}, "invalid option key"),
])
def test_review_rejects_invalid_submissions(questions, answers, message):
    with pytest.raises(ValueError, match=message):
        review_submitted_choices(questions, answers)
