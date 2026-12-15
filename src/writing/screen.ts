/**
 * The writing screen and the lost screen: the session loop (idle timer, progress, goal check),
 * keeping focus in the draft, and the two endings. Losing blows the draft up and shows "Gone";
 * winning hands the finished draft to `onWin`.
 */
import { recordRun } from "../account/sync";
import { $, show } from "../app/dom";
import { caretRect } from "../lib/richtext";
import type { CompletedDraft } from "../lib/storage";
import { goalAmount, type Settings } from "../setup/settings";
import { Editor } from "./editor";
import { explode } from "./explosion";
import { IdleTimer } from "./idleTimer";
import { ProgressView } from "./progress";
import { Session } from "./session";

export interface WritingScreenDeps {
  /** The current settings, for Start again on the lost screen. */
  settings: () => Settings;
  /** The goal was met: the draft is done. The writing screen has already let go of it. */
  onWin: (draft: CompletedDraft) => void;
  /** Change settings, from the lost screen. */
  onChangeSettings: () => void;
}

export interface WritingScreen {
  /** Start a new session with `s` and show the writing screen. */
  start(s: Settings): void;
}

export function createWritingScreen(deps: WritingScreenDeps): WritingScreen {
  const screen = $("#screen-writing");
  const editor = new Editor($("#editor"), screen, $("#tail"));
  const progress = new ProgressView($(".progress"), $("#progress-fill"), $("#status"));
  const sessionTitle = $("#session-title");
  let session: Session | null = null;
  let timer: IdleTimer | null = null;
  let typingTimeout: ReturnType<typeof setTimeout> | undefined;
  let lastPointer = { x: -1, y: -1 };

  function start(s: Settings): void {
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
    sessionTitle.textContent = s.title;
    sessionTitle.hidden = !s.title;
    show("writing");
    editor.focus();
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
    if (session.phase === "ready") timer.start();
    const value = editor.value;
    session.input(value);
    timer.poke();
    editor.setDanger(0);
    editor.afterInput(value);
    setTyping(true);
    tick();
  });

  // Keep focus in the editor: clicks elsewhere on the writing screen, or
  // keystrokes while focus has wandered, go back to the draft.
  screen.addEventListener("mousedown", (e) => {
    if (!editor.el.contains(e.target as Node) && session?.active) {
      e.preventDefault();
      editor.focus();
    }
  });
  document.addEventListener("keydown", (e) => {
    if (session?.active && document.activeElement !== editor.el && !screen.hidden) {
      editor.focus();
      if (editor.guard.active && e.key.length !== 1 && e.key !== "Enter") e.preventDefault();
    }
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
    $("#lost-detail").textContent = words > 0 ? `${words.toLocaleString()} ${words === 1 ? "word" : "words"}, deleted.` : "";
    void explode(origin.x, origin.y, () => {
      editor.reset();
      editor.el.style.visibility = "hidden"; // no placeholder showing through the smoke
    }).then(() => {
      if (session?.phase !== "lost") return; // already restarted
      show("lost");
      $("#btn-restart").focus();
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
    const d: CompletedDraft = {
      text: session.text,
      title: session.settings.title,
      completedAt: new Date().toISOString(),
      elapsedMs: session.elapsedMs(),
      words: session.words(),
    };
    session = null;
    editor.reset(); // the draft now lives in the completion view only
    deps.onWin(d);
  }

  $("#btn-restart").addEventListener("click", () => start(deps.settings()));
  $("#btn-lost-settings").addEventListener("click", () => deps.onChangeSettings());

  return { start };
}
