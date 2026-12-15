"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode, type Ref } from "react";
import { questHref } from "@/components/quest-card";
import { apiRequest } from "@/lib/api";
import { signInReturnHref } from "@/lib/navigation";
import type { Quest } from "@/lib/types";

export function PracticeSignInLink({ path }: { path: string }) {
  return <Link className="button button-primary" href={signInReturnHref(path)} onClick={(event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const current = window.location.pathname + window.location.search + window.location.hash;
    if (current === path) return;
    event.preventDefault();
    window.location.assign(signInReturnHref(current));
  }}>Sign in again</Link>;
}

type DashboardActivity = { id: string; title: string; kind: Quest["activity_type"] };
type LinkAction = { label: string; href: string; restore?: boolean };
type ButtonAction = { label: string; onClick: () => void };
type Action = LinkAction | ButtonAction;

export function useNextPracticeAction(passedActivityId: string | undefined, resultKey: string | undefined): LinkAction | undefined {
  const [next, setNext] = useState<{ resultKey: string; action: LinkAction }>();
  useEffect(() => {
    if (!passedActivityId || !resultKey) return;
    const request = new AbortController();
    void apiRequest<{ next_activity: DashboardActivity | null }>("/pilot/dashboard", { signal: request.signal })
      .then((dashboard) => {
        const activity = dashboard?.next_activity;
        if (request.signal.aborted || !activity || activity.id === passedActivityId ||
          (activity.kind !== "quiz" && activity.kind !== "challenge") || !/^[\w-]+$/.test(activity.id)) return;
        setNext({ resultKey, action: {
          href: questHref({ id: activity.id, activity_type: activity.kind }), label: `Next up: ${activity.title}`,
        } });
      }).catch(() => { /* The return action is available without a recommendation. */ });
    return () => request.abort();
  }, [passedActivityId, resultKey]);
  return passedActivityId && next?.resultKey === resultKey ? next?.action : undefined;
}

function ResultAction({ action, primary = false }: { action: Action; primary?: boolean }) {
  const className = `button ${primary ? "button-primary" : "button-outline"}`;
  return "href" in action ? <Link href={action.href} scroll={action.restore ? false : undefined} className={className}>{action.label}</Link>
    : <button type="button" className={className} onClick={action.onClick}>{action.label}</button>;
}

export function PracticeResult({ id, heading, level, headingRef, cardRef, label, className, score, passMark, xp, passed, firstPracticePass,
  attempt, primary, secondary, celebration, children }: {
  id: string; heading: string; level: "h1" | "h2"; headingRef?: Ref<HTMLHeadingElement>;
  cardRef: Ref<HTMLElement>; label?: string; className: string; score?: number; passMark?: number;
  xp: number; passed: boolean; firstPracticePass?: boolean; attempt?: number; primary: Action; secondary?: Action[];
  celebration?: ReactNode; children?: ReactNode;
}) {
  const Heading = level;
  return <section ref={cardRef} className={`${className} practice-outcome`}
    aria-label={label} aria-labelledby={label ? undefined : id}>
    <div className="practice-result-heading">
      <Heading id={id} ref={headingRef} tabIndex={-1}>{heading}</Heading>
      {celebration}
    </div>
    <p className="practice-result-detail">
      {Number.isFinite(score) && <>Score <strong>{score}%</strong>. </>}
      {Number.isFinite(passMark) && <span>Pass mark {passMark}%. </span>}
      {attempt !== undefined && <>Attempt {attempt}. </>}
      {xp > 0 ? <strong className="practice-xp">+{xp} XP earned.</strong>
        : passed && !firstPracticePass ? "You already earned the completion XP." : null}
    </p>
    <div className="practice-result-actions pilot-actions form-actions">
      <ResultAction action={primary} primary />
      {secondary?.map((action) => <ResultAction key={action.label} action={action} />)}
    </div>
    {children}
  </section>;
}
