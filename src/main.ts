import "./styles.css";
import { DriveAuth, DriveError, getClientId, loadGis, saveDraftToDrive } from "./drive";
import { Editor } from "./editor";
import { explode } from "./explosion";
import { installIcons } from "./icons";
import { caretRect, caretToEnd, initEditing, plainTextBehaviour, readText, renderText, typewriter } from "./richtext";
import { copyText, downloadText, draftFileContent, draftFilename, type DownloadFormat } from "./export";
import { IdleTimer } from "./idleTimer";
import { fullscreenOnFirstGesture, fullscreenSupported, isFullscreen, onFullscreenChange, toggleFullscreen } from "./fullscreen";
import { ProgressView } from "./progress";
import prompts from "./prompts.json";
import { describeTally } from "./review/model";
import { ReviewView } from "./review/view";
import { Session } from "./session";
import type { Checker } from "./spell/checker";
import { currentStreak, loadHistory, recordSession, wordsThisWeek } from "./stats";
import { clearCompletedDraft, loadCompletedDraft, migrateLegacyKeys, saveCompletedDraft, type CompletedDraft } from "./storage";
import { formatDuration, wordCount } from "./text";
import { goalAmount, LIMITS, loadSettings, normalizeSettings, saveSettings, type GoalType, type Settings } from "./settings";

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
  renderStats();
}

function renderStats(): void {
  const el = $("#stats");
  const history = loadHistory();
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
});

graceInput.addEventListener("input", () => {
  graceOut.value = `${graceInput.value}s`;
});

form.addEventListener("submit", (e) => {
  e.preventDefault();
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
  recordSession({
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
const exportMsg = $("#export-msg");
/** The completed draft on screen, or null. */
let draft: CompletedDraft | null = null;
/** True once the current text has been exported (copy, download, Drive). */
let exported = false;

function win(): void {
  if (!session || session.phase !== "writing") return;
  session.win();
  timer?.stop();
  recordSession({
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
  setMessage("");
  show("complete");
  if (checker) countTypos();
  else {
    setTyposButton("Checking spelling…", false);
    loadSpell().then(countTypos, () => setTyposButton("Spellcheck unavailable", false));
  }
  if (driveAvailable()) loadGis().catch(() => {}); // warm up so the consent popup opens on click
  if (opts.focusEnd) {
    // Editing is unlocked: let the writer finish the sentence they were on.
    finalEl.focus({ preventScroll: true });
    caretToEnd(finalEl);
    finalScroll.after(); // bring the end of the draft into view, mid-screen
  } else {
    $("#btn-copy").focus();
  }
}

function renderSummary(): void {
  if (!draft) return;
  const n = wordCount(finalText());
  const time = draft.elapsedMs ? ` in ${formatDuration(draft.elapsedMs)}` : "";
  $("#complete-summary").textContent = `${n.toLocaleString()} ${n === 1 ? "word" : "words"}${time}.`;
}

function setMessage(content: string | Node, kind: "" | "ok" | "error" = ""): void {
  exportMsg.className = `export-msg ${kind}`;
  exportMsg.replaceChildren(content);
}

/** Mark the current text as exported: it no longer needs the localStorage safety net. */
function markExported(): void {
  exported = true;
  clearCompletedDraft();
}

/** The draft's text changed (typing or fixes): save it and mark it unexported. */
function updateDraftText(text: string): void {
  if (!draft) return;
  draft = { ...draft, text };
  // New edits after an export are unexported again.
  exported = false;
  saveCompletedDraft(draft);
  renderSummary();
  scheduleTypoCount();
}

finalEl.addEventListener("input", () => {
  updateDraftText(finalText());
  finalScroll.after();
});

// ---------- Fix typos ----------

const btnTypos = $<HTMLButtonElement>("#btn-typos");
const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
$("#btn-typos-key").textContent = isMac ? "⌥S" : "Alt+S";
let checker: Checker | null = null;
let checkerLoading: Promise<Checker> | null = null;

/** Load the dictionary (once), off the critical path of showing the Done screen. */
function loadSpell(): Promise<Checker> {
  checkerLoading ??= new Promise<void>((r) => setTimeout(r, 30))
    .then(() => import("./spell/load"))
    .then((m) => (checker = m.loadChecker()));
  return checkerLoading;
}

function setTyposButton(label: string, enabled: boolean): void {
  $("#btn-typos-label").textContent = label;
  btnTypos.disabled = !enabled;
}

function countTypos(): void {
  if (!checker || !draft) return;
  const n = checker.findTypos(finalText()).length;
  setTyposButton(n === 0 ? "No typos" : `Fix typos · ${n}`, n > 0);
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
  const typos = c.findTypos(finalText());
  if (typos.length === 0) {
    countTypos();
    setMessage("No typos found.", "ok");
    return;
  }
  setMessage("");
  review.open(finalText(), typos);
}

btnTypos.addEventListener("click", () => void openReview());
document.addEventListener("keydown", (e) => {
  if (!e.altKey || e.metaKey || e.ctrlKey || e.code !== "KeyS") return;
  if ($("#screen-complete").hidden || review.isOpen) return;
  e.preventDefault(); // ⌥S would otherwise type "ß" on a Mac
  void openReview();
});

$("#btn-copy").addEventListener("click", async () => {
  if (!draft) return;
  try {
    await copyText(finalText());
    markExported();
    setMessage("Copied.", "ok");
  } catch {
    setMessage("Couldn’t copy automatically. Select the text and copy it, or download it instead.", "error");
  }
});

function download(format: DownloadFormat): void {
  if (!draft) return;
  const name = draftFilename(draft.title, new Date(draft.completedAt), format);
  downloadText(draftFileContent(finalText(), draft.title, format), name, format);
  markExported();
  setMessage(`Downloaded ${name}`, "ok");
}

$("#btn-download-md").addEventListener("click", () => download("md"));
$("#btn-download-txt").addEventListener("click", () => download("txt"));

// ---------- Google Drive ----------

const btnDrive = $<HTMLButtonElement>("#btn-drive");
const clientId = getClientId();
const driveAuth = clientId ? new DriveAuth(clientId) : null;

function driveAvailable(): boolean {
  return !!driveAuth && location.protocol !== "file:";
}

btnDrive.addEventListener("click", () => {
  if (!draft || btnDrive.disabled) return;
  if (!driveAuth) {
    setMessage("Google Drive isn’t set up: add VITE_GOOGLE_CLIENT_ID (see README). Copy and Download still work.", "error");
    return;
  }
  if (location.protocol === "file:") {
    setMessage("Google Drive needs the app served over http(s) (npm run dev / preview). Copy and Download still work.", "error");
    return;
  }
  const snapshot = { text: finalText(), title: draft.title, date: new Date(draft.completedAt) };
  btnDrive.disabled = true;
  setMessage("Connecting to Google…");
  // requestToken() is called synchronously inside the click so the popup isn't blocked.
  driveAuth
    .requestToken()
    .then((token) => {
      setMessage("Saving to Google Drive…");
      return saveDraftToDrive(token, snapshot);
    })
    .then((doc) => {
      if (finalText() === snapshot.text) markExported();
      const link = document.createElement("a");
      link.href = doc.webViewLink;
      link.target = "_blank";
      link.rel = "noopener";
      link.textContent = "Open in Google Docs";
      const msg = document.createDocumentFragment();
      msg.append("Saved to Write or Explode Drafts. ", link);
      setMessage(msg, "ok");
    })
    .catch((err: unknown) => {
      if (err instanceof DriveError && err.status === 401) driveAuth.invalidate();
      const text = err instanceof Error ? err.message : "Saving to Google Drive failed.";
      setMessage(`${text} Your draft is still here. Copy or Download still work.`, "error");
    })
    .finally(() => {
      btnDrive.disabled = false;
    });
});

$("#btn-another").addEventListener("click", () => {
  if (draft && !exported && !confirm("This draft hasn’t been exported. Discard it and start over?")) return;
  draft = null;
  clearCompletedDraft();
  // A new piece starts from a blank prompt.
  settings = { ...settings, title: "" };
  saveSettings(settings);
  renderSetup();
  show("setup");
});

window.addEventListener("beforeunload", (e) => {
  if (draft && !exported) {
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

renderSetup();
const saved = loadCompletedDraft();
if (saved) showComplete(saved, { exported: false });
else show("setup");
