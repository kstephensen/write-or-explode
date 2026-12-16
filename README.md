# Write or Explode

<img src="src/assets/logo.png" width="192" height="192" alt="Pixel-art bomb with a red 00:01 timer, exploding" style="image-rendering: pixelated">

**A no-editing drafting app.** Set a goal, then type. Stop for more than a few seconds and the draft is gone. Reach the goal and you export it to edit somewhere else.

Write or Explode separates drafting from editing, and it only does the drafting. There's no backspace, no going back and no stopping. All the editing happens afterwards.

- Static web app: Vite + vanilla TypeScript, no framework
- Optional sign-in with Google, served by a small Cloudflare Worker with a D1 database. Everything works without it.
- Builds to a **single self-contained `index.html`** that also runs from `file://`
- Runs full-screen on a **Raspberry Pi** in Chromium kiosk mode

## How it works

1. **Start:** the home page is the writing page, with the caret already in an empty draft. Just start typing. Above it is a bar of settings, each one click, with a short tooltip on hover: **hardcore** and **hide text**, a **grace** period (3, 5, 10 or 15 s, or any 3–15 s in the pencil field), **minutes** or **words**, a goal (5, 10, 15 or 30 minutes or 250, 500 or 1,000 words, or any 1–180 minutes or 50–5,000 words in the pencil field), and **full screen**. Above the draft is an optional prompt or title (or take a **Random prompt**; Enter goes on to the draft). Along the bottom is a short note on what the app is and how it uses Google, then Privacy and Terms on the left and your streak and account on the right. The first keystroke fades all of that out. Your last settings are remembered.
2. **Write:** a dark, full-screen page. The clock starts with your first keystroke. Press Enter for a new paragraph, and each paragraph gets a small gap after it, like "space after paragraph" in Word or Docs. The line you're typing stays at a steady height on screen.
3. **Warning:** after 40% of the grace period with no typing, the text fades toward red. Typing again restores it instantly.
4. **Lose:** when the grace period runs out, the draft blows up in a short 8-bit explosion (skipped if your system asks for reduced motion) and is deleted. It's held only in memory and can't be recovered. You land straight back on the home page, with *Gone. 42 words, deleted.* beside the name and the caret in an empty draft: start again by typing.
5. **Win:** at the goal the timer stops and the draft opens for editing, with the caret already in it. The words stay exactly where they were on screen; the page changes around them. The defused bomb takes the logo's place, with *Done.*, the word count, the time and your streak. The prompt brightens into the draft's title. A quiet bar along the bottom has the next steps, each with a shortcut that works while you type, and your account on the right:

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

**Stats:** session history stays in `localStorage`. The home page shows your daily streak and the words kept this week. A run counts on the day it was written, in the writer's own timezone.

## Google Drive

**Save to Drive** (`⌘⇧S`) saves the finished draft as a **Google Doc**, named like *2026-12-15 Title*. Drive makes it from the same Markdown Download's `.md` makes, so the title becomes the Doc's heading. To keep a Markdown or text file, use Download.

- **Where it goes:** a **Write or Explode** folder the app makes in your Drive, until you choose another. Hover (or tab to) Save to Drive for a small card: the folder, **Open** to open it in Drive, **Change** to pick another with Google's folder picker (it starts in My Drive), and when this draft was saved there. Changing the folder after a save moves that Doc there too, and later saves go there. If the chosen folder is gone or won't take a file, it goes to Write or Explode instead, and the message says so.
- **Access:** the app asks only for the `drive.file` permission, which covers the files it makes and the folders you pick for it, not the rest of your Drive.
  - **Signed in** (see Accounts), there's no Google window at all, on any device you're signed in on: you allowed Drive when you signed in. If you unticked Drive then, or Google has since revoked it, the first save takes you to Google once to allow it, and the save carries on when you're back.
  - **Signed out**, the first save in a visit opens Google's sign-in window.
- **What's kept:** in the page, the Google access token stays in memory and is gone when it closes. The chosen folder's name and ID are kept in `localStorage`. Signed in, the server keeps Google's refresh token, encrypted (see Accounts).
- **Where it works:** on writeorexplode.com and `localhost`. It's hidden when you open `index.html` from disk and on preview URLs, because Google only accepts sign-ins from addresses registered with it.
- **Testing mode:** while the Google app is in testing, only accounts listed as test users can save.

## Accounts

Accounts are optional. **Sign in** in the bar at the bottom of the home page takes you to Google and back. Your streak and stats follow you across devices, and Save to Drive works without a Google window. The first time you sign in on a device, the stats already on it (from while you were signed out) are added to your account. Everything works the same without an account, and drafts never leave your device.

- **How it works:** a full-page trip, no popup. The Worker sends you to Google (`/api/auth/google`) asking for `openid email profile` and `drive.file` on one consent screen, with a state cookie against forged sign-ins. Google sends you back to `/api/auth/google/callback` with a one-time code, which the Worker exchanges for your verified identity and a refresh token for Drive. Nothing loads from Google in the page.
- **What's stored:** your Google account id, email, name and profile picture, a sign-in session (only a hash of its token), Google's refresh token for Drive (encrypted with AES-256-GCM, never sent to the browser), and one row per finished or exploded run: when it ended, its local date, the goal, the word count, and whether you made it. Nothing you write is stored, not even titles.
- **Syncing:** happens in the background when you load the page, sign in, finish a run, or come back online. If it can't reach the server, it tries again next time. The account menu says whether your stats are synced. Runs recorded while someone else was signed in on the same browser stay theirs.
- **Sign out** ends the session on this device; Drive keeps working on your other devices. **Disconnect Google Drive** (in the account menu) revokes the app's Drive access with Google and deletes the stored token. **Delete account…** does that too, and removes your account and everything stored with it. Your drafts and stats on this device stay.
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

To work on sign-in, also run the API locally. It needs no Cloudflare login; the database is a local file in `.wrangler/`. It does need two secrets: copy `.dev.vars.example` to `.dev.vars` (gitignored), paste in the Google client's secret (Google Cloud console → Google Auth Platform → Clients), and make a Drive token key with `openssl rand -base64 32`.

```sh
npm run dev:api      # builds, sets up the local database, then serves the app and /api at http://localhost:8787
npm run dev          # in a second terminal: http://localhost:5173 with hot reload, /api passed through to :8787
```

Use `localhost`, not `127.0.0.1`: Google only accepts the origins and redirect URIs registered for this app's client ID (`localhost`, `localhost:5173` and `localhost:8787`, and `/api/auth/google/callback` on the last two). To look at the local data: `npx wrangler d1 execute write-or-explode --local --command "select * from users"`.

**Dev panel** (only under `npm run dev`; production builds leave it out): a small **DEV** pill in the bottom-left corner, to see the end of a run without writing one.

- **Results page** opens the Done page with a sample draft, typos included, for Auto-fix and Review. It's saved like a real finished draft, so it stays across reloads until you export it or start a new draft.
- **Win now** and **Lose now** end the run you're writing (start typing first). They go through the real paths, explosion included, so they count in your local stats.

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

The live site is [writeorexplode.com](https://writeorexplode.com), served by [Cloudflare Workers static assets](https://developers.cloudflare.com/workers/static-assets/). `wrangler.jsonc` tells Cloudflare to serve `dist/` on that domain. Only `/api/*` runs the Worker (`worker/index.ts`); everything else is served straight from `dist/`. The Worker stores accounts in a [D1](https://developers.cloudflare.com/d1/) database. It has two secrets, each set once with `npx wrangler secret put <NAME>`:

- `GOOGLE_CLIENT_SECRET`: the Google client's, for exchanging sign-in codes and refreshing Drive tokens. Without it, sign-in says "Couldn't reach Google".
- `DRIVE_TOKEN_KEY`: 32 random bytes, base64 (`openssl rand -base64 32`), that encrypt the stored Drive refresh tokens. Use a different one from your local `.dev.vars`. Without it, sign-in still works but Drive isn't kept, so Save to Drive takes signed-in people to Google each time. Changing it makes the stored tokens unreadable: everyone reconnects Drive once.

The Google client ID is public. Google's client needs these **Authorized redirect URIs**: `https://writeorexplode.com/api/auth/google/callback`, the same on `www.`, and `http://localhost:8787/api/auth/google/callback` and `http://localhost:5173/api/auth/google/callback` for local work. While the Google app is in **Testing**, only its test users can sign in and Drive tokens expire after 7 days; publish it (Google Auth Platform → Audience) for everyone else.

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

**Forking?** Change `name` and the `routes` in `wrangler.jsonc` to your own domain, or delete `routes` to use a free `*.workers.dev` address. For sign-in, create your own D1 database (`npx wrangler d1 create <name>`) and Google OAuth client, and put their ids in `wrangler.jsonc` and `shared/google.ts`. For Save to Drive, set `CLIENT_ID` and `APP_ID` in `src/drive/api.ts`, and your domain in `isDriveOrigin`. `dist/` is plain static files, so any static host works too, just without sign-in.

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
index.html              all four screens (setup, writing, lost, complete) and the Fix typos overlay
src/main.ts             startup: builds the screens, connects them, shows the first one
src/app/dom.ts          DOM helpers shared by the screens ($, show, reduced motion)
src/setup/              the home page's settings bar and prompt (screen.ts), settings (defaults, limits, persistence), essay prompts
src/writing/            the writing screen, which is also the home page (screen.ts), and what it uses:
                          session.ts    session state: ready → writing → lost | won
                          idleTimer.ts  100 ms idle polling, warning level, timeout
                          hardcore.ts   forward-only rules and the input guard
                          editor.ts     writing surface, danger fade, hide-text view
                          progress.ts   progress bar and status line
                          explosion.ts  the 8-bit explosion when a draft is lost
src/done/               the Done screen (screen.ts), and its parts:
                          typos.ts      spellcheck counts, Auto-fix with undo, opening the review
                          drive.ts      Save to Drive: saving, choosing a folder, connecting Drive
                          commandBar.ts the command bar: shortcuts, typo counts, auto-fix preview
                          export.ts     copy, download, filenames
                          draft.ts      the finished draft's localStorage safety net
src/review/             Fix typos: review model (decisions, undo, apply) and keyboard overlay
src/spell/              tokenizer, typo-aware ranking, nspell checker, lazy dictionary loader, personal dictionary
src/drive/              Google Drive: REST calls, chosen folder, app folder fallback (api.ts); access
                        tokens from the Worker or Google's popup, and the folder Picker (auth.ts)
src/account/            optional sign-in: the account spot (account.ts), stats sync (sync.ts) and settings sync (prefsSync.ts)
src/stats/              history, streak, weekly words (stats.ts); run ids (ids.ts)
src/lib/                shared helpers: the /api client, one timeout for every call (api.ts), every
                        localStorage/sessionStorage key (keys.ts), safe localStorage reads and writes
                        (storage.ts), paragraph editor and caret (richtext.ts), text, fullscreen,
                        favicons (icons.ts, inlined so the build stays one file)
src/assets/             logo (96×96, shown at 2×), defused bomb, favicons
shared/google.ts        Google client ID and sign-in origins (used by the app and the Worker)
shared/runs.ts          the synced run format, its limits and validation (used by the app and the Worker)
shared/prefs.ts         the synced settings and dictionary format, its limits and validation (used by the app and the Worker)
shared/api.ts           the /api contract: paths, response shapes, error codes (used by the app and the Worker)
worker/                 the Worker: /api routes, sign-in with Google (oauth.ts), sessions, accounts, runs, settings (prefs.ts), Drive tokens (drive.ts, crypto.ts); tests in worker/test
migrations/             D1 database schema (SQL migrations)
tests/                  unit tests (Vitest)
e2e/                    browser tests (Playwright)
TESTING.md              manual test checklist
design/                 the original logo artwork the pixel assets were made from
```

## License

MIT
