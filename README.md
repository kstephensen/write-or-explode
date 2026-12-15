# Write or Explode

<img src="src/assets/logo.png" width="192" height="192" alt="Pixel-art bomb with a red 00:01 timer, exploding" style="image-rendering: pixelated">

**A no-editing drafting app.** Set a goal, then type. Stop for more than a few seconds and the draft is gone. Reach the goal and you export it to edit somewhere else.

Write or Explode separates drafting from editing, and it only does the drafting. There's no backspace, no going back and no stopping. All the editing happens afterwards.

- Static web app: Vite + vanilla TypeScript, no framework
- Optional sign-in with Google, served by a small Cloudflare Worker with a D1 database. Everything works without it.
- Builds to a **single self-contained `index.html`** that also runs from `file://`
- Runs full-screen on a **Raspberry Pi** in Chromium kiosk mode

## How it works

1. **Start:** type an optional prompt or title (or take a **Random prompt**) and press Enter, or **Start writing**. The settings sit in one line beside the button, such as *15 minutes · 5s grace · hardcore*. Click **Change** to set the goal (1–180 minutes or 50–5,000 words), the grace period (3–15 s), Hardcore mode and Hide text. Your last settings are remembered.
2. **Write:** a dark, full-screen page. The clock starts with your first keystroke. Press Enter for a new paragraph, and each paragraph gets a small gap after it, like "space after paragraph" in Word or Docs. The line you're typing stays at a steady height on screen.
3. **Warning:** after 40% of the grace period with no typing, the text fades toward red. Typing again restores it instantly.
4. **Lose:** when the grace period runs out, the draft blows up in a short 8-bit explosion (skipped if your system asks for reduced motion) and is deleted. It's held only in memory and can't be recovered. You'll see *Gone. Start again.*
5. **Win:** at the goal the timer stops and the draft opens for editing, with the caret already in it. A quiet bar along the bottom has the next steps, each with a shortcut that works while you type:

   | Shortcut (Mac / other) | Action |
   |---|---|
   | `⌥⇧S` / `Alt+Shift+S` | **Auto-fix**: fix the clear one-slip typos at once (see below) |
   | `⌥S` / `Alt+S` | **Review**: go through typos one at a time |
   | `⌘C` / `Ctrl+C` with nothing selected | **Copy all**: the exact draft as plain text (with a selection, it copies just that) |
   | `⌘S` / `Ctrl+S` | **Download**: `YYYY-MM-DD-<title-slug or "draft">.md` (title as an H1), or `.txt` (toggle next to it, remembered). Paragraphs are separated by a blank line. |
   | `⌘⇧S` / `Ctrl+Shift+S` | **Save to Drive**: saves the draft to your Google Drive as a Google Doc. Hover the button to see the folder, open it, or change it (see [Google Drive](#google-drive)). |
   | `⌘↵` / `Ctrl+Enter` | **New draft**: back to setup with a blank prompt. If the draft isn't exported yet, a small card asks first: `⌘S` download, `⌘C` copy or `⌘⇧S` save to Drive, then start new, `↵` discard, or `Esc` (or a click outside) to keep editing. |

**Hardcore mode** (on by default) blocks everything that deletes text or moves back through it until the goal is reached:
- Backspace and Delete with any modifier
- Arrow keys, Home, End, Page Up and Page Down
- Cmd/Ctrl + Z, Y, X, A and V
- macOS Ctrl-key editing shortcuts
- Paste, cut, drag-and-drop and the context menu
- Clicking or tapping to move the caret
- `beforeinput` deletes and undo/redo, which also covers mobile keyboards

As a backstop, the text must always start with the last accepted text, so even a non-cancelable IME edit gets reverted.

**Safety net:** a draft in progress is never saved anywhere, because the risk of losing it is the point. A *completed* draft is saved to `localStorage` until you export it (copy, download or save to Drive) or discard it, so a refresh or an accidental close doesn't lose it.

**Fixing typos:** with no backspace, typos pile up.

*Auto-fix* changes only typos where the best suggestion is one typing slip away and clearly ahead of the next. So *teh*, *brwon* and *kindo f* get fixed, while names, rare words and toss-ups such as *wierd* (weird or wired?) are left for the review. Hover over or focus Auto-fix to see a scrollable list of what it will change, and untick any you want to keep as written. Point at (or Tab to) a word in the list to see every place it appears marked in your draft, scrolled into view if needed. Afterwards the changed words glow briefly, and `⌘Z` / `Ctrl+Z` undoes the whole batch.

*Review* walks through the rest one at a time, each shown in its sentence with up to three suggestions:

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

**Stats:** session history stays in `localStorage`. The start page shows your daily streak and the words kept this week. A run counts on the day it was written, in the writer's own timezone.

## Google Drive

**Save to Drive** (`⌘⇧S`) saves the finished draft as a **Google Doc**, named like *2026-12-15 Title*. Drive makes it from the same Markdown Download's `.md` makes, so the title becomes the Doc's heading. To keep a Markdown or text file, use Download.

- **Where it goes:** a **Write or Explode** folder the app makes in your Drive, until you choose another. Hover (or tab to) Save to Drive for a small card: the folder, **Open** to open it in Drive, **Change** to pick another with Google's folder picker (it starts in My Drive), and when this draft was saved there. Changing the folder after a save moves that Doc there too, and later saves go there. If the chosen folder is gone or won't take a file, it goes to Write or Explode instead, and the message says so.
- **Access:** the first save in a visit opens Google's sign-in window. The app asks only for the `drive.file` permission, which covers the files it makes and the folders you pick for it, not the rest of your Drive.
- **Nothing is kept:** the Google access token stays in memory and is gone when the page closes. Only the chosen folder's name and ID are kept, in `localStorage`.
- **Where it works:** on writeorexplode.com and `localhost`. It's hidden when you open `index.html` from disk and on preview URLs, because Google only accepts sign-ins from addresses registered with it.
- **Testing mode:** while the Google app is in testing, only accounts listed as test users can save.

## Accounts

Accounts are optional. **Sign in** in the bar at the bottom of the start page opens Google's account picker, and your streak and stats follow you across devices. The first time you sign in on a device, the stats already on it (from while you were signed out) are added to your account. Everything works the same without an account, and drafts never leave your device.

- **How it works:** Google's popup returns a one-time code, and the Worker exchanges it with Google for your verified identity (the `openid email profile` permission only). Google's library loads only when you reach for Sign in, so signed-out visitors load nothing from Google.
- **What's stored:** your Google account id, email, name and profile picture, a sign-in session (only a hash of its token), and one row per finished or exploded run: when it ended, its local date, the goal, the word count, and whether you made it. Nothing you write is stored, not even titles.
- **Syncing:** happens in the background when you load the page, sign in, finish a run, or come back online. If it can't reach the server, it tries again next time. The account menu says whether your stats are synced. Runs recorded while someone else was signed in on the same browser stay theirs.
- **Sign out** ends the session on this device. **Delete account…** removes your account and everything stored with it. Your drafts and stats on this device stay.
- Sign-in only shows on writeorexplode.com and on `localhost`. It's hidden when the page is opened from disk, when you're offline, and anywhere the API isn't running (such as `npm run dev` on its own, `npm run preview` and the Pi).

## Quick start

Requires Node.js 22.12 or newer.

```sh
git clone https://github.com/kstephensen/write-or-explode.git
cd write-or-explode
npm install
npm run dev          # http://localhost:5173
```

To choose a Drive folder locally, copy `.env.example` to `.env.local` and add a Google Picker API key. Without one, Save to Drive still works and uses the Write or Explode folder.

To work on sign-in, also run the API locally. It needs no Cloudflare login; the database is a local file in `.wrangler/`. It does need the Google client's secret: copy `.dev.vars.example` to `.dev.vars` (gitignored) and paste it in, from Google Cloud console → Google Auth Platform → Clients.

```sh
npm run dev:api      # builds, sets up the local database, then serves the app and /api at http://localhost:8787
npm run dev          # in a second terminal: http://localhost:5173 with hot reload, /api passed through to :8787
```

Use `localhost`, not `127.0.0.1`: Google only accepts the origins registered for this app's client ID (`localhost`, `localhost:5173` and `localhost:8787`). To look at the local data: `npx wrangler d1 execute write-or-explode --local --command "select * from users"`.

Other scripts:

| Command | What it does |
|---|---|
| `npm run build` | Type-checks and builds `dist/index.html`, a single self-contained file |
| `npm run preview` | Serves the build at http://localhost:5173 |
| `npm run dev:api` | Builds, applies database migrations locally, and runs the Worker (app + `/api`) at http://localhost:8787 |
| `npm test` | Unit tests (Vitest): the app in jsdom, and the Worker in the Workers runtime with a local D1 database |
| `npm run test:e2e` | End-to-end tests in Chromium and WebKit (Playwright). Run `npx playwright install chromium webkit` once first. |

**Opening `index.html` directly:** after `npm run build`, open `dist/index.html` in a browser. Everything works from disk, offline.

## Deploying

The live site is [writeorexplode.com](https://writeorexplode.com), served by [Cloudflare Workers static assets](https://developers.cloudflare.com/workers/static-assets/). `wrangler.jsonc` tells Cloudflare to serve `dist/` on that domain. Only `/api/*` runs the Worker (`worker/index.ts`); everything else is served straight from `dist/`. The Worker stores accounts in a [D1](https://developers.cloudflare.com/d1/) database. Its one secret is the Google client's, for exchanging sign-in codes; set it once with `npx wrangler secret put GOOGLE_CLIENT_SECRET`. Without it, sign-in answers "isn't available right now". The Google client ID is public.

Deploys run through Cloudflare's GitHub integration (*Workers Builds*). Every push to `main` builds and goes live:

- **Build command:** `npm run build`
- **Deploy command:** `npx wrangler deploy`
- **Build variables:** `NODE_VERSION` = `22`, and `VITE_GOOGLE_PICKER_API_KEY` for choosing a Drive folder. That key ends up in the page, as Picker keys always do, so it's restricted in Google Cloud: to this site, `http://localhost/*` and `https://docs.google.com/*` (the Picker runs in an iframe there), and to the Picker and Drive APIs.

To deploy by hand instead, run `npx wrangler login` once, then `npm run build && npx wrangler deploy`.

**Database changes** are SQL files in `migrations/`. They aren't applied by deploys. Apply new ones to the live database by hand, before merging the change that needs them:

```sh
npx wrangler d1 migrations apply write-or-explode --remote
```

**Branch previews:** branch builds run `wrangler preview`. Previews don't inherit the database binding, so they never touch live data. On a preview, `/api` answers 503 and sign-in is hidden (Google doesn't accept preview hostnames anyway, and previews have no secret). The build log warns about the missing `DB` binding; that's expected.

**Forking?** Change `name` and the `routes` in `wrangler.jsonc` to your own domain, or delete `routes` to use a free `*.workers.dev` address. For sign-in, create your own D1 database (`npx wrangler d1 create <name>`) and Google OAuth client, and put their ids in `wrangler.jsonc` and `shared/google.ts`. For Save to Drive, set `CLIENT_ID` and `APP_ID` in `src/drive.ts`, and your domain in `isDriveOrigin`. `dist/` is plain static files, so any static host works too, just without sign-in.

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
src/drive.ts          Save to Drive: Drive API calls, chosen folder, app folder fallback
src/google.ts         Google's library (sign-in popup, Drive token) and the folder Picker, loaded only when needed
src/explosion.ts      the 8-bit explosion when a draft is lost
src/icons.ts          favicons (inlined, so the build stays one file)
src/assets/           logo (96×96, shown at 2×), defused bomb, favicons
src/spell/            tokenizer, typo-aware ranking, nspell checker, lazy dictionary loader
src/review/           Fix typos: review model (decisions, undo, apply) and keyboard overlay
src/commandBar.ts     the Done screen's command bar: shortcuts, typo counts, auto-fix preview
src/storage.ts        localStorage helpers, completed-draft safety net, personal dictionary
src/stats.ts          history, streak, weekly words
src/settings.ts       defaults, limits, persistence
src/account.ts        optional sign-in: the account spot on the start page
src/sync.ts           stats sync: pulls the account's runs, merges by id, uploads this device's
src/ids.ts            run ids (random, or stable ones for records saved before ids existed)
shared/google.ts      Google client ID and sign-in origins (used by the app and the Worker)
shared/runs.ts        the synced run format, its limits and validation (used by the app and the Worker)
worker/               the Worker: /api routes, Google ID token checks, sessions, accounts, runs; tests in worker/test
migrations/           D1 database schema (SQL migrations)
src/prompts.json      essay prompts
tests/                unit tests (Vitest)
e2e/                  browser tests (Playwright)
TESTING.md            manual test checklist
design/               the original logo artwork the pixel assets were made from
```

## License

MIT
