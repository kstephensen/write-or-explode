/**
 * The 8-bit explosion when a draft is lost: a jagged pixel blast from where
 * you stopped typing, embers and paper scraps flying out, then smoke.
 *
 * Drawn on a low-resolution canvas scaled up with crisp edges, so every
 * "pixel" is a chunky block, in the palette of the logo.
 */

export const EXPLOSION_MS = 1300;

const WHITE = "#fffbe0";
const YELLOW = "#ffe040";
const ORANGE = "#ff8010";
const RED = "#e82818";
const DARK_RED = "#8a1410";
const OUTLINE = "#000000";
const SMOKE = "#3a3836";
const PAPER = "#f4ecd8";
const INK = "#8f8a82";

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  size: number;
  paper: boolean;
}

function reducedMotion(): boolean {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

/**
 * Play the explosion centred on (x, y) in viewport pixels. `onBlast` runs at
 * the moment of the blast (use it to remove the text). Resolves when done.
 */
export function explode(x: number, y: number, onBlast: () => void): Promise<void> {
  if (reducedMotion()) {
    onBlast();
    return Promise.resolve();
  }
  const cell = window.innerWidth < 600 ? 5 : 7;
  const cols = Math.ceil(window.innerWidth / cell);
  const rows = Math.ceil(window.innerHeight / cell);
  const canvas = document.createElement("canvas");
  canvas.className = "explosion";
  canvas.width = cols;
  canvas.height = rows;
  canvas.setAttribute("aria-hidden", "true");
  document.body.append(canvas);
  const ctx = canvas.getContext("2d")!;

  const ox = Math.round(x / cell);
  const oy = Math.round(y / cell);
  const maxR = Math.min(Math.max(cols, rows) * 0.32, 70);
  // Jagged outline: alternating long and short spikes, a little irregular.
  const spikes = 13;
  const spikeLen = Array.from({ length: spikes * 2 }, (_, i) => (i % 2 ? 0.62 : 1) * (0.88 + Math.random() * 0.24));
  const shape = (theta: number): number => {
    const t = ((theta / (2 * Math.PI)) * spikes * 2 + spikes * 2) % (spikes * 2);
    const i = Math.floor(t);
    const f = t - i;
    return spikeLen[i] * (1 - f) + spikeLen[(i + 1) % (spikes * 2)] * f;
  };

  const particles: Particle[] = [];
  for (let i = 0; i < 90; i++) {
    const a = Math.random() * Math.PI * 2;
    const v = 30 + Math.random() * 120;
    particles.push({ x: ox, y: oy, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 30, life: 0.45 + Math.random() * 0.75, size: Math.random() < 0.2 ? 2 : 1, paper: false });
  }
  for (let i = 0; i < 9; i++) {
    const a = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.6;
    const v = 45 + Math.random() * 70;
    particles.push({ x: ox, y: oy, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 1.2, size: 0, paper: true });
  }

  const screen = document.querySelector<HTMLElement>("#screen-writing");
  screen?.classList.add("shake");
  let blasted = false;

  return new Promise((resolve) => {
    const t0 = performance.now();
    const frame = (now: number) => {
      const t = Math.min(now - t0, EXPLOSION_MS);
      if (!blasted && t >= 60) {
        blasted = true;
        onBlast();
      }
      draw(t / 1000);
      if (t < EXPLOSION_MS) requestAnimationFrame(frame);
      else {
        canvas.remove();
        screen?.classList.remove("shake");
        if (!blasted) onBlast();
        resolve();
      }
    };
    requestAnimationFrame(frame);
  });

  function draw(s: number): void {
    ctx.clearRect(0, 0, cols, rows);
    // Blast: grows fast, cools from the outside in, then a hole of smoke eats it from the centre.
    const grow = 1 - Math.pow(1 - Math.min(1, s / 0.28), 3);
    const R = maxR * grow;
    const hole = s < 0.42 ? 0 : Math.min(1.1, (s - 0.42) / 0.5);
    const heat = Math.max(0, 1 - s / 0.9); // 1 = white hot
    if (R > 1 && hole < 1.1) {
      const r0 = Math.ceil(R + 2);
      for (let dy = -r0; dy <= r0; dy++) {
        for (let dx = -r0; dx <= r0; dx++) {
          const d = Math.hypot(dx, dy);
          const n = d / (R * shape(Math.atan2(dy, dx)));
          if (n > 1 + 1.2 / R) continue;
          let color: string | null;
          if (n > 1) color = OUTLINE;
          else if (n < hole) color = n > hole - 0.12 && (dx + dy) % 2 === 0 ? SMOKE : null;
          else if (n < 0.3 * heat) color = WHITE;
          else if (n < 0.55 * heat + 0.1) color = YELLOW;
          else if (n < 0.8) color = ORANGE;
          else color = s > 0.8 ? DARK_RED : RED;
          if (!color) continue;
          ctx.fillStyle = color;
          ctx.fillRect(ox + dx, oy + dy, 1, 1);
        }
      }
    }
    // Embers and paper scraps.
    for (const p of particles) {
      if (s > p.life) continue;
      const px = Math.round(p.x + p.vx * s);
      const py = Math.round(p.y + p.vy * s + 70 * s * s);
      if (p.paper) {
        const tumble = Math.floor(s * 8) % 2 === 0;
        const w = tumble ? 4 : 5;
        const h = tumble ? 5 : 4;
        ctx.fillStyle = OUTLINE;
        ctx.fillRect(px - 1, py - 1, w + 2, h + 2);
        ctx.fillStyle = PAPER;
        ctx.fillRect(px, py, w, h);
        ctx.fillStyle = INK;
        if (tumble) {
          ctx.fillRect(px + 1, py + 1, 2, 1);
          ctx.fillRect(px + 1, py + 3, 2, 1);
        } else {
          ctx.fillRect(px + 1, py + 1, 1, 2);
          ctx.fillRect(px + 3, py + 1, 1, 2);
        }
      } else {
        const age = s / p.life;
        // Flicker out at the end instead of fading: no alpha in 8-bit.
        if (age > 0.75 && Math.floor(s * 30) % 2 === 0) continue;
        ctx.fillStyle = age < 0.3 ? YELLOW : age < 0.6 ? ORANGE : RED;
        ctx.fillRect(px, py, p.size, p.size);
      }
    }
  }
}
