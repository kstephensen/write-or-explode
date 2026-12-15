/**
 * The streak card: opens from the streak line on the home page. Four figures (streak, longest
 * streak, words written, drafts finished and exploded), then a grid of the last 26 weeks, one
 * cell per day, shaded by words kept, with a pixel crown in the best day. Point at a day to read
 * it in the line underneath.
 */
import type { ChartCell, ChartData } from "./stats";

const DAY_LABELS = ["Mon", "", "Wed", "", "Fri", "", ""];

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

const plural = (n: number, one: string) => `${n.toLocaleString()} ${n === 1 ? one : `${one}s`}`;

function dateLabel(day: string, opts: Intl.DateTimeFormatOptions): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, opts);
}

/** "Tue, Dec 9 · 820 words · 2 finished, 1 exploded", or "Tue, Dec 9 · nothing written". */
function dayDetail(c: ChartCell): string {
  const date = dateLabel(c.day, { weekday: "short", month: "short", day: "numeric" });
  if (!c.finished && !c.exploded) return `${date} · nothing written`;
  const runs = [c.finished && `${c.finished} finished`, c.exploded && `${c.exploded} exploded`].filter(Boolean).join(", ");
  return `${date} · ${plural(c.words, "word")} · ${runs}`;
}

function restingDetail(data: ChartData): string {
  if (!data.best) return "No finished drafts in the last 26 weeks yet.";
  return `Best day: ${plural(data.best.words, "word")}, ${dateLabel(data.best.day, { month: "short", day: "numeric" })}`;
}

/** The day note, with the crown beside it whenever it's about the best day. */
function showDetail(detail: HTMLElement, text: string, best: boolean): void {
  detail.textContent = text;
  if (best) detail.prepend(el("span", "crown"));
}

function figure(value: string, label: string): HTMLElement {
  const f = el("div", "stats-fig");
  f.append(el("strong", "", value), el("span", "", label));
  return f;
}

export function renderStatsCard(root: HTMLElement, data: ChartData): void {
  const figures = el("div", "stats-figs");
  figures.append(
    figure(data.currentStreak.toLocaleString(), "day streak"),
    figure(data.longestStreak.toLocaleString(), "longest streak"),
    figure(data.words.toLocaleString(), "words written"),
    figure(`${data.finished.toLocaleString()} · ${data.exploded.toLocaleString()}`, "finished · exploded"),
  );

  // One grid: a column of day names, then a column per week; a row of month names, then a row per weekday.
  const heat = el("div", "heat");
  heat.setAttribute("role", "img");
  heat.setAttribute(
    "aria-label",
    `Last 26 weeks: ${plural(data.words, "word")} written on ${plural(data.weeks.flat().filter((c) => c.words > 0).length, "day")}. ${restingDetail(data)}`,
  );
  DAY_LABELS.forEach((label, row) => {
    if (!label) return;
    const l = el("span", "heat-day", label);
    l.style.gridRow = String(row + 2);
    heat.append(l);
  });
  for (const m of data.months) {
    const l = el("span", "heat-month", m.label);
    l.style.gridColumn = `${m.week + 2} / span 3`;
    heat.append(l);
  }
  const cells = new Map<string, ChartCell>();
  data.weeks.forEach((week, w) =>
    week.forEach((c, d) => {
      const cell = el("span", "heat-cell");
      cell.dataset.day = c.day;
      cell.dataset.level = String(c.level);
      if (c.exploded && !c.finished) cell.classList.add("exploded");
      if (c.day === data.today) cell.classList.add("today");
      if (c.day === data.best?.day) cell.classList.add("best");
      cell.style.gridColumn = String(w + 2);
      cell.style.gridRow = String(d + 2);
      cells.set(c.day, c);
      heat.append(cell);
    }),
  );

  const detail = el("span", "heat-detail");
  const rest = () => showDetail(detail, restingDetail(data), !!data.best);
  rest();
  heat.addEventListener("mouseover", (e) => {
    const day = (e.target as HTMLElement).dataset.day;
    const c = day ? cells.get(day) : undefined;
    if (!c) rest();
    else if (c.day === data.best?.day) showDetail(detail, `${dayDetail(c)} · best day`, true);
    else showDetail(detail, dayDetail(c), false);
  });
  heat.addEventListener("mouseleave", rest);

  const legend = el("span", "heat-legend");
  legend.setAttribute("aria-hidden", "true");
  legend.append("Less");
  for (let i = 0; i <= 4; i++) {
    const s = el("span", "heat-cell");
    s.dataset.level = String(i);
    legend.append(s);
  }
  legend.append("More");
  const boom = el("span", "heat-cell exploded");
  boom.dataset.level = "0";
  legend.append(boom, "exploded");

  const foot = el("div", "heat-foot");
  foot.append(detail, legend);
  root.replaceChildren(figures, heat, foot);
}
