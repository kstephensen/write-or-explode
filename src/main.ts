/**
 * Startup: build the screens, connect them, and show the first one.
 *
 * Each screen lives in its own module and never imports another screen; they talk through
 * the callbacks given here. The home page is the writing screen before its first keystroke, with
 * the setup module's settings bar and prompt around the draft. Order matters: several screens
 * add capture-phase keydown handlers to `document`, which run in the order they're added: the
 * Fix typos review's keys (created inside the Done screen), then the Done screen's shortcuts.
 * The writing screen's keep-focus handler and the F key here run after them.
 */
import "./styles.css";
import { initAccount } from "./account/account";
import { initPrefsSync } from "./account/prefsSync";
import { initSync } from "./account/sync";
import { $ } from "./app/dom";
import { createDoneScreen } from "./done/screen";
import { installDevPanel } from "./dev/devMode";
import { fullscreenOnFirstGesture, fullscreenSupported, isFullscreen, onFullscreenChange, toggleFullscreen } from "./lib/fullscreen";
import { installIcons } from "./lib/icons";
import { initEditing } from "./lib/richtext";
import { loadCompletedDraft } from "./done/draft";
import { createSetupScreen } from "./setup/screen";
import { createWritingScreen } from "./writing/screen";

// Paragraphs in both editors (writing and Done) are <div>s.
initEditing();

const setup = createSetupScreen({
  onChange: (s) => writing.retune(s),
  focusDraft: () => writing.focus(),
});
const writing = createWritingScreen({
  settings: () => setup.settings(),
  onBegin: () => setup.begin(),
  onReady: () => setup.unlock(),
  onWin: (d, anchor) => {
    // The finished draft keeps its prompt; the next piece starts from a blank one, however you leave Done.
    setup.clearPrompt();
    done.show(d, { exported: false, anchor });
  },
});
const done = createDoneScreen({
  onNewDraft: () => writing.start(setup.settings()),
});

// ---------- Fullscreen ----------

const btnFullscreen = $<HTMLButtonElement>("#btn-fullscreen");
// An icon at the end of the settings bar: corners out to enter, corners in to leave.
const FULLSCREEN_PATHS = { enter: "M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5", exit: "M9 4v5H4M15 4v5h5M20 15h-5v5M4 15h5v5" };
btnFullscreen.closest<HTMLElement>(".config-fullscreen")!.hidden = !fullscreenSupported();
btnFullscreen.addEventListener("click", () => void toggleFullscreen());
onFullscreenChange(() => {
  const on = isFullscreen();
  const label = on ? "Exit full screen" : "Full screen";
  btnFullscreen.setAttribute("aria-label", label);
  btnFullscreen.parentElement!.dataset.tip = label;
  btnFullscreen.querySelector("path")!.setAttribute("d", on ? FULLSCREEN_PATHS.exit : FULLSCREEN_PATHS.enter);
});

// F toggles fullscreen outside the writing screen, when not typing in a field.
document.addEventListener("keydown", (e) => {
  if (e.key !== "f" && e.key !== "F") return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const t = e.target as HTMLElement;
  if (t.closest("input, textarea, [contenteditable]") || done.reviewOpen()) return;
  if (!$("#screen-writing").hidden) return;
  e.preventDefault();
  void toggleFullscreen();
});

if (new URLSearchParams(location.search).get("fullscreen") === "1") {
  document.documentElement.classList.add("kiosk");
  fullscreenOnFirstGesture();
}

// ---------- Boot ----------

// The DEV panel, under `npm run dev` only (see dev/devMode.ts).
if (import.meta.env.DEV) {
  installDevPanel({ showDone: (d) => done.show(d, { exported: false }), finish: writing.finish });
}

installIcons();
initSync({ onChange: setup.renderStats });
initPrefsSync({
  onApplied: (words) => {
    setup.reload();
    done.prefsApplied(words);
  },
});
void initAccount($("#account")).then(() => done.accountSettled());

setup.render();
const saved = loadCompletedDraft();
if (saved) done.show(saved, { exported: false });
else writing.start(setup.settings());
