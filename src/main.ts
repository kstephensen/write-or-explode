import "./styles.css";
import { Editor } from "./editor";
import { IdleTimer } from "./idleTimer";
import { ProgressView } from "./progress";
import { Session } from "./session";
import { LIMITS, loadSettings, normalizeSettings, saveSettings, type GoalType, type Settings } from "./settings";

export type ScreenName = "setup" | "writing" | "lost";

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
}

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

const editor = new Editor($<HTMLTextAreaElement>("#editor"), $("#screen-writing"), $("#tail"));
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
}

function setTyping(on: boolean): void {
  document.body.classList.toggle("typing", on);
}

editor.el.addEventListener("input", () => {
  if (!session?.active || !timer) return;
  if (!editor.guard.enforce()) return; // hardcore: a backwards edit was reverted
  if (session.phase === "ready") timer.start();
  session.input(editor.value);
  timer.poke();
  editor.setDanger(0);
  editor.scrollToEnd();
  editor.renderTail();
  setTyping(true);
  tick();
});

// Keep focus in the editor: clicks elsewhere on the writing screen, or
// keystrokes while focus has wandered, go back to the draft.
$("#screen-writing").addEventListener("mousedown", (e) => {
  if (e.target !== editor.el && session?.active) {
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

// Moving the mouse briefly reveals the cursor again.
document.addEventListener("mousemove", () => {
  if (!document.body.classList.contains("typing")) return;
  setTyping(false);
  clearTimeout(typingTimeout);
  typingTimeout = setTimeout(() => session?.phase === "writing" && setTyping(true), 1500);
});

function lose(): void {
  if (!session) return;
  const words = session.words();
  session.lose();
  timer?.stop();
  editor.setHardcore(false);
  editor.reset();
  setTyping(false);
  $("#lost-detail").textContent = words > 0 ? `${words.toLocaleString()} ${words === 1 ? "word" : "words"}, deleted.` : "";
  show("lost");
  $("#btn-restart").focus();
}

$("#btn-restart").addEventListener("click", () => startSession(settings));
$("#btn-lost-settings").addEventListener("click", () => {
  renderSetup();
  show("setup");
});

renderSetup();
show("setup");
