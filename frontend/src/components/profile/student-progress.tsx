"use client";

import { activitiesPassedSentence, firstTryHeadline, firstTrySentence } from "@/lib/takeaway";
import { MetricCard } from "@/components/insights/metric-card";
import { languageList, workshopLanguages } from "@/components/workshops/workshop-ui";
import Link from "next/link";
import { useState } from "react";
import { InsightLineChart } from "@/components/insights/line-chart";
import { MeterList, PracticeLink } from "@/components/insights/ui";
import { ProgressRecap } from "@/components/progress-recap";
import { questHref } from "@/components/quest-card";
import { StatCard } from "@/components/workspace/ui";
import { metrics } from "@/lib/insight-metrics";
import type { Profile } from "@/lib/types";
import { formatDateTime, type HelpPattern, type StudentAnalytics } from "@/lib/workspace";
import { AchievementsShowcase } from "./achievements-showcase";
import { LearningActivityCalendar } from "./learning-activity-calendar";

const RECENT_LIMIT = 5;

function duration(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  if (seconds && !minutes) return "<1 min";
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours} hr ${minutes % 60} min` : `${minutes} min`;
}

function ProgressOverview({ a, languages }: { a: StudentAnalytics; languages: Profile["workshop_languages"] }) {
  const language = languageList(languages);
  const { quests_completed: done, quests_total: total } = a;
  const completion = done !== undefined && total ? Math.round(done / total * 100) : 0;
  return (
    <div className="profile-progress-overview">
      {done !== undefined && total !== undefined ? <MetricCard metric="student_activities_passed" value={`${completion}%`}
        sentence={language ? activitiesPassedSentence(done, total, language) : "Join a workshop to see its activities."}>
        <progress aria-label={`${done} of ${total} activities passed`} value={completion} max={100} />
        {language ? <Link className="insight-practice" href="/quests">Open Quest Map</Link>
          : <Link className="insight-practice" href="/workshops">Join a workshop to see its activities</Link>}
      </MetricCard> : null}
      <section className="ws-panel" aria-labelledby="xp-progress-title">
        <h2 id="xp-progress-title">Level {a.current_level}</h2>
        <p><strong>{a.xp_points.toLocaleString()} XP</strong> · {a.xp_to_next_level} XP to Level {a.current_level + 1}</p>
        <progress aria-label={`XP toward level ${a.current_level + 1}`} value={a.xp_into_level} max={a.xp_per_level} />
        <Link className="insight-practice" href="/profile?tab=activity#badges">View badges</Link>
      </section>
    </div>
  );
}

function RecentAttempts({ attempts, total }: { attempts: NonNullable<StudentAnalytics["recent_attempts"]>; total: number }) {
  const [expanded, setExpanded] = useState(false);
  const visible = expanded ? attempts : attempts.slice(0, RECENT_LIMIT);
  return (
    <section className="ws-panel" aria-labelledby="recent-attempts-title">
      <div className="ws-panel-head">
        <h2 id="recent-attempts-title">Recent attempts</h2>
        <span className="ws-muted">{total} total</span>
      </div>
      {visible.length ? (
        <ul className="ws-list" id="profile-recent-attempts">
          {visible.map((attempt) => {
            const kind = attempt.activity_type === "quiz" ? "Quiz" : "Challenge";
            const title = attempt.title || kind;
            return (
              <li className="ws-row" key={attempt.attempt_id}>
                <div className="ws-row-main">
                  <strong>{attempt.can_open_quest ? (
                    <Link className="insight-practice" href={questHref({ id: attempt.activity_id, activity_type: attempt.activity_type })}>{title}</Link>
                  ) : title}</strong>
                  <p className="ws-row-meta">{kind} · {formatDateTime(attempt.created_at)}</p>
                </div>
                <span className="ws-muted">{attempt.is_successful ? "Passed" : "Below passing score"} · {Math.round(attempt.score_percentage)}%</span>
              </li>
            );
          })}
        </ul>
      ) : <p className="ws-muted">Your attempts will appear here after you start a quest.</p>}
      {attempts.length > RECENT_LIMIT ? (
        <div className="ws-inline-actions">
          <button type="button" className="button button-outline small" aria-expanded={expanded}
            aria-controls="profile-recent-attempts" onClick={() => setExpanded((open) => !open)}>
            {expanded ? "Show fewer" : `Show ${attempts.length} recent attempts`}
          </button>
        </div>
      ) : null}
    </section>
  );
}

// Informational feedback on process (independence, trying before asking), never a score or a penalty.
function habitsMessage(p: HelpPattern): string {
  if (p.challenges_solved === 0 && p.hinted_challenges === 0) return "Solve a coding challenge to see how you approach problems.";
  if (p.hinted_challenges > 0 && p.tried_before_hint * 2 < p.hinted_challenges) {
    return "Tip: a sample run often reveals the bug on its own. Try one before opening a hint.";
  }
  return "Trying first and asking for help when stuck is a strong learning habit. Hints are always there when you need them.";
}

function SolvingHabits({ pattern }: { pattern: HelpPattern }) {
  return (
    <section className="ws-panel" aria-labelledby="solving-habits-title">
      <div className="ws-panel-head">
        <div>
          <p className="eyebrow-label">PROBLEM SOLVING</p>
          <h2 id="solving-habits-title">How you solve challenges</h2>
        </div>
      </div>
      <div className="ws-stat-grid">
        <StatCard label={metrics.self_solved.label} value={`${pattern.self_solved} of ${pattern.challenges_solved}`}
          hint="Challenges passed without opening a hint" icon="★" tone="good" />
        <StatCard label="3-star solves" value={pattern.three_star}
          hint="No hints, within 2 attempts" icon="✦" tone="info" />
        <StatCard label={metrics.tried_before_asking.label}
          value={pattern.hinted_challenges ? `${pattern.tried_before_hint} of ${pattern.hinted_challenges}` : "—"}
          hint={pattern.hinted_challenges ? "Hinted challenges where you ran code first" : "No hints used yet"} icon="↻" tone="info" />
      </div>
      <p className="profile-activity-note">{habitsMessage(pattern)}</p>
    </section>
  );
}

export function StudentProgress({ a, profile }: { a: StudentAnalytics; profile: Profile }) {
  const typeLabel = (t: string) => (t === "quiz" ? "Quizzes" : t === "challenge" ? "Coding challenges" : t);
  const [topicLanguage, setTopicLanguage] = useState<string | null>(null);
  const [topicSort, setTopicSort] = useState<"lowest" | "highest">("lowest");
  const topicLanguages = [...new Set(a.by_topic.map(t => t.language))].sort();
  const topics = topicLanguage ? a.by_topic.filter(t => t.language === topicLanguage) : a.by_topic;
  const sortedTopics = [...topics].sort((left, right) => {
    const diff = topicSort === "lowest"
      ? left.average_score - right.average_score
      : right.average_score - left.average_score;
    return diff !== 0 ? diff : left.topic.localeCompare(right.topic);
  });
  const firstTries = a.first_tries ?? [];
  const firstTryTitle = firstTryHeadline(firstTries.map(t => ({ score: t.score_percentage, passed: t.passed })));
  return (
    <>
      <ProgressOverview a={a} languages={profile.workshop_languages} />
      <ProgressRecap userId={profile.id} />
      <div className="ws-stat-grid">
        <MetricCard metric="first_try_passes"
          value={a.quests_completed ? `${Math.round(100 * (a.first_try_passes ?? 0) / a.quests_completed)}%` : "—"}
          sentence={firstTrySentence(a.first_try_passes ?? 0, a.quests_completed ?? 0)} />
        <StatCard label={metrics.average_attempt_score.label} value={a.total_attempts ? Math.round(a.average_score) + "%" : "—"} hint={a.total_attempts ? "Best " + Math.round(a.best_score) + "%" : "No attempts yet"} />
        <StatCard label="Practice time" value={duration(a.total_time_seconds)} hint="Time recorded for visible attempts" />
      </div>
      <LearningActivityCalendar
        days={a.activity_calendar}
        fallbackDays={a.activity_days}
        currentStreak={a.current_streak}
        longestStreak={a.longest_streak}
      />

      {a.help_pattern ? <SolvingHabits pattern={a.help_pattern} /> : null}

      <div className="ws-columns">
        <section className="ws-panel" aria-labelledby="trend-title">
          <div className="ws-panel-head">
            <div>
              <p className="eyebrow-label">FIRST TRIES</p>
              <h2 id="trend-title">{firstTryTitle}</h2>
              <p className="ws-muted">First-try score per activity, in the order you did them</p>
            </div>
          </div>
          <InsightLineChart label="First-try score per activity" xLabel="Activity" domain={[0,100]} numericX
            formatX={x => "Activity " + x}
            rows={firstTries.map((t, i) => ({ x: i + 1, score: t.score_percentage, title: t.title, language: t.language, passed: t.passed ? 1 : 0 }))}
            series={[{ key: "score", label: "First-try score (%)", token: "var(--chart-series)" }]}
            pointState={row => row.passed ? "passed" : "open"}
            tooltip={{ title: row => row.title + " · " + workshopLanguages[row.language as keyof typeof workshopLanguages],
              value: (_, row) => Math.round(Number(row.score)) + "% · " + (row.passed ? "passed" : "not passed yet") }}
            summary={firstTryTitle}
            table={<table className="ws-table analysis-table"><caption>First-try score per activity</caption>
              <thead><tr><th scope="col">Activity</th><th scope="col">Language</th><th scope="col">First-try score</th><th scope="col">Result</th></tr></thead>
              <tbody>{firstTries.map(t => <tr key={t.activity_id}><th scope="row">{t.title}</th><td>{workshopLanguages[t.language]}</td>
                <td>{Math.round(t.score_percentage)}%</td><td>{t.passed ? "passed" : "not passed yet"}</td></tr>)}</tbody></table>} />
        </section>

        <div className="ws-stack">
          <section className="ws-panel" aria-labelledby="bytype-title">
            <div className="ws-panel-head">
              <div>
                <p className="eyebrow-label">BY TYPE</p>
                <h2 id="bytype-title">Performance by activity type</h2>
              </div>
            </div>
            <MeterList label="Performance by activity type" rows={a.by_type.map(t => ({
              name: typeLabel(t.activity_type), value: t.pass_rate, total: 100, detail: t.attempts + " tries", figure: Math.round(t.pass_rate) + "%",
            }))} />
          </section>

          <section className="ws-panel" aria-labelledby="bytopic-title">
            <div className="ws-panel-head">
              <div>
                <p className="eyebrow-label">BY TOPIC</p>
                <h2 id="bytopic-title">Average score by topic</h2>
              </div>
              <span className="ws-muted">{sortedTopics.length} {sortedTopics.length === 1 ? "topic" : "topics"}</span>
            </div>
            <div className="profile-topic-controls">
              {topicLanguages.length > 1 ? <div className="quest-filters" role="group" aria-label="Topic language">
                {[null, ...topicLanguages].map(value => <button type="button" key={value ?? "all"} className="filter-button"
                  aria-pressed={topicLanguage === value} onClick={() => setTopicLanguage(value)}>
                  {value ? workshopLanguages[value as keyof typeof workshopLanguages] : "All languages"}</button>)}
              </div> : null}
              <div className="quest-filters" role="group" aria-label="Sort topics">
                <button type="button" className="filter-button" aria-pressed={topicSort === "lowest"} onClick={() => setTopicSort("lowest")}>Lowest first</button>
                <button type="button" className="filter-button" aria-pressed={topicSort === "highest"} onClick={() => setTopicSort("highest")}>Highest first</button>
              </div>
            </div>
            <div className="profile-topic-scroll" tabIndex={0} role="region" aria-label="Average score by topic list">
              <MeterList label="Average score by topic" rows={sortedTopics.map(t => ({
                id: `${t.language}:${t.topic}`, name: `${t.topic} · ${workshopLanguages[t.language]}`, value: t.average_score, total: 100,
                figure: Math.round(t.average_score) + "%",
                detail: <>{t.attempts} tries {t.topic !== "General" && <PracticeLink topic={t.topic} language={t.language} />}</>,
              }))} />
            </div>
          </section>
        </div>
      </div>

      {a.recent_attempts ? <RecentAttempts attempts={a.recent_attempts} total={a.total_attempts} /> : null}

      <AchievementsShowcase catalog={a.badge_catalog} earnedFallback={a.badges} />
    </>
  );
}

/** Actions this person performed themselves — never a productivity score. */
