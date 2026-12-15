/** Fraction of the grace period after which the warning fade begins. */
export const WARN_AT = 0.4;

/**
 * 0 while idle time is under WARN_AT of the grace period, then rises
 * linearly to 1 at the deadline.
 */
export function dangerLevel(idleMs: number, graceMs: number, warnAt = WARN_AT): number {
  if (graceMs <= 0) return 1;
  const start = graceMs * warnAt;
  if (idleMs <= start) return 0;
  return Math.min(1, (idleMs - start) / (graceMs - start));
}

export interface IdleTimerOptions {
  graceMs: number;
  /** Called every tick while running, with idle time and danger level (0–1). */
  onTick: (idleMs: number, danger: number) => void;
  /** Called once when idle time reaches the grace period. The timer is already stopped. */
  onTimeout: () => void;
  intervalMs?: number;
  now?: () => number;
}

/**
 * Polls (10×/second by default) how long it has been since the last input.
 * Polling, rather than a single setTimeout, lets the UI fade smoothly and
 * keeps working when the tab is throttled.
 */
export class IdleTimer {
  private handle: ReturnType<typeof setInterval> | null = null;
  private lastInput = 0;
  private readonly opts: Required<IdleTimerOptions>;

  constructor(opts: IdleTimerOptions) {
    this.opts = { intervalMs: 100, now: () => Date.now(), ...opts };
  }

  get running(): boolean {
    return this.handle !== null;
  }

  start(): void {
    this.stop();
    this.lastInput = this.opts.now();
    this.handle = setInterval(() => this.tick(), this.opts.intervalMs);
  }

  /** Register an input: resets the idle clock. */
  poke(): void {
    this.lastInput = this.opts.now();
  }

  stop(): void {
    if (this.handle !== null) clearInterval(this.handle);
    this.handle = null;
  }

  idleMs(): number {
    return this.opts.now() - this.lastInput;
  }

  private tick(): void {
    const idle = this.idleMs();
    if (idle >= this.opts.graceMs) {
      this.stop();
      this.opts.onTimeout();
      return;
    }
    this.opts.onTick(idle, dangerLevel(idle, this.opts.graceMs));
  }
}
