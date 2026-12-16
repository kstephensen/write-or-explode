/**
 * The settings bar and the prompt on the home page (the writing screen before the first
 * keystroke), plus the streak line. Every change is saved at once and handed to `onChange`,
 * so the waiting session always matches the bar.
 */
import { visibleHistory } from "../account/sync";
import { $ } from "../app/dom";
import { hoverCard } from "../lib/hoverCard";
import { renderStatsCard } from "../stats/card";
import { chartData, currentStreak, wordsThisWeek } from "../stats/stats";
import prompts from "./prompts.json";
import { goalAmount, loadSettings, normalizeSettings, saveSettings, type Settings } from "./settings";
import { LIMITS, type GoalType } from "../../shared/prefs";

export interface SetupScreenDeps {
  /** The settings changed on the home page (already saved). */
  onChange: (s: Settings) => void;
  /** Put the caret back in the draft, e.g. after Random prompt or Enter in a field. */
  focusDraft: () => void;
}

export interface SetupScreen {
  /** Fill the bar, the prompt and the stats line from the saved settings and history. */
  render(): void;
  /** The current settings. */
  settings(): Settings;
  /** Writing has begun: read the prompt as it stands, lock it, and return the settings in force. */
  begin(): Settings;
  /** Back on the home page: the prompt is editable again and sized to its text. */
  unlock(): void;
  /** A new piece starts from a blank prompt. */
  clearPrompt(): void;
  /** Redraw the streak line (stats sync calls this when runs arrive). */
  renderStats(): void;
  /** The saved settings changed (the account's arrived): show them, or wait until writing ends. */
  reload(): void;
}

/** "1–180", kept on one line (a word joiner on each side of the dash). */
const range = (min: number, max: number) => `${min.toLocaleString()}\u2060–\u2060${max.toLocaleString()}`;

/** One click each. Anything else in range goes in the "custom" field beside them. */
const PRESETS = { minutes: [5, 10, 15, 30], words: [250, 500, 1000], grace: [3, 5, 10, 15] } as const;

export function createSetupScreen(deps: SetupScreenDeps): SetupScreen {
  const form = $<HTMLFormElement>("#setup-form");
  const amountInput = $<HTMLInputElement>("#goal-amount");
  const graceInput = $<HTMLInputElement>("#grace");
  const hardcoreInput = $<HTMLInputElement>("#hardcore");
  const hideTextInput = $<HTMLInputElement>("#hide-text");
  const titleInput = $<HTMLTextAreaElement>("#title");
  const goalPresets = $("#goal-presets");
  const gracePresets = $("#grace-presets");

  let settings: Settings = loadSettings();
  let lastPrompt = -1;
  /** Settings arrived while writing: show them once it ends. */
  let reloadDue = false;

  /** The prompt is a one-line value in a textarea, so a long one wraps into view. Keep it to one line, sized to its text. */
  function fitTitle(): void {
    if (/[\r\n]/.test(titleInput.value)) titleInput.value = titleInput.value.replace(/\s*[\r\n]+\s*/g, " ");
    if (CSS.supports("field-sizing", "content") || titleInput.closest("[hidden]")) return;
    titleInput.style.height = "auto";
    titleInput.style.height = `${titleInput.scrollHeight}px`;
  }
  titleInput.addEventListener("input", fitTitle);
  window.addEventListener("resize", fitTitle);

  function selectedGoalType(): GoalType {
    const checked = form.querySelector<HTMLInputElement>('input[name="goalType"]:checked');
    return checked?.value === "words" ? "words" : "minutes";
  }

  /** A radio styled as a chip, e.g. "15" or "5s". */
  function presetChip(name: string, value: number, label: string): HTMLLabelElement {
    const input = Object.assign(document.createElement("input"), { type: "radio", name, value: String(value) });
    const text = Object.assign(document.createElement("span"), { textContent: label });
    const chip = Object.assign(document.createElement("label"), { className: "chip" });
    chip.append(input, text);
    return chip;
  }

  /** Show presets for a value, ticking the one that matches; otherwise the custom field holds it. */
  function renderPresets(
    box: HTMLElement,
    name: string,
    values: readonly number[],
    current: number,
    custom: HTMLInputElement,
    label: (n: number) => string,
  ): void {
    const key = values.join(",");
    // Rebuild only when the set changes (minutes <-> words), so a focused chip keeps its focus.
    if (box.dataset.values !== key) {
      box.replaceChildren(...values.map((n) => presetChip(name, n, label(n))));
      box.dataset.values = key;
    }
    box.querySelectorAll<HTMLInputElement>("input").forEach((r) => (r.checked = Number(r.value) === current));
    const isCustom = !values.includes(current);
    custom.value = isCustom ? String(current) : "";
    custom.classList.toggle("on", isCustom);
  }

  function render(): void {
    const type = settings.goalType;
    form.querySelectorAll<HTMLInputElement>('input[name="goalType"]').forEach((r) => (r.checked = r.value === type));
    const lim = LIMITS[type];
    amountInput.min = String(lim.min);
    amountInput.max = String(lim.max);
    amountInput.step = type === "words" ? "50" : "1";
    $("#goal-group").dataset.tip =
      type === "minutes"
        ? `How long to write. Or set your own, ${range(lim.min, lim.max)}\u00a0minutes.`
        : `How many words to write. Or set your own, ${range(lim.min, lim.max)}.`;
    renderPresets(goalPresets, "amountPreset", PRESETS[type], goalAmount(settings), amountInput, String);
    graceInput.min = String(LIMITS.graceSeconds.min);
    graceInput.max = String(LIMITS.graceSeconds.max);
    renderPresets(gracePresets, "gracePreset", PRESETS.grace, settings.graceSeconds, graceInput, (n) => `${n}s`);
    hardcoreInput.checked = settings.hardcore;
    hideTextInput.checked = settings.hideText;
    titleInput.value = settings.title;
    fitTitle();
    renderStats();
  }

  /** A preset's value, or the custom field's if it has one. */
  function chosen(presetName: string, custom: HTMLInputElement, fallback: number): number {
    const typed = custom.value === "" ? NaN : Number(custom.value);
    if (Number.isFinite(typed)) return typed;
    const preset = form.querySelector<HTMLInputElement>(`input[name="${presetName}"]:checked`);
    return preset ? Number(preset.value) : fallback;
  }

  /** Read the bar and the prompt into settings (clamped) and persist. */
  function readSetup(): Settings {
    const type = selectedGoalType();
    settings = normalizeSettings({
      ...settings,
      goalType: type,
      [type]: chosen("amountPreset", amountInput, settings[type]),
      graceSeconds: chosen("gracePreset", graceInput, settings.graceSeconds),
      hardcore: hardcoreInput.checked,
      hideText: hideTextInput.checked,
      title: titleInput.value.trim(),
    });
    saveSettings(settings);
    return settings;
  }

  form.addEventListener("change", (e) => {
    const target = e.target as HTMLInputElement;
    // Picking a preset clears the custom field, so the preset counts.
    if (target.name === "amountPreset") amountInput.value = "";
    if (target.name === "gracePreset") graceInput.value = "";
    // Each goal type keeps its own amount: switching shows the other one.
    if (target.name === "goalType") settings = normalizeSettings({ ...settings, goalType: target.value });
    else readSetup();
    saveSettings(settings);
    render(); // reflect clamping, and which preset is on
    deps.onChange(settings);
  });
  // The prompt sits outside the form in the page (it's linked by form="setup-form"), so its events don't reach the form.
  titleInput.addEventListener("change", () => readSetup());
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    deps.focusDraft();
  });

  function renderStats(): void {
    const wrap = $("#stats-wrap");
    const el = $("#stats");
    const history = visibleHistory();
    if (history.length === 0) {
      wrap.hidden = true;
      return;
    }
    const streak = currentStreak(history);
    const week = wordsThisWeek(history);
    el.replaceChildren();
    const strong = (t: string) => Object.assign(document.createElement("strong"), { textContent: t });
    el.append(strong(String(streak)), ` day streak · `, strong(week.toLocaleString()), ` words this week`);
    renderStatsCard($("#stats-card"), chartData(history));
    wrap.hidden = false;
  }
  // Hover (or focus, or tap) the streak line for the last 26 weeks, day by day.
  hoverCard($("#stats-wrap"), $("#stats-card"));

  $("#btn-prompt").addEventListener("click", () => {
    let i = Math.floor(Math.random() * prompts.length);
    if (prompts.length > 1 && i === lastPrompt) i = (i + 1) % prompts.length;
    lastPrompt = i;
    titleInput.value = prompts[i];
    fitTitle();
    readSetup();
    deps.focusDraft(); // straight back to writing
  });

  // Tooltips step aside once you type (say Enter from a custom field, on to the draft, with the
  // mouse still resting on the bar) and come back when the mouse moves. Tab and the arrows keep
  // them, so they still show for the setting you've moved to.
  const NAV_KEYS = new Set(["Tab", "Shift", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]);
  let pointer = { x: -1, y: -1 };
  document.addEventListener("keydown", (e) => {
    if (!NAV_KEYS.has(e.key)) form.classList.add("tips-off");
  });
  document.addEventListener("mousemove", (e) => {
    const moved = Math.abs(e.clientX - pointer.x) + Math.abs(e.clientY - pointer.y);
    pointer = { x: e.clientX, y: e.clientY };
    if (moved >= 4) form.classList.remove("tips-off");
  });

  function reload(): void {
    if (titleInput.readOnly) {
      reloadDue = true;
      return;
    }
    reloadDue = false;
    // The prompt isn't synced: keep what's in the box, even mid-typing.
    settings = { ...loadSettings(), title: titleInput.value };
    render();
    deps.onChange(settings);
  }

  function setLocked(locked: boolean): void {
    titleInput.readOnly = locked;
    titleInput.tabIndex = locked ? -1 : 0;
  }

  return {
    render,
    settings: () => settings,
    begin() {
      setLocked(true);
      return readSetup();
    },
    unlock() {
      setLocked(false);
      fitTitle();
      renderStats(); // a run may have just ended
      if (reloadDue) reload();
    },
    clearPrompt() {
      settings = { ...settings, title: "" };
      saveSettings(settings);
      render();
    },
    renderStats,
    reload,
  };
}
