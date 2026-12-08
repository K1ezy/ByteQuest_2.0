"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Notice,
  SelectField,
  Toolbar,
  useApi,
} from "@/components/workspace/ui";
import { formatDateTime } from "@/lib/workspace";
import { InsightLineChart } from "@/components/insights/line-chart";
import { Section, InlineError, InlineEmpty, RowSkeleton, StatStrip } from "@/components/instructor/course-ui";
import {
  AssignmentCoverageReport,
  CalibrationReport,
  CoverageBucket,
  Evaluation,
  OfflineReport,
  PairedAveragePrecision,
  PartitionScore,
  READINESS_MESSAGES,
  SubgroupMetrics,
  modelName,
} from "./types";

type Partition = "test" | "validation";

const METRIC_COLUMNS = [
  { key: "accuracy", label: "Accuracy" },
  { key: "precision", label: "Precision" },
  { key: "recall", label: "Recall" },
  { key: "f1_score", label: "F1" },
  { key: "roc_auc", label: "ROC-AUC" },
  { key: "average_precision", label: "Average Precision" },
  { key: "brier_score", label: "Brier score" },
] as const;

const METRIC_DEFINITIONS: { term: string; meaning: string }[] = [
  { term: "Accuracy", meaning: "Share of predictions that matched the observed outcome. Higher is better." },
  { term: "Precision", meaning: "Of the activities predicted as a pass, the share that actually passed. Higher is better." },
  { term: "Recall", meaning: "Of the activities that actually passed, the share the model predicted. Higher is better." },
  { term: "F1", meaning: "One number balancing precision and recall. Higher is better." },
  { term: "ROC-AUC", meaning: "Chance the model scores a real pass above a real failure. 0.5 is guessing. Higher is better." },
  { term: "Average Precision", meaning: "Area under the precision-recall curve; stays informative when passes and failures are imbalanced. Higher is better." },
  { term: "Brier score", meaning: "Average squared error of the probability itself. Lower is better." },
];

const LANGUAGE_LABELS: Record<string, string> = {
  python: "Python",
  cpp: "C++",
  java: "Java",
};

const HISTORY_STRATUM_LABELS: Record<string, string> = {
  no_history: "Zero prior graded tasks (cold start)",
  below_minimum: "Below live history minimum",
  eligible_at_submission: "Live-eligible history",
  eligible: "Live-eligible history",
};

function metric(value: number | null | undefined): string {
  return value === null || value === undefined ? "—" : value.toFixed(3);
}

function signedMetric(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  return `${value >= 0 ? "+" : ""}${value.toFixed(3)}`;
}

function percent(value: number | null | undefined): string {
  return value === null || value === undefined ? "—" : `${(value * 100).toFixed(1)}%`;
}

export function CurveChart({
  label,
  xLabel,
  yLabel,
  diagonal, baseline,
  series,
}: {
  label: string;
  xLabel: string;
  yLabel: string;
  diagonal?: boolean;
  baseline?: number;
  series: { key: string; x: number[]; y: number[] }[];
}) {
  const curves = series.filter(item => item.x.length && item.x.length === item.y.length);
  if (!curves.length) return <p>Curve data is unavailable for this partition.</p>;
  const rows = curves.flatMap(curve => {
    const points = curve.x.map((x, i) => ({ x, [curve.key]: curve.y[i] }));
    // Recall may be descending. Reverse the whole curve to preserve vertical steps at tied recall.
    return curve.x[0] > curve.x[curve.x.length - 1] ? points.reverse() : points;
  }).sort((a, b) => a.x - b.x);
  const lines = curves.map(s => ({key:s.key,label:modelName(s.key),token:s.key === "logreg" ? "var(--chart-series)" : "var(--chart-series-2)",dash:s.key === "logreg" ? undefined : "7 4"}));
  return <InsightLineChart rows={rows} series={lines} label={label} summary={yLabel + " by " + xLabel.toLowerCase() + " for the selected partition."}
    xLabel={xLabel} domain={[0,1]} numericX connectGaps references={diagonal ? [{label:"Chance",diagonal:true}] : [{label:"Prevalence",y:baseline}]}
    // Real curve points only: a model without a point at this x is left out, never estimated.
    tooltip={{ title: row => xLabel + " " + Number(row.x).toFixed(2),
      value: (s, row) => row[s.key] == null ? null : Number(row[s.key]).toFixed(2) }}/>;
}

function ConfusionMatrix({ name, score }: { name: string; score: PartitionScore }) {
  const [row0, row1] = score.confusion_matrix || [[0, 0], [0, 0]];
  return (
    <div className="ws-table-wrap">
      <table className="ws-table">
        <caption className="sr-only">
          Confusion matrix for {name} at a decision threshold of {score.decision_threshold}
        </caption>
        <thead>
          <tr>
            <th scope="col">{name}</th>
            <th scope="col">Predicted not pass</th>
            <th scope="col">Predicted pass</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">Actually not passed</th>
            <td data-label="Predicted not pass">{row0?.[0] ?? 0}</td>
            <td data-label="Predicted pass">{row0?.[1] ?? 0}</td>
          </tr>
          <tr>
            <th scope="row">Actually passed</th>
            <td data-label="Predicted not pass">{row1?.[0] ?? 0}</td>
            <td data-label="Predicted pass">{row1?.[1] ?? 0}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

function ComparisonTable({
  caption,
  rows,
  intervals,
}: {
  caption: string;
  rows: { key: string; score: PartitionScore | undefined }[];
  intervals?: Intervals;
}) {
  const present = rows.filter((row) => row.score);
  if (!present.length) return <p className="ws-muted">No results for this partition.</p>;
  return (
    <div className="ws-table-wrap">
      <table className="ws-table">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Model</th>
            {METRIC_COLUMNS.map((column) => (
              <th scope="col" key={column.key}>
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {present.map((row) => (
            <tr key={row.key}>
              <th scope="row">{modelName(row.key)}</th>
              {METRIC_COLUMNS.map((column) => {
                const range = intervals?.[row.key]?.metrics?.[column.key];
                return (
                  <td key={column.key} data-label={column.label}>
                    {metric(row.score?.[column.key])}
                    {range ? <span className="ws-row-meta">95%: {metric(range.low)}–{metric(range.high)}</span> : null}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

type Intervals = NonNullable<OfflineReport["confidence_intervals"]>;

/** Purpose, advisory use and status, so the page reads correctly before any results exist. */
function AboutForecasts({ report }: { report: OfflineReport | null }) {
  return (
    <Section title="What this page shows">
      <p>
        Two models, logistic regression and random forest, estimate whether a learner&rsquo;s <strong>first graded
        submission on their next coding challenge</strong> will pass. Forecasts are <strong>advisory for instructors
        only</strong>: students never see them, and they never change grades, XP, access or what a student is offered next.
      </p>
      {report ? (
        <p>
          <strong>Status:</strong> approved model {report.model_version} is described below, with each test metric&rsquo;s
          95% interval and whether the test data is large enough to rely on.
        </p>
      ) : (
        <p>
          <strong>Status:</strong> no approved model yet. Results appear after the pilot&rsquo;s consented data is trained and
          reviewed. This page will then show each model&rsquo;s test metrics with 95% intervals, the comparison baselines, and
          whether the test data is large enough to rely on.
        </p>
      )}
    </Section>
  );
}

/** ML plan D7: without enough test learners and rows of each outcome, results are indicative only. */
function AdequacyNotice({ adequacy }: { adequacy: OfflineReport["adequacy"] }) {
  if (!adequacy || adequacy.met === undefined) return null;
  const rows = adequacy.test_rows_per_class || {};
  const counts = `${adequacy.test_learners ?? 0} learners, with ${rows.successful ?? 0} passed and ${rows.unsuccessful ?? 0} not passed rows`;
  const minimum = `at least ${adequacy.min_test_learners ?? 6} learners and ${adequacy.min_rows_per_class ?? 15} rows of each outcome`;
  const goal = adequacy.recruitment_goal_test_learners;
  const goalNote = goal && !adequacy.recruitment_goal_met
    ? ` Recruitment goal for fuller classroom precision: ${goal} held-out learners.`
    : "";
  return adequacy.met
    ? <p className="ws-muted">Adequacy check met: the test partition has {counts} ({minimum} are required).{goalNote}</p>
    : <Notice tone="warning"><strong>Indicative only.</strong> The test partition has {counts}; {minimum} are needed for a reliable estimate.{goalNote}</Notice>;
}

function PairedComparisonNotice({ paired }: { paired: PairedAveragePrecision | undefined }) {
  if (!paired) return null;
  const ci = paired.interval
    ? `${signedMetric(paired.interval.low)} to ${signedMetric(paired.interval.high)}`
    : "unavailable";
  return (
    <p className="ws-muted">
      <strong>Paired test difference (Random forest minus Logistic regression Average Precision):</strong>{" "}
      {signedMetric(paired.difference)} ({Math.round((paired.level ?? 0.95) * 100)}% learner-bootstrap interval: {ci},
      from {paired.resamples_with_both_outcomes} resamples with both outcomes
      {paired.skipped_single_class ? `; ${paired.skipped_single_class} single-class resamples skipped` : ""}).
      {paired.indicative_only ? " Treat as preliminary." : ""}
    </p>
  );
}

function SubgroupTable({
  heading,
  description,
  caption,
  groups,
  labels,
}: {
  heading: string;
  description: string;
  caption: string;
  groups: Record<string, SubgroupMetrics> | undefined;
  labels: Record<string, string>;
}) {
  const entries = Object.entries(groups || {});
  if (!entries.length) return null;
  return (
    <>
      <h3>{heading}</h3>
      <p className="ws-muted">{description}</p>
      <div className="ws-table-wrap">
        <table className="ws-table">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr>
              <th scope="col">Group</th>
              <th scope="col">Learners</th>
              <th scope="col">Valid outcomes</th>
              <th scope="col">Pass rate</th>
              <th scope="col">LogReg Acc / AP</th>
              <th scope="col">RF Acc / AP</th>
            </tr>
          </thead>
          <tbody>
            {entries.map(([key, item]) => {
              const rows = item.adequacy?.test_rows_per_class;
              const total = (rows?.successful ?? 0) + (rows?.unsuccessful ?? 0);
              const lr = item.models?.logreg;
              const rf = item.models?.random_forest;
              return (
                <tr key={key}>
                  <th scope="row">{labels[key] || key}</th>
                  <td data-label="Learners">{item.adequacy?.test_learners ?? 0}</td>
                  <td data-label="Valid outcomes">
                    {total} ({rows?.successful ?? 0} pass / {rows?.unsuccessful ?? 0} not pass)
                  </td>
                  <td data-label="Pass rate">{percent(item.first_submission_pass_rate)}</td>
                  <td data-label="LogReg Acc / AP">
                    {lr ? `${metric(lr.accuracy)} / ${metric(lr.average_precision)}` : "—"}
                  </td>
                  <td data-label="RF Acc / AP">
                    {rf ? `${metric(rf.accuracy)} / ${metric(rf.average_precision)}` : "—"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

function CalibrationSection({ calibration }: { calibration: CalibrationReport | undefined }) {
  if (!calibration) return null;
  const entries = Object.entries(calibration.models || {}).filter(([, entry]) => entry?.original);
  if (!entries.length) return null;
  const hasSigmoid = entries.some(([, entry]) => entry.sigmoid != null);
  return (
    <>
      <h3>Probability calibration and reliability</h3>
      <p className="ws-muted">
        Offline reliability on untouched {calibration.evaluation_partition} learners across five equal-width probability bins.
        {hasSigmoid
          ? ` Sigmoid calibration was fitted on ${calibration.calibration_partition} scores only.`
          : ` Sigmoid adjustment was omitted because ${calibration.calibration_partition} had fewer than ${calibration.min_validation_outcomes_per_class} records of at least one outcome.`}
      </p>
      <div className="ws-table-wrap">
        <table className="ws-table">
          <caption className="sr-only">Probability calibration Brier score and reliability bins</caption>
          <thead>
            <tr>
              <th scope="col">Model</th>
              <th scope="col">Probability set</th>
              <th scope="col">Brier score</th>
              <th scope="col">Populated bins (mean predicted vs. observed pass rate)</th>
            </tr>
          </thead>
          <tbody>
            {entries.flatMap(([name, entry]) =>
              (["original", "sigmoid"] as const)
                .filter((kind) => entry[kind] != null)
                .map((kind) => {
                  const summary = entry[kind]!;
                  const populated = summary.bins.filter((bin) => bin.count > 0);
                  return (
                    <tr key={`${name}-${kind}`}>
                      <th scope="row">{modelName(name)}</th>
                      <td data-label="Probability set">{kind === "original" ? "Original" : "Sigmoid-calibrated"}</td>
                      <td data-label="Brier score">{metric(summary.brier_score)}</td>
                      <td data-label="Populated bins">
                        {populated.length
                          ? populated
                              .map(
                                (bin) =>
                                  `${bin.range[0].toFixed(1)}–${bin.range[1].toFixed(1)}: ${metric(bin.mean_predicted)} vs ${metric(bin.observed_pass_rate)} (n=${bin.count}${bin.sparse ? ", sparse" : ""})`,
                              )
                              .join(" · ")
                          : "—"}
                      </td>
                    </tr>
                  );
                }),
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}

function CoverageRows({ rows }: { rows: { label: string; bucket: CoverageBucket }[] }) {
  return (
    <>
      {rows.map(({ label, bucket }) => {
        const ungradedDetail = bucket.ungraded_breakdown
          ? ` (${bucket.ungraded_breakdown.failed} failed, ${bucket.ungraded_breakdown.pending} pending)`
          : "";
        const noSubDetail = bucket.no_submission_breakdown
          ? ` (${bucket.no_submission_breakdown.abandoned} abandoned, ${bucket.no_submission_breakdown.start_status_unknown} start unknown)`
          : "";
        return (
          <tr key={label}>
            <th scope="row">{label}</th>
            <td data-label="Assigned">{bucket.assigned}</td>
            <td data-label="Graded">{bucket.graded} ({percent(bucket.proportions?.graded)})</td>
            <td data-label="No submission">{bucket.no_submission} ({percent(bucket.proportions?.no_submission)}){noSubDetail}</td>
            <td data-label="Ungraded">{bucket.ungraded} ({percent(bucket.proportions?.ungraded)}){ungradedDetail}</td>
            <td data-label="Pass rate">{percent(bucket.first_submission_pass_rate)}</td>
          </tr>
        );
      })}
    </>
  );
}

function CoverageSection({ coverage }: { coverage: AssignmentCoverageReport | undefined }) {
  if (!coverage?.overall) return null;
  const comp = coverage.overall.prior_history_comparison;
  const rows: { label: string; bucket: CoverageBucket }[] = [
    { label: "All frozen assignments", bucket: coverage.overall },
    ...Object.entries(coverage.by_prior_history_group || {}).map(([key, bucket]) => ({
      label: `Prior history: ${HISTORY_STRATUM_LABELS[key] || key}`,
      bucket,
    })),
    ...Object.entries(coverage.by_difficulty || {}).map(([level, bucket]) => ({
      label: `Difficulty level ${level}`,
      bucket,
    })),
    ...Object.entries(coverage.by_topic || {}).map(([topic, bucket]) => ({
      label: `Topic: ${topic}`,
      bucket,
    })),
  ];
  return (
    <>
      <h3>Assignment coverage and selection bias</h3>
      <p className="ws-muted">
        Reconciled against frozen consenting rosters. Binary metrics cover graded first submissions only; missing outcomes
        limit conclusions about all assigned learners.
        {comp?.with_valid_grade && comp?.without_valid_grade
          ? ` Median prior graded attempts at assignment: ${comp.with_valid_grade.median_prior_graded_attempts ?? "—"} with a valid grade (n=${comp.with_valid_grade.count}) vs. ${comp.without_valid_grade.median_prior_graded_attempts ?? "—"} without a valid grade (n=${comp.without_valid_grade.count}).`
          : ""}
      </p>
      <div className="ws-table-wrap">
        <table className="ws-table">
          <caption className="sr-only">Assignment coverage counts, proportions and observed pass rates</caption>
          <thead>
            <tr>
              <th scope="col">Cohort</th>
              <th scope="col">Assigned</th>
              <th scope="col">Valid grade</th>
              <th scope="col">No submission</th>
              <th scope="col">Ungraded</th>
              <th scope="col">First-try pass rate</th>
            </tr>
          </thead>
          <tbody>
            <CoverageRows rows={rows} />
          </tbody>
        </table>
      </div>
    </>
  );
}

function Methodology({ report }: { report: OfflineReport | null }) {
  const protocol = report?.protocol || {};
  const entries: { label: string; value: string }[] = [
    { label: "Split", value: String(protocol.split || "Student-disjoint 60/20/20 train, validation and test partitions, split by learner.") },
    { label: "Preprocessing", value: String(protocol.preprocessing || "Median imputation with missingness indicators and scaling fitted on the training partition only.") },
    { label: "Hyperparameter tuning", value: String(protocol.hyperparameter_tuning || "Grouped search inside the training partition only.") },
    { label: "Selection", value: `The winner was chosen on validation ${String(protocol.primary_selection_metric || "average_precision").replace("_", " ")}. ${String(protocol.selection_tie_rule || "")}` },
    { label: "Test evaluation", value: String(protocol.test_partition_scored || "Scored once, after both pipelines were frozen and the winner was fixed.") },
    { label: "Saved artifacts", value: String(protocol.artifacts_fitted_on || "Training partition only, so reported test metrics describe the saved pipelines.") },
    { label: "Decision threshold", value: `${protocol.decision_threshold ?? 0.5} — the same boundary the live predictor classifies at.` },
  ];
  return (
    <>
      <h3>Methodology</h3>
      <dl className="ws-summary-list">
        {entries.map((entry) => (
          <div key={entry.label}>
            <dt>{entry.label}</dt>
            <dd>{entry.value}</dd>
          </div>
        ))}
      </dl>
      <h3>Limitations</h3>
      <ul className="ws-compact-list">
        <li>
          <strong>This describes the training dataset, not this course</strong>
          <span>
            The offline comparison may span several courses. It is not a measurement of the selected
            course&rsquo;s observed performance.
          </span>
        </li>
        <li>
          <strong>Advisory only</strong>
          <span>Forecasts never change grades, rewards, access, assignments or student sequencing.</span>
        </li>
        <li>
          <strong>Partition sizes are small at classroom scale</strong>
          <span>Metrics from few learners carry wide uncertainty and should be read as indicative.</span>
        </li>
      </ul>
    </>
  );
}

function OfflineComparison({ report }: { report: OfflineReport | null }) {
  const [partition, setPartition] = useState<Partition>("test");
  if (!report) {
    return (
      <>
        <InlineEmpty><strong>No approved model report available</strong>{" "}
          No validated, approved model is active, so there is no offline comparison to show. The
          protocol that will be used is described below.
        </InlineEmpty>
        <Methodology report={null} />
      </>
    );
  }

  const modelKeys = Object.keys(report.models || {});
  const rows = modelKeys.map((key) => ({ key, score: report.models[key]?.[partition] }));
  const baselineRows = Object.keys(report.baselines || {}).map((key) => ({
    key,
    score: report.baselines[key]?.[partition],
  }));
  const rocSeries = rows
    .filter((row) => row.score?.roc_curve)
    .map((row) => ({
      key: row.key,
      x: row.score!.roc_curve!.false_positive_rate || [],
      y: row.score!.roc_curve!.true_positive_rate || [],
    }));
  const prSeries = rows
    .filter((row) => row.score?.pr_curve)
    .map((row) => ({
      key: row.key,
      x: row.score!.pr_curve!.recall || [],
      y: row.score!.pr_curve!.precision || [],
    }));
  const validation = report.selection?.validation_average_precision || {};
  // Intervals, paired comparison, calibration, language/history strata and coverage describe the held-out test partition only.
  const testIntervals = partition === "test" ? report.confidence_intervals : undefined;
  const resampling = testIntervals ? Object.values(testIntervals)[0] : undefined;
  const live = partition === "test" ? report.supplementary?.live_eligible : undefined;
  const historyStrata = partition === "test" ? report.supplementary?.pre_submission_history : undefined;
  const paired = partition === "test" ? report.paired_average_precision : undefined;
  const byLanguage = partition === "test" ? report.by_language : undefined;
  const calibration = partition === "test" ? report.calibration : undefined;
  const coverage = partition === "test" ? report.assignment_coverage : undefined;

  return (
    <>
      <dl className="ws-summary-list">
        <div>
          <dt>Model version</dt>
          <dd>{report.model_version}</dd>
        </div>
        <div>
          <dt>Report date</dt>
          <dd>{formatDateTime(report.generated_at)}</dd>
        </div>
        <div>
          <dt>Dataset provenance</dt>
          <dd>
            {report.dataset_source}
            {report.research_approved ? " · research approved" : " · not research approved"}
          </dd>
        </div>
        <div>
          <dt>Dataset size</dt>
          <dd>
            {report.n_samples} rows from {report.n_students} learners
          </dd>
        </div>
        <div>
          <dt>Outcome balance</dt>
          <dd>
            {report.outcome_counts?.successful ?? 0} passed ·{" "}
            {report.outcome_counts?.unsuccessful ?? 0} did not pass
          </dd>
        </div>
        <div>
          <dt>Partitions</dt>
          <dd>
            {["train", "validation", "test"]
              .filter((name) => report.partitions?.[name])
              .map(
                (name) =>
                  `${name}: ${report.partitions[name].n_samples} rows / ${report.partitions[name].n_students} learners`,
              )
              .join(" · ") || "—"}
          </dd>
        </div>
        <div>
          <dt>Selected winner</dt>
          <dd>
            {modelName(report.selection?.winner || "")}
            {report.selection?.tie_rule_applied ? " (resolved by the predeclared tie rule)" : ""} —
            selected on validation Average Precision (
            {Object.keys(validation)
              .map((key) => `${modelName(key)} ${metric(validation[key])}`)
              .join(", ")}
            ).
          </dd>
        </div>
      </dl>

      <Toolbar label="Evaluation partition">
        <SelectField
          label="Partition"
          value={partition}
          onChange={(value) => setPartition(value === "validation" ? "validation" : "test")}
          options={[
            { value: "test", label: "Test (held out)" },
            { value: "validation", label: "Validation (used for selection)" },
          ]}
        />
      </Toolbar>
      <p className="ws-muted">
        Charts and tables show the {partition} partition. The winner was selected using validation
        data, so validation figures are not an independent estimate of future performance.
      </p>

      <AdequacyNotice adequacy={report.adequacy} />

      <h3>Model comparison</h3>
      <ComparisonTable caption={`Model metrics on the ${partition} partition`} rows={rows} intervals={testIntervals} />
      <PairedComparisonNotice paired={paired} />

      <h3>Baselines</h3>
      <ComparisonTable caption={`Baseline metrics on the ${partition} partition`} rows={baselineRows} intervals={testIntervals} />
      {resampling ? (
        <p className="ws-muted">
          95% intervals come from {resampling.n_resamples} learner-level bootstrap resamples of the test partition
          {resampling.skipped_single_class ? `; ${resampling.skipped_single_class} were skipped because they held only one outcome` : ""}.
        </p>
      ) : null}

      <CalibrationSection calibration={calibration} />

      <SubgroupTable
        heading="Results by programming language"
        description="Held-out test results reported separately for Python, C++, and Java. Ranking metrics are omitted when a language group lacks both outcomes."
        caption="Held-out test metrics by programming language"
        groups={byLanguage}
        labels={LANGUAGE_LABELS}
      />

      <SubgroupTable
        heading="Cold-start and prior-history subgroups"
        description="Held-out test rows grouped by how many prior graded tasks the learner completed before the target submission. Sparse subgroup estimates are exploratory."
        caption="Held-out test metrics by pre-submission prior history"
        groups={historyStrata}
        labels={HISTORY_STRATUM_LABELS}
      />

      {live ? (
        <>
          <h3>Learners eligible for a live forecast</h3>
          <p className="ws-muted">
            <strong>Supplementary: never used to choose the model.</strong> The same frozen models, scored on test rows where
            the learner had at least {live.min_prior_tasks ?? 3} earlier tasks in the course, the rule a live forecast needs.
          </p>
          <ComparisonTable caption="Test metrics for learners eligible for a live forecast"
            rows={[...Object.entries(live.models), ...Object.entries(live.baselines)].map(([key, score]) => ({ key, score }))} />
        </>
      ) : null}

      <CoverageSection coverage={coverage} />

      <h3>Confusion matrices</h3>
      <div className="ml-chart-grid">
        {rows
          .filter((row) => row.score)
          .map((row) => (
            <ConfusionMatrix key={row.key} name={modelName(row.key)} score={row.score!} />
          ))}
      </div>

      <h3>ROC and precision-recall curves</h3>
      <div className="ml-chart-grid">
        <div>
          <CurveChart
            label={`ROC curve on the ${partition} partition`}
            xLabel="False positive rate"
            yLabel="True positive rate"
            diagonal
            series={rocSeries}
          />
        </div>
        <div>
          <CurveChart
            label={`Precision-recall curve on the ${partition} partition`}
            xLabel="Recall"
            yLabel="Precision"
            series={prSeries} baseline={report.partitions[partition]?.positive_rate}
          />
        </div>
      </div>

      <h3>What each metric means</h3>
      <dl className="ws-summary-list">
        {METRIC_DEFINITIONS.map((definition) => (
          <div key={definition.term}>
            <dt>{definition.term}</dt>
            <dd>{definition.meaning}</dd>
          </div>
        ))}
      </dl>

      <Methodology report={report} />
    </>
  );
}

export default function ModelEvaluation({
  courseId,
  refreshToken,
  onLoaded,
}: {
  courseId: string | null;
  refreshToken: number;
  onLoaded: (at: Date) => void;
}) {
  const [version, setVersion] = useState("");
  const path = useMemo(
    () =>
      courseId
        ? `/faculty/ml/evaluation?course_id=${encodeURIComponent(courseId)}${version ? `&model_version=${encodeURIComponent(version)}` : ""}`
        : null,
    [courseId, version],
  );
  const { data, error, loading, reload } = useApi<Evaluation>(path);
  const firstRefresh = useRef(refreshToken);

  useEffect(() => {
    if (refreshToken !== firstRefresh.current) reload();
  }, [refreshToken, reload]);

  useEffect(() => {
    if (data) onLoaded(new Date());
  }, [data, onLoaded]);

  const observed = data?.observed;
  const logreg = observed?.models.logreg;
  const forest = observed?.models.random_forest;

  return (
    <>
      {error ? <InlineError onRetry={reload}/> : null}
      {loading && !data ? <RowSkeleton/> : null}
      {data ? <AboutForecasts report={data.offline.report} /> : null}
      {data && observed ? (
        <>
          {data.readiness && <p className="ws-muted">{data.readiness.forecasts_available ? "Forecast scoring is available." : READINESS_MESSAGES[data.readiness.status] || READINESS_MESSAGES.unavailable}</p>}
          <Section title="Observed outcomes in this course">
            <p className="ws-muted">
              Saved predictions for this course that later had an observed outcome. The counting unit
              is {observed.unit}, not unique learners or independent experiments. Versions are never
              pooled.
            </p>
            {observed.versions.length === 0 ? (
              <InlineEmpty><strong>No saved predictions in this course</strong>{" "}
                Predictions appear here once an approved model is active and consented learners
                complete eligible activities.
              </InlineEmpty>
            ) : (
              <>
                <Toolbar label="Evaluation filters">
                  <SelectField
                    label="Model version"
                    value={observed.selected_version || ""}
                    onChange={setVersion}
                    options={observed.versions.map((item) => ({
                      value: item,
                      label: item === observed.active_version ? `${item} (active)` : item,
                    }))}
                  />
                </Toolbar>
                <StatStrip label="Model evaluation statistics" items={[
                  {label:"Saved predictions", value:observed.total_predictions, note:observed.selected_version},
                  {label:"Awaiting outcomes", value:observed.awaiting_outcome},
                  {label:"Labeled predictions",value:observed.labeled_predictions},
                  {label:"Logistic regression accuracy",value:logreg?.accuracy_percent == null ? "—" : logreg.accuracy_percent + "%",
                   note:"Random forest: " + (forest?.accuracy_percent == null ? "—" : forest.accuracy_percent + "%")}
                ]}/>
                {observed.labeled_predictions === 0 ? (
                  <Notice tone="info">
                    No prediction in this course has an observed outcome yet, so no accuracy can be
                    reported.
                  </Notice>
                ) : null}
              </>
            )}
          </Section>
          <Section title="Approved training report">
            <OfflineComparison report={data.offline.report} />
          </Section>
        </>
      ) : null}
    </>
  );
}
