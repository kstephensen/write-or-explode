/**
 * Loads Google Identity Services (the "Sign in with Google" library) on demand. Idempotent: one
 * script tag, one promise, and an existing tag (another feature may have added it) is reused.
 */

const GIS_SRC = "https://accounts.google.com/gsi/client";

/** The parts of google.accounts.id this app uses. */
export interface GisId {
  initialize(config: {
    client_id: string;
    callback: (response: { credential: string }) => void;
    auto_select?: boolean;
    cancel_on_tap_outside?: boolean;
    context?: "signin" | "signup" | "use";
    ux_mode?: "popup" | "redirect";
  }): void;
  renderButton(parent: HTMLElement, options: Record<string, string | number>): void;
}

declare global {
  /** Google's `window.google`. Each module adds the parts it uses (see google.ts). */
  interface GoogleGlobal {
    accounts?: GoogleAccounts;
  }
  interface GoogleAccounts {
    id?: GisId;
  }
  interface Window {
    google?: GoogleGlobal;
  }
}

let loading: Promise<GisId> | null = null;

export function loadGis(timeoutMs = 10_000): Promise<GisId> {
  const ready = window.google?.accounts?.id;
  if (ready) return Promise.resolve(ready);
  if (loading) return loading;

  loading = new Promise<GisId>((resolve, reject) => {
    let script = document.querySelector<HTMLScriptElement>(`script[src="${GIS_SRC}"]`);
    const ours = !script;
    if (!script) {
      script = Object.assign(document.createElement("script"), { src: GIS_SRC, async: true });
      document.head.append(script);
    }
    const fail = (why: string) => {
      clearTimeout(timer);
      loading = null; // a later call can try again
      if (ours) script.remove();
      reject(new Error(`Google sign-in didn't load (${why})`));
    };
    const timer = setTimeout(() => fail("timeout"), timeoutMs);
    script.addEventListener(
      "load",
      () => {
        clearTimeout(timer);
        const id = window.google?.accounts?.id;
        if (id) resolve(id);
        else fail("missing");
      },
      { once: true },
    );
    script.addEventListener("error", () => fail("network"), { once: true });
  });
  return loading;
}
