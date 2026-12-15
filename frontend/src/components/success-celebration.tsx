import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useAccessibility } from "@/components/accessibility-provider";
import { claimCelebration, claimFullCelebration, createParticles, flightPosition, stepParticles, type CelebrationLevel, type Particle } from "@/lib/celebration";

interface CelebrationProps {
  celebrationKey: string;
  level: CelebrationLevel;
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
  if (particle.shape === "rocket" && particle.flight) {
    const tail = flightPosition(particle.flight, particle.age - 95);
    const bend = flightPosition(particle.flight, particle.age - 45);
    context.globalAlpha = 0.86;
    context.strokeStyle = particle.color;
    context.lineWidth = particle.size;
    context.beginPath();
    context.moveTo(tail.x, tail.y);
    context.lineTo(bend.x, bend.y);
    context.lineTo(particle.x, particle.y);
    context.stroke();
    context.globalAlpha = 1;
    context.fillStyle = particle.color;
    context.fillRect(particle.x - particle.size, particle.y - particle.size, particle.size * 2, particle.size * 2);
    return;
  }

  if (particle.shape === "trail") {
    const trailTime = Math.min(0.068, particle.age / 1000);
    context.globalAlpha = particle.opacity;
    context.strokeStyle = particle.color;
    context.lineWidth = particle.size;
    context.beginPath();
    context.moveTo(particle.x - particle.vx * trailTime, particle.y - particle.vy * trailTime);
    context.lineTo(particle.x, particle.y);
    context.stroke();
    return;
  }

  context.save();
  context.translate(particle.x, particle.y);
  context.rotate(particle.rotation);
  context.globalAlpha = particle.opacity;
  context.fillStyle = particle.color;

  const thickness = particle.size * 0.65;
  context.fillRect(-particle.size / 2, -thickness / 2, particle.size, thickness);

  context.restore();
}

function ConfettiCanvas({ level, originRef }: Pick<CelebrationProps, "originRef"> & {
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
    const clipCard = level === "small";
    function measureCard() {
      if (clipCard) card = originRef.current?.getBoundingClientRect();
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
    const headerBottom = document.querySelector(".bq-app-topbar")?.getBoundingClientRect().bottom;
    let particles = createParticles(level, { width, height, origin, card, headerBottom });

    let frame = 0;
    let previous: number | undefined;
    let elapsed = 0;

    function stop() {
      cancelAnimationFrame(frame);
      document.removeEventListener("visibilitychange", schedule);
      window.removeEventListener("resize", resize);
      if (clipCard) window.removeEventListener("scroll", measureCard, true);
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
      drawing.lineCap = "round";
      if (clipCard && card) {
        // Repeat passes keep their small burst around the result card.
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

    const observer = clipCard && typeof ResizeObserver !== "undefined" ? new ResizeObserver(measureCard) : undefined;
    if (clipCard && originRef.current) observer?.observe(originRef.current);
    document.addEventListener("visibilitychange", schedule);
    window.addEventListener("resize", resize);
    if (clipCard) window.addEventListener("scroll", measureCard, { capture: true, passive: true });
    schedule();
    return stop;
  }, [level, originRef]);

  return finished ? null : createPortal(
    <canvas
      ref={canvasRef}
      className={level === "full" ? "celebration-canvas is-foreground" : "celebration-canvas"}
      data-level={level}
      aria-hidden="true"
    />,
    document.body,
  );
}

function ClaimableCelebration({ celebrationKey, level, originRef }: CelebrationProps & {
  level: Exclude<CelebrationLevel, "none">;
}) {
  const { preferences } = useAccessibility();
  const systemReducedMotion = useSyncExternalStore(
    subscribeToSystemMotion,
    () => window.matchMedia?.(MOTION_QUERY).matches ?? false,
    () => false,
  );
  const reduceMotion = preferences.reducedMotion || systemReducedMotion;
  const claim = useRef<Promise<boolean> | null>(null);
  const [claimed, setClaimed] = useState(false);
  const [showStatic, setShowStatic] = useState(false);

  useEffect(() => {
    // The same mounted result shares a claim across Strict Mode's effect replay.
    claim.current ??= level === "full"
      ? claimFullCelebration(celebrationKey)
      : Promise.resolve(claimCelebration(celebrationKey));
    let active = true;
    void claim.current.then((available) => { if (active) setClaimed(available); });
    return () => { active = false; };
  }, [celebrationKey, level]);

  if (!claimed) return null;
  // Once this result uses static feedback, a preference change cannot replay it.
  if (reduceMotion && !showStatic) setShowStatic(true);
  return reduceMotion || showStatic
    ? <span className="solve-celebration-static" aria-hidden="true">✓ Solved!</span>
    : <ConfettiCanvas level={level} originRef={originRef} />;
}

export function SuccessCelebration(props: CelebrationProps) {
  const { level, celebrationKey } = props;
  return level === "none" ? null : <ClaimableCelebration key={celebrationKey} {...props} level={level} />;
}
