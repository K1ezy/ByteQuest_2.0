import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import QuizView from "./quiz-view";
import { AccessibilityProvider } from "./accessibility-provider";

const { api, account } = vi.hoisted(() => ({ api: vi.fn(), account: { id: "student-one" } }));
vi.mock("@/lib/api", () => ({ apiRequest: api, getErrorMessage: String }));
vi.mock("@/components/app-shell", () => ({
  useShellProfile: () => ({ id: account.id, role: "student", workshop_languages: ["python"] }),
}));

window.localStorage.setItem("bytequest:a11y-motion", "true");

afterEach(() => {
  cleanup();
  window.sessionStorage.clear();
  api.mockReset();
  account.id = "student-one";
});

it("does not restore another account's answers when the active profile changes", async () => {
  api.mockResolvedValue([{
    id: "quiz", title: "Python basics", language: "python", activity_type: "quiz",
    quiz_questions: [{ id: "q1", prompt: "What is 2 + 2?", options: [{ key: "A", text: "4" }] }],
  }]);
  const quiz = <AccessibilityProvider><QuizView activityId="quiz" /></AccessibilityProvider>;
  const { rerender } = render(quiz);
  fireEvent.click(await screen.findByRole("radio", { name: /A.*4/ }));
  fireEvent.click(screen.getByRole("button", { name: "Review answers" }));
  account.id = "student-two";
  rerender(<AccessibilityProvider><QuizView activityId="quiz" /></AccessibilityProvider>);
  expect((await screen.findByRole<HTMLInputElement>("radio", { name: /A.*4/ })).checked).toBe(false);
  account.id = "student-one";
  rerender(<AccessibilityProvider><QuizView activityId="quiz" /></AccessibilityProvider>);
  expect(await screen.findByRole("heading", { name: "Review before submitting" })).toBeTruthy();
});

it.each([false, true])("a failed quiz keeps the previous completion state (%s)", async (completed) => {
  api.mockImplementation(async (path: string) => {
    if (path === "/quests?details_for=quiz") return [{
      id: "quiz", title: "Python basics", language: "python", activity_type: "quiz", is_completed: completed,
      quiz_questions: [{ id: "q1", prompt: "What is 2 + 2?", options: [{ key: "A", text: "3" }, { key: "B", text: "4" }] }],
    }];
    if (path === "/quests/submit-quiz") return {
      attempt_id: "failed-attempt", score_percentage: 0, is_successful: false, xp_awarded: 0,
      correct_answers: 0, total_questions: 1,
    };
    throw new Error(`Unexpected request to ${path}`);
  });
  render(<AccessibilityProvider><QuizView activityId="quiz" /></AccessibilityProvider>);
  fireEvent.click(await screen.findByRole("radio", { name: /A.*3/ }));
  fireEvent.click(screen.getByRole("button", { name: "Review answers" }));
  const review = screen.getByRole("region", { name: /review before submitting/i });
  fireEvent.click(within(review).getByRole("button", { name: /submit/i }));
  const heading = await screen.findByRole("heading", { name: "Quiz not passed · 0 of 1 correct" });
  expect(document.activeElement).toBe(heading);
  expect(screen.getByText(/Pass mark 75%/)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Retry quiz" }).classList).toContain("button-primary");
  expect(Boolean(screen.queryByText("✓ Completed"))).toBe(completed);
  expect(screen.queryByText(/Solved!/)).toBeNull();
  expect(sessionStorage.getItem("bytequest:celebrated:quiz:failed-attempt")).toBeNull();
});

it("celebrates a first quiz pass using the attempt ID from the result", async () => {
  api.mockResolvedValueOnce([{
    id: "quiz", title: "Python basics", language: "python", activity_type: "quiz",
    quiz_questions: [{ id: "q1", prompt: "What is 2 + 2?", options: [{ key: "A", text: "4" }] }],
  }, {
    id: "closed", title: "Closed challenge", language: "python", activity_type: "challenge", is_closed: true,
  }, {
    id: "next", title: "A follow-up challenge", language: "python", activity_type: "challenge",
  }]).mockResolvedValueOnce({
    attempt_id: "first-pass", score_percentage: 100, is_successful: true, xp_awarded: 25,
    correct_answers: 1, total_questions: 1,
  }).mockResolvedValueOnce({
    next_activity: { id: "next", title: "A follow-up challenge", kind: "challenge" },
  });
  render(<AccessibilityProvider><QuizView activityId="quiz" /></AccessibilityProvider>);
  fireEvent.click(await screen.findByRole("radio", { name: /A.*4/ }));
  fireEvent.click(screen.getByRole("button", { name: "Review answers" }));
  const review = screen.getByRole("region", { name: /review before submitting/i });
  fireEvent.click(within(review).getByRole("button", { name: /submit/i }));
  expect(await screen.findByText("✓ Solved!")).toBeTruthy();
  const next = await screen.findByRole("link", { name: "Next up: A follow-up challenge" });
  expect(next.getAttribute("href")).toBe("/arena/next");
  expect(next.classList).toContain("button-outline");
  expect(screen.getByRole("link", { name: "Back to Quest Map" }).classList).toContain("button-primary");
  expect(screen.getByRole("button", { name: "Retry quiz" }).classList).toContain("button-outline");
  expect(sessionStorage.getItem("bytequest:celebrated:quiz:first-pass")).toBe("1");
});

it("moves focus through review and directly to the first unanswered question", async () => {
  api.mockResolvedValueOnce([{
    id: "quiz", title: "Python basics", language: "python", activity_type: "quiz",
    quiz_questions: ["First question", "Second question"].map((prompt, index) => ({
      id: String(index), prompt, options: [{ key: "A", text: "An answer" }],
    })),
  }]);
  render(<AccessibilityProvider><QuizView activityId="quiz" /></AccessibilityProvider>);
  fireEvent.click(await screen.findByRole("radio", { name: /An answer/ }));
  fireEvent.click(screen.getByRole("button", { name: "Review all (1/2)" }));
  expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Review before submitting" }));
  expect((screen.getByRole("button", { name: "Submit quiz for grading" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Answer next unanswered question" }));
  expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Second question" }));
  expect(screen.getByRole("button", { name: "Review answers" })).toBeTruthy();
});

it("lets students review their graded choices and retry from the review", async () => {
  api.mockResolvedValueOnce([{
    id: "quiz", title: "Python basics", language: "python", activity_type: "quiz",
    quiz_questions: [{ id: "q1", prompt: "What is 2 + 2?", options: [{ key: "A", text: "3" }, { key: "B", text: "4" }] }],
  }]).mockResolvedValueOnce({
    attempt_id: "review-attempt", score_percentage: 0, is_successful: false, xp_awarded: 0,
    correct_answers: 0, total_questions: 1,
    question_feedback: [{ question_id: "q1", selected_option_key: "A", is_correct: false, explanation: "Count two more from two." }],
  });
  render(<AccessibilityProvider><QuizView activityId="quiz" /></AccessibilityProvider>);
  fireEvent.click(await screen.findByRole("radio", { name: /A.*3/ }));
  fireEvent.click(screen.getByRole("button", { name: "Review answers" }));
  fireEvent.click(screen.getByRole("button", { name: "Submit quiz for grading" }));
  fireEvent.click(await screen.findByRole("button", { name: "Review this attempt" }));
  const review = screen.getByRole("region", { name: "Attempt review" });
  expect(document.activeElement).toBe(within(review).getByRole("heading", { name: "Attempt review" }));
  expect(within(review).getByText("What is 2 + 2?")).toBeTruthy();
  expect(within(review).getByText("A. 3")).toBeTruthy();
  expect(within(review).getByText("Incorrect")).toBeTruthy();
  expect(within(review).getByText("Count two more from two.")).toBeTruthy();
  expect(within(review).queryByText("B. 4")).toBeNull();
  fireEvent.click(within(review).getByRole("button", { name: "Retry quiz" }));
  expect((screen.getByRole("radio", { name: /A.*3/ }) as HTMLInputElement).checked).toBe(false);
});
