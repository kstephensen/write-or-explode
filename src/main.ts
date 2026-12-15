import "./styles.css";
import { authReturned, currentUser, initAccount, onAccountChange, recheckAccount, setDriveConnected, signInUrl } from "./account/account";
import { CommandBar, isMod, keyLabel, type Command, type TypoCounts } from "./done/commandBar";
import {
  APP_FOLDER_NAME,
  CLIENT_ID,
  describeError,
  DriveError,
  type DriveFolder,
  folderLink,
  GOOGLE_DOC_MIME,
  isDriveOrigin,
  loadAppFolderId,
  loadChosenFolder,
  moveFile,
  saveChosenFolder,
  saveToDrive,
} from "./drive/api";
import { describeGoogleError, DriveAuth, GoogleError, loadGis, pickerKey, pickFolder } from "./drive/auth";
import { Editor } from "./writing/editor";
import { explode } from "./writing/explosion";
import { installIcons } from "./lib/icons";
import { caretOffset, caretRect, caretToEnd, initEditing, rangeFor, setCaret, plainTextBehaviour, readText, renderText, typewriter } from "./lib/richtext";
import { copyText, downloadText, draftDocName, draftFileContent, draftFilename, mimeFor, type DownloadFormat } from "./done/export";
import { IdleTimer } from "./writing/idleTimer";
import { fullscreenOnFirstGesture, fullscreenSupported, isFullscreen, onFullscreenChange, toggleFullscreen } from "./lib/fullscreen";
import { ProgressView } from "./writing/progress";
import prompts from "./setup/prompts.json";
import { applyWithMarks, decide, describeTally, startReview } from "./review/model";
import { ReviewView } from "./review/view";
import { Session } from "./writing/session";
import type { Checker, Typo } from "./spell/checker";
import { matchCase } from "./spell/rank";
import { currentStreak, wordsThisWeek } from "./stats/stats";
import { initSync, recordRun, visibleHistory } from "./account/sync";
import { clearCompletedDraft, loadCompletedDraft, migrateLegacyKeys, readJSON, saveCompletedDraft, writeJSON, type CompletedDraft } from "./lib/storage";
import { formatDuration } from "./lib/text";
import { goalAmount, LIMITS, loadSettings, normalizeSettings, saveSettings, type GoalType, type Settings } from "./setup/settings";

export type ScreenName = "setup" | "writing" | "lost" | "complete";

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;

function show(name: ScreenName): void {
  document.querySelectorAll<HTMLElement>(".screen").forEach((el) => {
    el.hidden = el.dataset.screen !== name;
  });
}

// ---------- Setup screen ----------

const form = $<HTMLFormElement>("#setup-form");
const amountInput = $<HTMLInputElement>("#goal-amount");
const graceInput = $<HTMLInputElement>("#grace");
const graceOut = $<HTMLOutputElement>("#grace-out");
const hardcoreInput = $<HTMLInputElement>("#hardcore");
const hideTextInput = $<HTMLInputElement>("#hide-text");
const titleInput = $<HTMLInputElement>("#title");
const goalHint = $("#goal-hint");

migrateLegacyKeys();
let settings: Settings = loadSettings();

function selectedGoalType(): GoalType {
  const checked = form.querySelector<HTMLInputElement>('input[name="goalType"]:checked');
  return checked?.value === "words" ? "words" : "minutes";
}

function syncGoalField(type: GoalType): void {
  const lim = LIMITS[type];
  amountInput.min = String(lim.min);
  amountInput.max = String(lim.max);
  amountInput.step = type === "words" ? "50" : "1";
  amountInput.value = String(type === "minutes" ? settings.minutes : settings.words);
  goalHint.textContent = `${lim.min.toLocaleString()}–${lim.max.toLocaleString()} ${type}. ${
    type === "minutes" ? "The clock starts with your first keystroke." : "Reach the count to finish."
  }`;
}

function renderSetup(): void {
  form.querySelectorAll<HTMLInputElement>('input[name="goalType"]').forEach((r) => {
    r.checked = r.value === settings.goalType;
  });
  syncGoalField(settings.goalType);
  graceInput.value = String(settings.graceSeconds);
  graceOut.value = `${settings.graceSeconds}s`;
  hardcoreInput.checked = settings.hardcore;
  hideTextInput.checked = settings.hideText;
  titleInput.value = settings.title;
  renderSetupSummary();
  renderStats();
}

/** The settings in one line, e.g. "15 minutes · 5s grace · hardcore". */
function renderSetupSummary(): void {
  const s = settings;
  const amount = goalAmount(s).toLocaleString();
  const unit = s.goalType === "minutes" ? (s.minutes === 1 ? "minute" : "minutes") : "words";
  const parts = [`${amount} ${unit}`, `${s.graceSeconds}s grace`];
  if (s.hardcore) parts.push("hardcore");
  if (s.hideText) parts.push("hidden text");
  $("#setup-summary").textContent = parts.join(" · ");
}

const adjustBtn = $<HTMLButtonElement>("#btn-adjust");
const settingsPanel = $("#settings");
const FOLD_MS = { open: 460, close: 420 }; // match --fold in styles.css
const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
let scrollAnim = 0;

const settingsOpen = () => settingsPanel.classList.contains("open");

/**
 * Fold the settings open or shut. The panel animates its height in CSS;
 * here the page scrolls in step, so opening glides down to show all of it
 * and closing glides back up to the top.
 */
function setSettingsOpen(open: boolean, opts: { animate?: boolean } = {}): void {
  settingsPanel.classList.toggle("open", open);
  settingsPanel.inert = !open;
  adjustBtn.setAttribute("aria-expanded", String(open));
  adjustBtn.querySelector(".summary-edit")!.textContent = open ? "Done" : "Change";
  if (opts.animate === false || $("#screen-setup").hidden) return;

  const from = window.scrollY;
  let to = 0;
  if (open) {
    // Where the page needs to be once the panel is fully open: its bottom just above the bottom bar.
    const body = settingsPanel.querySelector<HTMLElement>(".settings-body")!;
    const margin = parseFloat(getComputedStyle(body).marginTop) || 0;
    const bodyBottom = settingsPanel.getBoundingClientRect().top + from + margin + body.offsetHeight + 24;
    const barTop = $(".setup-bar").getBoundingClientRect().top || window.innerHeight;
    to = Math.max(from, bodyBottom - barTop); // never scroll up when opening
  }
  glideTo(to, open);
}

/** Scroll the window to `to`, eased to match the panel's fold. Stops if the reader scrolls. */
function glideTo(to: number, opening: boolean): void {
  cancelAnimationFrame(scrollAnim);
  const from = window.scrollY;
  if (Math.abs(to - from) < 2) return;
  if (reducedMotion()) {
    requestAnimationFrame(() => window.scrollTo(0, to));
    return;
  }
  const start = performance.now();
  // Opening runs a touch behind the CSS curve, so the panel is always there to scroll to.
  // Closing uses the panel's own ease-in-out, so they move together.
  const ease = opening
    ? (t: number) => 1 - Math.pow(1 - t, 3)
    : (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const duration = opening ? FOLD_MS.open : FOLD_MS.close;
  const stop = () => cancelAnimationFrame(scrollAnim);
  window.addEventListener("wheel", stop, { once: true, passive: true });
  window.addEventListener("touchstart", stop, { once: true, passive: true });
  const step = (now: number) => {
    const t = Math.min(1, (now - start) / duration);
    window.scrollTo(0, from + (to - from) * ease(t));
    if (t < 1) scrollAnim = requestAnimationFrame(step);
  };
  scrollAnim = requestAnimationFrame(step);
}

adjustBtn.addEventListener("click", (e) => {
  const open = !settingsOpen();
  setSettingsOpen(open);
  // From the keyboard, carry on into the first setting. (On a phone that would pop the keyboard up.)
  if (open && e.detail === 0) amountInput.focus({ preventScroll: true });
});

settingsPanel.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  e.preventDefault();
  adjustBtn.focus({ preventScroll: true });
  setSettingsOpen(false);
});

// On the start page, Enter only ever starts writing: whatever has focus (Change,
// Random prompt, a setting), it never opens or toggles anything. Capture phase,
// so a focused button never sees it. Space and clicks still work as usual.
document.addEventListener(
  "keydown",
  (e) => {
    if (e.key !== "Enter" || e.isComposing || e.repeat || $("#screen-setup").hidden) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    e.stopPropagation();
    form.requestSubmit();
  },
  true,
);

function renderStats(): void {
  const el = $("#stats");
  const history = visibleHistory();
  if (history.length === 0) {
    el.hidden = true;
    return;
  }
  const streak = currentStreak(history);
  const week = wordsThisWeek(history);
  el.replaceChildren();
  const strong = (t: string) => Object.assign(document.createElement("strong"), { textContent: t });
  el.append(strong(String(streak)), ` day streak · `, strong(week.toLocaleString()), ` words this week`);
  el.hidden = false;
}

let lastPrompt = -1;
$("#btn-prompt").addEventListener("click", () => {
  let i = Math.floor(Math.random() * prompts.length);
  if (prompts.length > 1 && i === lastPrompt) i = (i + 1) % prompts.length;
  lastPrompt = i;
  titleInput.value = prompts[i];
  readSetup();
});

/** Read the form into settings (clamped) and persist. */
function readSetup(): Settings {
  const type = selectedGoalType();
  const amount = Number(amountInput.value);
  settings = normalizeSettings({
    ...settings,
    goalType: type,
    [type]: Number.isFinite(amount) && amountInput.value !== "" ? amount : settings[type],
    graceSeconds: Number(graceInput.value),
    hardcore: hardcoreInput.checked,
    hideText: hideTextInput.checked,
    title: titleInput.value.trim(),
  });
  saveSettings(settings);
  return settings;
}

form.addEventListener("change", (e) => {
  const target = e.target as HTMLInputElement;
  if (target.name === "goalType") {
    // Remember the amount typed for the previous goal type before switching.
    const prev: GoalType = target.value === "words" ? "minutes" : "words";
    const amount = Number(amountInput.value);
    settings = normalizeSettings({ ...settings, [prev]: amount, goalType: target.value });
    syncGoalField(settings.goalType);
  }
  readSetup();
  syncGoalField(settings.goalType); // reflect clamping
  renderSetupSummary();
});

graceInput.addEventListener("input", () => {
  graceOut.value = `${graceInput.value}s`;
});

form.addEventListener("submit", (e) => {
  e.preventDefault();
  setSettingsOpen(false, { animate: false }); // the next visit starts tidy
  startSession(readSetup());
});

// ---------- Writing ----------

initEditing();
const editor = new Editor($("#editor"), $("#screen-writing"), $("#tail"));
const progress = new ProgressView($(".progress"), $("#progress-fill"), $("#status"));
const sessionTitle = $("#session-title");
let session: Session | null = null;
let timer: IdleTimer | null = null;
let typingTimeout: ReturnType<typeof setTimeout> | undefined;

function startSession(s: Settings): void {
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
$("#screen-writing").addEventListener("mousedown", (e) => {
  if (!editor.el.contains(e.target as Node) && session?.active) {
    e.preventDefault();
    editor.focus();
  }
});
document.addEventListener("keydown", (e) => {
  if (session?.active && document.activeElement !== editor.el && !$("#screen-writing").hidden) {
    editor.focus();
    if (editor.guard.active && e.key.length !== 1 && e.key !== "Enter") e.preventDefault();
  }
});

// Moving the mouse briefly reveals the cursor again. Safari fires synthetic
// mousemoves when layout shifts under a still pointer, so require real movement.
let lastPointer = { x: -1, y: -1 };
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

$("#btn-restart").addEventListener("click", () => startSession(settings));
$("#btn-lost-settings").addEventListener("click", () => {
  renderSetup();
  show("setup");
  setSettingsOpen(true);
});

// ---------- Complete ----------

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
  showComplete(d, { exported: false, focusEnd: true });
}

function showComplete(d: CompletedDraft, opts: { exported: boolean; focusEnd?: boolean }): void {
  draft = d;
  exported = opts.exported;
  if (!exported) saveCompletedDraft(d);
  renderText(finalEl, d.text);
  $("#complete-title").textContent = d.title;
  $("#complete-title").hidden = !d.title;
  renderSummary();
  undoAutoFix = null;
  excludedFixes.clear();
  autoCandidates = [];
  bar.setAutoFixes([]);
  bar.setConfirming(false);
  setMessage("");
  lastSaved = null;
  renderDrive();
  show("complete");
  typos = { loading: !checker, total: 0, auto: 0 };
  refreshBar();
  if (checker) countTypos();
  else loadSpell().then(countTypos, () => setMessage("Spellcheck couldn’t load.", "error"));
  // Signed out: load Google's library now, so ⌘⇧S can open its popup straight from the keypress.
  // Signed in, Drive needs nothing from Google in the page.
  preloadGis();
  // Editing is the main job here: the caret goes straight into the draft.
  finalEl.focus({ preventScroll: true });
  caretToEnd(finalEl);
  // Bring the end into view mid-screen, where the writer left off.
  if (opts.focusEnd) finalScroll.after();
}

/** The challenge's result: frozen at the finish, so later edits don't change it. */
function renderSummary(): void {
  if (!draft) return;
  const n = draft.words;
  const time = draft.elapsedMs ? ` in ${formatDuration(draft.elapsedMs)}` : "";
  $("#complete-summary").textContent = `${n.toLocaleString()} ${n === 1 ? "word" : "words"}${time}.`;
}

function setMessage(content: string | Node, kind: "" | "ok" | "error" = "", opts?: { sticky?: boolean }): void {
  bar.message(content, kind, opts);
}

/** Mark the current text as exported: it no longer needs the localStorage safety net. */
function markExported(): void {
  exported = true;
  clearCompletedDraft();
  refreshBar();
}

/** The draft's text changed (typing or fixes): save it and mark it unexported. */
function updateDraftText(text: string): void {
  if (!draft) return;
  draft = { ...draft, text };
  // New edits after an export are unexported again.
  exported = false;
  saveCompletedDraft(draft);
  renderSummary();
  refreshBar();
  scheduleTypoCount();
}

finalEl.addEventListener("input", () => {
  // Typing makes "Copied ✓" or "⌘Z Undo" out of date.
  if (undoAutoFix || exported) setMessage("");
  undoAutoFix = null;
  clearHighlights();
  updateDraftText(finalText());
  finalScroll.after();
});

// ---------- Command bar: fix typos, export, new draft ----------

const bar = new CommandBar(
  (cmd) => void run(cmd),
  (key, included) => {
    if (included) excludedFixes.delete(key);
    else excludedFixes.add(key);
    renderAutoFixes();
  },
  (key) => peekTypo(key),
);
let checker: Checker | null = null;
let checkerLoading: Promise<Checker> | null = null;
let typos: TypoCounts = { loading: true, total: 0, auto: 0 };
/** What auto-fix would change, and the words unticked in its preview (for this draft). */
let autoCandidates: Array<{ typo: Typo; fix: string }> = [];
const excludedFixes = new Set<string>();
/** The text before the last auto-fix, while ⌘Z can still restore it. */
let undoAutoFix: { before: string; after: string } | null = null;
let format: DownloadFormat = readJSON<DownloadFormat>("woe.downloadFormat", "md") === "txt" ? "txt" : "md";
bar.setFormat(format);

/** Load the dictionary (once), off the critical path of showing the Done screen. */
function loadSpell(): Promise<Checker> {
  checkerLoading ??= new Promise<void>((r) => setTimeout(r, 30))
    .then(() => import("./spell/load"))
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
  if (!checker || !draft) return;
  const found = checker.findTypos(finalText());
  autoCandidates = found.flatMap((typo) => {
    const fix = checker!.autoFix(typo);
    return fix ? [{ typo, fix }] : [];
  });
  typos = { loading: false, total: found.length, auto: 0 };
  renderAutoFixes();
}

let typoCountTimer: ReturnType<typeof setTimeout> | undefined;
function scheduleTypoCount(): void {
  clearTimeout(typoCountTimer);
  typoCountTimer = setTimeout(countTypos, 400);
}

const review = new ReviewView(
  () => checker!,
  (text, t) => {
    if (text !== finalText()) {
      renderText(finalEl, text);
      undoAutoFix = null;
      updateDraftText(text);
    }
    countTypos();
    const summary = describeTally(t);
    if (summary) setMessage(`${summary}.`, "ok");
  },
  $("#screen-complete"),
);

async function openReview(): Promise<void> {
  if (!draft || review.isOpen) return;
  const c = await loadSpell();
  const found = c.findTypos(finalText());
  if (found.length === 0) {
    countTypos();
    setMessage("No typos found.", "ok");
    return;
  }
  setMessage("");
  review.open(finalText(), found);
}

// ----- Auto-fix -----

const canHighlight = typeof CSS !== "undefined" && "highlights" in CSS && typeof Highlight !== "undefined";
let highlightTimer: ReturnType<typeof setTimeout> | undefined;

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
function peekTypo(key: string | null): void {
  if (!canHighlight) return;
  const typo = key ? autoCandidates.find((c) => c.typo.key === key)?.typo : undefined;
  if (!typo) {
    CSS.highlights.delete("fixpeek");
    return;
  }
  const ranges = typo.occurrences.map((o) => rangeFor(finalEl, o.start, o.end)).filter((r): r is Range => !!r);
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
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    });
  }
}

/** Briefly mark the words auto-fix changed, without touching the editor's DOM. */
function highlight(marks: Array<{ start: number; end: number }>): void {
  if (!canHighlight) return;
  const ranges = marks.map((m) => rangeFor(finalEl, m.start, m.end)).filter((r): r is Range => !!r);
  CSS.highlights.delete("fixpeek");
  CSS.highlights.set("autofix", new Highlight(...ranges));
  clearTimeout(highlightTimer);
  highlightTimer = setTimeout(clearHighlights, 2500);
}

/** Replace the draft text from outside the editor, keeping the caret roughly where it was. */
function replaceDraftText(text: string): void {
  const caret = caretOffset(finalEl);
  renderText(finalEl, text);
  if (caret !== null) setCaret(finalEl, Math.min(caret, text.length));
  updateDraftText(text);
}

async function autoFix(): Promise<void> {
  if (!draft || review.isOpen) return;
  await loadSpell();
  countTypos(); // fresh against the current text
  const before = finalText();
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

function undoLastAutoFix(): boolean {
  if (!undoAutoFix || finalText() !== undoAutoFix.after) return false;
  const { before } = undoAutoFix;
  undoAutoFix = null;
  clearHighlights();
  replaceDraftText(before);
  countTypos();
  setMessage("Auto-fix undone.");
  return true;
}

// ----- Export -----

async function copyAll(): Promise<boolean> {
  if (!draft) return false;
  try {
    await copyText(finalText());
    markExported();
    setMessage("Copied ✓", "ok");
    return true;
  } catch {
    setMessage("Couldn’t copy automatically. Select the text and copy it, or download it instead.", "error");
    return false;
  }
}

function download(): void {
  if (!draft) return;
  const name = draftFilename(draft.title, new Date(draft.completedAt), format);
  downloadText(draftFileContent(finalText(), draft.title, format), name, format);
  markExported();
  setMessage(`Downloaded ${name} ✓`, "ok");
}

// ----- Google Drive -----

const driveAuth = isDriveOrigin(location) ? new DriveAuth(CLIENT_ID, { account: currentUser }) : null;
// A token belongs to whoever was signed in (or nobody) when it was given.
onAccountChange(() => driveAuth?.invalidate());
/** The account spot has said who's signed in (or that accounts aren't available here). */
let accountSettled = false;
/** On the way to Google to connect Drive: the draft is safe in storage, so don't ask "Leave site?". */
let leavingForGoogle = false;
const DRIVE_RESUME_KEY = "woe.driveResume";
type DriveCommand = "drive" | "drive-new" | "drive-folder";
const canChooseFolder = pickerKey() !== "";
const saveKeys = keyLabel("mod shift S");
let driveBusy = false;
/** The draft's last Drive save, so its card can say when, and Change can move it. */
let lastSaved: { fileId: string; folder: DriveFolder; at: Date } | null = null;

function renderDrive(): void {
  // Where the next save goes. The app's own folder has no link until it's been made.
  const folder = loadChosenFolder() ?? { id: loadAppFolderId(), name: APP_FOLDER_NAME };
  bar.setDrive({
    available: !!driveAuth,
    busy: driveBusy,
    canChooseFolder,
    folderName: folder.name,
    folderHref: folder.id ? folderLink(folder.id) : null,
    savedAt: lastSaved?.folder.id === folder.id ? lastSaved.at : null,
  });
}

function preloadGis(): void {
  if (driveAuth && accountSettled && !currentUser() && draft) loadGis().catch(() => {});
}

/**
 * Signed in, but Drive isn't connected yet (or Google revoked it): a full-page trip to Google
 * to allow it, and then `cmd` carries on by itself (resumeDrive). The draft goes back into
 * localStorage first, so the Done screen comes back with it. Returns false if it can't leave
 * safely (storage blocked or full).
 */
function connectDrive(cmd: DriveCommand): boolean {
  if (!draft) return false;
  const d = { ...draft, text: finalText() };
  saveCompletedDraft(d);
  if (loadCompletedDraft()?.text !== d.text) return false;
  try {
    sessionStorage.setItem(DRIVE_RESUME_KEY, cmd);
  } catch {
    return false;
  }
  leavingForGoogle = true;
  driveBusy = true;
  renderDrive();
  setMessage("Connecting Google Drive…", "", { sticky: true });
  location.assign(signInUrl(location.origin, { drive: true }));
  return true;
}

/** Back from connecting Drive: carry on with what was pressed, or say why not. */
function resumeDrive(): void {
  let cmd: string | null = null;
  try {
    cmd = sessionStorage.getItem(DRIVE_RESUME_KEY);
    sessionStorage.removeItem(DRIVE_RESUME_KEY);
  } catch {
    // no sessionStorage: nothing to resume
  }
  const back = authReturned();
  if (!cmd || !draft || $("#screen-complete").hidden || (!back.drive && !back.auth)) return;
  if (back.drive === "connected" && currentUser()?.drive) {
    if (cmd === "drive" || cmd === "drive-new" || cmd === "drive-folder") void run(cmd);
    return;
  }
  if (back.drive === "denied") setMessage("Drive access wasn’t allowed, so nothing was saved.", "error");
  else setMessage(`Couldn’t connect Google Drive, so nothing was saved. Press ${saveKeys} to try again.`, "error");
}

/** A Drive token problem that sends you somewhere (connect) or needs the account rechecked (signed out). Returns true if it navigated. */
function handleDriveAuthError(e: unknown, cmd: DriveCommand): boolean {
  if (!(e instanceof GoogleError)) return false;
  if (e.kind === "connect") {
    setDriveConnected(false);
    return connectDrive(cmd);
  }
  if (e.kind === "signedOut") void recheckAccount();
  return false;
}

function driveFailure(e: unknown, outcome?: string): string {
  if (e instanceof GoogleError) return describeGoogleError(e.kind, saveKeys, outcome);
  if (e instanceof DriveError) {
    if (e.status === 401) {
      driveAuth?.invalidate();
      return describeError(401, saveKeys);
    }
    return e.message;
  }
  return "Saving to Drive didn’t work. Your draft is still here.";
}

/**
 * Upload the same file Download makes. The token is requested before any
 * await, so the sign-in popup opens inside the click or keypress.
 */
function saveDrive(cmd: "drive" | "drive-new" = "drive"): Promise<boolean> {
  if (!draft || !driveAuth || driveBusy) return Promise.resolve(false);
  if (navigator.onLine === false) {
    setMessage("You’re offline. Download instead.", "error");
    return Promise.resolve(false);
  }
  const text = finalText();
  const title = draft.title;
  // Always a Google Doc, made from the Markdown Download makes, so the title becomes its heading.
  const file = {
    name: draftDocName(title, new Date(draft.completedAt)),
    content: draftFileContent(text, title, "md"),
    mimeType: mimeFor("md"),
    convertTo: GOOGLE_DOC_MIME,
  };
  driveBusy = true;
  renderDrive();
  setMessage(driveAuth.hasToken || currentUser()?.drive ? "Saving to Drive…" : "Connecting to Google…");
  let leaving = false;
  return driveAuth
    .requestToken()
    .then((token) => {
      setMessage("Saving to Drive…");
      return saveToDrive(token, file);
    })
    .then(
      (r) => {
        // Edits made while it was uploading aren't in Drive yet.
        if (draft && finalText() === text) markExported();
        lastSaved = { fileId: r.file.id, folder: r.folder, at: new Date() };
        setMessage(
          r.fellBackFrom
            ? `Couldn’t save to ${r.fellBackFrom.name} (it may be gone, or not shared with Write or Explode), so it’s in 📁 ${APP_FOLDER_NAME} instead ✓`
            : `Saved to 📁 ${r.folder.name} ✓`,
          "ok",
        );
        return true;
      },
      (e: unknown) => {
        leaving = handleDriveAuthError(e, cmd);
        if (!leaving) setMessage(driveFailure(e), "error");
        return false;
      },
    )
    .finally(() => {
      if (leaving) return;
      driveBusy = false;
      renderDrive();
    });
}

/**
 * Choose the Drive folder drafts save to, with the Google Picker. The file
 * just saved moves there too, so you don't have to save it again.
 */
function chooseFolder(): void {
  if (!driveAuth || !canChooseFolder || driveBusy) return;
  if (navigator.onLine === false) {
    setMessage("You’re offline, so a folder can’t be chosen right now.", "error");
    return;
  }
  driveBusy = true;
  renderDrive();
  if (!driveAuth.hasToken && !currentUser()) setMessage("Connecting to Google…");
  let leaving = false;
  driveAuth
    .requestToken()
    .then(async (token) => {
      setMessage("");
      const folder = await pickFolder(token);
      const saved = lastSaved;
      if (!folder) return;
      if (!saved) {
        saveChosenFolder(folder);
        setMessage(`New saves go to 📁 ${folder.name} ✓`, "ok");
        return;
      }
      const moving = saved.folder.id !== folder.id;
      if (moving) {
        setMessage(`Moving it to ${folder.name}…`);
        try {
          await moveFile(token, saved.fileId, saved.folder.id, folder.id);
        } catch (e) {
          if (e instanceof DriveError && e.status === 401) driveAuth.invalidate();
          setMessage(`Couldn’t move it to ${folder.name}, so it’s still in 📁 ${saved.folder.name}.`, "error");
          return;
        }
        lastSaved = { ...saved, folder };
      }
      saveChosenFolder(folder);
      setMessage(`${moving ? "Moved" : "Saved"} to 📁 ${folder.name} ✓ New saves go here too.`, "ok");
    })
    .then(
      () => {},
      (e: unknown) => {
        leaving = handleDriveAuthError(e, "drive-folder");
        if (leaving) return;
        const msg =
          e instanceof GoogleError && e.kind === "load" && driveAuth.hasToken
            ? "Couldn’t open the Drive folder picker. Try again."
            : driveFailure(e, "no folder was chosen");
        setMessage(msg, "error");
      },
    )
    .finally(() => {
      if (leaving) return;
      driveBusy = false;
      renderDrive();
      if (draft && !$("#screen-complete").hidden) finalEl.focus({ preventScroll: true });
    });
}

renderDrive();

// ----- New draft -----

function startNewDraft(): void {
  draft = null;
  lastSaved = null;
  renderDrive();
  bar.setConfirming(false);
  clearCompletedDraft();
  // A new piece starts from a blank prompt.
  settings = { ...settings, title: "" };
  saveSettings(settings);
  renderSetup();
  show("setup");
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
      return autoFix();
    case "review":
      return openReview();
    case "copy":
      void copyAll();
      return;
    case "download":
      return download();
    case "format":
      format = format === "md" ? "txt" : "md";
      writeJSON("woe.downloadFormat", format);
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
      void saveDrive();
      return;
    case "drive-new": {
      // Close the card first, so the bar can show how the save went.
      bar.setConfirming(false);
      finalEl.focus({ preventScroll: true });
      if (await saveDrive("drive-new")) startNewDraft();
      return;
    }
    case "drive-folder":
      return chooseFolder();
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
    if ($("#screen-complete").hidden || review.isOpen || !draft) return;
    const handle = (cmd: Command) => {
      e.preventDefault();
      e.stopPropagation();
      void run(cmd);
    };
    const driveKeys = isMod(e) && e.shiftKey && !e.altKey && e.code === "KeyS";
    if (bar.confirming) {
      if (driveKeys) {
        if (driveAuth) handle("drive-new");
        else e.preventDefault();
      } else if (isMod(e) && e.code === "KeyC") handle("copy-new");
      else if (isMod(e) && e.code === "KeyS") handle("download-new");
      else if (e.key === "Enter" && !isMod(e) && !e.shiftKey && !e.altKey) handle("discard");
      else if (e.key === "Escape") handle("stay");
      return;
    }
    if (e.altKey && !isMod(e) && e.code === "KeyS") {
      handle(e.shiftKey ? "autofix" : "review"); // ⌥S would otherwise type "ß" on a Mac
    } else if (driveKeys && driveAuth) {
      handle("drive");
    } else if (isMod(e) && !e.altKey && !e.shiftKey && e.code === "KeyS") {
      handle("download");
    } else if (isMod(e) && !e.altKey && !e.shiftKey && e.code === "KeyC" && nothingSelected()) {
      handle("copy");
    } else if (isMod(e) && e.key === "Enter") {
      handle("new");
    } else if (isMod(e) && !e.shiftKey && e.code === "KeyZ" && undoLastAutoFix()) {
      e.preventDefault();
    }
  },
  true,
);

window.addEventListener("beforeunload", (e) => {
  if (draft && !exported && !leavingForGoogle) {
    e.preventDefault();
    e.returnValue = ""; // legacy browsers need this to show the prompt
  }
});

// ---------- Fullscreen ----------

const btnFullscreen = $<HTMLButtonElement>("#btn-fullscreen");
btnFullscreen.hidden = !fullscreenSupported();
btnFullscreen.addEventListener("click", () => void toggleFullscreen());
onFullscreenChange(() => {
  btnFullscreen.textContent = isFullscreen() ? "Exit full screen" : "Full screen";
});

// F toggles fullscreen outside the writing screen, when not typing in a field.
document.addEventListener("keydown", (e) => {
  if (e.key !== "f" && e.key !== "F") return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const t = e.target as HTMLElement;
  if (t.closest("input, textarea, [contenteditable]") || review.isOpen) return;
  if (!$("#screen-writing").hidden) return;
  e.preventDefault();
  void toggleFullscreen();
});

if (new URLSearchParams(location.search).get("fullscreen") === "1") {
  document.documentElement.classList.add("kiosk");
  fullscreenOnFirstGesture();
}

// ---------- Boot ----------

installIcons();
initSync({ onChange: renderStats });
void initAccount($("#account")).then(() => {
  accountSettled = true;
  preloadGis();
  resumeDrive();
});

renderSetup();
const saved = loadCompletedDraft();
if (saved) showComplete(saved, { exported: false });
else show("setup");
