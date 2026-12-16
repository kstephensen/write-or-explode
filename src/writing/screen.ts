/**
 * The writing screen, which is also the home page: before the
 * first keystroke ("ready") the settings bar, prompt and small print sit around the empty draft;
 * the first keystroke fades them out ("writing") and starts the session loop (idle timer,
 * progress, goal check). Losing blows the draft up and comes straight back to the home page,
 * with "Gone." in the top spot; winning hands the finished draft to `onWin`.
 */
import { recordRun } from "../account/sync";
import { $, show, type DraftAnchor } from "../app/dom";
import { caretRect } from "../lib/richtext";
import type { CompletedDraft } from "../done/draft";
import { goalAmount, type Settings } from "../setup/settings";
import { Editor } from "./editor";
import { explode } from "./explosion";
import { IdleTimer } from "./idleTimer";
import { ProgressView } from "./progress";
import { Session } from "./session";

export interface WritingScreenDeps {
  /** The current settings, to start again after losing. */
  settings: () => Settings;
  /** The first keystroke: lock the prompt and return the settings in force (with the prompt as it stands). */
  onBegin: () => Settings;
  /** The home page is showing again, waiting for the first keystroke. */
  onReady: () => void;
  /** The goal was met: the draft is done. The writing screen has already let go of it. */
  onWin: (draft: CompletedDraft, anchor: DraftAnchor) => void;
}

export interface WritingScreen {
  /** Show the home page with an empty draft and a session ready to start on the first keystroke. */
  start(s: Settings, opts?: { focus?: boolean }): void;
  /** The settings changed on the home page: update the waiting session (no-op once writing has begun). */
  retune(s: Settings): void;
  /** Put the caret in the draft. */
  focus(): void;
  /** Dev mode: end the run now as a win or a loss (no-op before the first keystroke). */
  finish(won: boolean): void;
}

export function createWritingScreen(deps: WritingScreenDeps): WritingScreen {
  const screen = $("#screen-writing");
  const goneLine = $("#gone-line");
  const editor = new Editor($("#editor"), screen, $("#tail"));
  const progress = new ProgressView($(".progress"), $("#progress-fill"), $("#status"));
  let session: Session | null = null;
  let timer: IdleTimer | null = null;
  let typingTimeout: ReturnType<typeof setTimeout> | undefined;
  let lastPointer = { x: -1, y: -1 };

  /**
   * "ready": the home page, with the settings, prompt and small print around the empty draft.
   * "writing": after the first keystroke, all of that fades out (CSS) and can't be reached.
   */
  function setPhase(phase: "ready" | "writing"): void {
    screen.dataset.phase = phase;
    if (phase === "writing") goneLine.hidden = true; // writing again: the last loss is old news
    screen.querySelectorAll<HTMLElement>(".chrome").forEach((el) => (el.inert = phase === "writing"));
  }

  function start(s: Settings, opts: { focus?: boolean } = {}): void {
    goneLine.hidden = true;
    timer?.stop();
    session = new Session(s);
    timer = new IdleTimer({
      graceMs: s.graceSeconds * 1000,
      onTick: (_idle, danger) => {
        editor.setDanger(danger);
        tick();
      },
      onTimeout: lose,
    });
    editor.reset();
    editor.el.style.visibility = "";
    editor.setHardcore(s.hardcore);
    editor.setHideText(s.hideText);
    progress.render(session);
    setPhase("ready");
    show("writing");
    deps.onReady();
    if (opts.focus !== false) editor.focus();
  }

  /** Per-tick refresh while writing (progress, goal check). */
  function tick(): void {
    if (!session) return;
    progress.render(session);
    if (session.goalMet()) win();
  }

  function setTyping(on: boolean): void {
    document.body.classList.toggle("typing", on);
  }

  editor.el.addEventListener("input", () => {
    if (!session?.active || !timer) return;
    if (!editor.guard.enforce()) return; // hardcore: a backwards edit was reverted
    if (session.phase === "ready") {
      timer.start();
      session.settings.title = deps.onBegin().title; // the prompt as it stands when writing starts
      setPhase("writing");
    }
    const value = editor.value;
    session.input(value);
    timer.poke();
    editor.setDanger(0);
    editor.afterInput(value);
    setTyping(true);
    tick();
  });

  const isField = (t: Element) => !!t.closest("textarea, input[type=number], [contenteditable]");

  // Keep focus in the editor: clicks elsewhere on the page, or keystrokes while
  // focus has wandered, go back to the draft. Before the first keystroke the
  // settings, the prompt and the links still take their own clicks and keys.
  screen.addEventListener("mousedown", (e) => {
    const t = e.target as HTMLElement;
    if (!session?.active || editor.el.contains(t)) return;
    if (session.phase === "ready" && t.closest(".chrome, .prompt-field")) return;
    e.preventDefault();
    editor.focus();
  });
  document.addEventListener("keydown", (e) => {
    if (!session?.active || screen.hidden || document.activeElement === editor.el) return;
    if (session.phase === "ready") {
      const t = e.target as HTMLElement;
      if (e.key === "Enter" && !e.isComposing && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (t.closest("button, a")) return; // Enter presses it
        // Enter in the prompt, a custom field or on a setting: on to the draft (blurring commits the field).
        e.preventDefault();
        editor.focus();
        return;
      }
      if (isField(t) || t.closest(".account-menu")) return;
      // Tab, arrows and Space work the settings; a letter starts writing.
      if (e.key.length !== 1 || e.key === " " || e.metaKey || e.ctrlKey || e.altKey) return;
      editor.focus();
      return;
    }
    editor.focus();
    if (editor.guard.active && e.key.length !== 1 && e.key !== "Enter") e.preventDefault();
  });

  // Moving the mouse briefly reveals the cursor again. Safari fires synthetic
  // mousemoves when layout shifts under a still pointer, so require real movement.
  document.addEventListener("mousemove", (e) => {
    const moved = Math.abs(e.clientX - lastPointer.x) + Math.abs(e.clientY - lastPointer.y);
    lastPointer = { x: e.clientX, y: e.clientY };
    if (moved < 4 || !document.body.classList.contains("typing")) return;
    setTyping(false);
    clearTimeout(typingTimeout);
    typingTimeout = setTimeout(() => session?.phase === "writing" && setTyping(true), 1500);
  });

  function lose(): void {
    if (!session || session.phase !== "writing") return;
    const words = session.words();
    // Blow up from where the writing stopped.
    const r = caretRect(editor.el) ?? editor.el.getBoundingClientRect();
    const origin = { x: r.left + (r.width || 0) / 2, y: r.top + r.height / 2 };
    recordRun({
      date: new Date().toISOString(),
      goalType: session.settings.goalType,
      goalAmount: goalAmount(session.settings),
      words,
      won: false,
    });
    session.lose();
    timer?.stop();
    editor.setHardcore(false);
    editor.el.blur();
    setTyping(false);
    void explode(origin.x, origin.y, () => {
      editor.reset();
      editor.el.style.visibility = "hidden"; // no placeholder showing through the smoke
    }).then(() => {
      if (session?.phase !== "lost") return; // already restarted
      // Straight back to the home page, ready to go again: just start typing.
      start(deps.settings());
      goneLine.textContent = words > 0 ? `Gone. ${words.toLocaleString()} ${words === 1 ? "word" : "words"}, deleted.` : "Gone.";
      goneLine.hidden = false;
    });
  }

  function win(): void {
    if (!session || session.phase !== "writing") return;
    session.win();
    timer?.stop();
    recordRun({
      date: new Date().toISOString(),
      goalType: session.settings.goalType,
      goalAmount: goalAmount(session.settings),
      words: session.words(),
      won: true,
    });
    editor.setHardcore(false);
    editor.setDanger(0);
    setTyping(false);
    progress.render(session);
    const anchor = measureDraft();
    const d: CompletedDraft = {
      text: session.text,
      title: session.settings.title,
      completedAt: new Date().toISOString(),
      elapsedMs: session.elapsedMs(),
      words: session.words(),
    };
    session = null;
    editor.reset(); // the draft now lives in the completion view only
    deps.onWin(d, anchor);
  }

  /** Where the draft is on screen right now (the hide-text line, when that's all that shows). */
  function measureDraft(): DraftAnchor {
    if (screen.classList.contains("hide-text")) {
      const top = $("#tail").getBoundingClientRect().top;
      return { firstLineTop: top, caretTop: top };
    }
    return {
      firstLineTop: editor.el.getBoundingClientRect().top, // where the text starts, before any scrolling
      caretTop: caretRect(editor.el)?.top ?? null,
    };
  }

  return {
    start,
    retune(s) {
      if (session?.phase === "ready") start(s, { focus: false });
    },
    focus: () => editor.focus(),
    finish: (won) => (won ? win() : lose()),
  };
}
