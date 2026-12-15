/**
 * The start page: the prompt, the goal settings (folded away behind a one-line summary),
 * and the streak line. Starting a session is handed to `onStart`.
 */
import { visibleHistory } from "../account/sync";
import { $, prefersReducedMotion, show } from "../app/dom";
import { currentStreak, wordsThisWeek } from "../stats/stats";
import prompts from "./prompts.json";
import { goalAmount, LIMITS, loadSettings, normalizeSettings, saveSettings, type GoalType, type Settings } from "./settings";

export interface SetupScreenDeps {
  /** Start writing with these settings (already saved). */
  onStart: (s: Settings) => void;
}

export interface SetupScreen {
  /** Fill the form and the stats line from the saved settings and history. */
  render(): void;
  /** The current settings. */
  settings(): Settings;
  /** Show the start page with the settings unfolded. */
  openSettings(): void;
  /** A new piece starts from a blank prompt: clear the title and show the start page. */
  startNewDraft(): void;
  /** Redraw the streak line (stats sync calls this when runs arrive). */
  renderStats(): void;
}

const FOLD_MS = { open: 460, close: 420 }; // match --fold in styles.css

export function createSetupScreen(deps: SetupScreenDeps): SetupScreen {
  const form = $<HTMLFormElement>("#setup-form");
  const amountInput = $<HTMLInputElement>("#goal-amount");
  const graceInput = $<HTMLInputElement>("#grace");
  const graceOut = $<HTMLOutputElement>("#grace-out");
  const hardcoreInput = $<HTMLInputElement>("#hardcore");
  const hideTextInput = $<HTMLInputElement>("#hide-text");
  const titleInput = $<HTMLInputElement>("#title");
  const goalHint = $("#goal-hint");
  const adjustBtn = $<HTMLButtonElement>("#btn-adjust");
  const settingsPanel = $("#settings");

  let settings: Settings = loadSettings();
  let scrollAnim = 0;
  let lastPrompt = -1;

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

  function render(): void {
    form.querySelectorAll<HTMLInputElement>('input[name="goalType"]').forEach((r) => {
      r.checked = r.value === settings.goalType;
    });
    syncGoalField(settings.goalType);
    graceInput.value = String(settings.graceSeconds);
    graceOut.value = `${settings.graceSeconds}s`;
    hardcoreInput.checked = settings.hardcore;
    hideTextInput.checked = settings.hideText;
    titleInput.value = settings.title;
    renderSummary();
    renderStats();
  }

  /** The settings in one line, e.g. "15 minutes · 5s grace · hardcore". */
  function renderSummary(): void {
    const s = settings;
    const amount = goalAmount(s).toLocaleString();
    const unit = s.goalType === "minutes" ? (s.minutes === 1 ? "minute" : "minutes") : "words";
    const parts = [`${amount} ${unit}`, `${s.graceSeconds}s grace`];
    if (s.hardcore) parts.push("hardcore");
    if (s.hideText) parts.push("hidden text");
    $("#setup-summary").textContent = parts.join(" · ");
  }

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
    if (prefersReducedMotion()) {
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
    renderSummary();
  });

  graceInput.addEventListener("input", () => {
    graceOut.value = `${graceInput.value}s`;
  });

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    setSettingsOpen(false, { animate: false }); // the next visit starts tidy
    deps.onStart(readSetup());
  });

  return {
    render,
    settings: () => settings,
    openSettings() {
      render();
      show("setup");
      setSettingsOpen(true);
    },
    startNewDraft() {
      settings = { ...settings, title: "" };
      saveSettings(settings);
      render();
      show("setup");
    },
    renderStats,
  };
}
