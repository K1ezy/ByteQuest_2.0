"use client";

import { useMemo, useState } from "react";
import type { ActivityDay } from "@/lib/workspace";

type ActivityRange = "week" | "month" | "year";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
const LEGEND_LABELS = ["No attempts", "1 attempt", "2 attempts", "3 attempts", "4 or more attempts"] as const;

const LONG_DATE_FMT = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });
const SHORT_DATE_FMT = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" });
const WEEKDAY_SHORT_FMT = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short" });
const WEEKDAY_LONG_FMT = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "long" });
const MONTH_SHORT_FMT = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short" });

function parseIsoDate(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1));
}

function formatIsoDate(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function addUtcDays(iso: string, delta: number): string {
  const dt = parseIsoDate(iso);
  dt.setUTCDate(dt.getUTCDate() + delta);
  return formatIsoDate(dt);
}

function utcWeekdayMon0(iso: string): number {
  return (parseIsoDate(iso).getUTCDay() + 6) % 7;
}

function mondayOnOrBefore(iso: string): string {
  return addUtcDays(iso, -utcWeekdayMon0(iso));
}

function sundayOnOrAfter(iso: string): string {
  return addUtcDays(iso, 6 - utcWeekdayMon0(iso));
}

function activityLevel(attempts: number): 0 | 1 | 2 | 3 | 4 {
  return Math.min(4, Math.max(0, attempts)) as 0 | 1 | 2 | 3 | 4;
}

function attemptText(attempts: number): string {
  return `${attempts} attempt${attempts === 1 ? "" : "s"}`;
}

function buildRangeIsoDates(startIso: string, endIso: string): string[] {
  const out: string[] = [];
  let cursor = startIso;
  while (cursor <= endIso) {
    out.push(cursor);
    cursor = addUtcDays(cursor, 1);
  }
  return out;
}

export function LearningActivityCalendar({
  days,
  fallbackDays,
  currentStreak,
  longestStreak,
}: {
  days?: ActivityDay[];
  fallbackDays: ActivityDay[];
  currentStreak: number;
  longestStreak: number;
}) {
  const [range, setRange] = useState<ActivityRange>("month");

  const { countsByDate, latestIso } = useMemo(() => {
    const source = days && days.length > 0 ? days : fallbackDays;
    const map = new Map<string, number>();
    let latest = "";
    for (const item of source) {
      map.set(item.date, item.attempts);
      if (item.date > latest) latest = item.date;
    }
    if (!latest) {
      latest = formatIsoDate(new Date());
    }
    return { countsByDate: map, latestIso: latest };
  }, [days, fallbackDays]);

  const spanDays = range === "week" ? 7 : range === "month" ? 30 : 365;
  const rangeStartIso = useMemo(() => addUtcDays(latestIso, -(spanDays - 1)), [latestIso, spanDays]);

  const { totalAttempts, activeDays, activeRows } = useMemo(() => {
    const dates = buildRangeIsoDates(rangeStartIso, latestIso);
    let total = 0;
    let active = 0;
    const rows: { date: string; label: string; attempts: number }[] = [];
    for (let i = dates.length - 1; i >= 0; i -= 1) {
      const iso = dates[i];
      const count = countsByDate.get(iso) ?? 0;
      total += count;
      if (count > 0) {
        active += 1;
        rows.push({
          date: iso,
          label: LONG_DATE_FMT.format(parseIsoDate(iso)),
          attempts: count,
        });
      }
    }
    return { totalAttempts: total, activeDays: active, activeRows: rows };
  }, [countsByDate, rangeStartIso, latestIso]);

  const rangePhrase = range === "week" ? "past 7 days" : range === "month" ? "past 30 days" : "past year";
  const headline =
    totalAttempts > 0
      ? `${totalAttempts} ${totalAttempts === 1 ? "attempt" : "attempts"} across ${activeDays} active ${activeDays === 1 ? "day" : "days"} in the ${rangePhrase}.`
      : `No attempts in the ${rangePhrase} yet — start a quest to fill your first square.`;

  const weekCells = useMemo(() => {
    const start = addUtcDays(latestIso, -6);
    return buildRangeIsoDates(start, latestIso).map((iso) => {
      const dt = parseIsoDate(iso);
      const attempts = countsByDate.get(iso) ?? 0;
      return {
        iso,
        attempts,
        level: activityLevel(attempts),
        weekdayShort: WEEKDAY_SHORT_FMT.format(dt),
        shortDate: SHORT_DATE_FMT.format(dt),
        tooltip: `${WEEKDAY_LONG_FMT.format(dt)}, ${LONG_DATE_FMT.format(dt)}: ${attemptText(attempts)}`,
        isToday: iso === latestIso,
      };
    });
  }, [countsByDate, latestIso]);

  const monthCells = useMemo(() => {
    const start = addUtcDays(latestIso, -29);
    const gridStart = mondayOnOrBefore(start);
    const gridEnd = sundayOnOrAfter(latestIso);
    return buildRangeIsoDates(gridStart, gridEnd).map((iso) => {
      const dt = parseIsoDate(iso);
      const inRange = iso >= start && iso <= latestIso;
      const attempts = inRange ? (countsByDate.get(iso) ?? 0) : 0;
      const dayNum = dt.getUTCDate();
      const showMonth = inRange && (dayNum === 1 || iso === start);
      return {
        iso,
        inRange,
        attempts,
        level: activityLevel(attempts),
        monthLabel: showMonth ? MONTH_SHORT_FMT.format(dt) : null,
        dayNumber: String(dayNum),
        tooltip: `${WEEKDAY_SHORT_FMT.format(dt)}, ${LONG_DATE_FMT.format(dt)}: ${attemptText(attempts)}`,
        isToday: iso === latestIso,
      };
    });
  }, [countsByDate, latestIso]);

  const yearGrid = useMemo(() => {
    const start = addUtcDays(latestIso, -364);
    const gridStart = mondayOnOrBefore(start);
    const gridEnd = sundayOnOrAfter(latestIso);
    const allDates = buildRangeIsoDates(gridStart, gridEnd);
    const weekCount = Math.ceil(allDates.length / 7);
    const monthLabels: { col: number; label: string }[] = [];
    let lastLabelCol = -3;

    for (let col = 0; col < weekCount; col += 1) {
      const colDates = allDates.slice(col * 7, col * 7 + 7);
      const firstOfMonth = colDates.find((iso) => iso >= start && iso <= latestIso && parseIsoDate(iso).getUTCDate() === 1);
      if (firstOfMonth && col - lastLabelCol >= 2) {
        monthLabels.push({ col, label: MONTH_SHORT_FMT.format(parseIsoDate(firstOfMonth)) });
        lastLabelCol = col;
      } else if (col === 0) {
        const firstInRange = colDates.find((iso) => iso >= start && iso <= latestIso);
        if (firstInRange) {
          monthLabels.push({ col: 0, label: MONTH_SHORT_FMT.format(parseIsoDate(firstInRange)) });
          lastLabelCol = 0;
        }
      }
    }

    const cells = allDates.map((iso) => {
      const dt = parseIsoDate(iso);
      const inRange = iso >= start && iso <= latestIso;
      const attempts = inRange ? (countsByDate.get(iso) ?? 0) : 0;
      return {
        iso,
        inRange,
        attempts,
        level: activityLevel(attempts),
        tooltip: `${WEEKDAY_SHORT_FMT.format(dt)}, ${LONG_DATE_FMT.format(dt)}: ${attemptText(attempts)}`,
        isToday: iso === latestIso,
      };
    });

    return { weekCount, monthLabels, cells };
  }, [countsByDate, latestIso]);

  return (
    <section className="ws-panel" aria-labelledby="learning-activity-title">
      <div className="activity-head">
        <div className="activity-head-copy">
          <p className="eyebrow-label">CONSISTENCY</p>
          <h2 id="learning-activity-title">{headline}</h2>
          <p className="ws-muted">Each square is one day in Asia/Manila — darker green means more quiz and coding attempts.</p>
        </div>
        <div className="activity-head-controls">
          <div className="activity-range-group" role="group" aria-label="Activity timeframe">
            {(["week", "month", "year"] as const).map((value) => (
              <button
                key={value}
                type="button"
                className="filter-button"
                aria-pressed={range === value}
                onClick={() => setRange(value)}
              >
                {value === "week" ? "Week" : value === "month" ? "Month" : "Year"}
              </button>
            ))}
          </div>
          <p className="profile-activity-summary">
            <strong>{activeDays}</strong> active {activeDays === 1 ? "day" : "days"} · <strong>{currentStreak}</strong> day streak · <strong>{longestStreak}</strong> best
          </p>
        </div>
      </div>

      {range === "week" ? (
        <div className="activity-week-grid" role="list" aria-label="Attempts during the past 7 days, in Asia Manila time">
          {weekCells.map((day) => (
            <div
              key={day.iso}
              role="listitem"
              tabIndex={0}
              className={`activity-week-day level-${day.level}${day.isToday ? " is-today" : ""}`}
              data-tooltip={day.tooltip}
              aria-label={day.tooltip}
            >
              <span className="activity-week-weekday">{day.weekdayShort}</span>
              <span className="activity-week-date">{day.shortDate}</span>
              <strong className="activity-week-count">{day.attempts}</strong>
              <span className="activity-week-unit">{day.attempts === 1 ? "attempt" : "attempts"}</span>
            </div>
          ))}
        </div>
      ) : null}

      {range === "month" ? (
        <div className="activity-month-wrap">
          <div className="activity-month-weekdays" aria-hidden="true">
            {WEEKDAYS.map((dayName) => (
              <span key={dayName}>{dayName}</span>
            ))}
          </div>
          <div className="activity-month-grid" role="list" aria-label="Attempts during the past 30 days, in Asia Manila time">
            {monthCells.map((day) =>
              day.inRange ? (
                <div
                  key={day.iso}
                  role="listitem"
                  tabIndex={0}
                  className={`activity-cell level-${day.level}${day.isToday ? " is-today" : ""}`}
                  data-tooltip={day.tooltip}
                  aria-label={day.tooltip}
                >
                  <span className="activity-cell-day" aria-hidden="true">
                    {day.monthLabel ? <span className="activity-cell-month">{day.monthLabel}</span> : null}
                    <span>{day.dayNumber}</span>
                  </span>
                  <span className="sr-only">{day.tooltip}</span>
                </div>
              ) : (
                <div key={day.iso} className="activity-cell is-outside" aria-hidden="true" />
              ),
            )}
          </div>
        </div>
      ) : null}

      {range === "year" ? (
        <div
          className="activity-year-scroll"
          tabIndex={0}
          role="region"
          aria-label="Yearly learning activity calendar"
        >
          <div className="activity-year-wrap">
            <div
              className="activity-year-months"
              style={{ gridTemplateColumns: `repeat(${yearGrid.weekCount}, 13px)` }}
              aria-hidden="true"
            >
              {yearGrid.monthLabels.map((item) => (
                <span key={`${item.col}-${item.label}`} style={{ gridColumnStart: item.col + 1 }}>
                  {item.label}
                </span>
              ))}
            </div>
            <div className="activity-year-body">
              <div className="activity-year-days" aria-hidden="true">
                <span style={{ gridRow: 1 }}>Mon</span>
                <span style={{ gridRow: 3 }}>Wed</span>
                <span style={{ gridRow: 5 }}>Fri</span>
              </div>
              <div className="activity-year-grid" role="list" aria-label="Attempts during the past year, in Asia Manila time">
                {yearGrid.cells.map((day) =>
                  day.inRange ? (
                    <div
                      key={day.iso}
                      role="listitem"
                      tabIndex={0}
                      className={`activity-year-cell level-${day.level}${day.isToday ? " is-today" : ""}`}
                      data-tooltip={day.tooltip}
                      aria-label={day.tooltip}
                    />
                  ) : (
                    <div key={day.iso} className="activity-year-cell is-outside" aria-hidden="true" />
                  ),
                )}
              </div>
            </div>
          </div>
        </div>
      ) : null}

      <div className="activity-footer">
        <ul className="profile-activity-legend" aria-label="What the shades mean">
          <li className="activity-legend-edge">Less</li>
          {LEGEND_LABELS.map((text, level) => (
            <li
              key={level}
              className={`level-${level}`}
              tabIndex={0}
              data-tooltip={text}
            >
              <span aria-hidden="true" />
              <span className="sr-only">{text}</span>
            </li>
          ))}
          <li className="activity-legend-edge">More</li>
        </ul>

        <details className="insights-method">
          <summary>View activity table</summary>
          {activeRows.length > 0 ? (
            <table className="ws-table analysis-table">
              <caption>Active learning days in the {rangePhrase} (Asia/Manila)</caption>
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col">Attempts</th>
                </tr>
              </thead>
              <tbody>
                {activeRows.map((row) => (
                  <tr key={row.date}>
                    <th scope="row">{row.label}</th>
                    <td>{row.attempts}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="ws-muted">No recorded attempts in the {rangePhrase} yet.</p>
          )}
        </details>
      </div>

      <p className="profile-activity-note">Breaks are normal — this calendar celebrates consistency without penalizing time away.</p>
    </section>
  );
}
