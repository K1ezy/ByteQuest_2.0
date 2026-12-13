"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { ApiError, apiRequest } from "@/lib/api";
import { useStudentPractice } from "./student-practice-navigation";

export function StudentGradingIndicator() {
  const practice = useStudentPractice();
  const pathname = usePathname();
  const [announcement, setAnnouncement] = useState<{ id: string; text: string }>();
  const id = practice?.job?.id;
  const status = practice?.job?.status;
  const update = practice?.updateJob;
  const clear = practice?.clearJob;
  const href = id ? `/submissions/${id}` : null;
  const away = pathname !== href;
  const pending = status === "queued" || status === "running";

  useEffect(() => {
    if (!id || !pending || !away || !update || !clear) return;
    const jobId = id;
    const publishStatus = update;
    const endTracking = clear;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let request: AbortController | undefined;
    let delay = 1500;
    let stopped = false;

    function pause() {
      clearTimeout(timer);
      request?.abort();
      request = undefined;
    }

    async function check() {
      if (stopped || document.hidden || !navigator.onLine) return;
      const controller = new AbortController();
      request = controller;
      let wait = delay;
      try {
        const job = await apiRequest<{ id: string; status: "queued" | "running" | "completed" | "failed"; dry_run_only: boolean }>(
          `/submission-jobs/${jobId}`, { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (!job || job.id !== jobId || job.dry_run_only) { endTracking(jobId); return; }
        publishStatus({ id: jobId, status: job.status });
        if (job.status === "completed" || job.status === "failed") {
          setAnnouncement({ id: jobId, text: job.status === "completed" ? "Coding result ready." : "Grading interrupted." });
          return;
        }
        delay = Math.min(8000, Math.round(delay * 1.4));
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError) {
          if (error.status === 401) return;
          if (error.status === 403 || error.status === 404) { endTracking(jobId); return; }
          wait = Math.max(6000, (error.retryAfterSeconds ?? 0) * 1000);
        } else wait = 6000;
      }
      timer = setTimeout(check, wait);
    }

    function resume() {
      pause();
      if (!document.hidden && navigator.onLine) void check();
    }

    resume();
    window.addEventListener("online", resume);
    window.addEventListener("offline", pause);
    document.addEventListener("visibilitychange", resume);
    return () => {
      stopped = true;
      pause();
      window.removeEventListener("online", resume);
      window.removeEventListener("offline", pause);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [id, pending, away, update, clear]);

  return <>
    {href && away && <Link href={href} className="bq-grading-indicator">
      {pending ? "Grading" : status === "failed" ? "Grading interrupted" : "Result ready"}
    </Link>}
    <span className="sr-only" role="status" aria-atomic="true">{away && announcement?.id === id ? announcement?.text : ""}</span>
  </>;
}
