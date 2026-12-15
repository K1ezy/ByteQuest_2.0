import { chromium, expect, test, type Page } from "@playwright/test";
import { expectContentToFit } from "./containment";

const quizId = "9ba1b933-4fac-43a8-82c3-1bcf7673c950";
const studentId = "f0000000-0000-4000-8000-000000000001";
const identifier = "nested_function_".repeat(22);
const prompt = "Which reserved word is used to define a function in Python according to the excerpt?";
const quest = {
  id: quizId, title: "Python Defining and Calling Functions Assessment",
  activity_type: "quiz", language: "python", topic_concept: "Defining and calling functions",
  difficulty_level: 2, position: 9, xp_reward: 25, is_completed: false, next_up: true, added_at: "2026-11-25T10:00:00Z",
  quiz_questions: [
    { id: "prompt", prompt, options: [{ key: "a", text: `An answer containing the identifier ${identifier}` }, { key: "b", text: "def" }] },
    { id: "identifier", prompt: `What does the identifier ${identifier} represent in this example?`,
      options: [{ key: "a", text: "A function" }, { key: "b", text: "A module" }] },
  ],
};
const challenge = {
  id: "6b2a93e4-8df4-48ab-a2d8-859e53c30a55", title: "Double an input value", activity_type: "challenge",
  language: "python", topic_concept: "Functions", difficulty_level: 1, position: 10,
  xp_reward: 25, is_completed: false, pass_mark_percent: 75, added_at: "2026-11-26T10:00:00Z",
  problem_statement: `Write a program that doubles the input value. Use the example to check the result when the input is a whole number. ${identifier}`,
  starter_code: "print(8)", sample_cases: [{ stdin: "4", expected_stdout: "8" }],
};
const workshop = {
  id: "a12d2678-3065-4d67-9429-3a457cf149d3", name: "Python Workshop", language: "python",
  archived: false, activities: [challenge, quest].map((activity) => ({ activity_id: activity.id, added_at: activity.added_at })),
};

async function mockPracticePage(page: Page, enlarge = false) {
  await page.addInitScript(({ id, enlarge }) => {
    sessionStorage.setItem("sb-127-auth-token", JSON.stringify({
      access_token: "layout-test-token", refresh_token: "layout-test-refresh",
      expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id, email: "layout@example.test" },
    }));
    if (enlarge) document.addEventListener("DOMContentLoaded", () => {
      document.documentElement.style.fontSize = "200%";
    }, { once: true });
  }, { id: studentId, enlarge });
  await page.route("**/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/profile/me")) {
      return route.fulfill({ json: {
        id: studentId, role: "student", username: "layout-test", pseudonym_id: "layout-student",
        workshop_languages: ["python", "java"], xp_points: 0, current_level: 1,
      } });
    }
    if (path.endsWith("/quests")) {
      const detail = new URL(route.request().url()).searchParams.get("details_for");
      return route.fulfill({ json: detail ? [quest, challenge] : [challenge, quest] });
    }
    if (path.endsWith("/workshops")) return route.fulfill({ json: [workshop] });
    if (path.endsWith("/pilot/dashboard")) return route.fulfill({ json: {
      next_activity: { id: challenge.id, title: challenge.title, kind: "challenge" },
    } });
    if (path.endsWith(`/pilot/drafts/${challenge.id}`)) return route.fulfill({ json: null });
    if (path.endsWith(`/pilot/activities/${challenge.id}/hints`)) {
      return route.fulfill({ json: { remaining: 3, reviewed: [], ai_hints: [] } });
    }
    return route.abort();
  });
}

test.beforeEach(async ({ page }, info) => {
  await mockPracticePage(page, info.project.name === "large-text");
  await page.goto(`/quiz/${quizId}`);
});

test("prompts, options and navigation stay inside the question card", async ({ page }) => {
  const card = page.locator(".quiz-step-card");
  await expect(card.locator("#question-prompt")).toHaveText(prompt);
  const targets = [".quiz-step-header", "#question-prompt", ".quiz-option-radio-label", ".quiz-option-radio-label span", ".quiz-nav-actions button"];
  await expectContentToFit(page, card, targets);
  await page.getByRole("button", { name: "Next question" }).click();
  await expect(card.locator("#question-prompt")).toContainText(identifier);
  await expect(card.locator("#question-prompt")).toBeFocused();
  await expectContentToFit(page, card, targets);
});

test("long prompts, selected answers and submit controls stay inside review", async ({ page }) => {
  await page.getByRole("radio", { name: /An answer containing/ }).check();
  await page.getByRole("button", { name: /Review all/ }).click();
  const card = page.getByRole("region", { name: "Review before submitting" });
  await expect(card.getByRole("heading", { name: "Review before submitting" })).toBeFocused();
  await expect(card.locator(".answer-preview").first()).toContainText(identifier);
  await expectContentToFit(page, card, [
    ".quiz-step-header", ".notice", ".quiz-review-item", ".prompt-preview", ".answer-preview", "button",
  ]);
  await expect(card.getByRole("button", { name: "Submit quiz for grading" })).toBeDisabled();
  const recover = card.getByRole("button", { name: "Answer next unanswered question" });
  await recover.press("Enter");
  await expect(page.getByRole("radiogroup")).toContainText("A function");
  await expect(page.locator("#question-prompt")).toBeFocused();
});

async function submitPassingQuiz(
  page: Page,
  attemptId: string,
  xp: number,
  firstPass: boolean,
  beforeSubmit?: () => Promise<void>,
  includeReview = false,
) {
  await page.route("**/quests/submit-quiz", (route) => route.fulfill({ json: {
    attempt_id: attemptId, score_percentage: 100, is_successful: true, xp_awarded: xp,
    correct_answers: 2, total_questions: 2, first_practice_pass: firstPass,
    level_up: true, new_level: 2,
    ...(includeReview ? {
      question_feedback: [
        { question_id: "prompt", selected_option_key: "b", is_correct: true, explanation: "Python uses def to define functions." },
        { question_id: "identifier", selected_option_key: "a", is_correct: true, explanation: "The identifier names the function." },
      ],
    } : {}),
  } }), { times: 1 });
  await page.getByRole("radio", { name: /def/ }).check();
  await page.getByRole("button", { name: "Next question" }).click();
  await page.getByRole("radio", { name: /A function/ }).check();
  await page.getByRole("button", { name: "Review answers" }).click();
  await beforeSubmit?.();
  await page.getByRole("button", { name: "Submit quiz for grading" }).press("Enter");
  await expect(page.getByRole("heading", { name: "Quiz passed · 2 of 2 correct" })).toBeFocused();
}

test.describe("animated quiz success", () => {
  test.use({ contextOptions: { reducedMotion: "no-preference" } });

  for (const result of [
    { name: "fireworks", firstPass: true },
    { name: "repeat pass", firstPass: false },
  ]) {
    test(`${result.name} celebration stays inside the viewport and leaves controls usable`, async ({ page }, info) => {
      if (result.firstPass) await page.clock.install();
      await page.evaluate(() => {
        const proto = CanvasRenderingContext2D.prototype;
        const stroke = proto.stroke;
        const moveTo = proto.moveTo;
        const lineTo = proto.lineTo;
        const starts = new Set<number>();
        const launches = new Set<number>();
        let startX = 0, startY = 0, lines = 0;
        proto.moveTo = function (x, y) { startX = x; startY = y; lines = 0; return moveTo.call(this, x, y); };
        proto.lineTo = function (x, y) { lines++; return lineTo.call(this, x, y); };
        proto.stroke = function (...args: [] | [Path2D]) {
          if (this.canvas.classList.contains("celebration-canvas")) {
            if (lines === 2 && startY >= innerHeight - 4) [0.18, 0.82, 0.36, 0.66, 0.14, 0.88, 0.48, 0.28, 0.74].forEach((launch, index) => {
              if (Math.abs(startX - innerWidth * launch) < 2.5) launches.add(index);
            });
            if (lines === 1) [0.25, 0.75, 0.44, 0.59, 0.20, 0.82, 0.52, 0.34, 0.67].forEach((center, index) => {
              if (Math.abs(startX - innerWidth * center) < 2.5) starts.add(index);
            });
            this.canvas.dataset.rocketLaunches = String(launches.size);
            this.canvas.dataset.fireworkBursts = String(starts.size);
          }
          return Reflect.apply(stroke, this, args);
        };
      });
      await submitPassingQuiz(page, result.name, 0, result.firstPass,
        result.firstPass ? () => page.clock.pauseAt(Date.now() + 100) : undefined, result.firstPass);
      const canvas = page.locator(".celebration-canvas");
      await expect(canvas).toBeVisible();
      await expect(canvas).toHaveAttribute("aria-hidden", "true");
      await expect(canvas).toHaveAttribute("data-level", result.firstPass ? "full" : "small");
      await expect(canvas).toHaveCSS("pointer-events", "none");
      await expect(canvas).toHaveCSS("opacity", result.firstPass ? "0.78" : "1");
      const retry = page.getByRole("button", { name: "Retry quiz" });
      const card = page.locator(".quiz-step-card");
      await expect(card.getByText(/already earned the completion XP/)).toHaveCount(result.firstPass ? 0 : 1);
      await expectContentToFit(page, card, ["#quiz-result-heading", ".form-actions", ".form-actions > *"]);

      const inspectCanvasOver = (selector: string) => canvas.evaluate((element: HTMLCanvasElement, targetSelector: string) => {
        const context = element.getContext("2d")!;
        const target = document.querySelector(targetSelector)!.getBoundingClientRect();
        const scale = element.width / window.innerWidth;
        const left = Math.max(0, Math.round(target.left * scale));
        const top = Math.max(0, Math.round(target.top * scale));
        const width = Math.max(1, Math.min(element.width - left, Math.floor(target.width * scale)));
        const height = Math.max(1, Math.min(element.height - top, Math.floor(target.height * scale)));
        const hasInk = (pixels: Uint8ClampedArray) => pixels.some((value, index) => index % 4 === 3 && value > 0);
        return {
          visible: hasInk(context.getImageData(0, 0, element.width, element.height).data),
          overTarget: hasInk(context.getImageData(left, top, width, height).data),
        };
      }, selector);

      if (result.firstPass) {
        await expect(canvas).toHaveClass(/\bis-foreground\b/);
        await page.clock.runFor(200);
        await expect(canvas).toHaveAttribute("data-rocket-launches", /^[1-9]$/);
        await expect(canvas).toHaveAttribute("data-firework-bursts", "0");
        await page.screenshot({ path: info.outputPath("fireworks-launch.png") });
        await page.clock.runFor(860);
        await expect(canvas).toHaveAttribute("data-firework-bursts", /^[1-9]$/);
        await expect.poll(() => inspectCanvasOver(".quiz-step-card"), { intervals: [16, 32, 50], timeout: 550 })
          .toEqual({ visible: true, overTarget: true });
        await page.screenshot({ path: info.outputPath("fireworks-burst.png") });
        await page.clock.runFor(900);
        await expect(canvas).toHaveAttribute("data-rocket-launches", "9");
        await expect(canvas).toHaveAttribute("data-firework-bursts", "9");
        await expect.poll(() => inspectCanvasOver(".quiz-step-card"), { intervals: [16, 32, 50], timeout: 550 })
          .toEqual({ visible: true, overTarget: true });
        await page.screenshot({ path: info.outputPath("fireworks-spread.png") });
        const reviewButton = page.getByRole("button", { name: "Review this attempt" });
        await expect(canvas).toBeVisible();
        await expect(reviewButton).toBeEnabled();
        await reviewButton.scrollIntoViewIfNeeded();
        expect(await reviewButton.evaluate((button) => {
          const rect = button.getBoundingClientRect();
          return button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
        })).toBe(true);
        await reviewButton.click();
        await expect(page.getByRole("heading", { name: "Attempt review" })).toBeVisible();
        await expect(canvas).toHaveCount(0);
        await page.clock.resume();
        await page.getByRole("button", { name: "Back to results" }).click();
        await expect(page.getByRole("heading", { name: "Quiz passed · 2 of 2 correct" })).toBeVisible();
        await expect(canvas).toHaveCount(0);
      } else {
        await expect(canvas).not.toHaveClass(/\bis-foreground\b/);
        // Repeat passes stay clipped around the card so they never cross its heading.
        await expect.poll(() => inspectCanvasOver("#quiz-result-heading"), { intervals: [16, 32, 50], timeout: 550 })
          .toEqual({ visible: true, overTarget: false });
        expect(await canvas.getAttribute("data-firework-bursts")).toBeNull();
        await retry.click();
        await expect(page.getByRole("radiogroup")).toBeVisible();
        await expect(canvas).toHaveCount(0, { timeout: 3500 });
      }
    });
  }

  test("an already graded challenge celebrates on arrival and stays quiet after reload", async ({ page }) => {
    const jobId = "38fd1577-ce9e-4671-9172-dbf248ca969b";
    await page.route(`**/submission-jobs/${jobId}`, (route) => route.fulfill({ json: {
      id: jobId, activity_id: quizId, status: "completed", dry_run_only: false,
      error: null, created_at: new Date().toISOString(),
      result: {
        attempt_number: 2, xp_awarded: 0, first_practice_pass: true,
        evaluation: { is_successful: true, passed_test_cases: 3, total_test_cases: 3 },
      },
    } }));
    await page.goto(`/submissions/${jobId}`);
    const canvas = page.locator(".celebration-canvas");
    await expect(canvas).toBeVisible();
    await expect(canvas).toHaveClass(/\bis-foreground\b/);
    await expect(canvas).toHaveAttribute("data-level", "full");
    await expect(canvas).toHaveCSS("pointer-events", "none");
    await expect(canvas).toHaveCSS("opacity", "0.78");
    const card = page.getByRole("region", { name: "Submission result" });
    await expectContentToFit(page, card, ["h1", ".pilot-actions > *", ".submission-reference code"]);
    await expect.poll(async () => canvas.evaluate((element: HTMLCanvasElement) => {
      const context = element.getContext("2d")!;
      const target = document.querySelector('[aria-label="Submission result"]')!.getBoundingClientRect();
      const scale = element.width / window.innerWidth;
      const left = Math.max(0, Math.round(target.left * scale));
      const top = Math.max(0, Math.round(target.top * scale));
      const width = Math.max(1, Math.min(element.width - left, Math.floor(target.width * scale)));
      const height = Math.max(1, Math.min(element.height - top, Math.floor(target.height * scale)));
      const hasInk = (pixels: Uint8ClampedArray) => pixels.some((value, index) => index % 4 === 3 && value > 0);
      return {
        visible: hasInk(context.getImageData(0, 0, element.width, element.height).data),
        overCard: hasInk(context.getImageData(left, top, width, height).data),
      };
    }), { intervals: [50, 100], timeout: 2200 }).toEqual({ visible: true, overCard: true });
    await expect(canvas).toHaveCount(0, { timeout: 3500 });
    await page.reload();
    await expect(page.getByRole("heading", { name: "Challenge passed · 3 of 3 tests passed" })).toBeVisible();
    await expect(canvas).toHaveCount(0);
  });

  test("one browser claims a first coding pass across concurrent tabs and a browser restart", async ({ baseURL }, info) => {
    test.skip(info.project.name !== "desktop", "The storage claim is independent of viewport size.");
    const id = "7973344d-5dd1-4811-a550-d88a7075502d";
    const profile = info.outputPath("browser-profile");
    const launch = () => chromium.launchPersistentContext(profile, {
      baseURL, reducedMotion: "no-preference", executablePath: process.env.BQ_LAYOUT_BROWSER,
    });
    async function open(page: Page) {
      await mockPracticePage(page);
      await page.addInitScript(() => {
        const add = IDBObjectStore.prototype.add;
        IDBObjectStore.prototype.add = function (value, key) {
          const request = add.call(this, value, key);
          if (this.name === "results") {
            request.addEventListener("success", () => { document.documentElement.dataset.celebrationClaim = "accepted"; });
            request.addEventListener("error", () => { document.documentElement.dataset.celebrationClaim = request.error?.name; });
          }
          return request;
        };
      });
      await page.route(`**/submission-jobs/${id}`, (route) => route.fulfill({ json: {
        id, activity_id: challenge.id, status: "completed", dry_run_only: false,
        created_at: new Date().toISOString(), result: { first_practice_pass: true,
          evaluation: { is_successful: true, passed_test_cases: 3, total_test_cases: 3 },
        },
      } }));
      await page.goto(`/submissions/${id}`);
      await expect(page.getByRole("heading", { name: "Challenge passed · 3 of 3 tests passed" })).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("data-celebration-claim", /accepted|ConstraintError/);
      return page.locator("html").getAttribute("data-celebration-claim");
    }

    const first = await launch();
    try {
      const pages = [first.pages()[0], await first.newPage()];
      const outcomes = await Promise.all(pages.map(open));
      expect([...outcomes].sort()).toEqual(["ConstraintError", "accepted"]);
      await expect(pages[outcomes.indexOf("accepted")].locator(".celebration-canvas")).toBeVisible();
      await expect(pages[outcomes.indexOf("ConstraintError")].locator(".celebration-canvas")).toHaveCount(0);
    } finally {
      await first.close();
    }
    const reopened = await launch();
    try {
      const page = reopened.pages()[0];
      expect(await open(page)).toBe("ConstraintError");
      await expect(page.locator(".celebration-canvas")).toHaveCount(0);
    } finally {
      await reopened.close();
    }
  });
});

test("reduced motion uses a static solved badge that fits inside the result card", async ({ page }, info) => {
  await submitPassingQuiz(page, "reduced-motion", 25, true);
  const badge = page.getByText("✓ Solved!");
  await expect(badge).toBeVisible();
  await expect(badge).toHaveAttribute("aria-hidden", "true");
  await expect(badge).toHaveCSS("animation-name", "none");
  await expect(page.locator(".celebration-canvas")).toHaveCount(0);
  await expectContentToFit(page, page.locator(".quiz-step-card"), [
    ".practice-result-heading", ".solve-celebration-static", ".form-actions > *",
  ]);
  if (info.project.name === "desktop") {
    await page.screenshot({ path: info.outputPath("reduced-motion.png") });
  }
});

test("students can reset Quest Map filters, pass a quiz and keep practising", async ({ page }) => {
  await page.goto("/quests?language=python&category=lessons-review");
  await page.getByRole("searchbox").fill("functions");
  const status = page.getByRole("combobox", { name: "Completion status" });
  await status.selectOption("next");
  await page.getByText("Date added", { exact: true }).click();
  await page.getByLabel("From", { exact: true }).fill("2026-11-20");
  await page.getByRole("button", { name: "Apply dates" }).click();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page).toHaveURL(/\/quests$/);
  await expect(page.getByRole("searchbox")).toHaveValue("");
  await expect(status).toHaveValue("all");
  await expect(page.getByRole("button", { name: "All languages" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "All quests" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByLabel("From", { exact: true })).toHaveValue("");
  await expect(page.locator(".quest-grid-expanded article").first()).toHaveAttribute("id", `quest-${quizId}`);
  await expect(page.getByRole("heading", { name: challenge.title })).toBeVisible();
  await page.getByRole("link", { name: /Start next quiz/ }).press("Enter");

  await submitPassingQuiz(page, "first-practice-pass", 25, true);
  const result = page.getByRole("region", { name: /Quiz passed/ });
  const next = result.getByRole("link", { name: `Next up: ${challenge.title}` });
  const back = result.getByRole("link", { name: "Back to Quest Map" });
  await expect(next).toHaveClass(/button-outline/);
  await page.keyboard.press("Tab");
  await expect(back).toBeFocused();
  await expect(back).toHaveClass(/button-primary/);
  await page.keyboard.press("Tab");
  await expect(next).toBeFocused();
  await expect(result.getByText("+25 XP earned.")).toBeVisible();
  await result.getByRole("button", { name: "Retry quiz" }).press("Enter");
  await expect(page.locator("#question-prompt")).toBeFocused();
  await submitPassingQuiz(page, "repeat-practice-pass", 0, false);
  await expect(result.getByText(/already earned the completion XP/)).toBeVisible();
  await next.press("Enter");
  await expect(page.getByRole("heading", { name: challenge.title })).toBeVisible();
});

test("a student resumes an unfinished quiz and reviews the graded answers", async ({ page }) => {
  const explanation = `A function definition gives the function a name and describes the steps it runs. ${identifier}`;
  const keys: string[] = [];
  await page.route("**/quests/submit-quiz", (route) => {
    keys.push(route.request().headers()["idempotency-key"]);
    if (keys.length === 1) return route.abort();
    if (keys.length === 2) return route.fulfill({ body: '{"attempt_id":', contentType: "application/json" });
    return route.fulfill({ json: {
      attempt_id: "review-attempt", score_percentage: 50, is_successful: false, xp_awarded: 0, correct_answers: 1, total_questions: 2,
      question_feedback: [
        { question_id: "prompt", selected_option_key: "a", is_correct: false, explanation },
        { question_id: "identifier", selected_option_key: "a", is_correct: true, explanation: null },
      ],
    } });
  });
  await page.goto("/quests");
  await page.getByRole("link", { name: /Start next quiz/ }).click();
  await page.getByRole("radio", { name: /An answer containing/ }).check();
  await page.getByRole("link", { name: "Back to Quest Map", exact: true }).click();
  await page.getByRole("link", { name: "Resume quiz" }).press("Enter");
  await expect(page.locator("#question-prompt")).toContainText("represent in this example");
  await page.getByRole("radio", { name: /A function/ }).check();
  await page.getByRole("button", { name: "Review answers" }).press("Enter");
  await page.getByRole("button", { name: "Submit quiz for grading" }).press("Enter");
  await expect(page.getByRole("alert").filter({ hasText: "API is unavailable" })).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Submit quiz for grading" }).press("Enter");
  await expect(page.getByRole("alert").filter({ hasText: "quiz result could not be read" })).toBeVisible();
  await page.getByRole("button", { name: "Submit quiz for grading" }).press("Enter");
  await expect(page.getByRole("button", { name: "Review this attempt" })).toBeVisible();
  expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
  expect(keys[1]).toBe(keys[0]);
  expect(keys[2]).toBe(keys[0]);
  await expect(page.getByText(explanation)).toHaveCount(0);
  await page.getByRole("button", { name: "Review this attempt" }).press("Enter");
  const review = page.getByRole("region", { name: "Attempt review" });
  await expect(review.getByRole("heading", { name: "Attempt review" })).toBeFocused();
  await expect(review.getByText(explanation)).toBeVisible();
  await expect(review.getByText("Incorrect", { exact: true })).toBeVisible();
  await expectContentToFit(page, review, [".quiz-attempt-questions", ".quiz-attempt-question", ".quiz-attempt-explanation", ".form-actions > *"]);
  await review.getByRole("button", { name: "Back to results" }).press("Enter");
  await expect(page.getByRole("heading", { name: "Quiz not passed · 1 of 2 correct" })).toBeFocused();
  await page.getByRole("button", { name: "Retry quiz" }).press("Enter");
  await expect(page.getByRole("radio", { name: /An answer containing/ })).not.toBeChecked();
  await page.getByRole("radio", { name: /An answer containing/ }).check();
  await page.getByRole("button", { name: "Next question" }).press("Enter");
  await page.getByRole("radio", { name: /A function/ }).check();
  await page.getByRole("button", { name: "Review answers" }).press("Enter");
  await page.getByRole("button", { name: "Submit quiz for grading" }).press("Enter");
  await expect(page.getByRole("button", { name: "Review this attempt" })).toBeVisible();
  expect(keys[3]).toMatch(/^[0-9a-f-]{36}$/);
  expect(keys[3]).not.toBe(keys[0]);
});

test("Quest Map restores filters, preview, scroll and the opening link after a refresh", async ({ page }) => {
  const filler = Array.from({ length: 9 }, (_, index) => ({ ...quest, id: `earlier-quiz-${index}`,
    title: `Functions practice ${index + 1}`, next_up: false }));
  await page.route((url) => url.pathname.endsWith("/api/v1/quests") && !url.searchParams.has("details_for"),
    (route) => route.fulfill({ json: [...filler, { ...quest, next_up: false }] }));
  await page.goto("/quests?language=python&category=lessons-review");
  const search = page.getByRole("searchbox");
  await search.fill("functions");
  const status = page.getByRole("combobox", { name: "Completion status" });
  await status.selectOption("next");
  await page.getByText("Date added", { exact: true }).click();
  await page.getByLabel("From", { exact: true }).fill("2026-11-20");
  await page.getByRole("button", { name: "Apply dates" }).click();

  const card = page.locator(`#quest-${quizId}`);
  const preview = card.getByRole("button", { name: `Performance preview for ${quest.title}` });
  await preview.click();
  await expect(preview).toHaveAttribute("aria-expanded", "true");
  const launch = card.getByRole("link", { name: /Start quiz/ });
  await launch.focus();
  const scroll = await page.evaluate(() => window.scrollY);
  expect(scroll).toBeGreaterThan(0);
  await launch.press("Enter");
  await expect(page.getByRole("heading", { name: quest.title, exact: true, level: 1 })).toBeVisible();
  await page.reload();
  await page.getByRole("banner").getByRole("link", { name: "Back to Quest Map" }).press("Enter");

  await expect(page).toHaveURL(/\/quests\?language=python&category=lessons-review$/);
  await expect(search).toHaveValue("functions");
  await expect(status).toHaveValue("next");
  await expect(page.getByLabel("From", { exact: true })).toHaveValue("2026-11-20");
  await expect(preview).toHaveAttribute("aria-expanded", "true");
  await expect(launch).toBeFocused();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeCloseTo(scroll, -1);

  await launch.press("Enter");
  await expect(page).toHaveURL(`/quiz/${quizId}`);
  await page.goBack();
  await expect(search).toHaveValue("functions");
  await expect(launch).toBeFocused();

  await page.route("**/profile/me", (route) => route.fulfill({ json: {
    id: "f0000000-0000-4000-8000-000000000009", role: "student", username: "another-student",
    pseudonym_id: "another-student", workshop_languages: ["python"], xp_points: 0, current_level: 1,
  } }));
  await page.goto(`/quiz/${quizId}`);
  await expect(page.getByRole("heading", { name: quest.title, level: 1 })).toBeVisible();
  await expect(page.getByRole("banner").getByRole("link", { name: "Back to Quest Map" })).toHaveAttribute("href", "/quests");
});

test("official grading follows a student across screens and a reload without moving focus", async ({ page }) => {
  const jobId = "bfbc662b-3ca4-4cdc-bfe9-fe2108d00991";
  let finished = false;
  await page.route("**/submission-jobs", (route) => route.fulfill({ json: { id: jobId, status: "queued", dry_run_only: false } }));
  await page.route(`**/submission-jobs/${jobId}`, (route) => route.fulfill({ json: {
    id: jobId, activity_id: challenge.id, dry_run_only: false, status: finished ? "completed" : "running",
    created_at: new Date().toISOString(), result: finished ? { attempt_number: 1, xp_awarded: 20,
      pass_mark_percent: 75, evaluation: { score_percentage: 100, is_successful: true, passed_test_cases: 3, total_test_cases: 3 },
    } : null,
  } }));

  await page.goto("/quests?category=code-challenge");
  const start = page.getByRole("link", { name: /Start challenge/ });
  await start.press("Enter");
  await page.getByRole("button", { name: "Submit for grading" }).press("Enter");
  await expect(page.getByRole("heading", { name: "Grading in progress" })).toBeVisible();
  await expect(page.getByRole("banner").getByRole("link", { name: "Grading", exact: true })).toHaveCount(0);
  await page.getByRole("navigation", { name: "Student navigation" }).getByRole("link", { name: /Quest/ }).press("Enter");
  const grading = page.getByRole("banner").getByRole("link", { name: "Grading", exact: true });
  await expect(grading).toBeVisible();
  await page.reload();
  await expect(grading).toBeVisible();
  const progress = page.getByRole("navigation", { name: "Student navigation" }).getByRole("link", { name: "Progress" });
  await expect(progress).toHaveAttribute("href", "/profile?tab=activity");
  await progress.focus();
  finished = true;
  const ready = page.getByRole("banner").getByRole("link", { name: "Result ready" });
  await expect(ready).toBeVisible();
  await expect(progress).toBeFocused();
  await expect(page.getByRole("banner").getByRole("status")).toHaveText("Coding result ready.");
  await expectContentToFit(page, page.getByRole("banner"), [".bq-grading-indicator", ".bq-app-utilities"]);

  await ready.press("Enter");
  await expect(page.getByRole("heading", { name: "Challenge passed · 3 of 3 tests passed" })).toBeVisible();
  const result = page.getByRole("region", { name: "Submission result" });
  await expect(result.getByText("Pass mark 75%.")).toBeVisible();
  const back = result.getByRole("link", { name: "Back to Quest Map" });
  await expect(back).toHaveClass(/button-primary/);
  await back.press("Enter");
  await expect(page).toHaveURL(/\/quests\?category=code-challenge$/);
  await expect(start).toBeFocused();
  await expect(ready).toHaveCount(0);
});

test("expired and closed practice routes offer recovery without a new attempt", async ({ page }) => {
  await page.route((url) => url.pathname.endsWith("/api/v1/quests") && url.searchParams.has("details_for"), (route) => {
    const activity = new URL(route.request().url()).searchParams.get("details_for");
    return activity === challenge.id ? route.fulfill({ status: 401, json: { detail: "Session expired." } })
      : route.fulfill({ json: [{ ...quest, is_closed: true }] });
  });
  await page.goto(`/arena/${challenge.id}`);
  await expect(page.getByRole("link", { name: "Sign in again" })).toHaveAttribute("href",
    `/onboarding?mode=signin&redirect=${encodeURIComponent(`/arena/${challenge.id}`)}`);
  await page.goto(`/quiz/${quizId}`);
  await expect(page.getByRole("heading", { name: "Quiz closed for submissions" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Submit quiz/ })).toHaveCount(0);

  await page.route("**/submission-jobs/revoked-job", (route) => route.fulfill({ status: 404, json: { detail: "Not found." } }));
  await page.goto("/submissions/revoked-job");
  await expect(page.getByRole("heading", { name: "Submission unavailable" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Back to Quest Map" })).toHaveAttribute("href", "/quests");
});

test("an unavailable sample runner gives the editor back after the wait limit", async ({ page }) => {
  const queued = { id: "paused-sample", activity_id: challenge.id, status: "queued",
    dry_run_only: true, attempts: 0, worker_available: false };
  await page.route("**/submission-jobs", (route) => route.fulfill({ json: queued }));
  await page.route("**/submission-jobs/paused-sample", (route) => route.fulfill({ json: queued }));
  await page.clock.install();
  await page.goto(`/arena/${challenge.id}`);
  const run = page.getByRole("button", { name: "Run sample", exact: true });
  await run.click();
  const notice = page.locator(".arena-sample-pending .notice");
  await expect(notice.getByText(/code runner is temporarily offline/)).toBeVisible();
  await expectContentToFit(page, notice, ["p", "button"]);
  await page.clock.fastForward(121_000);
  await expect(page.getByText(/The sample run timed out/)).toBeVisible();
  await expect(run).toBeEnabled();
});

test("students can recover both types of Arena requests and return to the editor after a failed attempt", async ({ page }) => {
  const jobId = "bfbc662b-3ca4-4cdc-bfe9-fe2108d008ea";
  const evaluation = {
    is_successful: false, score_percentage: 50, passed_test_cases: 2, total_test_cases: 4,
    test_results: [{
      is_hidden: false, passed: false, error_category: "runtime_error",
      stderr: `ValueError: The submitted program did not convert the input to a number before multiplying. ${identifier}`,
    }],
  };
  let sampleRequests = 0;
  let officialRequests = 0;
  await page.route("**/submission-jobs", (route) => {
    const { dry_run_only: sample } = route.request().postDataJSON();
    if ((sample ? ++sampleRequests : ++officialRequests) === 1) {
      return route.fulfill({ status: 503, json: { detail: "The grading service is temporarily unavailable." } });
    }
    return route.fulfill({ json: sample
      ? { id: "sample-job", status: "completed", result: { evaluation: { is_successful: true, test_results: [] } } }
      : { id: jobId, status: "queued" } });
  });
  await page.route(`**/submission-jobs/${jobId}`, (route) => route.fulfill({ json: {
    id: jobId, activity_id: challenge.id, dry_run_only: false, status: "completed",
    created_at: new Date().toISOString(), result: { attempt_number: 1, xp_awarded: 0, evaluation },
  } }));

  await page.goto("/quests");
  await page.getByRole("link", { name: /Start challenge/ }).press("Enter");
  const actions = page.locator(".arena-actions");
  await expect(actions).toContainText("Pass mark 75%");
  await expectContentToFit(page, actions, [".arena-action", "button", ".arena-action p"]);
  // The brief is intentionally scrollable on desktop. Check the problem
  // section's containment inside that scroll area.
  await expectContentToFit(page, page.getByRole("region", { name: "Problem", exact: true }), [".arena-statement"]);
  const run = actions.getByRole("button", { name: "Run sample" });
  await expect(run).toBeEnabled();
  await run.press("Enter");
  const samples = page.getByRole("region", { name: "Sample results" });
  await samples.getByRole("button", { name: "Run sample again" }).press("Enter");
  await expect(samples.getByText("Practice run, no attempt recorded.")).toBeVisible();
  await actions.getByRole("button", { name: "Submit for grading" }).press("Enter");
  const retry = page.getByRole("button", { name: "Try submitting again" });
  await expect(retry).toBeVisible();
  await expectContentToFit(page, page.locator(".arena-submit-status"), ["p", "button"]);
  await retry.press("Enter");
  await expect(page.getByRole("heading", { name: "Challenge not passed · 2 of 4 tests passed" })).toBeVisible();
  const result = page.getByRole("region", { name: "Submission result" });
  await expectContentToFit(page, result, ["h1", ".pilot-actions > *", ".submission-reference code"]);
  await expect(result.getByRole("button", { name: "Compare with previous attempt" })).toBeVisible();
  const disclosure = result.getByText("View example case details");
  const error = result.getByLabel("Example error message");
  await expect(error).toBeHidden();
  await disclosure.press("Enter");
  await expect(error).toBeVisible();
  await expect(error).toContainText(identifier);
  await expectContentToFit(page, result, [".submission-feedback", ".submission-feedback pre", ".practice-result-actions > *"]);
  const editor = result.getByRole("link", { name: "Return to editor" });
  await expect(editor).toHaveClass(/button-primary/);
  await editor.press("Enter");
  await expect(page.getByRole("heading", { name: challenge.title })).toBeVisible();
  expect([sampleRequests, officialRequests]).toEqual([2, 2]);
});

test.describe("stacked Arena navigation", () => {
  test.use({ hasTouch: true });

  test("tracks the visible section and returns from sample results to the edited draft", async ({ page }) => {
    const viewport = page.viewportSize()!;
    await page.setViewportSize({ ...viewport, width: Math.min(viewport.width, 700) });
    await page.route("**/submission-jobs", (route) => route.fulfill({ json: {
      id: "sample-job", status: "completed", result: { evaluation: { is_successful: true, test_results: [] } },
    } }));
    await page.goto(`/arena/${challenge.id}#arena-results-title`);
    const nav = page.getByRole("navigation", { name: "Jump to section" });
    const resultsLink = nav.getByRole("link", { name: "Sample results", exact: true });
    const editorLink = nav.getByRole("link", { name: "Editor" });
    const editorSection = page.getByRole("region", { name: "Your code" });
    const editor = editorSection.getByRole("textbox", { name: /code editor/i });
    const resultsHeading = page.getByRole("heading", { name: "Sample results" });
    await expect(resultsLink).toHaveAttribute("aria-current", "location");
    await expect(resultsHeading).toBeInViewport();
    await expectContentToFit(page, nav, ["a"]);

    await editorLink.press("Enter");
    await expect(editorSection).toBeFocused();
    await expect(editorLink).toHaveAttribute("aria-current", "location");
    const draft = "value = int(input())\nprint(value * 2)";
    await expect(editor).toBeEditable();
    await editor.fill(draft);
    await editor.evaluate((element: HTMLTextAreaElement) => element.setSelectionRange(2, 6));
    const run = editorSection.getByRole("button", { name: "Run sample" });
    await run.press("Enter");
    const shortcut = editorSection.getByRole("link", { name: "View sample results" });
    await expect(shortcut).toBeVisible();
    await expect(run).toBeFocused();
    await shortcut.press("Enter");
    await expect(page).toHaveURL(/#arena-results-title$/);
    await expect(resultsHeading).toBeFocused();
    await expect(resultsLink).toHaveAttribute("aria-current", "location");
    await expect.poll(async () => (await resultsHeading.boundingBox())!.y).toBeGreaterThanOrEqual(
      (await nav.boundingBox())!.height - 1,
    );

    await page.goBack();
    await expect(page).toHaveURL(/#arena-editor$/);
    await expect(editorLink).toHaveAttribute("aria-current", "location");
    await page.goForward();
    await expect(resultsLink).toHaveAttribute("aria-current", "location");
    await editorLink.press("Enter");
    await expect(editorSection).toBeFocused();
    await expect(editor).toHaveValue(draft);
    expect(await editor.evaluate((element: HTMLTextAreaElement) => [element.selectionStart, element.selectionEnd])).toEqual([2, 6]);
    await editor.fill(`${draft}\n`);
    await expect(editorSection.getByRole("link", { name: "View previous sample results" })).toBeVisible();

    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await expect(nav.getByRole("link", { name: "Problem" })).toHaveAttribute("aria-current", "location");
    await expect(nav.locator('[aria-current="location"]')).toHaveCount(1);
  });
});

test("30-question quiz navigator pills wrap cleanly without overflow", async ({ page }) => {
  const longQuizId = "9ba1b933-4fac-43a8-82c3-1bcf7673c951";
  const longQuest = {
    ...quest,
    id: longQuizId,
    title: "Python Fundamentals Check",
    quiz_questions: Array.from({ length: 30 }, (_, i) => ({
      id: `q${i + 1}`,
      prompt: `Question ${i + 1}: What does Python evaluate for expression ${i + 1}?`,
      options: [
        { key: "A", text: `Option A for ${i + 1}` },
        { key: "B", text: `Option B for ${i + 1}` },
        { key: "C", text: `Option C for ${i + 1}` },
        { key: "D", text: `Option D for ${i + 1}` },
      ],
    })),
  };
  await page.route("**/api/v1/quests*", async (route) => {
    await route.fulfill({ json: [longQuest] });
  });
  await page.goto(`/quiz/${longQuizId}`);
  const card = page.locator(".quiz-step-card");
  await expect(card.locator(".quiz-question-jump")).toBeVisible();
  await expect(card.locator(".quiz-jump-pill")).toHaveCount(30);
  await expectContentToFit(page, card, [".quiz-step-header", ".quiz-question-jump", ".quiz-jump-pill", "#question-prompt"]);
  await card.getByRole("radio", { name: /Option A for 1/ }).check();
  await card.getByRole("button", { name: "Question 22 (unanswered)" }).click();
  await expect(card.locator("#question-prompt")).toContainText("Question 22:");
});
