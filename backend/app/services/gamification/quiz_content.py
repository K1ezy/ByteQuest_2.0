"""Validation for the server-side JSON payload used by conceptual quizzes."""

from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator


class QuizOption(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")

    key: str = Field(min_length=1, max_length=32)
    text: str = Field(min_length=1, max_length=500)


class PublicQuizQuestion(BaseModel):
    id: str
    prompt: str
    options: list[QuizOption]


class StoredQuizQuestion(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")

    id: str = Field(min_length=1, max_length=100)
    prompt: str = Field(min_length=1, max_length=2_000)
    options: list[QuizOption] = Field(min_length=2, max_length=12)
    correct_answer: str = Field(min_length=1, max_length=32)
    explanation: str | None = Field(default=None, max_length=2_000)

    @model_validator(mode="after")
    def validate_answers(self) -> "StoredQuizQuestion":
        keys = [option.key.casefold() for option in self.options]
        if len(keys) != len(set(keys)):
            raise ValueError("Quiz option keys must be unique.")
        if self.correct_answer.casefold() not in keys:
            raise ValueError("The correct answer must match one of the option keys.")
        return self


class QuizQuestionFeedback(BaseModel):
    question_id: str
    selected_option_key: str | None
    is_correct: bool
    explanation: str | None


def review_submitted_choices(
    questions: list[StoredQuizQuestion], answers: dict[str, str],
) -> list[QuizQuestionFeedback]:
    if set(answers) - {question.id for question in questions}:
        raise ValueError("Answers contain an unknown question ID.")
    feedback = []
    for question in questions:
        answer = answers.get(question.id)
        options = {option.key.casefold(): option.key for option in question.options}
        chosen = options.get(answer.casefold()) if answer is not None else None
        if answer is not None and chosen is None:
            raise ValueError("An answer contains an invalid option key.")
        feedback.append(QuizQuestionFeedback(
            question_id=question.id,
            selected_option_key=chosen,
            is_correct=chosen is not None and chosen.casefold() == question.correct_answer.casefold(),
            explanation=question.explanation or None,
        ))
    return feedback


def parse_quiz_questions(content: object) -> list[StoredQuizQuestion]:
    """Validate question IDs, options, and answer keys without exposing answers."""
    if not isinstance(content, dict) or set(content) != {"questions"}:
        raise ValueError("Quiz content contains unknown fields.")
    raw_questions = content.get("questions") if isinstance(content, dict) else None
    if not isinstance(raw_questions, list) or not raw_questions:
        raise ValueError("Quiz content must contain at least one question.")
    if len(raw_questions) > 100:
        raise ValueError("Quiz content cannot contain more than 100 questions.")

    try:
        questions = [StoredQuizQuestion.model_validate(item) for item in raw_questions]
    except ValidationError as exc:
        raise ValueError("Quiz question data is invalid.") from exc

    question_ids = [question.id.casefold() for question in questions]
    if len(question_ids) != len(set(question_ids)):
        raise ValueError("Quiz question IDs must be unique.")
    return questions


def public_question(question: StoredQuizQuestion, *, question_id: str | None = None) -> PublicQuizQuestion:
    return PublicQuizQuestion(id=question_id or question.id, prompt=question.prompt, options=question.options)
