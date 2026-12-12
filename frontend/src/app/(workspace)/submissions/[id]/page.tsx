"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { apiRequest, getErrorMessage } from "@/lib/api";
import { celebrationFor } from "@/lib/celebration";
import type { CodexRecovery, Evaluation } from "@/lib/types";
import { BadgeUnlockBanner } from "@/components/badge-unlock-banner";
import { MAX_STARS, STAR_MEANING, SolveStars } from "@/components/solve-stars";
import { SubmissionComparisonPanel } from "@/components/submission-comparison";
import { SubmissionFeedback } from "@/components/submission-feedback";
import { SuccessCelebration } from "@/components/success-celebration";
import type { UnlockedBadgeDetail } from "@/lib/workspace";

interface Job {
  id: string;
  activity_id: string;
  status: "queued" | "running" | "completed" | "failed";
  dry_run_only: boolean;
  error: string | null;
  created_at: string;
  result: {
    attempt_number?: number;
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
  const [loadedJob, setJob] = useState<Job | null>(null);
  const job = loadedJob?.id === id ? loadedJob : null;
  const [error, setError] = useState("");
  const [retryError, setRetryError] = useState("");
  const [retrying, setRetrying] = useState(false);
  const [pollVersion, setPollVersion] = useState(0);
  const [waitedSeconds, setWaitedSeconds] = useState(0);
  const resultCardRef = useRef<HTMLElement>(null);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    let delay = 1500;

    async function refresh() {
      try {
        const result = await apiRequest<Job>(`/submission-jobs/${id}`);
        if (!active) return;
        setJob(result);
        setWaitedSeconds(Math.floor((Date.now() - Date.parse(result.created_at)) / 1000));
        setError("");
        if (result.status === "queued" || result.status === "running") {
          timer = setTimeout(refresh, delay);
          delay = Math.min(8000, Math.round(delay * 1.4));
        }
      } catch (cause) {
        if (!active) return;
        setError(getErrorMessage(cause));
        timer = setTimeout(refresh, 6000);
      }
    }

    void refresh();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [id, pollVersion]);

  async function retryGrading() {
    setRetrying(true);
    setRetryError("");
    try {
      const result = await apiRequest<Job>(`/submission-jobs/${id}/retry`, { method: "POST" });
      setJob(result);
      setPollVersion((version) => version + 1);
    } catch (cause) {
      setRetryError(getErrorMessage(cause));
    } finally {
      setRetrying(false);
    }
  }

  const finished = job?.status === "completed" ? job.result : null;
  const sample = Boolean(job?.dry_run_only);
  const passed = Boolean(finished?.evaluation.is_successful);
  const isFailed = job?.status === "failed";
  const isQueued = job?.status === "queued";
  const isRunning = job?.status === "running";
  const isDelayed = (isQueued || isRunning) && waitedSeconds >= 60;
  const heading = finished
    ? `${sample ? "Sample run complete" : passed ? "Challenge passed" : "Challenge not passed"} · ${finished.evaluation.passed_test_cases} of ${finished.evaluation.total_test_cases} ${sample ? "sample cases" : "tests"} passed`
    : isFailed
      ? sample ? "Sample run interrupted" : "Grading interrupted"
      : sample ? "Sample run in progress" : job ? "Grading in progress" : "Checking submission status";
  const xp = finished?.xp_awarded ?? 0;
  const quality = finished?.quality;
  const starTip = quality ? nextStarTip(quality.stars, quality.hints_before) : null;
  const retryLabel = sample ? "Retry sample run" : "Retry grading";

  return (
    <div className="page-shell pilot-dashboard">
      {error && (
        <p className="notice error mb-4" role="alert">
          Connection lost. Checking status again shortly. {error}
        </p>
      )}
      <p className="sr-only" role="status" aria-atomic="true">
        {job ? isRunning ? (sample ? "Running sample cases." : "Running tests.") : heading : ""}
      </p>

      <section ref={resultCardRef} className="pilot-card practice-outcome" aria-label="Submission result">
        <h1>{heading}</h1>
        {job && (
          <>
            {isQueued && (
              <p>{job.error ? "The run was interrupted and will retry automatically."
                : sample ? "Waiting to run the sample cases." : "Your submission is waiting to be graded."}</p>
            )}
            {isDelayed && (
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

            {finished && (
              <div className="space-y-3">
                {sample ? (
                  <p>Practice run. No attempt recorded.</p>
                ) : (
                  <>
                    <p className="practice-result-detail">
                      {Number.isFinite(finished.evaluation.score_percentage) && <>Score <strong>{finished.evaluation.score_percentage}%</strong>. </>}
                      {finished.attempt_number !== undefined && <>Attempt {finished.attempt_number}. </>}
                      {xp > 0 ? <strong className="practice-xp">+{xp} XP earned.</strong>
                        : passed ? "You already earned the completion XP." : null}
                    </p>
                    {passed ? (
                      <>
                        <SuccessCelebration
                          celebrationKey={`job:${job.id}`}
                          {...celebrationFor({ ...finished, is_successful: passed })}
                          originRef={resultCardRef}
                        />
                        {quality && (
                          <div className="solve-result">
                            <div className="solve-result-stars">
                              <SolveStars stars={quality.stars} />
                              <strong>{STAR_MEANING[quality.stars]}</strong>
                              <span className={`solve-chip${quality.self_solved ? " is-self" : ""}`}>
                                {quality.self_solved
                                  ? "Self-solved: no hints used"
                                  : `${quality.hints_before} ${quality.hints_before === 1 ? "hint" : "hints"} used before passing`}
                              </span>
                            </div>
                            {starTip && <p className="solve-result-tip">{starTip}</p>}
                          </div>
                        )}
                        {finished.level_up && finished.new_level ? (
                          <p className="reward-news is-level">Level up! You reached Level {finished.new_level}.</p>
                        ) : null}
                        <BadgeUnlockBanner
                          names={finished.new_badges_unlocked}
                          details={finished.new_badge_details}
                          bonusXp={finished.badge_xp_awarded}
                        />
                        {finished.codex_recoveries?.map(({ category, label }) => (
                          <p key={category} className="reward-news is-codex">
                            Codex: you recovered from a {label} error
                          </p>
                        ))}
                      </>
                    ) : (
                      <SubmissionFeedback evaluation={finished.evaluation} />
                    )}
                  </>
                )}
              </div>
            )}

            <div className="pilot-actions practice-result-actions">
              {isFailed && (
                <button type="button" className="button button-primary" onClick={() => void retryGrading()} disabled={retrying}>
                  {retrying ? "Requesting retry…" : retryLabel}
                </button>
              )}
              {passed && !sample && (
                <Link className="button button-primary" href="/quests">Back to Quest Map</Link>
              )}
              <Link className={isFailed || (passed && !sample) ? "button button-outline" : "button button-primary"}
                href={`/arena/${job.activity_id}`}>
                Return to editor
              </Link>
              {(!passed || sample) && (
                <Link className="button button-outline" href="/quests">Back to Quest Map</Link>
              )}
            </div>
            {finished && !sample && <SubmissionComparisonPanel key={job.id} jobId={job.id} />}
            <p className="ws-row-meta submission-reference">Support reference: <code>{job.id}</code></p>
          </>
        )}
      </section>
    </div>
  );
}
