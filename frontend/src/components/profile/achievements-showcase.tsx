"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  formatDate,
  type BadgeCategory,
  type BadgeEntry,
  type BadgeProgressEntry,
  type BadgeTier,
} from "@/lib/workspace";

type StatusFilter = "all" | "earned" | "locked";

const CATEGORY_LABELS: Record<BadgeCategory, string> = {
  milestones: "Milestones",
  language_quizzes: "Language & Quizzes",
  problem_solving: "Problem Solving",
  debugging: "Debugging",
  consistency: "Consistency & Memory",
};

const CATEGORY_ORDER: BadgeCategory[] = [
  "milestones",
  "language_quizzes",
  "problem_solving",
  "debugging",
  "consistency",
];

const TIER_LABELS: Record<BadgeTier, string> = {
  bronze: "Bronze",
  silver: "Silver",
  gold: "Gold",
  platinum: "Platinum",
};

const TIER_ORDER: BadgeTier[] = ["bronze", "silver", "gold", "platinum"];

function normalizeCategory(value?: string): BadgeCategory {
  if (
    value === "language_quizzes"
    || value === "problem_solving"
    || value === "debugging"
    || value === "consistency"
  ) {
    return value;
  }
  return "milestones";
}

function normalizeTier(value?: string): BadgeTier {
  if (value === "silver" || value === "gold" || value === "platinum") return value;
  return "bronze";
}

export function AchievementsShowcase({
  catalog,
  earnedFallback,
}: {
  catalog?: BadgeProgressEntry[];
  earnedFallback: BadgeEntry[];
}) {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [categoryFilter, setCategoryFilter] = useState<BadgeCategory | "all">("all");
  const [tierFilter, setTierFilter] = useState<BadgeTier | "all">("all");

  const hasCatalog = Boolean(catalog && catalog.length > 0);
  const items: BadgeProgressEntry[] = useMemo(() => {
    if (catalog && catalog.length > 0) {
      return catalog.map((item) => ({
        ...item,
        category: normalizeCategory(item.category),
        tier: normalizeTier(item.tier),
        target: Math.max(1, item.target || 1),
        current: item.earned ? Math.max(1, item.target || 1) : Math.max(0, item.current || 0),
      }));
    }
    return earnedFallback.map((badge) => ({
      code: badge.code,
      name: badge.name,
      description: badge.description,
      icon_url: badge.icon_url,
      xp_bonus: badge.xp_bonus,
      category: "milestones" as BadgeCategory,
      tier: "bronze" as BadgeTier,
      current: 1,
      target: 1,
      earned: true,
      awarded_at: badge.awarded_at ?? null,
    }));
  }, [catalog, earnedFallback]);

  const earnedItems = useMemo(() => items.filter((item) => item.earned), [items]);
  const lockedItems = useMemo(() => items.filter((item) => !item.earned), [items]);
  const earnedXp = useMemo(
    () => earnedItems.reduce((sum, item) => sum + (item.xp_bonus || 0), 0),
    [earnedItems],
  );

  const availableCategories = useMemo(() => {
    const present = new Set(items.map((item) => item.category));
    return CATEGORY_ORDER.filter((cat) => present.has(cat));
  }, [items]);

  const categoryCounts = useMemo(() => {
    const counts: Partial<Record<BadgeCategory, { earned: number; total: number }>> = {};
    for (const item of items) {
      const entry = counts[item.category] ?? { earned: 0, total: 0 };
      entry.total += 1;
      if (item.earned) entry.earned += 1;
      counts[item.category] = entry;
    }
    return counts;
  }, [items]);

  const tierSummary = useMemo(() => {
    return TIER_ORDER.map((tier) => {
      const matching = items.filter((item) => item.tier === tier);
      return {
        tier,
        total: matching.length,
        earned: matching.filter((item) => item.earned).length,
      };
    }).filter((entry) => entry.total > 0);
  }, [items]);

  const closestLocked = useMemo(() => {
    if (!lockedItems.length) return null;
    return [...lockedItems].sort((a, b) => {
      const ratioA = a.current / Math.max(1, a.target);
      const ratioB = b.current / Math.max(1, b.target);
      if (ratioB !== ratioA) return ratioB - ratioA;
      const remA = Math.max(0, a.target - a.current);
      const remB = Math.max(0, b.target - b.current);
      if (remA !== remB) return remA - remB;
      return a.name.localeCompare(b.name);
    })[0];
  }, [lockedItems]);

  const visibleItems = useMemo(() => {
    const filtered = items.filter((item) => {
      if (statusFilter === "earned" && !item.earned) return false;
      if (statusFilter === "locked" && item.earned) return false;
      if (categoryFilter !== "all" && item.category !== categoryFilter) return false;
      if (tierFilter !== "all" && item.tier !== tierFilter) return false;
      return true;
    });

    if (statusFilter === "locked") {
      return [...filtered].sort((a, b) => {
        const ratioA = a.current / Math.max(1, a.target);
        const ratioB = b.current / Math.max(1, b.target);
        if (ratioB !== ratioA) return ratioB - ratioA;
        return a.name.localeCompare(b.name);
      });
    }

    return [...filtered].sort((a, b) => {
      if (a.earned !== b.earned) return a.earned ? -1 : 1;
      if (a.earned && b.earned) {
        const dateA = a.awarded_at ?? "";
        const dateB = b.awarded_at ?? "";
        if (dateB !== dateA) return dateB.localeCompare(dateA);
      }
      return 0;
    });
  }, [items, statusFilter, categoryFilter, tierFilter]);

  const summaryText = hasCatalog
    ? `${earnedItems.length} of ${items.length} earned · +${earnedXp.toLocaleString()} bonus XP`
    : `${earnedItems.length} earned`;

  return (
    <section className="ws-panel" id="badges" aria-labelledby="badges-title">
      <div className="achievements-head">
        <div className="achievements-head-copy">
          <p className="eyebrow-label">ACHIEVEMENTS</p>
          <h2 id="badges-title">Badges</h2>
          <p className="ws-muted">{summaryText}</p>
        </div>
        {hasCatalog ? (
          <div className="achievements-summary-bar">
            <span className="achievements-pct">
              {Math.round((earnedItems.length / Math.max(1, items.length)) * 100)}% unlocked
            </span>
            <progress
              value={earnedItems.length}
              max={Math.max(1, items.length)}
              aria-label={`${earnedItems.length} of ${items.length} badges earned`}
            />
          </div>
        ) : null}
      </div>

      {hasCatalog && tierSummary.length > 0 ? (
        <div className="achievements-tier-strip" role="group" aria-label="Badge tiers">
          {tierSummary.map(({ tier, earned, total }) => (
            <button
              key={tier}
              type="button"
              className={`achievement-tier-chip tier-${tier}`}
              aria-pressed={tierFilter === tier}
              onClick={() => setTierFilter((current) => (current === tier ? "all" : tier))}
            >
              <span>{TIER_LABELS[tier]}</span>
              <strong>
                {earned}/{total}
              </strong>
            </button>
          ))}
        </div>
      ) : null}

      {hasCatalog && closestLocked ? (
        <div className="achievements-spotlight" aria-label="Closest badge to unlocking">
          <div className="achievements-spotlight-main">
            <span className="achievement-emblem is-spotlight" aria-hidden="true">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={closestLocked.icon_url} alt="" />
            </span>
            <div className="achievements-spotlight-copy">
              <div className="achievements-spotlight-tags">
                <span className="achievement-next-tag">Closest to unlocking</span>
                <span className={`achievement-tier tier-${closestLocked.tier}`}>
                  {TIER_LABELS[closestLocked.tier]}
                </span>
                <span className="achievement-xp-pill">+{closestLocked.xp_bonus} XP</span>
              </div>
              <strong>{closestLocked.name}</strong>
              {closestLocked.description ? <p>{closestLocked.description}</p> : null}
              <div className="achievement-progress">
                <progress
                  value={closestLocked.current}
                  max={closestLocked.target}
                  aria-label={`${closestLocked.name}: ${closestLocked.current} of ${closestLocked.target}`}
                />
                <span>
                  {closestLocked.current} / {closestLocked.target}
                </span>
              </div>
            </div>
          </div>
          <Link className="button button-outline small" href="/quests">
            Continue questing
          </Link>
        </div>
      ) : null}

      {hasCatalog && !closestLocked && items.length > 0 ? (
        <p className="achievements-complete-note" role="status">
          All {items.length} achievements unlocked — great consistency!
        </p>
      ) : null}

      {hasCatalog ? (
        <div className="achievements-filters">
          <div className="quest-filters" role="group" aria-label="Badge status">
            <button
              type="button"
              className="filter-button"
              aria-pressed={statusFilter === "all"}
              onClick={() => setStatusFilter("all")}
            >
              All ({items.length})
            </button>
            <button
              type="button"
              className="filter-button"
              aria-pressed={statusFilter === "earned"}
              onClick={() => setStatusFilter("earned")}
            >
              Earned ({earnedItems.length})
            </button>
            <button
              type="button"
              className="filter-button"
              aria-pressed={statusFilter === "locked"}
              onClick={() => setStatusFilter("locked")}
            >
              In Progress ({lockedItems.length})
            </button>
          </div>
          {availableCategories.length > 1 ? (
            <div className="quest-filters" role="group" aria-label="Badge category">
              <button
                type="button"
                className="filter-button"
                aria-pressed={categoryFilter === "all"}
                onClick={() => setCategoryFilter("all")}
              >
                All categories
              </button>
              {availableCategories.map((cat) => {
                const counts = categoryCounts[cat];
                return (
                  <button
                    key={cat}
                    type="button"
                    className="filter-button"
                    aria-pressed={categoryFilter === cat}
                    onClick={() => setCategoryFilter(cat)}
                  >
                    {CATEGORY_LABELS[cat]}
                    {counts ? ` (${counts.earned}/${counts.total})` : ""}
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
      ) : null}

      {items.length === 0 ? (
        <p className="ws-muted">No badges earned yet — keep questing to unlock them.</p>
      ) : visibleItems.length === 0 ? (
        <div className="achievements-empty">
          <p className="ws-muted">No badges match this filter yet.</p>
          <button
            type="button"
            className="button button-outline small"
            onClick={() => {
              setStatusFilter("all");
              setCategoryFilter("all");
              setTierFilter("all");
            }}
          >
            Show all badges
          </button>
        </div>
      ) : (
        <ul className="achievements-grid" aria-label="Achievements list">
          {visibleItems.map((badge) => (
            <li
              key={badge.code}
              className={`achievement-card tier-${badge.tier} ${badge.earned ? "is-earned" : "is-locked"}`}
            >
              <div className="achievement-card-top">
                <span className="achievement-emblem" aria-hidden="true">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={badge.icon_url} alt="" />
                </span>
                <div className="achievement-card-meta">
                  <div className="achievement-card-badges">
                    <span className={`achievement-tier tier-${badge.tier}`}>
                      {TIER_LABELS[badge.tier]}
                    </span>
                    <span className="achievement-xp-pill">+{badge.xp_bonus} XP</span>
                  </div>
                  <strong>{badge.name}</strong>
                  {badge.description ? <p>{badge.description}</p> : null}
                </div>
              </div>
              <div className="achievement-card-foot">
                {badge.earned ? (
                  <span className="achievement-earned-date">
                    Earned{badge.awarded_at ? ` · ${formatDate(badge.awarded_at)}` : ""}
                  </span>
                ) : (
                  <div className="achievement-progress">
                    <progress
                      value={badge.current}
                      max={badge.target}
                      aria-label={`${badge.name}: ${badge.current} of ${badge.target}`}
                    />
                    <span>
                      {badge.current} / {badge.target}
                    </span>
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
