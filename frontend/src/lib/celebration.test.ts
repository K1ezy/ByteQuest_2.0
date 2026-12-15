import { afterEach, expect, it, vi } from "vitest";
import { celebrationFor, claimCelebration, claimFullCelebration, createParticles, stepParticles } from "./celebration";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

it.each([
  { is_successful: false },
  { is_successful: true, dry_run_only: true },
  { is_successful: true, source: "exam" as const },
])("excludes ineligible results even when accompanied by a reward", (result) => {
  expect(celebrationFor({ ...result, first_practice_pass: true })).toBe("none");
});

it.each([
  [{ first_practice_pass: true, xp_awarded: 0 }, "full"],
  [{ first_practice_pass: false, new_badges_unlocked: ["First Steps"] }, "small"],
  [{ xp_awarded: 50, level_up: true }, "small"],
] as const)("chooses the celebration independently of rewards for %j", (result, level) => {
  expect(celebrationFor({ is_successful: true, ...result })).toBe(level);
});

it("claims each result once per tab", () => {
  expect(claimCelebration("quiz:1")).toBe(true);
  expect(sessionStorage.getItem("bytequest:celebrated:quiz:1")).toBe("1");
  expect(claimCelebration("quiz:1")).toBe(false);
  expect(claimCelebration("job:1")).toBe(true);
});

it("allows the celebration when session storage is blocked", () => {
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("Access denied", "SecurityError");
  });
  expect(claimCelebration("quiz:blocked")).toBe(true);
});

it("uses the same-tab guard when IndexedDB is unavailable", async () => {
  vi.stubGlobal("indexedDB", undefined);
  await expect(claimFullCelebration("quiz:unavailable")).resolves.toBe(true);
  await expect(claimFullCelebration("quiz:unavailable")).resolves.toBe(false);
});

const viewport = { width: 800, height: 600, origin: { x: 123, y: 234 } };

it.each([[800, 340, 44], [320, 210, 26]])(
  "converges bottom-corner confetti, fans it outward, and aims nine rockets straight to mid-screen at width %i",
  (width, confettiCount, rays) => {
    const card = { top: 240, bottom: 560, left: width * 0.035, right: width * 0.965 };
    const expectedBursts = [
      { x: 0.25, y: 0.54 }, { x: 0.75, y: 0.49 }, { x: 0.44, y: 0.42 },
      { x: 0.59, y: 0.46 }, { x: 0.20, y: 0.37 }, { x: 0.82, y: 0.39 },
      { x: 0.52, y: 0.34 }, { x: 0.34, y: 0.48 }, { x: 0.67, y: 0.54 },
    ];
    let particles = createParticles("full", { ...viewport, width, card, headerBottom: 64 }, () => 0.5);
    expect(particles).toHaveLength(confettiCount + 9 * (rays + 1));
    const [left, right] = particles;
    expect(left.x).toBeLessThan(width * 0.05);
    expect(right.x).toBeGreaterThan(width * 0.95);
    expect(left.y).toBeGreaterThan(590);
    expect(right.y).toBeGreaterThan(590);
    const rockets = particles.filter((p) => p.shape === "rocket");
    expect(rockets.map((p) => -p.age)).toEqual([0, 145, 290, 435, 580, 725, 870, 1015, 1160]);
    for (const [wave, rocket] of rockets.entries()) {
      const burst = particles.filter((p) => p.shape === "trail" && p.age === rocket.age - rocket.lifetime);
      expect(burst).toHaveLength(rays);
      expect(rocket.y).toBeGreaterThan(590);
      expect(rocket.flight?.end.x).toBeCloseTo(width * expectedBursts[wave].x, 5);
      expect(rocket.flight?.end.y).toBeCloseTo(viewport.height * expectedBursts[wave].y, 5);
      expect(burst.every((p) => p.x === rocket.flight?.end.x && p.y === rocket.flight.end.y)).toBe(true);
      expect(burst.some((p) => p.vx < 0)).toBe(true);
      expect(burst.some((p) => p.vx > 0)).toBe(true);
    }
    particles = stepParticles(particles, 300);
    expect(rockets[0].y).toBeLessThan(480);
    const { start, end } = rockets[0].flight!;
    const cross = (rockets[0].x - start.x) * (end.y - start.y) - (rockets[0].y - start.y) * (end.x - start.x);
    expect(Math.abs(cross)).toBeLessThan(1e-6);
    particles = stepParticles(particles, 600);
    expect(Math.abs(left.x - width * 0.5)).toBeLessThan(width * 0.015);
    expect(Math.abs(right.x - width * 0.5)).toBeLessThan(width * 0.015);
    expect(Math.abs(left.y - viewport.height * 0.48)).toBeLessThan(5);
    const meetingY = left.y;
    particles = stepParticles(particles, 680);
    expect(left.x).toBeLessThan(width * 0.4);
    expect(right.x).toBeGreaterThan(width * 0.6);
    expect(left.y).toBeLessThan(meetingY);
    particles = stepParticles(particles, 820);
    expect(left.y).toBeGreaterThan(meetingY);
    particles = stepParticles(particles, 600);
    expect(particles).toEqual([]);
  },
);

it("keeps the small canvas burst paper-only and anchored to the result", () => {
  const paper = createParticles("small", viewport, () => 0.5);
  expect(paper).toHaveLength(64);
  expect(paper.every((p) => p.x === viewport.origin.x && p.y === viewport.origin.y && p.shape === "paper")).toBe(true);
  expect(stepParticles(paper, 1051)).toEqual([]);
});
