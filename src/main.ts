import "./styles.css";
import { goalAmount, LIMITS, loadSettings, normalizeSettings, saveSettings, type GoalType, type Settings } from "./settings";

export type ScreenName = "setup";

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
  const s = readSetup();
  console.info("start", goalAmount(s), s);
});

renderSetup();
show("setup");
