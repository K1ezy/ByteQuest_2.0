export type CelebrationLevel = "none" | "small" | "full";
type Preset = Exclude<CelebrationLevel, "none"> | "sparkle";

interface Result {
  is_successful: boolean;
  xp_awarded?: number;
  level_up?: boolean;
  new_badges_unlocked?: readonly string[];
  dry_run_only?: boolean;
  source?: "exam";
}

export function celebrationFor(result: Result): { level: CelebrationLevel; sparkle: boolean } {
  if (!result.is_successful || result.dry_run_only || result.source === "exam") {
    return { level: "none", sparkle: false };
  }
  return {
    level: (result.xp_awarded ?? 0) > 0 ? "full" : "small",
    sparkle: Boolean(result.level_up || result.new_badges_unlocked?.length),
  };
}

export function claimCelebration(key: string): boolean {
  try {
    const storageKey = `bytequest:celebrated:${key}`;
    if (window.sessionStorage.getItem(storageKey) !== null) return false;
    window.sessionStorage.setItem(storageKey, "1");
  } catch {
    // A blocked store should not prevent feedback for this result.
  }
  return true;
}

const PALETTE = ["#7c3aed", "#10b981", "#f59e0b", "#a78bfa", "#34d399"];
const GOLD = "#f59e0b";
const PRESETS = {
  full: { count: 200, duration: 1800, speed: 630, delay: 100 },
  small: { count: 64, duration: 800, speed: 440, delay: 0 },
  sparkle: { count: 56, duration: 900, speed: 410, delay: 240 },
};

export interface CelebrationViewport {
  width: number;
  height: number;
  origin: { x: number; y: number };
}

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  shape: "paper" | "star";
  rotation: number;
  spin: number;
  age: number;
  lifetime: number;
  opacity: number;
}

export function createParticles(preset: Preset, viewport: CelebrationViewport, rng = Math.random): Particle[] {
  const { count, duration, speed, delay } = PRESETS[preset];
  const { width, height, origin } = viewport;
  return Array.from({ length: count }, (_, index) => {
    const left = index < count / 2;
    const spread = (rng() - 0.5) * 1.8;
    const angle = (preset === "full" ? (left ? -0.8 : -Math.PI + 0.8) : -Math.PI / 2) + spread;
    const velocity = speed * (0.45 + rng() * 0.55);
    return {
      x: preset === "full" ? width * (left ? 0.04 : 0.96) : origin.x,
      y: preset === "full" ? height * 0.68 : origin.y,
      vx: Math.cos(angle) * velocity,
      vy: Math.sin(angle) * velocity,
      size: preset === "sparkle" ? 5 + rng() * 4 : 7 + rng() * 6,
      color: preset === "sparkle" ? GOLD : PALETTE[Math.floor(rng() * PALETTE.length)],
      shape: preset === "sparkle" ? "star" : "paper",
      rotation: rng() * Math.PI,
      spin: (left ? -1 : 1) * (3 + rng() * 7),
      age: preset === "full" && left ? 0 : -delay * rng(),
      lifetime: duration * (0.8 + rng() * 0.2),
      opacity: 1,
    };
  });
}

export function stepParticles(particles: Particle[], dtMs: number): Particle[] {
  return particles.filter((particle) => {
    particle.age += dtMs;
    if (particle.age >= particle.lifetime) return false;
    if (particle.age <= 0) return true;

    const seconds = Math.min(dtMs, particle.age) / 1000;
    const drag = Math.exp(-1.5 * seconds);
    particle.vx *= drag;
    particle.vy = particle.vy * drag + 620 * seconds;
    particle.x += particle.vx * seconds;
    particle.y += particle.vy * seconds;
    particle.rotation += particle.spin * seconds;
    particle.opacity = Math.min(1, (1 - particle.age / particle.lifetime) / 0.38);
    return true;
  });
}
