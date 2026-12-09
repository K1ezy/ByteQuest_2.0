import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Profile } from "@/lib/types";
import type { ActivityDay, StudentAnalytics } from "@/lib/workspace";
import { LearningActivityCalendar } from "./learning-activity-calendar";
import { StudentProgress } from "./student-progress";

vi.mock("@/components/progress-recap", () => ({
  ProgressRecap: () => null,
}));

afterEach(() => {
  cleanup();
});

function buildDays(length: number, endIso = "2026-11-30"): ActivityDay[] {
  const [y, m, d] = endIso.split("-").map(Number);
  const end = Date.UTC(y, m - 1, d);
  return Array.from({ length }, (_, index) => {
    const dt = new Date(end - (length - 1 - index) * 86_400_000);
    const iso = dt.toISOString().slice(0, 10);
    return { date: iso, attempts: index === length - 1 ? 4 : index % 3 === 0 ? 2 : 0 };
  });
}

const baseProfile: Profile = {
  id: "user-1",
  role: "student",
  username: "ada",
  pseudonym_id: "learner-1",
  workshop_languages: ["python", "java"],
  xp_points: 200,
  current_level: 2,
  year_level: 2,
  semester: 1,
} as Profile;

function makeAnalytics(overrides: Partial<StudentAnalytics> = {}): StudentAnalytics {
  const yearDays = buildDays(365);
  return {
    total_attempts: 25,
    successful_attempts: 18,
    pass_rate: 72,
    average_score: 81,
    best_score: 100,
    total_time_seconds: 1800,
    xp_points: 200,
    current_level: 2,
    xp_per_level: 250,
    xp_into_level: 200,
    xp_to_next_level: 50,
    level_progress_percent: 80,
    quests_completed: 6,
    quests_total: 10,
    first_try_passes: 4,
    active_days_30: 11,
    current_streak: 3,
    longest_streak: 7,
    activity_days: yearDays.slice(-30),
    activity_calendar: yearDays,
    next_action: { recommended_action: "continue", rationale: "Keep going", activity_id: null, title: null, kind: null },
    badge_count: 0,
    by_type: [{ activity_type: "quiz", attempts: 6, average_score: 80, pass_rate: 83 }],
    by_topic: [
      { language: "python", topic: "Recursion", attempts: 4, average_score: 92 },
      { language: "java", topic: "Loops", attempts: 3, average_score: 48 },
      { language: "python", topic: "Conditionals", attempts: 5, average_score: 71 },
    ],
    score_trend: [],
    first_tries: [],
    recent_attempts: [],
    exam_history: [],
    badges: [],
    ...overrides,
  };
}

describe("LearningActivityCalendar", () => {
  it("defaults to Month view with weekday headers, sentence headline, and tooltips", () => {
    const days = buildDays(365);
    render(
      <LearningActivityCalendar
        days={days}
        fallbackDays={days.slice(-30)}
        currentStreak={3}
        longestStreak={7}
      />,
    );

    expect(screen.getByRole("button", { name: "Month" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("heading", { level: 2 }).textContent).toMatch(/attempts across .* active days in the past 30 days\./);
    for (const dayName of ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]) {
      expect(screen.getByText(dayName)).toBeTruthy();
    }
    const items = within(screen.getByRole("list", { name: /past 30 days/i })).getAllByRole("listitem");
    expect(items).toHaveLength(30);
    expect(items[items.length - 1].getAttribute("data-tooltip")).toContain("Nov 30, 2026: 4 attempts");
  });

  it("falls back cleanly to 30-day activity_days when activity_calendar is omitted", () => {
    const fallback = buildDays(30);
    render(
      <LearningActivityCalendar
        days={undefined}
        fallbackDays={fallback}
        currentStreak={1}
        longestStreak={2}
      />,
    );

    const items = within(screen.getByRole("list", { name: /past 30 days/i })).getAllByRole("listitem");
    expect(items).toHaveLength(30);
  });

  it("switches between Week and Year views and opens the accessible table disclosure", () => {
    const days = buildDays(365);
    render(
      <LearningActivityCalendar
        days={days}
        fallbackDays={days.slice(-30)}
        currentStreak={3}
        longestStreak={7}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Week" }));
    expect(screen.getByRole("button", { name: "Week" }).getAttribute("aria-pressed")).toBe("true");
    const weekItems = within(screen.getByRole("list", { name: /past 7 days/i })).getAllByRole("listitem");
    expect(weekItems).toHaveLength(7);
    expect(weekItems[6].textContent).toContain("4");

    fireEvent.click(screen.getByRole("button", { name: "Year" }));
    expect(screen.getByRole("button", { name: "Year" }).getAttribute("aria-pressed")).toBe("true");
    const yearRegion = screen.getByRole("region", { name: "Yearly learning activity calendar" });
    expect(yearRegion.getAttribute("tabindex")).toBe("0");
    expect(within(yearRegion).getAllByRole("listitem")).toHaveLength(365);

    fireEvent.click(screen.getByText("View activity table"));
    const table = screen.getByRole("table");
    expect(within(table).getByText("Nov 30, 2026")).toBeTruthy();
  });
});

describe("StudentProgress topic score window", () => {
  it("defaults to Lowest first, toggles to Highest first, filters by language, and uses a focusable scroll region", () => {
    render(<StudentProgress a={makeAnalytics()} profile={baseProfile} />);

    const topicSection = screen.getByRole("heading", { name: "Average score by topic" }).closest("section");
    expect(topicSection).toBeTruthy();
    const scoped = within(topicSection as HTMLElement);

    expect(scoped.getByText("3 topics")).toBeTruthy();
    const scrollRegion = scoped.getByRole("region", { name: "Average score by topic list" });
    expect(scrollRegion.getAttribute("tabindex")).toBe("0");
    expect(scrollRegion.className).toContain("profile-topic-scroll");

    const listNames = () => within(scrollRegion).getAllByRole("listitem").map((li) => li.textContent ?? "");
    expect(listNames()[0]).toContain("Loops");
    expect(listNames()[2]).toContain("Recursion");

    fireEvent.click(scoped.getByRole("button", { name: "Highest first" }));
    expect(scoped.getByRole("button", { name: "Highest first" }).getAttribute("aria-pressed")).toBe("true");
    expect(listNames()[0]).toContain("Recursion");
    expect(listNames()[2]).toContain("Loops");

    fireEvent.click(scoped.getByRole("button", { name: "Python" }));
    expect(scoped.getByText("2 topics")).toBeTruthy();
    expect(listNames()).toHaveLength(2);
    expect(listNames().every((text) => text.includes("Python"))).toBe(true);
  });
});
