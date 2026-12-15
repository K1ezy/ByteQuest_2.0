"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, apiRequest, getErrorMessage } from "@/lib/api";
import { celebrationFor } from "@/lib/celebration";
import type { CodexRecovery, Evaluation } from "@/lib/types";
import { BadgeUnlockBanner } from "@/components/badge-unlock-banner";
import { MAX_STARS, STAR_MEANING, SolveStars } from "@/components/solve-stars";
import { SubmissionComparisonPanel } from "@/components/submission-comparison";
import { SubmissionFeedback } from "@/components/submission-feedback";
import { SuccessCelebration } from "@/components/success-celebration";
import { PracticeResult, PracticeSignInLink, useNextPracticeAction } from "@/components/practice-result";
import { questMapExit, useStudentPractice } from "@/components/student-practice-navigation";
import type { UnlockedBadgeDetail } from "@/lib/workspace";

interface Job {
  id: string;
  activity_id: string;
  status: "queued" | "running" | "completed" | "failed";
  dry_run_only: boolean;
  error: string | null;
  created_at: string;
  worker_available?: boolean;
  result: {
    first_practice_pass?: boolean;
    attempt_number?: number;
    pass_mark_percent?: number;
    xp_awarded?: number;
    new_level?: number;
    level_up?: boolean;
    new_badges_unlocked?: string[];
    badge_xp_awarded?: number;
    new_badge_details?: UnlockedBadgeDetail[];
    quality?: { stars: number; max_stars: number; hints_before: number; self_solved: boolean };
    codex_recoveries?: CodexRecovery[];
    evaluation: Evaluation;
  } | null;
}

// The next tier is only reachable on a future challenge: hints and attempts already used stay on record.
function nextStarTip(stars: number, hintsBefore: number): string | null {
  if (stars >= MAX_STARS) return null;
  return hintsBefore > 0
    ? "On your next challenge, try a sample run before opening a hint to aim for more stars."
    : "On your next challenge, aim to pass within 2 attempts for 3 stars.";
}

export default function SubmissionStatusPage() {
  const { id } = useParams<{ id: string }>();
  const practice = useStudentPractice();
  const exit = practice?.exit ?? questMapExit;
  const clearJob = practice?.clearJob;
  const updateJob = practice?.updateJob;
  const [loadedJob, setJob] = useState<Job | null>(null);
  const job = loadedJob?.id === id ? loadedJob : null;
  const [errorStatus, setErrorStatus] = useState<number>();
  const [error, setError] = useState("");
  const [retryError, setRetryError] = useState("");
  const [retrying, setRetrying] = useState(false);
  const [pollVersion, setPollVersion] = useState(0);
  const [waitedSeconds, setWaitedSeconds] = useState(0);
  const resultCardRef = useRef<HTMLElement>(null);
  const focusResultHeading = useCallback((heading: HTMLHeadingElement | null) => {
    const active = document.activeElement;
    if (active === document.body || active?.id === "main-content" || active?.id === "submission-status-heading") {
      heading?.focus({ preventScroll: true });
    }
  }, []);
  useEffect(() => {
    const request = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let delay = 1500;

    async function refresh() {
      try {
        const result = await apiRequest<Job>(`/submission-jobs/${id}`, {
          signal: AbortSignal.any([request.signal, AbortSignal.timeout(15_000)]),
        });
        if (request.signal.aborted) return;
        setJob(result);
        setWaitedSeconds(Math.floor((Date.now() - Date.parse(result.created_at)) / 1000));
        setError("");
        setErrorStatus(undefined);
        if (result.status === "queued" || result.status === "running") {
          if (!result.dry_run_only) updateJob?.({ id: result.id, status: result.status });
          timer = setTimeout(refresh, result.worker_available === false ? 15_000 : delay);
          delay = Math.min(8000, Math.round(delay * 1.4));
        } else clearJob?.(id);
      } catch (cause) {
        if (request.signal.aborted) return;
        const code = cause instanceof ApiError ? cause.status : undefined;
        setErrorStatus(code);
        setError(getErrorMessage(cause));
        if (code === 401 || code === 403 || code === 404) {
          setJob(null);
          if (code !== 401) clearJob?.(id);
          return;
        }
        timer = setTimeout(refresh, Math.max(6000, (cause instanceof ApiError ? cause.retryAfterSeconds ?? 0 : 0) * 1000));
      }
    }

    void refresh();
    return () => {
      request.abort();
      clearTimeout(timer);
    };
  }, [id, pollVersion, clearJob, updateJob]);

  async function retryGrading() {
    setRetrying(true);
    setRetryError("");
    try {
      const result = await apiRequest<Job>(`/submission-jobs/${id}/retry`, { method: "POST" });
      setJob(result);
      if (!result.dry_run_only) practice?.trackJob({ id: result.id, status: result.status });
      setPollVersion((version) => version + 1);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        setErrorStatus(401);
        setError(getErrorMessage(cause));
        setJob(null);
      } else setRetryError(getErrorMessage(cause));
    } finally {
      setRetrying(false);
    }
  }

  const finished = job?.status === "completed" ? job.result : null;
  const sample = Boolean(job?.dry_run_only);
  const passed = Boolean(finished?.evaluation.is_successful);
  const nextAction = useNextPracticeAction(passed && !sample ? job?.activity_id : undefined, id);
  const isFailed = job?.status === "failed";
  const isQueued = job?.status === "queued";
  const isRunning = job?.status === "running";
  const isPending = isQueued || isRunning;
  const gradingPaused = isPending && job?.worker_available === false;
  const isDelayed = isPending && waitedSeconds >= 60;
  const heading = finished
    ? `${sample ? "Sample run complete" : passed ? "Challenge passed" : "Challenge not passed"} · ${finished.evaluation.passed_test_cases} of ${finished.evaluation.total_test_cases} ${sample ? "sample cases" : "tests"} passed`
    : isFailed
      ? sample ? "Sample run interrupted" : "Grading interrupted"
      : gradingPaused ? "Grading paused" : sample ? "Sample run in progress" : job ? "Grading in progress" : "Checking submission status";
  const xp = finished?.xp_awarded ?? 0;
  const quality = finished?.quality;
  const starTip = quality ? nextStarTip(quality.stars, quality.hints_before) : null;
  const retryLabel = sample ? "Retry sample run" : "Retry grading";
  const backAction = { label: `Back to ${exit.label}`, href: exit.href, restore: true };
  const unavailable = errorStatus === 403 || errorStatus === 404;
  const signIn = errorStatus === 401;

  return (
    <div className="page-shell pilot-dashboard">
      {error && !signIn && !unavailable && (
        <p className="notice error mb-4" role="alert">
          Connection lost. Checking status again shortly. {error}
        </p>
      )}
      <p className="sr-only" role="status" aria-atomic="true">
        {job ? isRunning ? (sample ? "Running sample cases." : "Running tests.") : heading : ""}
      </p>

      {signIn || unavailable ? <section className="pilot-card">
        <h1 tabIndex={-1} ref={focusResultHeading}>{signIn ? "Sign in to view your submission" : "Submission unavailable"}</h1>
        <p>{signIn ? "Sign in again to return to this submission." : "This submission could not be opened for your account."}</p>
        {signIn ? <PracticeSignInLink path={`/submissions/${id}`} /> :
          <Link className="button button-primary" href={exit.href} scroll={false}>{backAction.label}</Link>}
      </section> : job && finished && !sample ? <PracticeResult cardRef={resultCardRef} className="pilot-card" label="Submission result"
        id="coding-result-heading" level="h1" heading={heading} headingRef={focusResultHeading}
        score={finished.evaluation.score_percentage} passMark={finished.pass_mark_percent} xp={xp} passed={passed}
        firstPracticePass={finished.first_practice_pass}
        attempt={finished.attempt_number} primary={passed ? backAction : { label: "Return to editor", href: `/arena/${job.activity_id}` }}
        secondary={passed ? [...(nextAction ? [nextAction] : []), { label: "Return to editor", href: `/arena/${job.activity_id}` }] : [backAction]}
        celebration={<SuccessCelebration celebrationKey={`job:${job.id}`}
          level={celebrationFor({ ...finished, is_successful: passed })} originRef={resultCardRef} />}>
        <div className="space-y-3 practice-result-feedback">
          {passed ? <>
            {quality && <div className="solve-result">
              <div className="solve-result-stars">
                <SolveStars stars={quality.stars} />
                <strong>{STAR_MEANING[quality.stars]}</strong>
                <span className={`solve-chip${quality.self_solved ? " is-self" : ""}`}>
                  {quality.self_solved ? "Self-solved: no hints used"
                    : `${quality.hints_before} ${quality.hints_before === 1 ? "hint" : "hints"} used before passing`}
                </span>
              </div>
              {starTip && <p className="solve-result-tip">{starTip}</p>}
            </div>}
            {finished.level_up && finished.new_level ?
              <p className="reward-news is-level">Level up! You reached Level {finished.new_level}.</p> : null}
            <BadgeUnlockBanner names={finished.new_badges_unlocked} details={finished.new_badge_details} bonusXp={finished.badge_xp_awarded} />
            {finished.codex_recoveries?.map(({ category, label }) => (
              <p key={category} className="reward-news is-codex">Codex: you recovered from a {label} error</p>
            ))}
          </> : <SubmissionFeedback evaluation={finished.evaluation} />}
          <SubmissionComparisonPanel key={job.id} jobId={job.id} />
          <p className="ws-row-meta submission-reference">Support reference: <code>{job.id}</code></p>
        </div>
      </PracticeResult> : <section className="pilot-card practice-outcome" aria-label="Submission result">
        <h1 id="submission-status-heading" tabIndex={-1}>{heading}</h1>
        {job && (
          <>
            {isQueued && (
              <p>{job.error ? "The run was interrupted and will retry automatically."
                : sample ? "Waiting to run the sample cases." : "Your submission is waiting to be graded."}</p>
            )}
            {gradingPaused && (
              <p className="notice warning" role="status">
                <strong>The code runner is temporarily offline.</strong> Your submission is saved. Grading will resume automatically.
              </p>
            )}
            {isDelayed && !gradingPaused && (
              <p className="notice warning" role="status">
                <strong>This is taking longer than usual.</strong> Your code is saved. If this continues, tell your instructor.
              </p>
            )}
            {isRunning && !isDelayed && (
              <p>{sample ? "Running the example cases." : "Running sample and hidden tests. You can leave this page and check the result later."}</p>
            )}
            {isFailed && (
              <>
                {job.error && <p className="notice error">{job.error}</p>}
                <p>{sample ? "Retry with the same code to check the example cases." : "Your submitted code is saved. Retry grading uses that same code."}</p>
                {retryError && <p role="alert" className="notice error">{retryError}</p>}
              </>
            )}

            {finished && <p>Practice run. No attempt recorded.</p>}

            <div className="pilot-actions practice-result-actions">
              {isFailed && (
                <button type="button" className="button button-primary" onClick={() => void retryGrading()} disabled={retrying}>
                  {retrying ? "Requesting retry…" : retryLabel}
                </button>
              )}
              <Link className={isFailed ? "button button-outline" : "button button-primary"}
                href={`/arena/${job.activity_id}`}>
                Return to editor
              </Link>
              <Link className="button button-outline" href={exit.href} scroll={false}>{backAction.label}</Link>
            </div>
            <p className="ws-row-meta submission-reference">Support reference: <code>{job.id}</code></p>
          </>
        )}
      </section>}
    </div>
  );
}
