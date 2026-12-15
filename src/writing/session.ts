import type { Settings } from "../setup/settings";
import { wordCount } from "../lib/text";

export type Phase = "ready" | "writing" | "lost" | "won";

/**
 * One drafting attempt. Holds the draft in memory only: nothing here is
 * persisted until the session is won.
 */
export class Session {
  phase: Phase = "ready";
  text = "";
  startedAt: number | null = null;
  endedAt: number | null = null;

  constructor(
    readonly settings: Settings,
    private readonly now: () => number = () => Date.now(),
  ) {}

  get active(): boolean {
    return this.phase === "ready" || this.phase === "writing";
  }

  /** Record the editor's current text. The first input starts the clock. */
  input(text: string): void {
    if (!this.active) return;
    if (this.phase === "ready") {
      this.phase = "writing";
      this.startedAt = this.now();
    }
    this.text = text;
  }

  elapsedMs(): number {
    if (this.startedAt === null) return 0;
    return (this.endedAt ?? this.now()) - this.startedAt;
  }

  words(): number {
    return wordCount(this.text);
  }

  /** Progress toward the goal, 0–1. */
  progress(): number {
    const s = this.settings;
    const p = s.goalType === "minutes" ? this.elapsedMs() / (s.minutes * 60_000) : this.words() / s.words;
    return Math.min(1, Math.max(0, p));
  }

  goalMet(): boolean {
    return this.phase === "writing" && this.progress() >= 1;
  }

  lose(): void {
    this.phase = "lost";
    this.text = "";
    this.endedAt = this.now();
  }

  win(): void {
    this.phase = "won";
    this.endedAt = this.now();
  }
}
