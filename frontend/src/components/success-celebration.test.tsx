import { act, cleanup, render, screen } from "@testing-library/react";
import { StrictMode, useRef } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AccessibilityProvider, useAccessibility } from "./accessibility-provider";
import { SuccessCelebration } from "./success-celebration";

function Fixture({ level = "full" }: { level?: "none" | "full" }) {
  const originRef = useRef<HTMLDivElement>(null);
  const { togglePreference } = useAccessibility();
  return (
    <div ref={originRef}>
      <button onClick={() => togglePreference("reducedMotion")}>Reduce motion</button>
      <SuccessCelebration celebrationKey="quiz:1" level={level} sparkle originRef={originRef} />
    </div>
  );
}

function showCelebration(level?: "none" | "full") {
  return render(
    <StrictMode>
      <AccessibilityProvider><Fixture level={level} /></AccessibilityProvider>
    </StrictMode>,
  );
}

const canvas = () => document.querySelector("canvas.celebration-canvas");
const draw = {
  clearRect: vi.fn(), setTransform: vi.fn(), save: vi.fn(), translate: vi.fn(), rotate: vi.fn(),
  fillRect: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), lineTo: vi.fn(), closePath: vi.fn(), fill: vi.fn(),
  rect: vi.fn(), clip: vi.fn(),
};

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(draw as unknown as CanvasRenderingContext2D);
});

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("shows a decorative static Solved badge when ByteQuest Reduce Motion is enabled", () => {
  const view = showCelebration();
  act(() => screen.getByRole("button", { name: "Reduce motion" }).click());
  expect(screen.getByText("✓ Solved!").getAttribute("aria-hidden")).toBe("true");
  expect(canvas()).toBeNull();
  view.unmount();
  showCelebration();
  expect(screen.queryByText(/Solved!/)).toBeNull();
  act(() => screen.getByRole("button", { name: "Reduce motion" }).click());
});

it("shows the static badge when the OS requests reduced motion", () => {
  vi.stubGlobal("matchMedia", vi.fn(() => ({
    matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn(),
  })));
  showCelebration();
  expect(screen.getByText("✓ Solved!")).toBeTruthy();
  expect(canvas()).toBeNull();
});

it("draws on a decorative canvas, pauses while hidden and removes it after visible playback", () => {
  vi.useFakeTimers();
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  showCelebration();
  expect(canvas()?.getAttribute("aria-hidden")).toBe("true");
  act(() => vi.advanceTimersByTime(200));
  expect(draw.fillRect).toHaveBeenCalled();
  hidden.mockReturnValue(true);
  document.dispatchEvent(new Event("visibilitychange"));
  const frames = draw.clearRect.mock.calls.length;
  act(() => vi.advanceTimersByTime(4000));
  expect(draw.clearRect).toHaveBeenCalledTimes(frames);
  expect(canvas()).toBeTruthy();
  hidden.mockReturnValue(false);
  document.dispatchEvent(new Event("visibilitychange"));
  act(() => vi.advanceTimersByTime(2200));
  expect(canvas()).toBeNull();
});

it("only celebrates the first mount of a result, including in Strict Mode", () => {
  const first = showCelebration();
  expect(canvas()).toBeTruthy();
  first.unmount();
  showCelebration();
  expect(canvas()).toBeNull();
  expect(screen.queryByText(/Solved!/)).toBeNull();
});

it("clears the decorative canvas when 2D drawing is unavailable", () => {
  vi.useFakeTimers();
  vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(null);
  showCelebration();
  act(() => vi.advanceTimersByTime(32));
  expect(canvas()).toBeNull();
  expect(screen.getByRole("button", { name: "Reduce motion" })).toBeTruthy();
});

it("renders nothing for an ineligible result and leaves its key unclaimed", () => {
  showCelebration("none");
  expect(screen.queryByText(/Solved!/)).toBeNull();
  expect(canvas()).toBeNull();
  expect(sessionStorage.getItem("bytequest:celebrated:quiz:1")).toBeNull();
});
