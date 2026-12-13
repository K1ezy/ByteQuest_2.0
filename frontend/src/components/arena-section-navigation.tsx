import { useEffect, useRef, useState, type MouseEvent } from "react";

const sections = [
  { id: "arena-problem-title", label: "Problem" },
  { id: "arena-editor", label: "Editor" },
  { id: "arena-results-title", label: "Sample results" },
] as const;

type SectionId = typeof sections[number]["id"];
export const ARENA_RESULTS_HREF = "#arena-results-title";
const STACKED_LAYOUT = "(max-width: 1023px)";

export function focusArenaSection(event: MouseEvent<HTMLAnchorElement>) {
  if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const target = document.getElementById(event.currentTarget.hash.slice(1));
  target?.focus({ preventScroll: true });
}

export function ArenaSectionNavigation() {
  const navRef = useRef<HTMLElement>(null);
  const [active, setActive] = useState<SectionId>(sections[0].id);

  useEffect(() => {
    const nav = navRef.current;
    const page = nav?.closest<HTMLElement>(".arena-page");
    if (!nav || !page) return;

    const layout = window.matchMedia?.(STACKED_LAYOUT);
    if (!layout) return;
    const targets = sections.map(({ id }) => document.getElementById(id));
    let frame = 0;
    let requestedSection: SectionId | undefined;
    let anchoredPosition: { id: SectionId; y: number } | undefined;

    function fragmentSection() {
      return sections.find(({ id }) => window.location.hash === `#${id}`)?.id;
    }

    function update() {
      frame = 0;
      if (!layout.matches || !nav || !page) return;

      const bar = nav.getBoundingClientRect();
      page.style.setProperty("--arena-jump-height", `${bar.height}px`);
      const y = window.scrollY;
      if (y <= 0) {
        // A previous fragment or focus event can arrive while scrolling back to the top.
        requestedSection = undefined;
        anchoredPosition = undefined;
        setActive(sections[0].id);
        return;
      }
      if (requestedSection) {
        // A short final section can share the same reachable scroll position
        // as the editor. Honor an explicit jump until the page scrolls again.
        anchoredPosition = { id: requestedSection, y };
        requestedSection = undefined;
      }
      if (anchoredPosition && Math.abs(y - anchoredPosition.y) <= 2) {
        setActive(anchoredPosition.id);
        return;
      }
      anchoredPosition = undefined;

      const readingLine = bar.bottom + 12;
      let current: SectionId = sections[0].id;
      for (const [index, target] of targets.entries()) {
        if (target && target.getBoundingClientRect().top <= readingLine) current = sections[index].id;
      }
      const last = targets[targets.length - 1];
      const canScroll = document.documentElement.scrollHeight > window.innerHeight;
      const atBottom = canScroll && Math.ceil(y + window.innerHeight) >= document.documentElement.scrollHeight;
      if (atBottom && last && last.getBoundingClientRect().top < window.innerHeight) current = sections[sections.length - 1].id;
      setActive(current);
    }

    function schedule() {
      if (!frame) frame = requestAnimationFrame(update);
    }

    function trackFragment() {
      requestedSection = fragmentSection();
      anchoredPosition = undefined;
      schedule();
    }

    function trackTargetFocus(event: FocusEvent) {
      const target = sections.find((_, index) => targets[index] === event.target);
      if (target) {
        requestedSection = target.id;
        schedule();
      }
    }

    // The Arena loads its anchors after fetching the activity. Restore an
    // incoming fragment once they exist, then leave history navigation native.
    update();
    const initial = sections.findIndex(({ id }) => id === fragmentSection());
    if (layout.matches && initial !== -1) {
      targets[initial]?.scrollIntoView({ block: "start", behavior: "instant" });
      trackFragment();
    }

    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(schedule);
    observer?.observe(nav);
    const workspace = page.querySelector(".arena-workspace");
    if (workspace) observer?.observe(workspace);
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    window.addEventListener("hashchange", trackFragment);
    page.addEventListener("focusin", trackTargetFocus);
    return () => {
      observer?.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("hashchange", trackFragment);
      page.removeEventListener("focusin", trackTargetFocus);
      page.style.removeProperty("--arena-jump-height");
    };
  }, []);

  return (
    <nav ref={navRef} className="arena-jump" aria-label="Jump to section">
      {sections.map(({ id, label }) => (
        <a key={id} href={`#${id}`} aria-current={id === active ? "location" : undefined} onClick={focusArenaSection}>
          {label}
        </a>
      ))}
    </nav>
  );
}
