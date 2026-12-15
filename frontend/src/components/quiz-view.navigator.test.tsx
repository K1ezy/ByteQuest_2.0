import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import QuizView from "./quiz-view";

const mocks = vi.hoisted(() => ({ apiRequest: vi.fn() }));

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
  window.sessionStorage.clear();
});

afterEach(() => {
  cleanup();
});

function makeQuiz(count: number) {
  return {
    id: "quiz-long",
    title: "Python Fundamentals Check",
    activity_type: "quiz",
    language: "python",
    topic_concept: "Fundamentals",
    difficulty_level: 1,
    sequence_order: 1,
    xp_reward: 100,
    is_completed: false,
    is_closed: false,
    quiz_questions: Array.from({ length: count }, (_, i) => ({
      id: `q${i + 1}`,
      prompt: `Prompt number ${i + 1}?`,
      options: [
        { key: "A", text: `Choice A${i + 1}` },
        { key: "B", text: `Choice B${i + 1}` },
      ],
    })),
  };
}

describe("QuizView question navigator", () => {
  it("renders numbered jump pills for longer quizzes, tracks answered status, and jumps directly", async () => {
    mocks.apiRequest.mockResolvedValueOnce([makeQuiz(20)]);
    render(<QuizView activityId="quiz-long" />);

    expect(await screen.findByText("Prompt number 1?")).toBeTruthy();
    const nav = screen.getByRole("navigation", { name: "Jump to question" });
    expect(nav.querySelectorAll("button")).toHaveLength(20);

    fireEvent.click(screen.getByRole("radio", { name: /Choice A1/ }));
    expect(screen.getByRole("button", { name: "Question 1 (answered)" }).className).toContain("is-answered");

    fireEvent.click(screen.getByRole("button", { name: "Question 14 (unanswered)" }));
    expect(await screen.findByText("Prompt number 14?")).toBeTruthy();
    expect(screen.getByText("Question 14 of 20")).toBeTruthy();
  });

  it("omits the jump strip for short quizzes under 6 questions", async () => {
    mocks.apiRequest.mockResolvedValueOnce([makeQuiz(3)]);
    render(<QuizView activityId="quiz-long" />);

    expect(await screen.findByText("Prompt number 1?")).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "Jump to question" })).toBeNull();
  });
});
