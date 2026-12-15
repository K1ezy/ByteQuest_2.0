export type CelebrationLevel = "none" | "small" | "full";

interface Result {
  is_successful: boolean;
  first_practice_pass?: boolean;
  dry_run_only?: boolean;
  source?: "exam";
}

export function celebrationFor(result: Result): CelebrationLevel {
  if (!result.is_successful || result.dry_run_only || result.source === "exam") {
    return "none";
  }
  return result.first_practice_pass ? "full" : "small";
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

export async function claimFullCelebration(key: string): Promise<boolean> {
  // A unique key in a write transaction also arbitrates between simultaneous tabs.
  try {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = window.indexedDB.open("bytequest-celebrations", 1);
      let blocked = false;
      open.onupgradeneeded = () => { open.result.createObjectStore("results"); };
      open.onblocked = () => { blocked = true; reject(); };
      open.onerror = () => reject(open.error);
      open.onsuccess = () => { if (blocked) open.result.close(); else resolve(open.result); };
    });
    try {
      const saved = await new Promise<boolean>((resolve, reject) => {
        const transaction = database.transaction("results", "readwrite");
        const insert = transaction.objectStore("results").add(true, key);
        transaction.oncomplete = () => resolve(true);
        transaction.onabort = () => {
          if (insert.readyState === "done" && insert.error?.name === "ConstraintError") resolve(false);
          else reject(transaction.error);
        };
      });
      return saved && claimCelebration(key);
    } finally {
      database.close();
    }
  } catch {
    return claimCelebration(key);
  }
}

const PALETTE = ["#7c3aed", "#10b981", "#f59e0b", "#a78bfa", "#34d399"];
const FIREWORKS = [
  { launchX: 0.18, x: 0.25, y: 0.54 },
  { launchX: 0.82, x: 0.75, y: 0.49 },
  { launchX: 0.36, x: 0.44, y: 0.42 },
  { launchX: 0.66, x: 0.59, y: 0.46 },
  { launchX: 0.14, x: 0.20, y: 0.37 },
  { launchX: 0.88, x: 0.82, y: 0.39 },
  { launchX: 0.48, x: 0.52, y: 0.34 },
  { launchX: 0.28, x: 0.34, y: 0.48 },
  { launchX: 0.74, x: 0.67, y: 0.54 },
];
const ROCKET_FLIGHT_MS = 680;
const ROCKET_SPACING_MS = 145;

type Point = { x: number; y: number };
type Flight = { start: Point; end: Point; duration: number; straight?: boolean };

export interface CelebrationViewport {
  width: number;
  height: number;
  origin: Point;
  card?: { top: number; bottom: number; left: number; right: number };
  headerBottom?: number;
}

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  gravity: number;
  size: number;
  color: string;
  shape: "paper" | "trail" | "rocket";
  flight?: Flight;
  spread?: { x: number; lift: number; bottom: number };
  rotation: number;
  spin: number;
  age: number;
  lifetime: number;
  opacity: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function viewportTarget(height: number, headerBottom: number, x: number, y: number): Point {
  const top = clamp(headerBottom, 0, height);
  const margin = Math.min(48, (height - top) * 0.1);
  return { x, y: clamp(y, top + margin, height - margin) };
}

export function flightPosition({ start, end, duration, straight }: Flight, age: number): Point {
  const time = clamp(age / duration, 0, 1);
  const rise = 1 - (1 - time) ** 1.35;
  const xProgress = straight ? rise : time * time * (3 - 2 * time);
  return {
    x: start.x + (end.x - start.x) * xProgress,
    y: start.y + (end.y - start.y) * rise,
  };
}

export function createParticles(level: Exclude<CelebrationLevel, "none">, viewport: CelebrationViewport, rng = Math.random): Particle[] {
  const { width, height, origin } = viewport;
  const headerBottom = viewport.headerBottom ?? 0;
  const full = level === "full";
  const narrow = width <= 480;
  const count = full ? (narrow ? 210 : 340) : 64;
  const paper = Array.from({ length: count }, (_, index): Particle => {
    const left = index % 2 === 0;
    const inset = narrow ? 3 + rng() * 5 : width * (0.012 + rng() * 0.055);
    const start = full ? { x: left ? inset : width - inset, y: height - rng() * 6 } : origin;
    const flight = full ? {
      start,
      end: viewportTarget(height, headerBottom, width * (0.39 + rng() * 0.22), height * (0.40 + rng() * 0.16)),
      duration: 760 + rng() * 200,
    } : undefined;
    const spread = flight ? {
      x: width * ((left ? 0.03 : 0.53) + rng() * 0.44),
      lift: Math.min(height * (0.16 + rng() * 0.27), Math.max(0, flight.end.y - Math.max(0, headerBottom) - 12)),
      bottom: height * 1.04,
    } : undefined;
    const angle = -Math.PI / 2 + (rng() - 0.5) * 1.8;
    const speed = 380 * (0.45 + rng() * 0.55);
    return {
      ...start, flight, spread,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      gravity: 520,
      size: (narrow ? 5 : 7) + rng() * 6,
      color: PALETTE[Math.floor(rng() * PALETTE.length)],
      shape: "paper",
      rotation: rng() * Math.PI,
      spin: (left ? -1 : 1) * (2.4 + rng() * 5.6),
      age: full ? -(Math.floor(index / 2) % 3) * 65 - rng() * 75 : 0,
      lifetime: (full ? 2780 : 1050) * (0.84 + rng() * 0.16),
      opacity: 1,
    };
  });
  if (!full) return paper;

  const rays = narrow ? 26 : 44;
  const reach = Math.min(width, height) * (narrow ? 0.68 : 0.73);
  return paper.concat(FIREWORKS.flatMap((burst, wave) => {
    const peak = viewportTarget(height, headerBottom, width * burst.x, height * burst.y);
    const start = { x: width * burst.launchX, y: height - 2 };
    const delay = wave * ROCKET_SPACING_MS;
    const color = PALETTE[wave % PALETTE.length];
    const rocket: Particle = {
      ...start,
      flight: { start, end: peak, duration: ROCKET_FLIGHT_MS, straight: true },
      vx: 0, vy: 0, gravity: 0, size: narrow ? 2.2 : 3.2, color,
      shape: "rocket", rotation: 0, spin: 0, age: -delay, lifetime: ROCKET_FLIGHT_MS, opacity: 1,
    };
    const sparks = Array.from({ length: rays }, (_, index): Particle => {
      const angle = (index + rng() * 0.5) * 2 * Math.PI / rays;
      const speed = Math.min(440, reach * 0.85) * (0.55 + rng() * 0.45);
      return {
        ...peak,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        gravity: 105,
        size: (narrow ? 1 : 1.5) + rng() * 1.4,
        color: index % 4 === 0 ? PALETTE[(wave + 2) % PALETTE.length] : color,
        shape: "trail", rotation: 0, spin: 0,
        age: -delay - ROCKET_FLIGHT_MS,
        lifetime: 880 + rng() * 240,
        opacity: 1,
      };
    });
    return [rocket, ...sparks];
  }));
}

export function stepParticles(particles: Particle[], dtMs: number): Particle[] {
  return particles.filter((particle) => {
    particle.age += dtMs;
    if (particle.age >= particle.lifetime) return false;
    if (particle.age <= 0) return true;

    if (particle.flight) {
      const { flight, spread, age } = particle;
      if (spread && age > flight.duration) {
        const progress = (age - flight.duration) / (particle.lifetime - flight.duration);
        particle.x = flight.end.x + (spread.x - flight.end.x) * (1 - (1 - progress) ** 2);
        particle.y = flight.end.y - Math.sin(Math.PI * progress) * spread.lift
          + (spread.bottom - flight.end.y) * progress ** 2.35;
        particle.opacity = Math.min(1, (1 - progress) / 0.46);
      } else {
        const point = flightPosition(flight, age);
        particle.x = point.x;
        particle.y = point.y;
      }
      particle.rotation += particle.spin * dtMs / 1000;
      return true;
    }

    const seconds = Math.min(dtMs, particle.age) / 1000;
    const trail = particle.shape === "trail";
    const drag = Math.exp((trail ? -1.85 : -1.35) * seconds);
    particle.vx *= drag;
    particle.vy = particle.vy * drag + particle.gravity * seconds;
    particle.x += particle.vx * seconds;
    particle.y += particle.vy * seconds;
    particle.rotation += particle.spin * seconds;
    particle.opacity = Math.min(1, (1 - particle.age / particle.lifetime) / 0.38);
    return true;
  });
}
