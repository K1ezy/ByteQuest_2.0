import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { BadgeProgressEntry, UnlockedBadgeDetail } from "@/lib/workspace";
import { BadgeUnlockBanner } from "@/components/badge-unlock-banner";
import { AchievementsShowcase } from "./achievements-showcase";

afterEach(() => {
  cleanup();
});

const sampleCatalog: BadgeProgressEntry[] = [
  {
    code: "FIRST_BLOOD",
    name: "First Steps",
    description: "Complete your first learning activity.",
    icon_url: "/badges/first-steps.svg",
    xp_bonus: 25,
    category: "milestones",
    tier: "bronze",
    current: 1,
    target: 1,
    earned: true,
    awarded_at: "2026-12-01T08:00:00Z",
  },
  {
    code: "CODE_WARRIOR",
    name: "Code Warrior",
    description: "Complete 5 learning activities.",
    icon_url: "/badges/code-warrior.svg",
    xp_bonus: 50,
    category: "milestones",
    tier: "silver",
    current: 4,
    target: 5,
    earned: false,
    awarded_at: null,
  },
  {
    code: "BUG_HUNTER",
    name: "Bug Hunter",
    description: "Recover from 5 coding errors.",
    icon_url: "/badges/bug-hunter.svg",
    xp_bonus: 50,
    category: "debugging",
    tier: "silver",
    current: 2,
    target: 5,
    earned: false,
    awarded_at: null,
  },
  {
    code: "STREAK_7",
    name: "Week-Long Learner",
    description: "Reach a 7-day learning streak in Asia/Manila time.",
    icon_url: "/badges/week-long-learner.svg",
    xp_bonus: 100,
    category: "consistency",
    tier: "gold",
    current: 1,
    target: 7,
    earned: false,
    awarded_at: null,
  },
];

describe("AchievementsShowcase", () => {
  it("shows completion summary, closest-to-unlocking spotlight, and live progress bars", () => {
    render(<AchievementsShowcase catalog={sampleCatalog} earnedFallback={[]} />);

    expect(screen.getByText(/1 of 4 earned · \+25 bonus XP/)).toBeTruthy();
    expect(screen.getByText("25% unlocked")).toBeTruthy();

    const spotlight = screen.getByLabelText("Closest badge to unlocking");
    expect(within(spotlight).getByText("Code Warrior")).toBeTruthy();
    expect(within(spotlight).getByText("4 / 5")).toBeTruthy();
    expect(within(spotlight).getByRole("link", { name: "Continue questing" }).getAttribute("href")).toBe("/quests");

    const grid = screen.getByRole("list", { name: "Achievements list" });
    expect(within(grid).getAllByRole("listitem")).toHaveLength(4);
    expect(within(grid).getByText("2 / 5")).toBeTruthy();
    expect(within(grid).getByText(/Earned ·/)).toBeTruthy();
  });

  it("filters by status and category and resets cleanly", () => {
    render(<AchievementsShowcase catalog={sampleCatalog} earnedFallback={[]} />);

    fireEvent.click(screen.getByRole("button", { name: "Earned (1)" }));
    const grid = screen.getByRole("list", { name: "Achievements list" });
    expect(within(grid).getAllByRole("listitem")).toHaveLength(1);
    expect(within(grid).getByText("First Steps")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Debugging" }));
    expect(screen.getByText("No badges match this filter yet.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show all badges" }));
    expect(within(screen.getByRole("list", { name: "Achievements list" })).getAllByRole("listitem")).toHaveLength(4);

    fireEvent.click(screen.getByRole("button", { name: "In Progress (3)" }));
    const lockedItems = within(screen.getByRole("list", { name: "Achievements list" })).getAllByRole("listitem");
    expect(lockedItems).toHaveLength(3);
    expect(lockedItems[0].textContent).toContain("Code Warrior");
  });

  it("falls back cleanly to earnedFallback when catalog is omitted", () => {
    render(
      <AchievementsShowcase
        catalog={undefined}
        earnedFallback={[
          {
            code: "FIRST_BLOOD",
            name: "First Steps",
            description: "Complete your first learning activity.",
            icon_url: "/badges/first-steps.svg",
            xp_bonus: 25,
            awarded_at: "2026-12-01T08:00:00Z",
          },
        ]}
      />,
    );

    expect(screen.getByText("1 earned")).toBeTruthy();
    expect(screen.getByText("First Steps")).toBeTruthy();
    expect(screen.queryByLabelText("Closest badge to unlocking")).toBeNull();
  });
});

describe("BadgeUnlockBanner", () => {
  it("renders rich structured badge details with link to Achievements", () => {
    const details: UnlockedBadgeDetail[] = [
      {
        code: "FIRST_BLOOD",
        name: "First Steps",
        description: "Complete your first learning activity.",
        icon_url: "/badges/first-steps.svg",
        xp_bonus: 25,
        category: "milestones",
        tier: "bronze",
      },
    ];
    render(<BadgeUnlockBanner names={["First Steps"]} details={details} bonusXp={25} />);

    expect(screen.getByText(/Badge unlocked/)).toBeTruthy();
    expect(screen.getByText("First Steps")).toBeTruthy();
    expect(screen.getByText("Complete your first learning activity.")).toBeTruthy();
    expect(screen.getByText("+25 bonus XP")).toBeTruthy();
    expect(screen.getByRole("link", { name: "View Achievements" }).getAttribute("href")).toBe("/profile?tab=activity#badges");
  });

  it("falls back cleanly when only badge names are provided", () => {
    render(<BadgeUnlockBanner names={["XP Master"]} bonusXp={75} />);
    expect(screen.getByText("XP Master")).toBeTruthy();
    expect(screen.getByText("+75 bonus XP")).toBeTruthy();
  });
});
