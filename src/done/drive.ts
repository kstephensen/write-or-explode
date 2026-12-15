/**
 * Save to Drive on the Done screen: the Drive button's state, saving, choosing a folder, and
 * the full-page trip to Google to connect Drive (and carrying on once back).
 */
import { authReturned, currentUser, onAccountChange, recheckAccount, setDriveConnected, signInUrl } from "../account/account";
import { $ } from "../app/dom";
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
} from "../drive/api";
import { describeGoogleError, DriveAuth, GoogleError, loadGis, pickerKey, pickFolder } from "../drive/auth";
import { loadCompletedDraft, saveCompletedDraft, type CompletedDraft } from "./draft";
import { keyLabel, type CommandBar } from "./commandBar";
import { draftDocName, draftFileContent, mimeFor } from "./export";
import { SESSION_KEYS } from "../lib/keys";

export type DriveCommand = "drive" | "drive-new" | "drive-folder";

export interface DriveDeps {
  /** The Done screen's editor. */
  el: HTMLElement;
  bar: CommandBar;
  /** The completed draft on screen, or null. */
  draft: () => CompletedDraft | null;
  /** The draft's current text. */
  text: () => string;
  /** The current text is safely somewhere else now. */
  markExported: () => void;
  /** Carry on with a Drive command after coming back from connecting Drive. */
  run: (cmd: DriveCommand) => void;
}

export interface DriveActions {
  /** Save to Drive works here (the production site, or local development). */
  readonly available: boolean;
  /** A new draft (or none): forget where the last one was saved. */
  reset(): void;
  /** Signed out: load Google's library early, so ⌘⇧S can open its popup straight from the keypress. */
  preload(): void;
  /** The account spot has settled: preload, and finish a Drive command started before leaving for Google. */
  accountSettled(): void;
  /** Upload the draft. Resolves true once it's saved. */
  save(cmd?: "drive" | "drive-new"): Promise<boolean>;
  chooseFolder(): void;
  /** On the way to Google to connect Drive: the draft is safe in storage, so don't ask "Leave site?". */
  leaving(): boolean;
}

export function createDriveActions(deps: DriveDeps): DriveActions {
  const { el, bar } = deps;
  const driveAuth = isDriveOrigin(location) ? new DriveAuth(CLIENT_ID, { account: currentUser }) : null;
  // A token belongs to whoever was signed in (or nobody) when it was given.
  onAccountChange(() => driveAuth?.invalidate());
  /** The account spot has said who's signed in (or that accounts aren't available here). */
  let accountSettled = false;
  let leavingForGoogle = false;
  const canChooseFolder = pickerKey() !== "";
  const saveKeys = keyLabel("mod shift S");
  let driveBusy = false;
  /** The draft's last Drive save, so its card can say when, and Change can move it. */
  let lastSaved: { fileId: string; folder: DriveFolder; at: Date } | null = null;

  const setMessage = (content: string, kind: "" | "ok" | "error" = "", opts?: { sticky?: boolean }) => bar.message(content, kind, opts);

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
    if (driveAuth && accountSettled && !currentUser() && deps.draft()) loadGis().catch(() => {});
  }

  /**
   * Signed in, but Drive isn't connected yet (or Google revoked it): a full-page trip to Google
   * to allow it, and then `cmd` carries on by itself (resumeDrive). The draft goes back into
   * localStorage first, so the Done screen comes back with it. Returns false if it can't leave
   * safely (storage blocked or full).
   */
  function connectDrive(cmd: DriveCommand): boolean {
    const draft = deps.draft();
    if (!draft) return false;
    const d = { ...draft, text: deps.text() };
    saveCompletedDraft(d);
    if (loadCompletedDraft()?.text !== d.text) return false;
    try {
      sessionStorage.setItem(SESSION_KEYS.driveResume, cmd);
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
      cmd = sessionStorage.getItem(SESSION_KEYS.driveResume);
      sessionStorage.removeItem(SESSION_KEYS.driveResume);
    } catch {
      // no sessionStorage: nothing to resume
    }
    const back = authReturned();
    if (!cmd || !deps.draft() || $("#screen-complete").hidden || (!back.drive && !back.auth)) return;
    if (back.drive === "connected" && currentUser()?.drive) {
      if (cmd === "drive" || cmd === "drive-new" || cmd === "drive-folder") deps.run(cmd);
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
    const draft = deps.draft();
    if (!draft || !driveAuth || driveBusy) return Promise.resolve(false);
    if (navigator.onLine === false) {
      setMessage("You’re offline. Download instead.", "error");
      return Promise.resolve(false);
    }
    const text = deps.text();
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
          if (deps.draft() && deps.text() === text) deps.markExported();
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
        if (deps.draft() && !$("#screen-complete").hidden) el.focus({ preventScroll: true });
      });
  }

  renderDrive();

  return {
    available: !!driveAuth,
    reset() {
      lastSaved = null;
      renderDrive();
    },
    preload: preloadGis,
    accountSettled() {
      accountSettled = true;
      preloadGis();
      resumeDrive();
    },
    save: saveDrive,
    chooseFolder,
    leaving: () => leavingForGoogle,
  };
}
