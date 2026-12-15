/**
 * Startup: build the screens, connect them, and show the first one.
 *
 * Each screen lives in its own module and never imports another screen; they talk through
 * the callbacks given here. Order matters: several screens add capture-phase keydown handlers
 * to `document`, which run in the order they're added. The start page's Enter comes first,
 * then the Fix typos review's keys (created inside the Done screen), then the Done screen's
 * shortcuts. The writing screen's keep-focus handler and the F key here run after them.
 */
import "./styles.css";
import { initAccount } from "./account/account";
import { initSync } from "./account/sync";
import { $, show } from "./app/dom";
import { createDoneScreen } from "./done/screen";
import { fullscreenOnFirstGesture, fullscreenSupported, isFullscreen, onFullscreenChange, toggleFullscreen } from "./lib/fullscreen";
import { installIcons } from "./lib/icons";
import { initEditing } from "./lib/richtext";
import { loadCompletedDraft, migrateLegacyKeys } from "./lib/storage";
import { createSetupScreen } from "./setup/screen";
import { createWritingScreen } from "./writing/screen";

// Before anything reads storage.
migrateLegacyKeys();
// Paragraphs in both editors (writing and Done) are <div>s.
initEditing();

const setup = createSetupScreen({ onStart: (s) => writing.start(s) });
const writing = createWritingScreen({
  settings: () => setup.settings(),
  onWin: (d) => done.show(d, { exported: false, focusEnd: true }),
  onChangeSettings: () => setup.openSettings(),
});
const done = createDoneScreen({ onNewDraft: () => setup.startNewDraft() });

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

installIcons();
initSync({ onChange: setup.renderStats });
void initAccount($("#account")).then(() => done.accountSettled());

setup.render();
const saved = loadCompletedDraft();
if (saved) done.show(saved, { exported: false });
else show("setup");
