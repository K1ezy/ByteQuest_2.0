import { afterEach, expect, it, vi } from "vitest";
import { celebrationFor, claimCelebration, createParticles, stepParticles } from "./celebration";

afterEach(() => {
  vi.restoreAllMocks();
  sessionStorage.clear();
});

it.each([
  { is_successful: false, xp_awarded: 30 },
  { is_successful: true, dry_run_only: true },
  { is_successful: true, source: "exam" as const },
])("excludes ineligible results even when accompanied by a reward", (result) => {
  expect(celebrationFor({ ...result, level_up: true })).toEqual({ level: "none", sparkle: false });
});

it.each([
  [{ xp_awarded: 30 }, "full", false],
  [{ xp_awarded: 0 }, "small", false],
  [{}, "small", false],
  [{ xp_awarded: 30, level_up: true }, "full", true],
  [{ xp_awarded: 0, new_badges_unlocked: ["First Steps"] }, "small", true],
  [{ xp_awarded: 0, new_badges_unlocked: [] }, "small", false],
] as const)("chooses the burst and sparkle for %j", (rewards, level, sparkle) => {
  expect(celebrationFor({ ...rewards, is_successful: true })).toEqual({ level, sparkle });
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

const viewport = { width: 800, height: 600, origin: { x: 123, y: 234 } };

it.each([["full", 200], ["small", 64], ["sparkle", 56]] as const)(
  "creates %s with %i particles that fade and expire",
  (preset, count) => {
    let particles = createParticles(preset, viewport, () => 0.5);
    expect(particles).toHaveLength(count);
    const initial = { ...particles[0] };
    if (preset === "full") {
      expect(particles.at(-1)?.x).toBeGreaterThan(initial.x);
    } else {
      expect([initial.x, initial.y]).toEqual([123, 234]);
    }
    if (preset === "sparkle") {
      expect(particles.every(({ color, shape }) => color === "#f59e0b" && shape === "star")).toBe(true);
    }
    particles = stepParticles(particles, 128);
    expect(particles[0].y).toBeLessThan(initial.y);
    expect(particles[0].vy).toBeGreaterThan(initial.vy);
    expect(particles[0].rotation).not.toBe(initial.rotation);
    for (let time = 128; time < 3000; time += 16) {
      particles = stepParticles(particles, 16);
      if (time === (preset === "full" ? 1408 : 624)) {
        expect(particles[0].opacity).toBeLessThan(1);
      }
    }
    expect(particles).toEqual([]);
  },
);
