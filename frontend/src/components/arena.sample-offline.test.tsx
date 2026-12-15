import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Arena from "./arena";

const mocks = vi.hoisted(() => ({ apiRequest: vi.fn(), push: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push }),
}));

vi.mock("@monaco-editor/react", () => ({
  default: ({ value, onChange }: { value: string; onChange?: (v: string) => void }) => (
    <textarea aria-label="Code editor" value={value} onChange={(e) => onChange?.(e.target.value)} />
  ),
  loader: { config: vi.fn() },
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  apiRequest: mocks.apiRequest,
}));

vi.mock("@/components/app-shell", () => ({
  useShellProfile: () => ({ id: "student-1", role: "student" }),
  useFocusOrigin: () => ({ href: "/quests", label: "Quest Map" }),
}));

beforeEach(() => {
  mocks.apiRequest.mockReset();
  mocks.push.mockReset();
  window.sessionStorage.clear();
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
});

const challengeQuest = {
  id: "chal-1",
  title: "Normalize Categories",
  activity_type: "challenge",
  language: "python",
  topic_concept: "Strings",
  difficulty_level: 2,
  sequence_order: 1,
  xp_reward: 50,
  is_completed: false,
  is_closed: false,
  problem_statement: "Normalize labels.",
  starter_code: "print(1)\n",
  sample_cases: [{ stdin: "1\nLogin\n", expected_stdout: "1" }],
};

describe("Arena offline code runner recovery", () => {
  it("immediately warns when the grading worker is offline and lets the student stop waiting", async () => {
    mocks.apiRequest.mockImplementation(async (path: string, init?: RequestInit) => {
      if (path.startsWith("/quests")) return [challengeQuest];
      if (path.startsWith("/pilot/drafts/")) return null;
      if (path.includes("/hints")) return { remaining: 5, reviewed: [], ai_hints: [] };
      if (path === "/submission-jobs" && init?.method === "POST") {
        return {
          id: "job-offline-1",
          activity_id: "chal-1",
          dry_run_only: true,
          status: "queued",
          attempts: 0,
          result: null,
          error: null,
          worker_available: false,
        };
      }
      return {};
    });

    render(<Arena activityId="chal-1" />);
    const runBtn = await screen.findByRole("button", { name: "Run sample" });
    fireEvent.click(runBtn);

    expect(await screen.findByText(/The code runner is temporarily offline/i)).toBeTruthy();
    const stopBtn = screen.getByRole("button", { name: "Stop waiting" });
    fireEvent.click(stopBtn);

    expect(screen.queryByRole("button", { name: "Stop waiting" })).toBeNull();
    expect(screen.getByRole("button", { name: "Run sample" })).toBeTruthy();
  });
});
