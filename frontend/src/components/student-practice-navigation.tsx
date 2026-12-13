"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { internalPath, pageLabel } from "@/lib/navigation";

export type QuestMapView = {
  search: string;
  status: "all" | "next" | "completed";
  from: string;
  to: string;
  selected: string | null;
  datesOpen?: boolean;
};

type Origin = { href: string; scroll: number; controlId?: string; controlTop?: number; activity: string; questMap?: QuestMapView };
type JobStatus = "queued" | "running" | "completed" | "failed";
type TrackedJob = { id: string; status: JobStatus };
type PracticeState = { origins: Record<string, Origin>; job?: TrackedJob };

const emptyState: PracticeState = { origins: {} };
const practicePath = /^\/(arena|quiz|submissions)\/[\w-]+$/;
const activityPath = /^\/(arena|quiz)\/[\w-]+$/;
const originPath = /^\/(dashboard|quests|profile|workshops(?:\/[\w-]+(?:\/activities)?)?)$/;
const jobStatuses = new Set<JobStatus>(["queued", "running", "completed", "failed"]);

function readState(key: string): PracticeState {
  try {
    const data = JSON.parse(sessionStorage.getItem(key) ?? "null") as Partial<PracticeState> | null;
    const origins: PracticeState["origins"] = {};
    for (const [path, origin] of Object.entries(data?.origins ?? {}).slice(-40)) {
      const url = typeof origin?.href === "string" ? internalPath(origin.href) : null;
      if (!practicePath.test(path) || !url || !originPath.test(url.pathname) ||
        !Number.isFinite(origin.scroll) || origin.scroll < 0 || !activityPath.test(origin.activity)) continue;
      const view = origin.questMap;
      const questMap = view && ["all", "next", "completed"].includes(view.status) &&
        typeof view.search === "string" && typeof view.from === "string" && typeof view.to === "string" &&
        (typeof view.selected === "string" || view.selected === null) ? view : undefined;
      origins[path] = { ...origin, controlId: typeof origin.controlId === "string" ? origin.controlId : undefined,
        controlTop: Number.isFinite(origin.controlTop) ? origin.controlTop : undefined, questMap };
    }
    const job = data?.job;
    return { origins, job: typeof job?.id === "string" && /^[\w-]+$/.test(job.id) && jobStatuses.has(job.status)
      ? { id: job.id, status: job.status } : undefined };
  } catch {
    return emptyState;
  }
}

function routeKey(href: string) {
  const url = internalPath(href);
  return url ? url.pathname + (url.searchParams.size ? `?${url.searchParams}` : "") : null;
}

type PracticeNavigation = {
  exit: { href: string; label: string };
  restore: Origin | undefined;
  job: TrackedJob | undefined;
  captureLink: (event: MouseEvent<HTMLElement>) => void;
  captureActivity: (href: string, control?: HTMLElement | null) => void;
  setQuestMapView: (view: QuestMapView | undefined) => void;
  trackJob: (job: TrackedJob, activityHref?: string) => void;
  updateJob: (job: TrackedJob) => void;
  clearJob: (id: string) => void;
};

const PracticeContext = createContext<PracticeNavigation | null>(null);
export const useStudentPractice = () => useContext(PracticeContext);
export const questMapExit = { href: "/quests", label: "Quest Map" };

export function StudentPracticeNavigation({ ownerId, children }: { ownerId: string; children: ReactNode }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const key = `bytequest:practice-navigation:${ownerId}`;
  const route = pathname + (params.size ? `?${params}` : "");
  const [state, setState] = useState(emptyState);
  const live = useRef(emptyState);
  const questMap = useRef<QuestMapView | undefined>(undefined);
  const [visit, setVisit] = useState<{ route: string; path: string; restore?: Origin }>({ route, path: pathname });
  if (visit.route !== route) {
    const origin = state.origins[visit.path];
    setVisit({ route, path: pathname, restore: origin && routeKey(origin.href) === route ? origin : undefined });
  }

  useEffect(() => {
    live.current = readState(key);
    // Browser storage is only available after hydration.
    setState(live.current);
    function clear() {
      live.current = emptyState;
      questMap.current = undefined;
      setState(emptyState);
    }
    window.addEventListener("bytequest:auth-cleared", clear);
    return () => window.removeEventListener("bytequest:auth-cleared", clear);
  }, [key]);

  const change = useCallback((update: (previous: PracticeState) => PracticeState) => {
    const next = update(live.current);
    if (next === live.current) return;
    live.current = next;
    try { sessionStorage.setItem(key, JSON.stringify(next)); } catch { /* Continue in memory. */ }
    setState(next);
  }, [key]);

  const rememberOrigin = useCallback((path: string, origin: Origin) => {
    change((previous) => ({ ...previous, origins: Object.fromEntries([
      ...Object.entries(previous.origins).filter(([key]) => key !== path), [path, origin],
    ].slice(-40)) }));
  }, [change]);

  const captureActivity = useCallback((href: string, control?: HTMLElement | null) => {
    const target = internalPath(href);
    if (!target || !activityPath.test(target.pathname) || target.pathname === pathname) return;
    if (practicePath.test(pathname)) {
      const origin = live.current.origins[pathname];
      if (origin) rememberOrigin(target.pathname, origin);
      return;
    }
    if (!originPath.test(pathname)) return;
    const view = pathname === "/quests" ? questMap.current : undefined;
    rememberOrigin(target.pathname, {
      href: window.location.pathname + window.location.search + window.location.hash,
      scroll: Math.max(0, window.scrollY), controlId: control?.id || undefined,
      controlTop: control?.getBoundingClientRect().top,
      activity: target.pathname,
      questMap: view ? { ...view, datesOpen: Boolean(document.querySelector(".activity-date-filter[open]")) } : undefined,
    });
  }, [pathname, rememberOrigin]);

  function captureLink(event: MouseEvent<HTMLElement>) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const anchor = (event.target as Element).closest<HTMLAnchorElement>("a[href]");
    if (anchor && (!anchor.target || anchor.target === "_self")) captureActivity(anchor.getAttribute("href") ?? "", anchor);
  }

  const setQuestMapView = useCallback((view: QuestMapView | undefined) => { questMap.current = view; }, []);
  const trackJob = useCallback((job: TrackedJob, activityHref?: string) => {
    const origin = activityHref ? live.current.origins[activityHref] : undefined;
    if (origin) rememberOrigin(`/submissions/${job.id}`, origin);
    change((previous) => ({ ...previous, job }));
  }, [change, rememberOrigin]);
  const updateJob = useCallback((job: TrackedJob) => change((previous) => (
    previous.job?.id === job.id && previous.job.status !== job.status ? { ...previous, job } : previous
  )), [change]);
  const clearJob = useCallback((id: string) => change((previous) => (
    previous.job?.id === id ? { ...previous, job: undefined } : previous
  )), [change]);

  const origin = state.origins[pathname];
  const originUrl = origin ? internalPath(origin.href) : null;
  const exit = origin && originUrl ? { href: origin.href, label: originUrl.pathname === "/profile" ? "Progress" : pageLabel(originUrl.pathname) }
    : questMapExit;

  return <PracticeContext.Provider value={{ exit, restore: visit.restore, job: state.job, captureLink,
    captureActivity, setQuestMapView, trackJob, updateJob, clearJob }}>
    {children}
  </PracticeContext.Provider>;
}

export function StudentPracticeFocus() {
  const pathname = usePathname();
  const restore = useStudentPractice()?.restore;
  useEffect(() => {
    const main = document.getElementById("main-content");
    if (!main) return;
    const active = document.activeElement;
    let frame = 0;
    let timeout = 0;
    let previousLayout = "";

    function focusHeading() {
      const heading = main?.querySelector<HTMLElement>("h1") ?? main;
      heading?.setAttribute("tabindex", "-1");
      heading?.focus({ preventScroll: true });
    }

    function restorePosition(force = false) {
      if (!main || !restore) return;
      const selected = restore.controlId ? document.getElementById(restore.controlId) : null;
      const opener = selected && main.contains(selected) ? selected : Array.from(main.querySelectorAll<HTMLAnchorElement>("a[href]"))
        .find((anchor) => routeKey(anchor.getAttribute("href") ?? "") === restore.activity);
      if (pathname === "/quests") {
        if (!main.querySelector("[data-quest-return-ready]")) return;
      } else if (!force && !opener) return;
      const scrollTop = opener && restore.controlTop !== undefined
        ? window.scrollY + opener.getBoundingClientRect().top - restore.controlTop : restore.scroll;
      const scrollHeight = document.scrollingElement?.scrollHeight ?? document.documentElement.scrollHeight;
      // The selected preview can reserve a column after the list first mounts.
      // A scroll to an earlier, shorter layout would be clamped by the browser.
      if (!force && opener && scrollHeight - window.innerHeight + 1 < restore.scroll) return;
      const layout = `${scrollHeight}:${Math.round(scrollTop)}`;
      if (!force && layout !== previousLayout) {
        previousLayout = layout;
        frame = requestAnimationFrame(() => restorePosition());
        return;
      }
      cancelAnimationFrame(frame);
      clearTimeout(timeout);
      observer.disconnect();
      resize?.disconnect();
      if (document.activeElement !== active && document.activeElement !== document.body && document.activeElement !== main) return;
      window.scrollTo({ top: scrollTop, behavior: "instant" });
      if (opener) opener.focus({ preventScroll: true });
      else focusHeading();
    }

    function scheduleRestore() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => restorePosition());
    }
    const observer = new MutationObserver(scheduleRestore);
    const resize = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(scheduleRestore);
    if (restore) {
      observer.observe(main, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-quest-return-ready"] });
      resize?.observe(main);
      timeout = window.setTimeout(() => restorePosition(true), 2500);
      frame = requestAnimationFrame(() => restorePosition());
    } else {
      function focusWhenReady() {
        if (!main || window.location.hash || document.activeElement !== document.body) return;
        if (!main.querySelector("h1")) return;
        headings.disconnect();
        focusHeading();
      }
      const headings = new MutationObserver(focusWhenReady);
      headings.observe(main, { childList: true, subtree: true });
      frame = requestAnimationFrame(focusWhenReady);
      return () => { headings.disconnect(); cancelAnimationFrame(frame); };
    }
    return () => { observer.disconnect(); resize?.disconnect(); clearTimeout(timeout); cancelAnimationFrame(frame); };
  }, [pathname, restore]);
  return null;
}
