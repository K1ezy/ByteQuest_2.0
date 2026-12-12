import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useAccessibility } from "@/components/accessibility-provider";
import { claimCelebration, createParticles, stepParticles, type CelebrationLevel, type Particle } from "@/lib/celebration";

interface CelebrationProps {
  celebrationKey: string;
  level: CelebrationLevel;
  sparkle: boolean;
  originRef: RefObject<HTMLElement | null>;
}

const MOTION_QUERY = "(prefers-reduced-motion: reduce)";
const HARD_STOP_MS = 3000;

function subscribeToSystemMotion(callback: () => void) {
  const media = window.matchMedia?.(MOTION_QUERY);
  media?.addEventListener?.("change", callback);
  return () => media?.removeEventListener?.("change", callback);
}

function drawParticle(context: CanvasRenderingContext2D, particle: Particle) {
  context.save();
  context.translate(particle.x, particle.y);
  context.rotate(particle.rotation);
  context.globalAlpha = particle.opacity;
  context.fillStyle = particle.color;

  if (particle.shape === "star") {
    context.beginPath();
    for (let point = 0; point < 8; point++) {
      const angle = point * Math.PI / 4;
      const radius = point % 2 === 0 ? particle.size : particle.size * 0.28;
      context.lineTo(Math.cos(angle) * radius, Math.sin(angle) * radius);
    }
    context.closePath();
    context.fill();
  } else {
    const thickness = particle.size * 0.65;
    context.fillRect(-particle.size / 2, -thickness / 2, particle.size, thickness);
  }

  context.restore();
}

function ConfettiCanvas({ level, sparkle, originRef }: Pick<CelebrationProps, "sparkle" | "originRef"> & {
  level: Exclude<CelebrationLevel, "none">;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [finished, setFinished] = useState(false);

  useEffect(() => {
    if (!canvasRef.current) return;
    const canvas = canvasRef.current;
    let context: CanvasRenderingContext2D | null = null;
    try {
      context = canvas.getContext("2d");
    } catch {
      // Some environments expose canvas without a 2D implementation.
    }
    if (!context) {
      const frame = requestAnimationFrame(() => setFinished(true));
      return () => cancelAnimationFrame(frame);
    }
    const drawing = context;
    let width = 0;
    let height = 0;
    let card: DOMRect | undefined;
    function measureCard() {
      card = originRef.current?.getBoundingClientRect();
    }
    function resize() {
      width = window.innerWidth;
      height = window.innerHeight;
      const scale = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      drawing.setTransform(scale, 0, 0, scale, 0, 0);
      measureCard();
    }
    resize();

    const origin = {
      x: Math.min(width, Math.max(0, card ? card.left + card.width / 2 : width / 2)),
      y: Math.min(height, Math.max(0, card ? card.top : height * 0.6)),
    };
    const viewport = { width, height, origin };
    let particles = createParticles(level, viewport);
    if (sparkle) particles.push(...createParticles("sparkle", viewport));

    let frame = 0;
    let previous: number | undefined;
    let elapsed = 0;

    function stop() {
      cancelAnimationFrame(frame);
      document.removeEventListener("visibilitychange", schedule);
      window.removeEventListener("resize", resize);
      window.removeEventListener("scroll", measureCard, true);
      observer?.disconnect();
    }

    function tick(now: number) {
      const step = previous === undefined ? 0 : now - previous;
      previous = now;
      elapsed += step;
      particles = stepParticles(particles, step);
      if (particles.length === 0 || elapsed >= HARD_STOP_MS) {
        stop();
        setFinished(true);
        return;
      }
      drawing.clearRect(0, 0, width, height);
      drawing.save();
      if (card) {
        // Clip the bursts to the space around the result so moving particles
        // never cover its text or actions, including on a narrow screen.
        drawing.beginPath();
        drawing.rect(0, 0, width, height);
        const left = Math.max(0, card.left);
        const top = Math.max(0, card.top);
        drawing.rect(left, top, Math.max(0, Math.min(width, card.right) - left), Math.max(0, Math.min(height, card.bottom) - top));
        drawing.clip("evenodd");
      }
      for (const particle of particles) {
        if (particle.age >= 0) drawParticle(drawing, particle);
      }
      drawing.restore();
      frame = requestAnimationFrame(tick);
    }

    function schedule() {
      cancelAnimationFrame(frame);
      previous = undefined;
      if (!document.hidden) frame = requestAnimationFrame(tick);
    }

    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(measureCard);
    if (originRef.current) observer?.observe(originRef.current);
    document.addEventListener("visibilitychange", schedule);
    window.addEventListener("resize", resize);
    window.addEventListener("scroll", measureCard, { capture: true, passive: true });
    schedule();
    return stop;
  }, [level, originRef, sparkle]);

  return finished ? null : createPortal(
    <canvas ref={canvasRef} className="celebration-canvas" aria-hidden="true" />,
    document.body,
  );
}

function ClaimableCelebration({ celebrationKey, level, sparkle, originRef }: CelebrationProps & {
  level: Exclude<CelebrationLevel, "none">;
}) {
  const { preferences } = useAccessibility();
  const systemReducedMotion = useSyncExternalStore(
    subscribeToSystemMotion,
    () => window.matchMedia?.(MOTION_QUERY).matches ?? false,
    () => false,
  );
  const reduceMotion = preferences.reducedMotion || systemReducedMotion;
  const claim = useRef<boolean | null>(null);
  const [claimed, setClaimed] = useState(false);
  const [showStatic, setShowStatic] = useState(false);

  useEffect(() => {
    // Keep the result of the storage claim across Strict Mode's effect replay.
    claim.current ??= claimCelebration(celebrationKey);
    setClaimed(claim.current);
  }, [celebrationKey]);

  if (!claimed) return null;
  // Once this result uses static feedback, a preference change cannot replay it.
  if (reduceMotion && !showStatic) setShowStatic(true);
  return reduceMotion || showStatic
    ? <span className="solve-celebration-static" aria-hidden="true">✓ Solved!</span>
    : <ConfettiCanvas level={level} sparkle={sparkle} originRef={originRef} />;
}

export function SuccessCelebration(props: CelebrationProps) {
  const { level, celebrationKey } = props;
  return level === "none" ? null : <ClaimableCelebration key={celebrationKey} {...props} level={level} />;
}
