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
  {
    code: "POLYGLOT_CODER",
    name: "Polyglot Coder",
    description: "Pass at least 1 activity in Python, C++, and Java.",
    icon_url: "/badges/polyglot-coder.svg",
    xp_bonus: 150,
    category: "language_quizzes",
    tier: "platinum",
    current: 2,
    target: 3,
    earned: false,
    awarded_at: null,
  },
];

describe("AchievementsShowcase", () => {
  it("shows completion summary, tier strip, closest-to-unlocking spotlight, and live progress bars", () => {
    render(<AchievementsShowcase catalog={sampleCatalog} earnedFallback={[]} />);

    expect(screen.getByText(/1 of 5 earned · \+25 bonus XP/)).toBeTruthy();
    expect(screen.getByText("20% unlocked")).toBeTruthy();

    const tierStrip = screen.getByRole("group", { name: "Badge tiers" });
    expect(within(tierStrip).getByRole("button", { name: /Bronze\s*1\/1/ })).toBeTruthy();
    expect(within(tierStrip).getByRole("button", { name: /Silver\s*0\/2/ })).toBeTruthy();
    expect(within(tierStrip).getByRole("button", { name: /Gold\s*0\/1/ })).toBeTruthy();
    expect(within(tierStrip).getByRole("button", { name: /Platinum\s*0\/1/ })).toBeTruthy();

    const spotlight = screen.getByLabelText("Closest badge to unlocking");
    expect(within(spotlight).getByText("Code Warrior")).toBeTruthy();
    expect(within(spotlight).getByText("4 / 5")).toBeTruthy();
    expect(within(spotlight).getByRole("link", { name: "Continue questing" }).getAttribute("href")).toBe("/quests");

    const grid = screen.getByRole("list", { name: "Achievements list" });
    expect(within(grid).getAllByRole("listitem")).toHaveLength(5);
    expect(within(grid).getByText("2 / 5")).toBeTruthy();
    expect(within(grid).getByText(/Earned ·/)).toBeTruthy();
  });

  it("filters by status, category, and tier and resets cleanly", () => {
    render(<AchievementsShowcase catalog={sampleCatalog} earnedFallback={[]} />);

    fireEvent.click(screen.getByRole("button", { name: "Earned (1)" }));
    const grid = screen.getByRole("list", { name: "Achievements list" });
    expect(within(grid).getAllByRole("listitem")).toHaveLength(1);
    expect(within(grid).getByText("First Steps")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Debugging (0/1)" }));
    expect(screen.getByText("No badges match this filter yet.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show all badges" }));
    expect(within(screen.getByRole("list", { name: "Achievements list" })).getAllByRole("listitem")).toHaveLength(5);

    const platinumButton = screen.getByRole("button", { name: /Platinum\s*0\/1/ });
    fireEvent.click(platinumButton);
    expect(platinumButton.getAttribute("aria-pressed")).toBe("true");
    const platinumItems = within(screen.getByRole("list", { name: "Achievements list" })).getAllByRole("listitem");
    expect(platinumItems).toHaveLength(1);
    expect(platinumItems[0].textContent).toContain("Polyglot Coder");

    fireEvent.click(platinumButton);
    expect(platinumButton.getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(screen.getByRole("button", { name: "Language & Quizzes (0/1)" }));
    const langItems = within(screen.getByRole("list", { name: "Achievements list" })).getAllByRole("listitem");
    expect(langItems).toHaveLength(1);
    expect(langItems[0].textContent).toContain("Polyglot Coder");

    fireEvent.click(screen.getByRole("button", { name: "All categories" }));
    fireEvent.click(screen.getByRole("button", { name: "In Progress (4)" }));
    const lockedItems = within(screen.getByRole("list", { name: "Achievements list" })).getAllByRole("listitem");
    expect(lockedItems).toHaveLength(4);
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

  it("applies platinum styling when a Platinum badge is unlocked", () => {
    const details: UnlockedBadgeDetail[] = [
      {
        code: "POLYGLOT_CODER",
        name: "Polyglot Coder",
        description: "Pass at least 1 activity in Python, C++, and Java.",
        icon_url: "/badges/polyglot-coder.svg",
        xp_bonus: 150,
        category: "language_quizzes",
        tier: "platinum",
      },
    ];
    const { container } = render(
      <BadgeUnlockBanner names={["Polyglot Coder"]} details={details} bonusXp={150} />,
    );
    expect(container.querySelector(".badge-unlock-banner.is-platinum")).toBeTruthy();
    expect(screen.getByText("Platinum")).toBeTruthy();
  });
});
