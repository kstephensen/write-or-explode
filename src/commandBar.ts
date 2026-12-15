/**
 * The Done screen's command bar: a quiet row of keyboard hints along the
 * bottom (fix typos, copy, download, save to Drive, new draft). The step you're on is
 * highlighted: fixing typos, then exporting, then starting a new draft.
 */

export type Command =
  | "autofix"
  | "review"
  | "copy"
  | "download"
  | "format"
  | "new"
  | "copy-new"
  | "download-new"
  | "discard"
  | "stay"
  | "drive"
  | "drive-new"
  | "drive-folder";


/** One change auto-fix would make, shown in the hover preview. */
export interface AutoFixItem {
  key: string;
  from: string;
  to: string;
  count: number;
  included: boolean;
}

export interface DriveState {
  /** Drive works here (a registered origin, not file://). */
  available: boolean;
  /** A save or folder pick is in progress. */
  busy: boolean;
  /** The build has a Picker key, so the folder can be changed. */
  canChooseFolder: boolean;
  /** Where the next save goes. */
  folderName: string;
  /** That folder in Drive, once it exists. */
  folderHref: string | null;
  /** When this draft was last saved there, if it was. */
  savedAt: Date | null;
}

export interface TypoCounts {
  /** True until the dictionary has loaded. */
  loading: boolean;
  total: number;
  /** How many auto-fix would change. */
  auto: number;
}

/** How long a confirmation ("Copied ✓", "Fixed 3 typos ✓ …") stays in the bar. */
export const MESSAGE_MS = 4000;

export const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

const KEY_NAMES: Record<string, [mac: string, other: string]> = {
  mod: ["⌘", "Ctrl+"],
  alt: ["⌥", "Alt+"],
  shift: ["⇧", "Shift+"],
  Enter: ["↵", "Enter"],
};

/** "mod shift S" -> "⌘⇧S" on a Mac, "Ctrl+Shift+S" elsewhere. */
export function keyLabel(keys: string): string {
  return keys
    .split(" ")
    .map((k) => {
      const name = KEY_NAMES[k];
      if (!name) return k;
      // A trailing Enter on its own reads better as a word off the Mac.
      return isMac ? name[0] : name[1];
    })
    .join("");
}

/** True for ⌘ on a Mac and Ctrl elsewhere (either is accepted, for external keyboards). */
export function isMod(e: KeyboardEvent): boolean {
  return e.metaKey || e.ctrlKey;
}

const $ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector<T>(sel)!;

export class CommandBar {
  readonly root = $("#command-bar");
  private readonly msg = $("#export-msg");
  private readonly confirmDialog = $<HTMLDialogElement>("#new-confirm");
  private _confirming = false;

  private previewTimer: ReturnType<typeof setTimeout> | undefined;
  private messageTimer: ReturnType<typeof setTimeout> | undefined;
  private hovering = false;
  private showPreview: () => void = () => {};

  constructor(
    run: (cmd: Command) => void,
    onToggleFix: (key: string, included: boolean) => void,
    /** A row in the auto-fix preview is pointed at or focused (a typo key), or nothing is (null). */
    onPeek: (key: string | null) => void = () => {},
  ) {
    document.querySelectorAll<HTMLElement>("#command-bar kbd[data-keys], #new-confirm kbd[data-keys]").forEach((k) => {
      k.textContent = keyLabel(k.dataset.keys!);
    });
    // Keep focus (and the caret) in the draft when a command is clicked.
    this.root.addEventListener("mousedown", (e) => {
      if ((e.target as HTMLElement).closest(".cmd, button.pop-link")) e.preventDefault();
    });
    this.root.addEventListener("click", (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLElement>("[data-cmd]");
      if (btn) run(btn.dataset.cmd as Command);
    });

    // "Start a new draft?" A click outside the card, like Esc, keeps editing.
    this.confirmDialog.addEventListener("click", (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLElement>("[data-cmd]");
      if (btn) run(btn.dataset.cmd as Command);
      else if (e.target === this.confirmDialog) run("stay");
    });
    this.confirmDialog.addEventListener("cancel", (e) => {
      e.preventDefault();
      run("stay");
    });

    // Hover (or focus) Auto-fix to skim what it will change, and untick mistakes.
    const wrap = $("#autofix-wrap");
    const preview = $("#fix-preview");
    const showPreview = () => {
      clearTimeout(this.previewTimer);
      if ($("#fix-list").children.length) preview.hidden = false;
    };
    const hidePreview = (delay: number) => {
      clearTimeout(this.previewTimer);
      this.previewTimer = setTimeout(() => {
        if (!this.hovering && !wrap.contains(document.activeElement)) {
          preview.hidden = true;
          onPeek(null);
        }
      }, delay);
    };
    this.showPreview = showPreview;
    wrap.addEventListener("mouseenter", () => {
      this.hovering = true;
      showPreview();
    });
    wrap.addEventListener("mouseleave", () => {
      this.hovering = false;
      hidePreview(250);
    });
    wrap.addEventListener("focusin", showPreview);
    wrap.addEventListener("focusout", () => hidePreview(0));
    wrap.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !preview.hidden) {
        e.stopPropagation();
        preview.hidden = true;
        onPeek(null);
      }
    });
    // Point at (or Tab to) a row to see that typo marked in the draft.
    const list = $("#fix-list");
    const rowKey = (e: Event) => (e.target as HTMLElement).closest<HTMLElement>("li[data-key]")?.dataset.key ?? null;
    list.addEventListener("mouseover", (e) => onPeek(rowKey(e)));
    list.addEventListener("focusin", (e) => onPeek(rowKey(e)));
    list.addEventListener("mouseleave", () => {
      if (!list.contains(document.activeElement)) onPeek(null);
    });
    list.addEventListener("focusout", (e) => {
      if (!list.contains(e.relatedTarget as Node)) onPeek(null);
    });

    // Hover (or focus) Save to Drive to see where it saves, open that folder, or change it.
    hoverCard($("#drive-group", this.root), $("#drive-preview", this.root));
    $("#fix-list").addEventListener("change", (e) => {
      const box = e.target as HTMLInputElement;
      if (box.dataset.key) onToggleFix(box.dataset.key, box.checked);
    });
  }

  /** The changes auto-fix would make, each with a checkbox to leave it out. */
  setAutoFixes(items: AutoFixItem[]): void {
    const list = $("#fix-list");
    // Rebuilding while someone is ticking boxes would lose their place: update in place when the words match.
    const same =
      list.children.length === items.length &&
      items.every((it, i) => (list.children[i] as HTMLElement).dataset.key === it.key);
    if (same) {
      items.forEach((it, i) => {
        const li = list.children[i] as HTMLElement;
        li.classList.toggle("excluded", !it.included);
        li.querySelector("input")!.checked = it.included;
      });
    } else {
      list.replaceChildren(
        ...items.map((it) => {
          const li = document.createElement("li");
          li.dataset.key = it.key;
          li.classList.toggle("excluded", !it.included);
          const label = document.createElement("label");
          label.className = "fix-row";
          const box = document.createElement("input");
          box.type = "checkbox";
          box.checked = it.included;
          box.dataset.key = it.key;
          const from = Object.assign(document.createElement("span"), { className: "fix-from", textContent: it.from });
          const to = Object.assign(document.createElement("span"), { className: "fix-to", textContent: it.to });
          label.append(box, from, " → ", to);
          if (it.count > 1) label.append(Object.assign(document.createElement("span"), { className: "fix-count", textContent: `×${it.count}` }));
          li.append(label);
          return li;
        }),
      );
    }
    if (!items.length) $("#fix-preview").hidden = true;
    else if (this.hovering) this.showPreview();
  }

  get confirming(): boolean {
    return this._confirming;
  }

  /** Ask before discarding an unexported draft, in a small card over the dimmed draft. */
  setConfirming(on: boolean): void {
    this._confirming = on;
    const d = this.confirmDialog;
    if (on && !d.open) {
      this.message("");
      d.showModal();
      d.focus(); // the card, not a button: Enter is handled as "discard" by the shortcut handler
    } else if (!on && d.open) {
      d.close();
    }
  }

  setTypos(t: TypoCounts): void {
    const auto = $("#autofix-wrap");
    const review = $<HTMLButtonElement>('[data-cmd="review"]', this.root);
    const note = $("#typos-note");
    // Stays visible with 0 while the preview lists unticked words, so they can be ticked again.
    auto.hidden = t.loading || $("#fix-list").children.length === 0;
    review.hidden = t.loading || t.total === 0;
    $("#n-auto").textContent = String(t.auto);
    $("#n-review").textContent = String(t.total);
    note.hidden = !t.loading && t.total > 0;
    note.textContent = t.loading ? "Checking spelling…" : "No typos";
  }

  /** Show or hide Save to Drive, here and in the new-draft card, and fill in its card. */
  setDrive(d: DriveState): void {
    $("#drive-group", this.root).hidden = !d.available;
    $("#drive-new", this.confirmDialog).hidden = !d.available;
    $("#drive-folder-name", this.root).textContent = d.folderName;
    const open = $<HTMLAnchorElement>("#drive-open", this.root);
    open.hidden = !d.folderHref;
    if (d.folderHref) open.href = d.folderHref;
    else open.removeAttribute("href");
    open.setAttribute("aria-label", `Open ${d.folderName} in Google Drive`);
    const change = $("#drive-change", this.root);
    change.hidden = !d.canChooseFolder;
    change.setAttribute("aria-label", "Change the Drive folder");
    $("#drive-saved", this.root).textContent = d.savedAt
      ? `This draft was saved here at ${d.savedAt.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.`
      : "Not saved there yet.";
    const save = $<HTMLButtonElement>('[data-cmd="drive"]', this.root);
    save.setAttribute("aria-disabled", String(d.busy));
    save.classList.toggle("busy", d.busy);
    $("#confirm-why", this.confirmDialog).textContent = d.available
      ? "This one hasn’t been copied, downloaded or saved to Drive yet."
      : "This one hasn’t been copied or downloaded yet.";
  }

  setFormat(format: "md" | "txt"): void {
    $("#fmt-current").textContent = `.${format}`;
    const other = format === "md" ? "txt" : "md";
    const btn = $("#fmt-other");
    btn.textContent = `.${other}`;
    btn.title = `Download as .${other} instead`;
  }

  /**
   * Show a status line. Confirmations fade away after `MESSAGE_MS` (errors
   * stay until the next action). ⌘Z still undoes an auto-fix after its
   * message has gone, until you type.
   */
  message(content: string | Node, kind: "" | "ok" | "error" = "", opts: { sticky?: boolean } = {}): void {
    clearTimeout(this.messageTimer);
    this.msg.className = `bar-msg ${kind}`;
    this.msg.replaceChildren(content);
    // A message with a link stays until the next action, so there's time to click it.
    if (kind === "ok" && !opts.sticky) {
      this.messageTimer = setTimeout(() => {
        this.msg.classList.add("fading");
        this.messageTimer = setTimeout(() => this.message(""), 400);
      }, MESSAGE_MS);
    }
  }

  /** Build a message from text, key hints and nodes: ["Fixed 3 ✓ ", { keys: "mod Z" }, " Undo"]. */
  static compose(parts: Array<string | Node | { keys: string }>): DocumentFragment {
    const f = document.createDocumentFragment();
    for (const p of parts) {
      if (typeof p === "string" || p instanceof Node) f.append(p);
      else {
        const k = document.createElement("kbd");
        k.className = "key";
        k.textContent = keyLabel(p.keys);
        f.append(k);
      }
    }
    return f;
  }
}

/**
 * Show `card` while the mouse is over `wrap` or focus is in it. It stays a
 * moment after the mouse leaves, so it can be reached, and Esc closes it.
 */
function hoverCard(wrap: HTMLElement, card: HTMLElement): void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let hovering = false;
  const show = () => {
    clearTimeout(timer);
    card.hidden = false;
  };
  const hide = (delay: number) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!hovering && !wrap.contains(document.activeElement)) card.hidden = true;
    }, delay);
  };
  wrap.addEventListener("mouseenter", () => {
    hovering = true;
    show();
  });
  wrap.addEventListener("mouseleave", () => {
    hovering = false;
    hide(250);
  });
  wrap.addEventListener("focusin", show);
  wrap.addEventListener("focusout", () => hide(0));
  wrap.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !card.hidden) {
      e.stopPropagation();
      card.hidden = true;
    }
  });
}
