/**
 * Dev panel: a small "DEV" pill in the bottom-left corner that opens a few shortcuts for seeing the
 * end of a run without writing one. Only `npm run dev` loads this: main.ts calls it behind
 * `import.meta.env.DEV`, so production builds leave it (and its styles) out.
 *
 * - Results page: the Done page with a sample draft, typos included for Auto-fix and Review. It's
 *   saved like any finished draft, so a reload keeps it until you export it or start a new draft.
 * - Win now / Lose now: end the run being written through the real win and loss paths (stats,
 *   explosion and all). They need a run in progress, so they wait for the first keystroke.
 */
import { $ } from "../app/dom";
import type { CompletedDraft } from "../done/draft";
import { wordCount } from "../lib/text";

const SAMPLE_TEXT = [
  "Teh morning started like any other. The brwon dog by the door was asleep, and the kettle was kindo f warm.",
  "Marguerite had a wierd feeling about the letter. She read it twice, then a third tiem, and put it back in its envelope.",
  "By noon the rain had stopped. She walked to the harbour, where the boats sat low in the water and nobody was in a hurry to go anywhere.",
].join("\n");

function sampleDraft(): CompletedDraft {
  return {
    text: SAMPLE_TEXT,
    title: "The letter",
    completedAt: new Date().toISOString(),
    elapsedMs: 9 * 60_000 + 42_000,
    words: wordCount(SAMPLE_TEXT),
  };
}

export interface DevPanelDeps {
  /** Show a finished draft on the Done page. */
  showDone: (d: CompletedDraft) => void;
  /** End the run in progress as a win or a loss. */
  finish: (won: boolean) => void;
}

const CSS = `
.dev-panel { position: fixed; left: 12px; bottom: 12px; z-index: 1000; font: var(--pop-font); color: var(--pop-color); cursor: auto; }
.dev-panel button { font: inherit; color: inherit; cursor: pointer; }
.dev-pill { padding: 3px 8px; border: var(--pop-border); border-radius: 999px; background: var(--pop-bg); letter-spacing: 0.08em; font-size: 11px; opacity: 0.6; }
.dev-pill:hover, .dev-panel.open .dev-pill { opacity: 1; color: var(--fg); }
.dev-menu { position: absolute; left: 0; bottom: calc(100% + 6px); min-width: 230px; padding: 4px; border: var(--pop-border); border-radius: var(--pop-radius); background: var(--pop-bg); box-shadow: var(--pop-shadow); display: grid; }
.dev-menu[hidden] { display: none; }
.dev-menu button { white-space: nowrap; text-align: left; padding: 5px 8px; border: 0; border-radius: 4px; background: none; }
.dev-menu button:hover:not(:disabled) { background: var(--line); color: var(--fg); }
.dev-menu button:disabled { color: var(--fg-faint); cursor: default; }
.dev-menu .dev-hint { padding: 4px 8px 2px; font-size: 11px; color: var(--fg-faint); }
`;

export function installDevPanel(deps: DevPanelDeps): void {
  const style = document.createElement("style");
  style.textContent = CSS;
  document.head.append(style);

  const panel = document.createElement("div");
  panel.className = "dev-panel";
  panel.innerHTML = `
    <div class="dev-menu" role="menu" hidden>
      <button type="button" role="menuitem" data-dev="done">Results page (sample draft)</button>
      <button type="button" role="menuitem" data-dev="win">Win now</button>
      <button type="button" role="menuitem" data-dev="lose">Lose now</button>
      <div class="dev-hint"></div>
    </div>
    <button type="button" class="dev-pill" aria-expanded="false">DEV</button>`;
  document.body.append(panel);

  const pill = panel.querySelector<HTMLButtonElement>(".dev-pill")!;
  const menu = panel.querySelector<HTMLElement>(".dev-menu")!;
  const hint = panel.querySelector<HTMLElement>(".dev-hint")!;
  const item = (name: string) => panel.querySelector<HTMLButtonElement>(`[data-dev="${name}"]`)!;
  const writingScreen = $("#screen-writing");

  // Win and lose need a run in progress; the results page needs no run going on behind it.
  function refresh(): void {
    const writing = !writingScreen.hidden && writingScreen.dataset.phase === "writing";
    item("win").disabled = item("lose").disabled = !writing;
    item("done").disabled = writing;
    hint.textContent = writing ? "Run in progress" : "Win and Lose need a run: start typing";
  }
  new MutationObserver(refresh).observe(writingScreen, { attributes: true, attributeFilter: ["hidden", "data-phase"] });

  function setOpen(open: boolean): void {
    menu.hidden = !open;
    panel.classList.toggle("open", open);
    pill.setAttribute("aria-expanded", String(open));
    if (open) refresh();
  }

  // Clicking here mustn't take focus from the draft: the writing screen and Done page keep the caret in it.
  panel.addEventListener("mousedown", (e) => e.preventDefault());
  pill.addEventListener("click", () => setOpen(!panel.classList.contains("open")));
  menu.addEventListener("click", (e) => {
    const action = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-dev]")?.dataset.dev;
    if (!action) return;
    setOpen(false);
    if (action === "done") deps.showDone(sampleDraft());
    else deps.finish(action === "win");
  });
  document.addEventListener("click", (e) => {
    if (!panel.contains(e.target as Node)) setOpen(false);
  });
}
