# Manual test checklist

These checks match the spec's acceptance criteria. Most are also covered automatically: `npm test` runs the unit tests, and `npm run test:e2e` runs the Playwright suite in Chromium and WebKit with Google mocked. This list is for checking by hand in real browsers, on a phone and on the Pi.

**Setup for testing:** `npm run dev`, open http://localhost:5173. A **3 s grace period** and a **50-word goal** (or a **1-minute** goal) make the loops quick. For the Drive checks, set `VITE_GOOGLE_CLIENT_ID` in `.env.local` (see README).

Browsers: ☐ Chrome (current) ☐ Safari (current) ☐ Chromium kiosk on Raspberry Pi ☐ a phone (iOS Safari / Android Chrome)

## 1. Stopping deletes the draft, and typing in time restores the display

- [ ] Press **Start** and wait longer than the grace period without typing. Nothing happens, because the timer starts on the first keystroke.
- [ ] Type a sentence, then stop. After about 40% of the grace period the text and progress bar fade toward red, and a soft red edge appears.
- [ ] Type again during the fade. The text returns to normal instantly.
- [ ] Stop again and let the grace period run out. The screen shows **"Gone. Start again."** with the number of words deleted.
- [ ] Click **Start again**. The editor is empty. With Hardcore off, Cmd/Ctrl+Z does **not** bring the text back. Refresh: the text isn't anywhere.

## 1a. Look and feel

- [ ] The setup screen shows the pixel bomb logo with crisp, square pixels (not blurry), and the browser tab shows the bomb favicon.
- [ ] Losing a draft plays a short pixel explosion from where you stopped, then shows **Gone. Start again.** With "reduce motion" turned on in your system settings, it goes straight to Gone.
- [ ] The Done screen shows the small defused bomb (green timer) beside **Done.**
- [ ] **Write another** returns to setup with the prompt field empty.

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

- [ ] Finish a draft with a few typos, such as *teh*, *Teh*, *brwon* and *andthe*. The header button reads **Fix typos · N** shortly after Done appears.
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

- [ ] Click **Copy to clipboard**. It shows "Copied."
- [ ] Paste into a plain text editor. The text is identical to the draft, including any edits made on the Done screen, and has no title line.

## 5. Download creates a correctly named file

- [ ] With a title like *On Boredom, Mostly*, **Download .md** saves `YYYY-MM-DD-on-boredom-mostly.md` with today's date.
- [ ] The file starts with `# On Boredom, Mostly`, a blank line, then the draft, with a blank line between paragraphs.
- [ ] With no title, the file is named `YYYY-MM-DD-draft.md` and has no heading.
- [ ] **.txt** saves the same name with `.txt` and a plain first-line title.

## 6. Save to Google Drive creates an editable Doc

- [ ] The first click on **Save to Google Drive** opens Google's consent popup. It asks only for access to *files created by this app* (`drive.file`), and nothing on page load.
- [ ] After consent you see "Saved to Write or Explode Drafts. **Open in Google Docs**".
- [ ] The link opens an editable Google Doc named `YYYY-MM-DD — <title or Draft>` containing the draft.
- [ ] In Drive, the Doc is inside a **Write or Explode Drafts** folder in My Drive.
- [ ] Save a second draft. It goes into the **same** folder, not a new one.
- [ ] Delete the Write or Explode Drafts folder in Drive, then save again. A new folder is created and the save succeeds.

## 7. A failed Drive save keeps the draft

- [ ] Close the consent popup without choosing an account. An error explains it, and the draft is still on screen.
- [ ] Deny consent. Same result.
- [ ] Go offline (DevTools → Network → Offline) and click Save. An error appears, and **Copy** and **Download** still work.
- [ ] Without `VITE_GOOGLE_CLIENT_ID`, the button explains Drive isn't set up and nothing breaks.
- [ ] Open `dist/index.html` from disk (`file://`). The Drive button explains it needs http(s), and Copy and Download work.

## 8. A completed draft survives a refresh until it's exported

- [ ] Finish a session, then refresh. The Done screen comes back with the draft, including edits made on the Done screen.
- [ ] Close the tab with an unexported draft. The browser asks for confirmation.
- [ ] **Write another** with an unexported draft asks "Discard it?". Cancel keeps you on the Done screen.
- [ ] Copy, Download or Save to Drive, then refresh. You're back on the setup screen with no prompt.
- [ ] Mid-session (not yet complete), refresh. The draft is gone, by design.

## 9. Runs in Chrome, Safari and on the Pi

- [ ] Current Chrome: all of the above.
- [ ] Current Safari: all of the above.
- [ ] Raspberry Pi: `npm run preview` + `chromium-browser --kiosk "http://localhost:5173/?fullscreen=1"`. The app fills the screen, typing feels responsive, the fade is smooth, and Drive saving works after adding `http://localhost:5173` as an authorized origin.
- [ ] Desktop: `?fullscreen=1` enters fullscreen on the first click or key press. The **Full screen** button and the **F** key toggle it on the setup and Done screens.

## Extras

- [ ] **Random prompt** fills the title with a prompt, and repeated clicks give different prompts.
- [ ] Settings (goal, grace period, toggles, title) are remembered after a refresh. Out-of-range numbers are clamped.
- [ ] After a few sessions, the setup screen shows "*N* day streak · *W* words this week". Lost sessions add no words.
