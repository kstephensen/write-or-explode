import type { Session } from "./session";
import { formatDuration } from "../lib/text";

const plural = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

export function statusText(session: Session): string {
  const s = session.settings;
  const words = session.words();
  const elapsed = formatDuration(session.elapsedMs());
  if (s.goalType === "minutes") {
    return `${plural(words, "word", "words")} · ${elapsed} of ${s.minutes} min`;
  }
  return `${words.toLocaleString()} / ${plural(s.words, "word", "words")} · ${elapsed}`;
}

export class ProgressView {
  constructor(
    private readonly bar: HTMLElement,
    private readonly fill: HTMLElement,
    private readonly status: HTMLElement,
  ) {}

  render(session: Session): void {
    const pct = Math.round(session.progress() * 1000) / 10;
    this.fill.style.width = `${pct}%`;
    this.bar.setAttribute("aria-valuenow", String(Math.floor(pct)));
    const text = statusText(session);
    if (this.status.textContent !== text) this.status.textContent = text;
  }
}
