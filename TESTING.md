# Manual test checklist

These checks match the spec's acceptance criteria. Most are also covered automatically: `npm test` runs the unit tests, and `npm run test:e2e` runs the Playwright suite in Chromium and WebKit. This list is for checking by hand in real browsers, on a phone and on the Pi.

**Setup for testing:** `npm run dev`, open http://localhost:5173. A **3 s grace period** and a **50-word goal** (or a **1-minute** goal) make the loops quick.

Browsers: ☐ Chrome (current) ☐ Safari (current) ☐ Chromium kiosk on Raspberry Pi ☐ a phone (iOS Safari / Android Chrome)

## 1. Stopping deletes the draft, and typing in time restores the display

- [ ] Press **Start writing** and wait longer than the grace period without typing. Nothing happens, because the timer starts on the first keystroke.
- [ ] Type a sentence, then stop. After about 40% of the grace period the text and progress bar fade toward red, and a soft red edge appears.
- [ ] Type again during the fade. The text returns to normal instantly.
- [ ] Stop again and let the grace period run out. The screen shows **"Gone. Start again."** with the number of words deleted.
- [ ] Click **Start again**. The editor is empty. With Hardcore off, Cmd/Ctrl+Z does **not** bring the text back. Refresh: the text isn't anywhere.

## 1a. Look and feel

- [ ] The start page shows only the prompt line, **Start writing** and a one-line summary of the settings (for example *15 minutes · 5s grace · hardcore*). **Change** opens the settings; changing one updates the summary; **Esc** or **Done** folds them away.
- [ ] Type a prompt and press Enter: writing starts. Enter always starts, wherever focus is: on **Change**, **Random prompt** or any setting it never opens the settings or changes anything. (Space still presses a focused button.)
- [ ] **Change settings** on the Gone screen opens the start page with the settings open.
- [ ] The setup screen shows the pixel bomb logo with crisp, square pixels (not blurry), and the browser tab shows the bomb favicon.
- [ ] Losing a draft plays a short pixel explosion from where you stopped, then shows **Gone. Start again.** With "reduce motion" turned on in your system settings, it goes straight to Gone.
- [ ] The Done screen shows the small defused bomb (green timer) beside **Done.**
- [ ] **New draft** returns to setup with the prompt field empty.

## 1b. Paragraphs and scrolling

- [ ] Press Enter while writing. A new paragraph starts with a small gap after the previous one (smaller than a blank line). Shift+Enter does the same.
- [ ] Keep writing past a screenful. The line you're typing settles a bit above the middle of the screen and stays there.
- [ ] On the Done screen, click into a word in the middle of the draft and type. The page doesn't scroll.
- [ ] On the Done screen, keep typing at the end. The typing line stays at a steady height instead of sitting at the bottom edge.
- [ ] Cmd/Ctrl+B and Cmd/Ctrl+I don't add bold or italics. Pasting formatted text on the Done screen pastes plain text.

## 2. Hardcore mode: nothing can delete or move back through text

With Hardcore **on**, type a few words, then try each of these. After each one, type a character: it must land at the very end, and no earlier text may change.

- [ ] Backspace, Delete, Option/Alt+Backspace, Cmd+Backspace, Ctrl+Backspace
- [ ] ← → ↑ ↓, Shift+arrows, Home, End, Page Up, Page Down
- [ ] Cmd/Ctrl + Z, Shift+Cmd+Z, Cmd/Ctrl + Y, X, A, V
- [ ] macOS: Ctrl+H, Ctrl+K, Ctrl+A, Ctrl+E, Ctrl+B
- [ ] Paste from the clipboard (shortcut, Edit menu, right-click menu)
- [ ] Click in the middle of the text, double-click a word, drag-select
- [ ] Drag text from another app into the editor
- [ ] **Phone:** keyboard backspace, long-press to move the cursor, the spacebar cursor drag (iOS) or arrow keys (Gboard), autocorrect replacing a previous word, the "undo typing" shake (iOS)
- [ ] With Hardcore **off**, Backspace and arrows work normally (the idle timer still applies).

## 3. Reaching the goal stops the timer and unlocks editing

- [ ] **Words goal:** at the 50th word the **Done.** screen appears immediately, with the caret at the end of the draft.
- [ ] **Minutes goal:** after one minute of typing, Done. appears.
- [ ] On the Done screen, wait well past the grace period. Nothing is deleted.
- [ ] Backspace, arrows, select-all and paste all work in the draft.
- [ ] The progress bar fills during the session, and the status line (words · time · goal) is hidden while typing and shows when you move the mouse.
- [ ] **Hide text** on: only the current line (at most about 80 characters) is visible while writing. On Done the **full** text is there.

## 3b. Fix typos

- [ ] Finish a draft with a few typos, such as *teh*, *Teh*, *brwon*, *andthe*, *wierd* and a name. Shortly after Done appears, the bar shows **Auto-fix N** and **Review M**.
- [ ] Hover over **Auto-fix**. A list shows each change (*teh → the ×2*…), and it scrolls if long. Untick one; the count drops.
- [ ] Point at a row (or Tab to its checkbox). Every place that typo appears is marked in red in the draft; in a long draft, the page scrolls to it if none is on screen. Moving away clears the mark.
- [ ] Press ⌥⇧S (Alt+Shift+S). Only the ticked typos change and glow briefly; *wierd* and the name are untouched. The bar says "Fixed N typos ✓ ⌘Z Undo · M to look at".
- [ ] ⌘Z (Ctrl+Z) puts everything back. Typing anything instead makes the undo offer go away.
- [ ] No bar item is highlighted; hovering over each one brightens it.
- [ ] Press ⌥S (Alt+S). The review opens on the first typo, shown in its sentence, and "1 of N" is shown.
- [ ] The likely fix is option 1 (*the*, *brown*, *and the*). **Enter** accepts it and the next typo slides in.
- [ ] **←** goes back and undoes. **2**/**3** pick other suggestions. **E** lets you type a fix and **Enter** saves it.
- [ ] **Space** keeps a word. **A** adds it to the dictionary, and after a refresh it's no longer flagged.
- [ ] A slipped space is caught as one item: *kindo f* suggests *kind of*.
- [ ] *Teh* and *teh* are one step, and both are fixed with matching capitals.
- [ ] **D** deletes a word everywhere it appears, without leaving a double space.
- [ ] After the last word the review closes by itself. The draft shows the fixes, a summary such as "3 fixed · 1 deleted." appears, and the word count and the button update.
- [ ] **Esc** midway keeps the fixes made so far.
- [ ] It works in the built `dist/index.html` opened from disk, and on the Pi.

## 4. Copy puts the exact draft on the clipboard

- [ ] With nothing selected, press ⌘C (Ctrl+C), or click **Copy all**. It shows "Copied ✓".
- [ ] Select a sentence and press ⌘C. Only that sentence is copied, as usual.
- [ ] Paste into a plain text editor. The text is identical to the draft, including any edits made on the Done screen, and has no title line.

## 5. Download creates a correctly named file

- [ ] Press ⌘S (Ctrl+S): the file downloads (no browser Save dialog).
- [ ] With a title like *On Boredom, Mostly*, **Download .md** saves `YYYY-MM-DD-on-boredom-mostly.md` with today's date.
- [ ] The file starts with `# On Boredom, Mostly`, a blank line, then the draft, with a blank line between paragraphs.
- [ ] With no title, the file is named `YYYY-MM-DD-draft.md` and has no heading.
- [ ] Click **.txt** next to Download: Download now says *.txt*, and saves the same name with `.txt` and a plain first-line title. After a refresh it's still *.txt*.

## 6. A completed draft survives a refresh until it's exported

- [ ] Finish a session, then refresh. The Done screen comes back with the draft, including edits made on the Done screen.
- [ ] Close the tab with an unexported draft. The browser asks for confirmation.
- [ ] ⌘↵ (Ctrl+Enter) with an unexported draft: a card asks "Start a new draft?" over the dimmed draft, with the choices stacked (nothing wraps, on a phone too). **Esc** or a click outside keeps editing, with the caret back in the draft; **↵** discards and starts new; ⌘S / ⌘C / ⌘⇧S export and then start new. Other keys do nothing while it asks.
- [ ] After exporting, ⌘↵ goes straight to setup.
- [ ] Copy or Download, then refresh. You're back on the setup screen with no prompt.
- [ ] Mid-session (not yet complete), refresh. The draft is gone, by design.

## 7. Runs in Chrome, Safari and on the Pi

- [ ] Current Chrome: all of the above.
- [ ] Current Safari: all of the above.
- [ ] Raspberry Pi: `npm run preview` + `chromium-browser --kiosk "http://localhost:5173/?fullscreen=1"`. The app fills the screen, typing feels responsive, and the fade is smooth.
- [ ] Desktop: `?fullscreen=1` enters fullscreen on the first click or key press. The **Full screen** button and the **F** key toggle it on the setup and Done screens.

## 8. Save to Google Drive

**Setup:** put the Picker key in `.env.local` (see `.env.example`), run `npm run dev`, and open http://localhost:5173 in Chrome, signed in to a Google account that's listed as a test user. A *Drive test* title and a 50-word goal keep it quick. These checks are **signed out** (the popup); the signed-in ones are at the end.

- [ ] Finish a draft. The bar shows **⌘⇧S Save to Drive**. Hover it: a card says "Saves to 📁 Write or Explode", with **Change**, and "Not saved there yet." (no **Open** until that folder exists). The built `dist/index.html` opened from disk doesn't show the button, and neither does a preview URL.
- [ ] Press ⌘⇧S (Ctrl+Shift+S). Google's window asks for access to "files this app uses" only. Allow it. The bar says "Saved to 📁 Write or Explode ✓" and it fades after a few seconds. Hover the button: **Open** opens the Write or Explode folder (in My Drive) in a new tab, and the card says when this draft was saved. The file is a **Google Doc** named like *2026-12-15 Drive test*, with the title as its heading and the paragraphs of the draft.
- [ ] Edit the draft and press ⌘⇧S again. There's no sign-in window this time, a second Doc appears in the same folder, and there's still only one Write or Explode folder.
- [ ] **The folder check (please note the result in the PR).** In Drive, make a folder yourself, such as *WoE test*. Save, then hover the button and click **Change**: the Picker opens in My Drive and you can click into folders. Pick *WoE test*, then note which happened:
  - **A:** the bar says "Moved to 📁 WoE test ✓ New saves go here too.", the Doc is now in *WoE test* (and no longer in Write or Explode), and the card's **Open** opens *WoE test*. Edit and press ⌘⇧S: "Saved to 📁 WoE test ✓", and the new file is there too.
  - **B:** the bar says "Couldn't move it to WoE test, so it's still in 📁 Write or Explode." and new saves still go to Write or Explode.
- [ ] Before saving, click **Change** and pick a folder: "New saves go to 📁 …", and the first save goes there.
- [ ] Save, click **Change** and cancel the Picker: nothing moves, and the card still shows the same folder.
- [ ] Choose a folder, delete it in Drive, then save. The bar says it couldn't save there and saved to Write or Explode instead, and the folder choice goes back to Write or Explode.
- [ ] Put the Write or Explode folder in the trash, then save. A new Write or Explode folder is made.
- [ ] Close Google's window without choosing: "Google sign-in was closed, so nothing was saved." Untick the Drive box: "Drive access wasn't allowed. Tick the Drive box…".
- [ ] Block pop-ups for localhost, then save in a new tab: the bar says the window was blocked. Allow pop-ups and it works.
- [ ] DevTools → Network → Offline, then save: "You're offline. Download instead."
- [ ] Remove the app at myaccount.google.com/connections, then save in the same tab: "Your Google sign-in ran out. Press ⌘⇧S to sign in again." Press it: Google asks again and the save works.
- [ ] Sign in with an account that isn't a test user. Google blocks it, the bar says access wasn't allowed, and the draft is still there.
- [ ] ⌘↵ with an unsaved draft: the card shows **⌘⇧S Save to Drive, then start new**. It saves, then opens the start page.
- [ ] Safari: the first two checks and the folder check.
- [ ] **Firefox and Edge:** Ctrl+Shift+S (⌘⇧S on a Mac) saves to Drive instead of opening the browser's screenshot or Web Capture tool.
- [ ] Raspberry Pi kiosk (`http://localhost:5173/?fullscreen=1`): Google's window opens, closes itself after you allow access, and the save works.
- [ ] After the deploy, on https://writeorexplode.com: the first two checks and the folder check.

**Signed in** (setup as in §9, at http://localhost:8787):

- [ ] Sign in, allowing Drive on Google's screen. Finish a draft and press ⌘⇧S: no Google window, "Saved to 📁 …". DevTools → Network shows `POST /api/drive/token` and nothing from accounts.google.com.
- [ ] Reload a finished draft (or open a second browser signed in to the same account) and save: still no Google window.
- [ ] **Change** the folder while signed in: the Picker opens with no sign-in window first.
- [ ] Sign in again, this time unticking the Drive box. Save: the page goes to Google's Drive consent and back by itself, with no "Leave site?" prompt; the Done screen is back with the draft, and it saves. Repeat, but press Cancel at Google: "Drive access wasn't allowed, so nothing was saved.", and the draft is still there.
- [ ] Same as above, from ⌘↵ → **⌘⇧S Save to Drive, then start new**: after Google, it saves and then opens the start page.
- [ ] Account menu → **Disconnect Google Drive**: "Google Drive disconnected.", and the app is gone from myaccount.google.com/connections. The next save goes to Google to allow Drive again.
- [ ] Remove the app at myaccount.google.com/connections, then save in a new tab: one trip to Google to allow Drive, then it saves.

## 9. Accounts (optional sign-in)

**Setup:** put the Google client secret and a Drive token key in `.dev.vars` (see `.dev.vars.example`), check the client has the localhost redirect URIs (README → Deploying), then `npm run dev:api` (builds, sets up the local database, serves http://localhost:8787). For hot reload, also run `npm run dev` and use http://localhost:5173. Use `localhost`, not `127.0.0.1`.

- [ ] Open http://localhost:8787. The start page's bottom bar shows a plain **Sign in**, styled like Full screen next to it. DevTools → Network shows nothing from Google.
- [ ] Click **Sign in**. The whole page goes to Google (no popup): choose an account; Google asks for your name, email and picture, and for "files this app uses" in Drive. Allow it: you're back on the start page with your avatar and first name in place of the button, and the address bar is clean. Refresh: still signed in. DevTools → Application → Cookies: `woe_oauth` is gone.
- [ ] Sign in and press **Cancel** at Google: back on the start page with **Sign in**, no message.
- [ ] Sign in, and press the browser's Back button on Google's page: **Sign in** works again.
- [ ] The same works at http://localhost:5173 with `npm run dev` running alongside, and you come back to :5173. (Note which `redirect_uri` Google got: `:5173` or `:8787`.)
- [ ] Sign in with an account that granted Drive before (through the signed-out popup), on a fresh database: Google shows its consent screen a second time, once, and Drive then works with no window. 
- [ ] Click your name. The menu says *Signed in as* your email. **Esc** or a click outside closes it.
- [ ] **Sign out**: the button comes back. Refresh: still signed out.
- [ ] Sign in again, then **Delete account…**: a card asks *Delete your account?* **Cancel** keeps it. **Delete account** shows *Account deleted.*, then the button. `npx wrangler d1 execute write-or-explode --local --command "select count(*) from users"` is 0, and so is `drive_credentials`. The app is gone from myaccount.google.com/connections. Your streak and words on the start page haven't changed.
- [ ] Enter with focus on your name starts writing (like everywhere else on the start page); the account spot isn't on the writing screen.
- [ ] Safari on localhost: sign in works and survives a refresh.
- [ ] `npm run dev` on its own (no Worker): no account spot, and everything else works.
- [ ] `dist/index.html` opened from disk: no account spot, and the Network tab shows no requests to `/api` or Google.
- [ ] Offline (DevTools → Network → Offline), reload: no account spot, and writing works.
- [ ] Pi: `npm run preview` + kiosk: no account spot.
- [ ] After deploy, on https://writeorexplode.com and https://www.writeorexplode.com: sign in works. DevTools → Application → Cookies shows `__Host-woe_session`, HttpOnly, Secure, SameSite Lax.
- [ ] After the OAuth app is published and deployed, sign in with a Google account that isn't a test user: it works, Drive included. (While the app is in Testing, Google refuses accounts that aren't test users, because sign-in asks for Drive.)
- [ ] A week after signing in on the live site (published app), Save to Drive still opens no window.
- [ ] A branch preview URL shows no account spot.

## 10. Stats sync

**Setup:** `npm run dev:api` (it applies the database migrations locally), then http://localhost:8787 in two browsers or profiles (for example Chrome and Safari). A 50-word goal keeps runs quick. Check the database with `npx wrangler d1 execute write-or-explode --local --command "<sql>"`.

- [ ] Sign in to the same Google account in both. In browser 1, finish a run. Reload browser 2: the streak and words this week include it.
- [ ] Explode a run in browser 1. `select count(*) from runs` goes up by one, and browser 2's streak is unchanged (lost runs don't count toward it).
- [ ] Sign out in browser 1, finish a run, then sign in again. The run is on the server and shows up in browser 2 after a reload.
- [ ] The account menu says *Stats synced*. DevTools → Network → Offline, finish a run: the Done screen behaves as usual, and the menu says *1 run waiting to sync*. Go back online: it uploads and says *Stats synced* again.
- [ ] Sign out, then sign in with a second Google account in the same browser. The start page doesn't show the first account's runs, and `select user_id, count(*) from runs group by user_id` shows none of them under the second account.
- [ ] Records saved before ids: DevTools → Application → Local Storage, set `woe.history` to `[{"date":"2026-12-01T10:00:00.000Z","goalType":"words","goalAmount":100,"words":120,"won":true}]` (change the date to one from this week) and reload. The stats count it, and the record now has an `id` and a `localDate`. Signed in, it's uploaded once. Reloading doesn't upload it again.
- [ ] Delete account: the start page stats don't change. `select count(*) from runs` is 0.
- [ ] `npm run dev` on its own and `dist/index.html` opened from disk: no requests to `/api/runs`, and the stats work as before.
- [ ] After deploy, on writeorexplode.com: sign in on a phone and a laptop, finish a run on one, reload the other.

## 11. Settings sync

**Setup:** as for stats sync: `npm run dev:api`, two browsers signed in to the same Google account.

- [ ] In browser 1, change the goal, grace and hardcore. `select data from user_prefs` shows them right away. Switch to browser 2's tab: the setup bar shows them. The prompt in browser 2 is unchanged.
- [ ] Change the export format on the Done screen, and pick a Drive folder, in browser 1. Browser 2 has the same format and saves to the same folder.
- [ ] Add a word in Fix typos in browser 1. `select word from dictionary_words` has it, and in browser 2 it's no longer a typo. Back in the review removes it from both.
- [ ] DevTools → Network → Offline in browser 1, change a setting, then go back online: it's saved, and isn't replaced by the account's older copy.
- [ ] Sign in with a new Google account in a browser with custom settings: the account starts with those settings.
- [ ] Delete account: `select count(*) from user_prefs` and `from dictionary_words` are 0.

## Extras

- [ ] **Random prompt** fills the title with a prompt, and repeated clicks give different prompts.
- [ ] Settings (goal, grace period, toggles, title) are remembered after a refresh. Out-of-range numbers are clamped.
- [ ] After a few sessions, the start page's bottom bar shows "*N* day streak · *W* words this week". Lost sessions add no words.
