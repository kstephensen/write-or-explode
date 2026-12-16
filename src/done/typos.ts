/**
 * Typos on the Done screen: the lazily loaded spellchecker, the counts in the command bar,
 * Auto-fix (with its preview, highlights and ⌘Z undo) and the Fix typos review.
 */
import { $, prefersReducedMotion } from "../app/dom";
import { caretOffset, rangeFor, renderText, setCaret } from "../lib/richtext";
import { applyWithMarks, decide, describeTally, startReview } from "../review/model";
import { ReviewView } from "../review/view";
import type { Checker, Typo } from "../spell/checker";
import { matchCase } from "../spell/rank";
import { CommandBar, type TypoCounts } from "./commandBar";

export interface TyposDeps {
  /** The Done screen's editor. */
  el: HTMLElement;
  bar: CommandBar;
  /** True while a draft is on the Done screen. */
  hasDraft: () => boolean;
  /** The draft's current text. */
  text: () => string;
  /** The text changed (a fix): save it and mark it unexported. Recounts via scheduleCount(). */
  updateText: (text: string) => void;
}

export interface Typos {
  /** A new draft is showing: forget the last one's fixes and undo. */
  reset(): void;
  /** Count the typos, loading the dictionary first if needed. */
  start(): void;
  /** Recount a moment after typing stops. */
  scheduleCount(): void;
  /** Push the counts to the command bar. */
  refreshBar(): void;
  /** Tick or untick a word in the auto-fix preview. */
  toggleFix(key: string, included: boolean): void;
  /** A row in the auto-fix preview is pointed at (a typo key), or none is (null). */
  peek(key: string | null): void;
  autoFix(): Promise<void>;
  openReview(): Promise<void>;
  /** ⌘Z right after Auto-fix: put the text back. False if there's nothing to undo. */
  undo(): boolean;
  /** The writer typed: Auto-fix can no longer be undone. Returns whether it could have been. */
  dropUndo(): boolean;
  reviewOpen(): boolean;
  /** The personal dictionary changed (the account's copy arrived): update the checker and recount. */
  personalWordsChanged(added: string[], removed: string[]): void;
}

const canHighlight = typeof CSS !== "undefined" && "highlights" in CSS && typeof Highlight !== "undefined";

export function createTypos(deps: TyposDeps): Typos {
  const { el, bar } = deps;
  let checker: Checker | null = null;
  let checkerLoading: Promise<Checker> | null = null;
  let typos: TypoCounts = { loading: true, total: 0, auto: 0 };
  /** What auto-fix would change, and the words unticked in its preview (for this draft). */
  let autoCandidates: Array<{ typo: Typo; fix: string }> = [];
  const excludedFixes = new Set<string>();
  /** The text before the last auto-fix, while ⌘Z can still restore it. */
  let undoAutoFix: { before: string; after: string } | null = null;
  let typoCountTimer: ReturnType<typeof setTimeout> | undefined;
  let highlightTimer: ReturnType<typeof setTimeout> | undefined;

  const setMessage = (content: string | Node, kind: "" | "ok" | "error" = "") => bar.message(content, kind);

  /** Load the dictionary (once), off the critical path of showing the Done screen. */
  function loadSpell(): Promise<Checker> {
    checkerLoading ??= new Promise<void>((r) => setTimeout(r, 30))
      .then(() => import("../spell/load"))
      .then((m) => (checker = m.loadChecker()));
    return checkerLoading;
  }

  function refreshBar(): void {
    bar.setTypos(typos);
  }

  /** Fixes auto-fix will actually apply: the candidates still ticked. */
  const includedFixes = () => autoCandidates.filter((c) => !excludedFixes.has(c.typo.key));

  function renderAutoFixes(): void {
    bar.setAutoFixes(
      autoCandidates.map(({ typo, fix }) => ({
        key: typo.key,
        from: typo.word,
        to: matchCase(typo.word, fix),
        count: typo.occurrences.length,
        included: !excludedFixes.has(typo.key),
      })),
    );
    typos = { ...typos, auto: includedFixes().length };
    refreshBar();
  }

  function countTypos(): void {
    if (!checker || !deps.hasDraft()) return;
    const found = checker.findTypos(deps.text());
    autoCandidates = found.flatMap((typo) => {
      const fix = checker!.autoFix(typo);
      return fix ? [{ typo, fix }] : [];
    });
    typos = { loading: false, total: found.length, auto: 0 };
    renderAutoFixes();
  }

  function scheduleCount(): void {
    clearTimeout(typoCountTimer);
    typoCountTimer = setTimeout(countTypos, 400);
  }

  const review = new ReviewView(
    () => checker!,
    (text, t) => {
      if (text !== deps.text()) {
        renderText(el, text);
        undoAutoFix = null;
        deps.updateText(text);
      }
      countTypos();
      const summary = describeTally(t);
      if (summary) setMessage(`${summary}.`, "ok");
    },
    $("#screen-complete"),
  );

  async function openReview(): Promise<void> {
    if (!deps.hasDraft() || review.isOpen) return;
    const c = await loadSpell();
    const found = c.findTypos(deps.text());
    if (found.length === 0) {
      countTypos();
      setMessage("No typos found.", "ok");
      return;
    }
    setMessage("");
    review.open(deps.text(), found);
  }

  // ----- Auto-fix -----

  function clearHighlights(): void {
    clearTimeout(highlightTimer);
    if (canHighlight) {
      CSS.highlights.delete("autofix");
      CSS.highlights.delete("fixpeek"); // its positions go stale once the text changes
    }
  }

  /**
   * Mark every place a typo appears while its row in the auto-fix preview is
   * pointed at, and bring the first one into view if none is on screen.
   */
  function peek(key: string | null): void {
    if (!canHighlight) return;
    const typo = key ? autoCandidates.find((c) => c.typo.key === key)?.typo : undefined;
    if (!typo) {
      CSS.highlights.delete("fixpeek");
      return;
    }
    const ranges = typo.occurrences.map((o) => rangeFor(el, o.start, o.end)).filter((r): r is Range => !!r);
    CSS.highlights.set("fixpeek", new Highlight(...ranges));

    const viewBottom = bar.root.getBoundingClientRect().top - 8; // above the command bar and its preview
    const onScreen = (r: Range) => {
      const b = r.getBoundingClientRect();
      return b.bottom > 0 && b.top < viewBottom;
    };
    if (ranges.length && !ranges.some(onScreen)) {
      const b = ranges[0].getBoundingClientRect();
      window.scrollBy({
        top: b.top - viewBottom / 2,
        behavior: prefersReducedMotion() ? "auto" : "smooth",
      });
    }
  }

  /** Briefly mark the words auto-fix changed, without touching the editor's DOM. */
  function highlight(marks: Array<{ start: number; end: number }>): void {
    if (!canHighlight) return;
    const ranges = marks.map((m) => rangeFor(el, m.start, m.end)).filter((r): r is Range => !!r);
    CSS.highlights.delete("fixpeek");
    CSS.highlights.set("autofix", new Highlight(...ranges));
    clearTimeout(highlightTimer);
    highlightTimer = setTimeout(clearHighlights, 2500);
  }

  /** Replace the draft text from outside the editor, keeping the caret roughly where it was. */
  function replaceDraftText(text: string): void {
    const caret = caretOffset(el);
    renderText(el, text);
    if (caret !== null) setCaret(el, Math.min(caret, text.length));
    deps.updateText(text);
  }

  async function autoFix(): Promise<void> {
    if (!deps.hasDraft() || review.isOpen) return;
    await loadSpell();
    countTypos(); // fresh against the current text
    const before = deps.text();
    const sure = includedFixes();
    if (sure.length === 0) {
      setMessage(
        typos.total
          ? CommandBar.compose([`Nothing to fix automatically. ${typos.total} to look at `, { keys: "alt S" }])
          : "No typos found.",
        "ok",
      );
      return;
    }
    let state = startReview(sure.map((s) => s.typo));
    for (const s of sure) state = decide(state, { kind: "fix", replacement: s.fix });
    const { text: after, marks } = applyWithMarks(before, state);
    replaceDraftText(after);
    undoAutoFix = { before, after };
    highlight(marks);
    countTypos();
    const left = typos.total;
    const words = (n: number) => `${n} ${n === 1 ? "typo" : "typos"}`;
    setMessage(
      CommandBar.compose([
        `Fixed ${words(sure.length)} ✓  `,
        { keys: "mod Z" },
        " Undo",
        ...(left ? [`  ·  ${left} to look at `, { keys: "alt S" }] : []),
      ]),
      "ok",
    );
  }

  function undo(): boolean {
    if (!undoAutoFix || deps.text() !== undoAutoFix.after) return false;
    const { before } = undoAutoFix;
    undoAutoFix = null;
    clearHighlights();
    replaceDraftText(before);
    countTypos();
    setMessage("Auto-fix undone.");
    return true;
  }

  return {
    reset() {
      undoAutoFix = null;
      excludedFixes.clear();
      autoCandidates = [];
      bar.setAutoFixes([]);
    },
    start() {
      typos = { loading: !checker, total: 0, auto: 0 };
      refreshBar();
      if (checker) countTypos();
      else loadSpell().then(countTypos, () => setMessage("Spellcheck couldn’t load.", "error"));
    },
    scheduleCount,
    refreshBar,
    toggleFix(key, included) {
      if (included) excludedFixes.delete(key);
      else excludedFixes.add(key);
      renderAutoFixes();
    },
    peek,
    autoFix,
    openReview,
    undo,
    dropUndo() {
      const had = undoAutoFix !== null;
      undoAutoFix = null;
      clearHighlights();
      return had;
    },
    reviewOpen: () => review.isOpen,
    personalWordsChanged(added, removed) {
      // Not loaded yet: it reads the dictionary when it loads.
      if (!checker || added.length + removed.length === 0) return;
      added.forEach((w) => checker!.add(w));
      removed.forEach((w) => checker!.remove(w));
      if (!review.isOpen) scheduleCount();
    },
  };
}
