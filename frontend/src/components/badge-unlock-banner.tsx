"use client";

import Link from "next/link";
import type { UnlockedBadgeDetail } from "@/lib/workspace";

const TIER_LABELS: Record<string, string> = {
  bronze: "Bronze",
  silver: "Silver",
  gold: "Gold",
  platinum: "Platinum",
};

export function BadgeUnlockBanner({
  names,
  details,
  bonusXp,
}: {
  names?: string[];
  details?: UnlockedBadgeDetail[];
  bonusXp?: number;
}) {
  const hasDetails = Boolean(details && details.length > 0);
  const fallbackNames = !hasDetails ? (names ?? []).filter(Boolean) : [];
  const count = hasDetails ? details!.length : fallbackNames.length;
  if (count === 0) return null;

  const hasPlatinum = Boolean(details?.some((badge) => badge.tier === "platinum"));

  return (
    <div className={`badge-unlock-banner${hasPlatinum ? " is-platinum" : ""}`} role="status">
      <div className="badge-unlock-head">
        <strong>{count === 1 ? "✦ Badge unlocked" : `✦ ${count} badges unlocked`}</strong>
        {bonusXp ? <span className="achievement-xp-pill">+{bonusXp} bonus XP</span> : null}
      </div>

      {hasDetails ? (
        <ul className="badge-unlock-list">
          {details!.map((badge) => (
            <li key={badge.code} className="badge-unlock-item">
              <span className="achievement-emblem is-compact" aria-hidden="true">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={badge.icon_url} alt="" />
              </span>
              <div className="badge-unlock-copy">
                <div className="badge-unlock-title-row">
                  <strong>{badge.name}</strong>
                  <span className={`achievement-tier tier-${badge.tier}`}>
                    {TIER_LABELS[badge.tier] ?? "Bronze"}
                  </span>
                  {badge.xp_bonus ? <span className="achievement-xp-pill">+{badge.xp_bonus} XP</span> : null}
                </div>
                {badge.description ? <p>{badge.description}</p> : null}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="badge-unlock-fallback">
          <strong>{fallbackNames.join(", ")}</strong>
        </p>
      )}

      <div className="badge-unlock-foot">
        <Link className="insight-practice" href="/profile?tab=activity#badges">
          View Achievements
        </Link>
      </div>
    </div>
  );
}
