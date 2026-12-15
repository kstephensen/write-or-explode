# Write or Explode

<img src="src/assets/logo.png" width="192" height="192" alt="Pixel-art bomb with a red 00:01 timer, exploding" style="image-rendering: pixelated">

**A no-editing drafting app.** Set a goal, then type. Stop for more than a few seconds and the draft is gone. Reach the goal and you export it to edit somewhere else, usually Google Docs.

Write or Explode separates drafting from editing, and it only does the drafting. There's no backspace, no going back and no stopping. All the editing happens afterwards.

- Static web app: Vite + vanilla TypeScript, no framework, no backend, no accounts
- Builds to a **single self-contained `index.html`** that also runs from `file://`
- Optional **Save to Google Drive**, client-side only, using the narrow `drive.file` scope
- Runs full-screen on a **Raspberry Pi** in Chromium kiosk mode

## How it works

1. **Setup:** pick a goal (1–180 minutes or 50–5,000 words), a grace period (3–15 s), Hardcore mode, Hide text, and an optional prompt or title. There's also a **Random prompt** button. Your last settings are remembered.
2. **Write:** a dark, full-screen page. The clock starts with your first keystroke. Press Enter for a new paragraph, and each paragraph gets a small gap after it, like "space after paragraph" in Word or Docs. The line you're typing stays at a steady height on screen.
3. **Warning:** after 40% of the grace period with no typing, the text fades toward red. Typing again restores it instantly.
4. **Lose:** when the grace period runs out, the draft blows up in a short 8-bit explosion (skipped if your system asks for reduced motion) and is deleted. It's held only in memory and can't be recovered. You'll see *Gone. Start again.*
5. **Win:** at the goal the timer stops, editing unlocks, and you can fix typos and export:
   - **Fix typos** (⌥S / Alt+S): a keyboard-first review, one misspelling at a time (see below)
   - **Copy to clipboard**: the exact draft as plain text
   - **Download**: `YYYY-MM-DD-<title-slug or "draft">.md` (title as an H1), or `.txt`. Paragraphs are separated by a blank line.
   - **Save to Google Drive**: a new, editable Google Doc in a `Write or Explode Drafts` folder, with an *Open in Google Docs* link
   - **Write another**: back to setup with a blank prompt. It asks first if the draft hasn't been exported.

**Hardcore mode** (on by default) blocks everything that deletes text or moves back through it until the goal is reached:
- Backspace and Delete with any modifier
- Arrow keys, Home, End, Page Up and Page Down
- Cmd/Ctrl + Z, Y, X, A and V
- macOS Ctrl-key editing shortcuts
- Paste, cut, drag-and-drop and the context menu
- Clicking or tapping to move the caret
- `beforeinput` deletes and undo/redo, which also covers mobile keyboards

As a backstop, the text must always start with the last accepted text, so even a non-cancelable IME edit gets reverted.

**Safety net:** a draft in progress is never saved anywhere, because the risk of losing it is the point. A *completed* draft is saved to `localStorage` until you export or dismiss it, so a refresh or an accidental close doesn't lose it.

**Fixing typos:** with no backspace, typos pile up. *Fix typos* walks through them one at a time, each shown in its sentence with up to three suggestions:

| Key | Action |
|---|---|
| `Enter` or `1`–`3` | accept the highlighted or numbered suggestion |
| `↑` `↓` `Tab` | move the highlight |
| `E` | type your own fix |
| `Space` or `→` | keep the word as written |
| `D` | delete the word |
| `A` | add the word to your dictionary (kept in `localStorage` for future drafts) |
| `←` or `Backspace` | go back and undo the last decision |
| `Esc` | close, keeping the fixes made so far |

After the last word it goes straight back to the draft and shows what changed.

A misspelling that appears several times is one step, and the fix changes every occurrence with matching capitals (*Teh* → *The*). It runs offline with no AI. It uses [nspell](https://github.com/wooorm/nspell) with the Hunspell en-US dictionary, plus one-edit candidates and a ranking that favours typing slips: swapped letters, a doubled or dropped letter, a neighbouring key, and two words run together (*andthe* → *and the*), and a space typed in the wrong place (*kindo f* → *kind of*, *th e* → *the*). It can't catch typos that are real words, such as *form* for *from*.

**Stats:** session history stays in `localStorage`. The setup screen shows your daily streak and the words kept this week.

## Quick start

Requires Node.js 22.12 or newer.

```sh
git clone https://github.com/kstephensen/write-or-explode.git
cd write-or-explode
npm install
npm run dev          # http://localhost:5173
```

Other scripts:

| Command | What it does |
|---|---|
| `npm run build` | Type-checks and builds `dist/index.html`, a single self-contained file |
| `npm run preview` | Serves the build at http://localhost:5173 |
| `npm test` | Unit tests (Vitest) |
| `npm run test:e2e` | End-to-end tests in Chromium and WebKit (Playwright). Run `npx playwright install chromium webkit` once first. |

**Opening `index.html` directly:** after `npm run build`, open `dist/index.html` in a browser. Everything works except Google Drive, because Google sign-in needs an `http(s)` origin. Copy and Download still work.

**Deploying:** `dist/` is plain static files, so you can put them on any static host (GitHub Pages, Netlify, Cloudflare Pages, S3…). If you want Drive saving there, add that URL as an authorized JavaScript origin (see below).

## Google Drive setup

Saving to Drive needs your own OAuth Client ID. Without one, the app works normally and the Drive button explains what's missing.

1. **Create a Google Cloud project** at <https://console.cloud.google.com/projectcreate>.
2. **Enable the Google Drive API**: *APIs & Services → Library → Google Drive API → Enable*.
3. **Configure the OAuth consent screen**: *APIs & Services → OAuth consent screen* (in newer consoles, *Google Auth Platform → Branding / Audience / Data access*).
   - User type: **External**
   - Publishing status: leave it in **Testing**
   - Add yourself, and anyone else who'll use it, under **Test users**
   - Scope: add `https://www.googleapis.com/auth/drive.file`. It's a non-sensitive scope that only covers files this app creates.
4. **Create an OAuth client ID**: *APIs & Services → Credentials → Create credentials → OAuth client ID*.
   - Application type: **Web application**
   - **Authorized JavaScript origins:** `http://localhost:5173`, plus every deployed URL, such as `https://you.github.io`. Origins have no path and no trailing slash.
   - No redirect URIs are needed.
5. Copy the client ID into `.env.local`:

   ```sh
   cp .env.example .env.local
   # then edit .env.local:
   VITE_GOOGLE_CLIENT_ID=1234567890-abc123.apps.googleusercontent.com
   ```

   Restart `npm run dev`. For a deployed build, set `VITE_GOOGLE_CLIENT_ID` in the environment when you run `npm run build`. The ID is baked into the page. OAuth client IDs aren't secret, but `.env.local` is git-ignored anyway.

**What happens on save:**
1. The first click on *Save to Google Drive* opens Google's consent popup. Nothing is requested on page load.
2. Write or Explode finds or creates a `Write or Explode Drafts` folder in My Drive and remembers its ID.
3. It uploads the draft as `text/plain` with the Google Docs mimeType, so Drive converts it into an editable Doc named `YYYY-MM-DD — <title or "Draft">`.

Because the only scope is `drive.file`, the app can't see any of your other files.

If sign-in or the upload fails, you get a clear message and the draft stays on screen and in storage. Copy and Download keep working.

## Raspberry Pi (kiosk mode)

On Raspberry Pi OS with desktop:

```sh
# one-time
sudo apt install -y nodejs npm   # or install Node 22+ from NodeSource
git clone https://github.com/kstephensen/write-or-explode.git && cd write-or-explode
npm install && npm run build

# serve the build and launch full-screen
npm run preview &
chromium-browser --kiosk "http://localhost:5173/?fullscreen=1"
```

On recent Raspberry Pi OS releases the browser may be installed as `chromium` instead:

```sh
chromium --kiosk --noerrdialogs --disable-infobars "http://localhost:5173/?fullscreen=1"
```

Kiosk mode is already full-screen. `?fullscreen=1` also asks the browser for fullscreen on the first key or click, so the same URL works in a normal browser window. Outside kiosk mode, the **Full screen** button or the **F** key toggles fullscreen on the setup and completion screens. To quit kiosk mode, press Alt+F4.

To launch on boot, add the two commands to a script and run it from your desktop session's autostart, for example `~/.config/labwc/autostart` on Bookworm's Wayland desktop.

Drive saving on the Pi works the same way. `http://localhost:5173` must be an authorized origin, which it already is if you followed the steps above.

## Project layout

```
index.html            all four screens (setup, writing, lost, complete) and the Fix typos overlay
src/main.ts           wiring and screen flow
src/session.ts        session state: ready → writing → lost | won
src/idleTimer.ts      100 ms idle polling, warning level, timeout
src/hardcore.ts       forward-only rules and the input guard
src/editor.ts         writing surface, danger fade, hide-text view
src/richtext.ts       paragraph editor (contenteditable ↔ plain text), caret, typewriter scrolling
src/progress.ts       progress bar and status line
src/export.ts         copy, download, filenames
src/explosion.ts      the 8-bit explosion when a draft is lost
src/icons.ts          favicons (inlined, so the build stays one file)
src/assets/           logo (96×96, shown at 2×), defused bomb, favicons
src/drive.ts          Google Identity Services and Drive REST v3
src/spell/            tokenizer, typo-aware ranking, nspell checker, lazy dictionary loader
src/review/           Fix typos: review model (decisions, undo, apply) and keyboard overlay
src/storage.ts        localStorage helpers, completed-draft safety net, personal dictionary
src/stats.ts          history, streak, weekly words
src/settings.ts       defaults, limits, persistence
src/prompts.json      essay prompts
tests/                unit tests (Vitest)
e2e/                  browser tests (Playwright, Google mocked)
TESTING.md            manual test checklist
design/               the original logo artwork the pixel assets were made from
```

## License

MIT
