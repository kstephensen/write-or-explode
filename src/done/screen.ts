/**
 * The Done screen: the finished draft, editable, with the command bar to fix typos, copy,
 * export, save to Drive or start a new draft. Owns the draft and whether it's been exported;
 * typos.ts and drive.ts handle those two parts of the bar.
 */
import { visibleHistory } from "../account/sync";
import { $, show, type DraftAnchor } from "../app/dom";
import { caretRect, caretToEnd, plainTextBehaviour, readText, renderText, typewriter } from "../lib/richtext";
import { readJSON, writeJSON } from "../lib/storage";
import { clearCompletedDraft, saveCompletedDraft, type CompletedDraft } from "./draft";
import { formatDuration } from "../lib/text";
import { currentStreak } from "../stats/stats";
import { CommandBar, isMod, type Command } from "./commandBar";
import { createDriveActions } from "./drive";
import { copyText, downloadText, draftFileContent, draftFilename, type DownloadFormat } from "./export";
import { createTypos } from "./typos";
import { KEYS } from "../lib/keys";
import { prefsEdited } from "../lib/prefsEvents";

export interface DoneScreenDeps {
  /** The draft was let go: show the start page for a new one. */
  onNewDraft: () => void;
}

export interface DoneScreen {
  /**
   * Show `draft`. `exported`: it's already safe elsewhere. `anchor`: where the draft sat as writing
   * ended (just finished), so it stays put on screen; without it (a draft restored on load) the
   * page opens at the top.
   */
  show(draft: CompletedDraft, opts: { exported: boolean; anchor?: DraftAnchor }): void;
  /** The Fix typos review is open (it takes the keyboard). */
  reviewOpen(): boolean;
  /** The account spot has settled on who's signed in. */
  accountSettled(): void;
  /** The account's settings arrived: show its export format, and spellcheck with its dictionary. */
  prefsApplied(words: { added: string[]; removed: string[] }): void;
}

export function createDoneScreen(deps: DoneScreenDeps): DoneScreen {
  const finalEl = $("#final");
  plainTextBehaviour(finalEl);
  const finalText = () => readText(finalEl);
  // Keep the line you're typing at a steady height instead of letting the
  // browser push it to the bottom edge of the window.
  const finalScroll = typewriter(finalEl, {
    top: () => 0,
    height: () => window.innerHeight,
    scrollBy: (dy) => window.scrollBy(0, dy),
  });
  finalEl.addEventListener("beforeinput", () => finalScroll.before());
  /** The completed draft on screen, or null. */
  let draft: CompletedDraft | null = null;
  /** True once the current text has been exported (copy, download or Drive). */
  let exported = false;

  const column = $(".column.complete");
  /** The streak as of this draft, frozen with its summary. */
  let streak = 0;

  function showComplete(d: CompletedDraft, opts: { exported: boolean; anchor?: DraftAnchor }): void {
    draft = d;
    streak = currentStreak(visibleHistory());
    exported = opts.exported;
    if (!exported) saveCompletedDraft(d);
    renderText(finalEl, d.text);
    $("#complete-title").textContent = d.title;
    $("#complete-title").hidden = !d.title;
    renderSummary();
    typos.reset();
    bar.setConfirming(false);
    setMessage("");
    drive.reset();
    column.style.marginTop = "";
    window.scrollTo(0, 0);
    show("complete");
    typos.start();
    // Signed out: load Google's library now, so ⌘⇧S can open its popup straight from the keypress.
    // Signed in, Drive needs nothing from Google in the page.
    drive.preload();
    // Editing is the main job here: the caret goes straight into the draft.
    finalEl.focus({ preventScroll: true });
    caretToEnd(finalEl);
    if (opts.anchor) keepInPlace(opts.anchor);
  }

  /**
   * Put the draft where it was while writing: its first line at the same height (the header above
   * it is shorter than the home page's settings), and for a long draft the caret's line too, by
   * scrolling. So finishing changes the page around the words, never the words.
   */
  function keepInPlace(anchor: DraftAnchor): void {
    const shift = anchor.firstLineTop - finalEl.getBoundingClientRect().top;
    const margin = parseFloat(getComputedStyle(column).marginTop) || 0;
    column.style.marginTop = `${Math.max(16, margin + shift)}px`;
    if (anchor.caretTop === null) return;
    const caret = caretRect(finalEl);
    if (caret && caret.top > anchor.caretTop + 1) window.scrollBy(0, caret.top - anchor.caretTop);
  }

  /** The challenge's result: frozen at the finish, so later edits don't change it. */
  function renderSummary(): void {
    if (!draft) return;
    const n = draft.words;
    const time = draft.elapsedMs ? ` in ${formatDuration(draft.elapsedMs)}` : "";
    const days = streak > 0 ? ` · ${streak} day streak` : "";
    $("#complete-summary").textContent = `${n.toLocaleString()} ${n === 1 ? "word" : "words"}${time}${days}`;
  }

  function setMessage(content: string | Node, kind: "" | "ok" | "error" = ""): void {
    bar.message(content, kind);
  }

  /** Mark the current text as exported: it no longer needs the localStorage safety net. */
  function markExported(): void {
    exported = true;
    clearCompletedDraft();
    typos.refreshBar();
  }

  /** The draft's text changed (typing or fixes): save it and mark it unexported. */
  function updateDraftText(text: string): void {
    if (!draft) return;
    draft = { ...draft, text };
    // New edits after an export are unexported again.
    exported = false;
    saveCompletedDraft(draft);
    renderSummary();
    typos.refreshBar();
    typos.scheduleCount();
  }

  finalEl.addEventListener("input", () => {
    // Typing makes "Copied ✓" or "⌘Z Undo" out of date.
    const hadUndo = typos.dropUndo();
    if (hadUndo || exported) setMessage("");
    updateDraftText(finalText());
    finalScroll.after();
  });

  // ---------- Command bar: fix typos, export, new draft ----------

  const bar = new CommandBar(
    (cmd) => void run(cmd),
    (key, included) => typos.toggleFix(key, included),
    (key) => typos.peek(key),
  );
  const savedFormat = (): DownloadFormat => (readJSON<DownloadFormat>(KEYS.downloadFormat, "md") === "txt" ? "txt" : "md");
  let format = savedFormat();
  bar.setFormat(format);

  // Creates the Fix typos review, whose keyboard handler must come before this screen's (below).
  const typos = createTypos({
    el: finalEl,
    bar,
    hasDraft: () => !!draft,
    text: finalText,
    updateText: updateDraftText,
  });

  const drive = createDriveActions({
    el: finalEl,
    bar,
    draft: () => draft,
    text: finalText,
    markExported,
    run: (cmd) => void run(cmd),
  });

  // ----- Export -----

  async function copyAll(): Promise<boolean> {
    if (!draft) return false;
    try {
      await copyText(finalText());
      markExported();
      setMessage("Copied ✓", "ok");
      return true;
    } catch {
      setMessage("Couldn’t copy automatically. Select the text and copy it, or export it instead.", "error");
      return false;
    }
  }

  function download(): void {
    if (!draft) return;
    const name = draftFilename(draft.title, new Date(draft.completedAt), format);
    downloadText(draftFileContent(finalText(), draft.title, format), name, format);
    markExported();
    setMessage(`Exported ${name} ✓`, "ok");
  }

  // ----- New draft -----

  function startNewDraft(): void {
    draft = null;
    drive.reset();
    bar.setConfirming(false);
    clearCompletedDraft();
    deps.onNewDraft();
  }

  /** Start over, asking first if the draft hasn't been exported. */
  function newDraft(): void {
    if (!draft || exported) startNewDraft();
    else bar.setConfirming(true);
  }

  async function run(cmd: Command): Promise<void> {
    if (!draft) return;
    switch (cmd) {
      case "autofix":
        return typos.autoFix();
      case "review":
        return typos.openReview();
      case "copy":
        void copyAll();
        return;
      case "download":
        return download();
      case "format-md":
      case "format-txt":
        format = cmd === "format-md" ? "md" : "txt";
        writeJSON(KEYS.downloadFormat, format);
        prefsEdited();
        bar.setFormat(format);
        return;
      case "new":
        return newDraft();
      case "copy-new":
        if (await copyAll()) startNewDraft();
        return;
      case "download-new":
        download();
        startNewDraft();
        return;
      case "drive":
        void drive.save();
        return;
      case "drive-new": {
        // Close the card first, so the bar can show how the save went.
        bar.setConfirming(false);
        finalEl.focus({ preventScroll: true });
        if (await drive.save("drive-new")) startNewDraft();
        return;
      }
      case "drive-folder":
        return drive.chooseFolder();
      case "discard":
        return startNewDraft();
      case "stay":
        bar.setConfirming(false);
        finalEl.focus({ preventScroll: true });
        return;
    }
  }

  /** True when nothing is selected in the page, so ⌘C can mean "copy the whole draft". */
  function nothingSelected(): boolean {
    const sel = document.getSelection();
    return !sel || sel.rangeCount === 0 || sel.isCollapsed;
  }

  document.addEventListener(
    "keydown",
    (e) => {
      if ($("#screen-complete").hidden || typos.reviewOpen() || !draft) return;
      const handle = (cmd: Command) => {
        e.preventDefault();
        e.stopPropagation();
        void run(cmd);
      };
      const driveKeys = isMod(e) && e.shiftKey && !e.altKey && e.code === "KeyS";
      if (bar.confirming) {
        if (driveKeys) {
          if (drive.available) handle("drive-new");
          else e.preventDefault();
        } else if (isMod(e) && e.code === "KeyC") handle("copy-new");
        else if (isMod(e) && e.code === "KeyS") handle("download-new");
        else if (e.key === "Enter" && !isMod(e) && !e.shiftKey && !e.altKey) handle("discard");
        else if (e.key === "Escape") handle("stay");
        return;
      }
      if (e.altKey && !isMod(e) && e.code === "KeyS") {
        handle(e.shiftKey ? "autofix" : "review"); // ⌥S would otherwise type "ß" on a Mac
      } else if (driveKeys && drive.available) {
        handle("drive");
      } else if (isMod(e) && !e.altKey && !e.shiftKey && e.code === "KeyS") {
        handle("download");
      } else if (isMod(e) && !e.altKey && !e.shiftKey && e.code === "KeyC" && nothingSelected()) {
        handle("copy");
      } else if (isMod(e) && e.key === "Enter") {
        handle("new");
      } else if (isMod(e) && !e.shiftKey && e.code === "KeyZ" && typos.undo()) {
        e.preventDefault();
      }
    },
    true,
  );

  window.addEventListener("beforeunload", (e) => {
    if (draft && !exported && !drive.leaving()) {
      e.preventDefault();
      e.returnValue = ""; // legacy browsers need this to show the prompt
    }
  });

  return {
    show: showComplete,
    reviewOpen: () => typos.reviewOpen(),
    accountSettled: () => drive.accountSettled(),
    prefsApplied(words) {
      format = savedFormat();
      bar.setFormat(format);
      typos.personalWordsChanged(words.added, words.removed);
    },
  };
}
