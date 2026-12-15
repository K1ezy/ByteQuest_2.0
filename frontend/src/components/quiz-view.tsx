"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useShellProfile } from "@/components/app-shell";
import { BadgeUnlockBanner } from "@/components/badge-unlock-banner";
import { SuccessCelebration } from "@/components/success-celebration";
import { PracticeResult, PracticeSignInLink, useNextPracticeAction } from "@/components/practice-result";
import { questMapExit, useStudentPractice } from "@/components/student-practice-navigation";
import { ApiError, apiRequest, getErrorMessage } from "@/lib/api";
import { celebrationFor } from "@/lib/celebration";
import { newRequestId } from "@/lib/network";
import { readQuizDraft, saveQuizDraft } from "@/lib/practice-drafts";
import type { Quest, QuizQuestion } from "@/lib/types";
import type { UnlockedBadgeDetail } from "@/lib/workspace";

// Display mirror of backend QUIZ_MASTERY_SCORE (app/services/gamification/sequencer.py); the server decides pass/fail.
const QUIZ_PASS_PERCENT = 75;

interface QuizResult {
  first_practice_pass?: boolean;
  attempt_id?: string;
  score_percentage: number;
  is_successful: boolean;
  xp_awarded: number;
  correct_answers: number;
  total_questions: number;
  question_feedback?: {
    question_id: string;
    selected_option_key: string | null;
    is_correct: boolean;
    explanation: string | null;
  }[];
  attempt_number?: number;
  new_total_xp?: number;
  new_level?: number;
  level_up?: boolean;
  new_badges_unlocked?: string[];
  badge_xp_awarded?: number;
  new_badge_details?: UnlockedBadgeDetail[];
}

function getActivityHref(quest: Quest): string {
  return quest.activity_type === "quiz" ? `/quiz/${quest.id}` : `/arena/${quest.id}`;
}

export default function QuizView({ activityId }: { activityId: string }) {
  const { id: studentId, role } = useShellProfile();
  if (role !== "student") {
    return <p role="alert">Concept check quizzes are available to student accounts.</p>;
  }
  return <StudentQuiz key={`${studentId}:${activityId}`} activityId={activityId} studentId={studentId} />;
}

function StudentQuiz({ activityId, studentId }: { activityId: string; studentId: string }) {
  const exit = useStudentPractice()?.exit ?? questMapExit;
  const backAction = { href: exit.href, label: `Back to ${exit.label}`, restore: true };
  const [quest, setQuest] = useState<Quest | null>(null);
  const [trackActivities, setTrackActivities] = useState<Quest[]>([]);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [currentQuestionIndex, setCurrentQuestionIndex] = useState(0);
  const [isReviewing, setIsReviewing] = useState(false);
  const [showAttemptReview, setShowAttemptReview] = useState(false);
  const [result, setResult] = useState<(QuizResult & { submittedAt: number }) | null>(null);
  const nextAction = useNextPracticeAction(result?.is_successful ? activityId : undefined, result?.attempt_id);
  const [submitting, setSubmitting] = useState(false);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [isError, setIsError] = useState(false);
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const [hasPendingResult, setHasPendingResult] = useState(false);
  const submissionKey = useRef<string | undefined>(undefined);
  const inFlight = useRef(false);
  const focusHeadingOnMount = useRef(false);
  const focusHeading = useCallback((heading: HTMLHeadingElement | null) => {
    if (heading && focusHeadingOnMount.current) {
      focusHeadingOnMount.current = false;
      heading.focus();
    }
  }, []);
  const resultRef = useRef<HTMLElement>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const activities = await apiRequest<Quest[]>(`/quests?details_for=${encodeURIComponent(activityId)}`);
        if (!active) return;
        setTrackActivities(activities);
        const target = activities.find(
          (item) => item.id === activityId && item.activity_type === "quiz"
        );
        if (!target) {
          throw new Error("This quiz isn’t shared in any of your workshops.");
        }
        setQuest(target);

        const questions = target.quiz_questions ?? [];
        const { answers: savedAnswers, submissionKey: savedKey } = readQuizDraft(studentId, target.id, questions);
        submissionKey.current = savedKey;
        setHasPendingResult(Boolean(savedKey));
        if (Object.keys(savedAnswers).length > 0) {
          const unanswered = questions.findIndex(({ id }) => !Object.hasOwn(savedAnswers, id));
          setAnswers(savedAnswers);
          setCurrentQuestionIndex(Math.max(0, unanswered));
          setIsReviewing(unanswered === -1);
        }
      } catch (error) {
        if (active) {
          setNeedsSignIn(error instanceof ApiError && error.status === 401);
          setIsError(true);
          setMessage(getErrorMessage(error));
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [activityId, studentId]);

  function handleSelectOption(questionId: string, optionKey: string) {
    if (inFlight.current || quest?.is_closed || answers[questionId] === optionKey) return;
    const next = { ...answers, [questionId]: optionKey };
    submissionKey.current = undefined;
    setHasPendingResult(false);
    setAnswers(next);
    if (quest) saveQuizDraft(studentId, quest.id, { answers: next });
    setMessage("");
  }

  function handleNextQuestion() {
    if (!quest?.quiz_questions) return;
    focusHeadingOnMount.current = true;
    if (currentQuestionIndex < quest.quiz_questions.length - 1) {
      setCurrentQuestionIndex((prev) => prev + 1);
    } else {
      setIsReviewing(true);
    }
  }

  function handlePrevQuestion() {
    if (currentQuestionIndex > 0) {
      focusHeadingOnMount.current = true;
      setCurrentQuestionIndex((prev) => prev - 1);
    }
  }

  function jumpToQuestion(index: number) {
    focusHeadingOnMount.current = true;
    setCurrentQuestionIndex(index);
    setIsReviewing(false);
  }

  function reviewAnswers() {
    focusHeadingOnMount.current = true;
    setIsReviewing(true);
  }

  async function handleSubmitQuiz() {
    if (!quest || inFlight.current || (quest.is_closed && !submissionKey.current)) return;
    const questions = quest.quiz_questions ?? [];
    const unanswered = questions.filter((q) => !answers[q.id]);
    if (unanswered.length > 0) {
      setIsError(true);
      setMessage(`Please answer all questions before submitting. ${unanswered.length} remaining.`);
      if (!isReviewing) reviewAnswers();
      return;
    }

    inFlight.current = true;
    const key = submissionKey.current ?? newRequestId();
    submissionKey.current = key;
    setHasPendingResult(true);
    saveQuizDraft(studentId, quest.id, { answers, submissionKey: key });
    setSubmitting(true);
    setMessage("");
    setIsError(false);
    try {
      const response = await apiRequest<QuizResult & Record<string, unknown>>("/quests/submit-quiz", {
        method: "POST",
        headers: { "Idempotency-Key": key },
        body: JSON.stringify({
          activity_id: quest.id,
          answers,
        }),
      });
      if (!response?.attempt_id) throw new Error("The quiz result could not be read. Submit again to recover it.");
      focusHeadingOnMount.current = true;
      setResult({ ...response, submittedAt: performance.timeOrigin + performance.now() });
      setHasPendingResult(false);
      setQuest((current) => current && { ...current, is_completed: current.is_completed || response.is_successful });
      if (readQuizDraft(studentId, quest.id, questions).submissionKey === key) {
        saveQuizDraft(studentId, quest.id, null);
      }
    } catch (error) {
      setNeedsSignIn(error instanceof ApiError && error.status === 401);
      if (error instanceof ApiError && error.status === 409 && error.message === "This quiz is closed for submissions.") {
        setQuest((current) => current && { ...current, is_closed: true });
        submissionKey.current = undefined;
        setHasPendingResult(false);
        saveQuizDraft(studentId, quest.id, { answers });
      }
      setIsError(true);
      setMessage(getErrorMessage(error));
    } finally {
      inFlight.current = false;
      setSubmitting(false);
    }
  }

  function handleRetryQuiz() {
    focusHeadingOnMount.current = true;
    submissionKey.current = undefined;
    setHasPendingResult(false);
    setAnswers({});
    setResult(null);
    setShowAttemptReview(false);
    setCurrentQuestionIndex(0);
    setIsReviewing(false);
    setMessage("");
    setIsError(false);
    if (quest) saveQuizDraft(studentId, quest.id, null);
  }

  const questions: QuizQuestion[] = quest?.quiz_questions ?? [];
  const attemptFeedback = new Map(result?.question_feedback?.map((feedback) => [feedback.question_id, feedback]));
  const reviewedQuestions = questions.filter((question) => attemptFeedback.has(question.id));
  function openAttemptReview(open: boolean) {
    focusHeadingOnMount.current = true;
    setShowAttemptReview(open);
  }
  const currentQuestion: QuizQuestion | undefined = questions[currentQuestionIndex];
  const answeredCount = questions.filter((q) => Boolean(answers[q.id])).length;
  const unansweredCount = questions.length - answeredCount;
  const nextUnansweredIndex = questions.findIndex((question) => !answers[question.id]);
  const currentActivityIndex = trackActivities.findIndex((a) => a.id === activityId);
  const prevActivity = currentActivityIndex > 0 ? trackActivities[currentActivityIndex - 1] : null;
  const nextActivity =
    currentActivityIndex >= 0 && currentActivityIndex < trackActivities.length - 1
      ? trackActivities[currentActivityIndex + 1]
      : null;
  const retryAction = { label: "Retry quiz", onClick: handleRetryQuiz };

  return (
    <div className="page-shell quiz-page">
      {/* Top Activity Navigation Bar */}
      <nav className="activity-topbar" aria-label="Activity navigation">
        <div className="activity-nav-group">
          {prevActivity ? (
            <Link href={getActivityHref(prevActivity)} className="button button-outline small">
              ← Previous activity
            </Link>
          ) : (
            <button type="button" className="button button-outline small" disabled>
              ← Previous activity
            </button>
          )}
          {nextActivity ? (
            <Link href={getActivityHref(nextActivity)} className="button button-outline small">
              Next activity →
            </Link>
          ) : (
            <button type="button" className="button button-outline small" disabled>
              Next activity →
            </button>
          )}
        </div>
      </nav>

      {/* Page Heading */}
      <div className="page-heading">
        <div>
          <p className="eyebrow-label">{quest && `#${quest.position ?? quest.sequence_order} · `}Concept check quiz · {quest?.language.toUpperCase()}</p>
          <h1>{quest?.title || "Concept knowledge check"}</h1>
          <p>{quest ? `${quest.topic_concept} · ${quest.xp_reward} XP on first completion` : "Test your understanding of core concepts."}</p>
        </div>
        {quest && (
          <div className="quest-meta" style={{ margin: 0 }}>
            <span className="tag">{quest.topic_concept}</span>
            <span className="tag">Difficulty {quest.difficulty_level}</span>
            <span className="tag xp">✦ {quest.xp_reward} XP</span>
            {quest.is_completed && <span className="completion">✓ Completed</span>}
          </div>
        )}
      </div>

      {loading ? (
        <section className="panel" role="status">Loading concept quiz…</section>
      ) : message && !quest ? (
        <section className="panel">
          <p className={`notice ${isError ? "error" : ""}`} role="status">{message}</p>
          {needsSignIn ? <PracticeSignInLink path={`/quiz/${activityId}`} /> :
            <Link className="button button-primary" href={exit.href} scroll={false}>Back to {exit.label}</Link>}
        </section>
      ) : quest?.is_closed && !result && !hasPendingResult ? (
        <section className="panel">
          <h2>Quiz closed for submissions</h2>
          <p>This concept check is no longer accepting answers.</p>
          <Link className="button button-primary" href={exit.href} scroll={false}>Back to {exit.label}</Link>
        </section>
      ) : quest && questions.length === 0 ? (
        <section className="panel empty-state">
          <h2>No quiz questions available</h2>
          <p>This quiz does not have any questions published yet. Check back soon or return to the quest map.</p>
          <Link className="button button-primary" href={exit.href} scroll={false}>Back to {exit.label}</Link>
        </section>
      ) : quest && (
        <div className="quiz-activity-container">
          {message && <p className={`notice ${isError ? "error" : ""}`} role={isError ? "alert" : "status"}>{message}</p>}
          {needsSignIn && <PracticeSignInLink path={`/quiz/${activityId}`} />}

          {/* Result Summary View */}
          {result && showAttemptReview ? (
            <section className="panel quiz-step-card" aria-labelledby="quiz-attempt-review-heading">
              <h2 id="quiz-attempt-review-heading" ref={focusHeading} tabIndex={-1}>Attempt review</h2>
              <ol className="quiz-attempt-questions">
                {reviewedQuestions.map((question) => {
                  const feedback = attemptFeedback.get(question.id)!;
                  const selected = question.options.find((option) => option.key === feedback.selected_option_key);
                  return (
                    <li key={question.id} className="quiz-attempt-question">
                      <h3>{question.prompt}</h3>
                      <p className={`tag ${feedback.is_correct ? "pass" : ""}`}>
                        {feedback.selected_option_key === null ? "Unanswered" : feedback.is_correct ? "Correct" : "Incorrect"}
                      </p>
                      {feedback.selected_option_key !== null && (
                        <p>Your answer <strong>{selected ? `${selected.key}. ${selected.text}` : feedback.selected_option_key}</strong></p>
                      )}
                      {feedback.explanation && <p className="quiz-attempt-explanation">{feedback.explanation}</p>}
                    </li>
                  );
                })}
              </ol>
              <div className="form-actions">
                {!quest.is_closed && <button type="button" className="button button-primary" onClick={handleRetryQuiz}>Retry quiz</button>}
                <button type="button" className="button button-outline" onClick={() => openAttemptReview(false)}>Back to results</button>
              </div>
            </section>
          ) : result ? (
            <PracticeResult cardRef={resultRef} className="panel quiz-step-card" id="quiz-result-heading" level="h2" headingRef={focusHeading}
              heading={`${result.is_successful ? "Quiz passed" : "Quiz not passed"} · ${result.correct_answers} of ${result.total_questions} correct`}
              score={result.score_percentage} passMark={QUIZ_PASS_PERCENT} xp={result.xp_awarded} passed={result.is_successful}
              firstPracticePass={result.first_practice_pass}
              attempt={result.attempt_number} primary={result.is_successful || quest.is_closed ? backAction : retryAction}
              secondary={result.is_successful
                ? [...(nextAction ? [nextAction] : []), ...(!quest.is_closed ? [retryAction] : [])]
                : quest.is_closed ? [] : [backAction]}
              celebration={<SuccessCelebration
                  celebrationKey={`quiz:${result.attempt_id ?? `${quest.id}:${result.submittedAt}`}`}
                  level={celebrationFor(result)}
                  originRef={resultRef}
                />}>
              {result.level_up && result.new_level ? (
                <p className="reward-news is-level" role="status">Level up! You reached Level {result.new_level}.</p>
              ) : null}

              <BadgeUnlockBanner
                names={result.new_badges_unlocked}
                details={result.new_badge_details}
                bonusXp={result.badge_xp_awarded}
              />

              {reviewedQuestions.length > 0 && <div className="form-actions">
                  <button type="button" className="button button-outline" onClick={() => openAttemptReview(true)}>
                    Review this attempt
                  </button>
              </div>}
            </PracticeResult>
          ) : isReviewing ? (
            /* Review Mode View */
            <section className="panel quiz-step-card" aria-labelledby="review-heading">
              <div className="quiz-step-header">
                <span className="eyebrow-label">REVIEW YOUR ANSWERS</span>
                <span className="quiz-step-progress-pill">
                  {answeredCount} of {questions.length} answered
                </span>
              </div>
              <h2 id="review-heading" ref={focusHeading} tabIndex={-1} style={{ margin: 0 }}>Review before submitting</h2>
              <p className="panel-subtitle" style={{ margin: 0 }}>
                Check your selected answers below. Click any question to change your choice.
              </p>

              {unansweredCount > 0 && (
                <div className="notice warning" role="alert">
                  <strong>⚠️ {unansweredCount} question{unansweredCount === 1 ? "" : "s"} unanswered:</strong> Every question must be answered before official submission.
                </div>
              )}

              <div className="quiz-review-list">
                {questions.map((q, idx) => {
                  const selectedKey = answers[q.id];
                  const selectedOption = q.options.find((opt) => opt.key === selectedKey);
                  const isAnswered = Boolean(selectedKey);

                  return (
                    <div key={q.id} className={`quiz-review-item ${isAnswered ? "" : "unanswered"}`}>
                      <div>
                        <div className="prompt-preview">
                          <strong>{idx + 1}.</strong> {q.prompt}
                        </div>
                        <div className="answer-preview">
                          {isAnswered ? (
                            <>Selected: <strong>{selectedKey}.</strong> {selectedOption?.text}</>
                          ) : (
                            <span>⚠️ Not answered yet</span>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="button button-quiet small"
                        onClick={() => jumpToQuestion(idx)}
                        aria-label={`Jump to question ${idx + 1}`}
                        data-tooltip={`Jump directly to question ${idx + 1}.`}
                      >
                        {isAnswered ? "Change" : "Answer"}
                      </button>
                    </div>
                  );
                })}
              </div>

              <div className="quiz-nav-actions">
                <button
                  type="button"
                  className="button button-outline"
                  onClick={() => jumpToQuestion(currentQuestionIndex)}
                >
                  ← Back to questions
                </button>
                {nextUnansweredIndex !== -1 && (
                  <button type="button" className="button button-primary" onClick={() => jumpToQuestion(nextUnansweredIndex)}>
                    Answer next unanswered question
                  </button>
                )}
                <button
                  type="button"
                  className={`button ${unansweredCount > 0 ? "button-outline" : "button-primary"}`}
                  disabled={submitting || unansweredCount > 0}
                  onClick={() => void handleSubmitQuiz()}
                >
                  {submitting ? "Submitting quiz…" : quest.is_closed ? "Recover result" : "Submit quiz for grading"}
                </button>
              </div>
            </section>
          ) : currentQuestion ? (
            /* Single Question Step View */
            <section className="panel quiz-step-card" aria-labelledby="question-prompt">
              <div className="quiz-step-header">
                <span className="quiz-step-counter">
                  Question {currentQuestionIndex + 1} of {questions.length}
                </span>
                <span className="quiz-step-progress-pill">
                  {answeredCount} of {questions.length} answered
                </span>
              </div>

              {questions.length >= 6 && (
                <nav className="quiz-question-jump" aria-label="Jump to question">
                  {questions.map((q, idx) => {
                    const isCurrent = idx === currentQuestionIndex;
                    const isAnswered = Boolean(answers[q.id]);
                    return (
                      <button
                        key={q.id}
                        type="button"
                        className={`quiz-jump-pill${isCurrent ? " is-current" : ""}${isAnswered ? " is-answered" : ""}`}
                        aria-current={isCurrent ? "step" : undefined}
                        aria-label={`Question ${idx + 1} (${isAnswered ? "answered" : "unanswered"})`}
                        onClick={() => jumpToQuestion(idx)}
                      >
                        {idx + 1}
                      </button>
                    );
                  })}
                </nav>
              )}

              <h2 key={currentQuestion.id} id="question-prompt" className="quiz-question-prompt" ref={focusHeading} tabIndex={-1}>
                {currentQuestion.prompt}
              </h2>

              <div className="quiz-options-group" role="radiogroup" aria-labelledby="question-prompt">
                {currentQuestion.options.map((option) => {
                  const isChecked = answers[currentQuestion.id] === option.key;
                  return (
                    <label key={option.key} className="quiz-option-radio-label">
                      <input
                        type="radio"
                        name={`question-${currentQuestion.id}`}
                        value={option.key}
                        checked={isChecked}
                        onChange={() => handleSelectOption(currentQuestion.id, option.key)}
                      />
                      <span>
                        <strong>{option.key}.</strong> {option.text}
                      </span>
                    </label>
                  );
                })}
              </div>

              <div className="quiz-nav-actions">
                <button
                  type="button"
                  className="button button-outline"
                  onClick={handlePrevQuestion}
                  disabled={currentQuestionIndex === 0}
                >
                  ← Previous question
                </button>
                <div className="quiz-nav-group">
                  {currentQuestionIndex < questions.length - 1 && (
                    <button type="button" className="button button-quiet small" onClick={reviewAnswers}>
                      Review all ({answeredCount}/{questions.length})
                    </button>
                  )}
                  <button
                    type="button"
                    className="button button-primary"
                    onClick={handleNextQuestion}
                  >
                    {currentQuestionIndex < questions.length - 1 ? "Next question" : "Review answers"}
                  </button>
                </div>
              </div>
            </section>
          ) : null}
        </div>
      )}
    </div>
  );
}
