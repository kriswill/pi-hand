# TypeScript bugs found by the Blood port

Bugs in `src/` and `tui/` that turned up while porting to `blood/`. The port does the right thing; the TypeScript is left alone until the port is complete. Then fix each one that still matters, or delete the entry if its file is gone.

Add an entry when the two clients differ and the TypeScript is wrong. Say how to see it, not only what the code does. A deliberate difference is not a bug.

| # | Where | Severity | Status |
| --- | --- | --- | --- |
| 1 | `tui/at-list.ts`, `cutMiddle` | cosmetic | open |
| 2 | `tui/confirmation.ts`, `handleInput` | consent: can approve an edit unread | fixed in #77 |
| 3 | `tui/keys.ts`, `interrupt` | privacy: stays in memory only | open |
| 4 | `src/show-image.ts`, `showImage` | the message does not say what to do | open |
| 5 | `tui/submit.ts`, `ready` | a prompt can start with the wrong model | open, by reading |
| 6 | `src/context/inventory.ts`, `completedPairs` | results of a turn cannot be edited | open |

## 1. A name’s last character disappears in a very narrow file list

- **Shows:** in the `@` list, a file with no folder loses its last character when that character is an emoji, or is stored as several code points like a decomposed `한`, and the name is cut to 4 columns or fewer. The list gives names all but 5 columns, so the terminal has to be about 9 columns wide.
- **To see it:** `cutMiddle("abcdefghij😀", 4)` gives `ab…` (3 columns). `a…😀` fits. With `你` as the last character it gives `a…你`, as it should.
- **Cause:** without a `/`, `lastIndexOf` is -1 and `path.slice(-1)` takes only the last code unit, which measures 1 column or none. Too little room is kept for the end.
- **In Blood:** `cut_path` in `blood/label/label.blood` takes the last whole character.
- **When fixed:** drop the condition around `cut_path` in `tests/native-lists.ts`.

## 2. Typing can say Yes to a question (fixed)

- **Shows:** a yes-or-no question that opens while the user is typing takes the next keys. `l` moves to Yes and Space confirms, so `tell me` or `hello world` approves it.
- **To see it:** give `Confirmation` in `tui/confirmation.ts` the keys of `tell me` one by one after `render(80)`. It answers `true`.
- **Cause:** `handleInput` takes `h`, `l` and Space as well as the arrows, Tab and Enter.
- **In Blood:** `blood/client/question.blood` takes only the arrows, Tab, Enter and Esc. Any other key goes back to No. In a list, only a number typed by itself picks a row, as in TypeScript.

## 3. A key typed after `/login` can come back from the history

- **Shows:** type `/login sk-…`, notice the mistake and press Ctrl+C. The text is cleared but kept, and ↑ shows it again. After Enter it is kept nowhere.
- **Cause:** found by reading. The clearing step in `tui/keys.ts` leaves out only `!!` commands.
- **In Blood:** `remember` in `blood/client/app.blood` leaves out `/login` too.

## 4. A picture that needs trust fails without saying so

- **Shows:** in a project that Pi does not trust, `pi-hand:show` ends with “Local display unavailable.” Neither the user nor the model learns that trusting the project would help. A model that then writes `![](chart.png)` leaves an empty reply, because a picture without a description shows nothing.
- **To see it:** start in a folder with `.agents/skills` that is not in Pi’s `trust.json`, and let the model use `pi-hand:show`.
- **Cause:** one message covers every reason. The usual one is `isProjectTrusted()` in `questions` in `src/index.ts`.
- **In Blood:** the same, since the message comes from the extension in `src/`, which stays TypeScript. With trust, the native client shows the pictures.

## 5. A prompt right after choosing a model can go to the old one

- **Shows:** by reading the code, not seen yet. `/model` answers after Pi has checked the sign-in. A prompt sent before that starts with the model that Pi still has.
- **To see it:** choose a model whose sign-in check is slow and send a prompt at once.
- **Cause:** `ready` in `tui/submit.ts` does not look at `session.setting`.
- **In Blood:** the prompt waits until Pi has answered.

## 6. A `!` command after a reply locks that turn’s results

- **Shows:** run any command with `!` right after a reply. From then on nothing from that turn can be omitted or summarized: `pictx` and Context Studio say “its turn did not finish”. In one session that was 353 KiB.
- **To see it:** append a finished turn, a `bashExecution` message and the next prompt to a session, and call `readView`. `pairs` is empty. Without the `bashExecution` it has the command.
- **Cause:** `completedPairs` in `src/context/inventory.ts` looks only at the message just before the next prompt, and expects the model’s reply there.
- **In Blood:** the same, since the rule is in the extension in `src/`, which stays TypeScript.

## In Pi, not here

`tests/native-reading.ts` compares replies in both clients. These differences come from Markdown in `@earendil-works/pi-tui`, which today’s client uses. The native client does not have them.

- An empty row appears before a coloured word that is too long for its row, such as a link that wraps.
- A table column that is one cell wide breaks the frame around a wide character such as `你`.
- A list or table that follows a quote, list or table without a blank line can land inside or outside the wrong one.
- A wide character such as `你` in a text field that is one column wide ends the client: `wordWrapLine` in its editor calls itself without end.
- A formula with U+F0000, a number and U+F0001 in it ends the client: `renderLayout` takes them for its own marks, and the formula then contains itself.
- On Windows a picture can be an empty space, by reading: `detectCapabilities` goes by the name of the terminal, but the console of Windows 11 (10.0.26100) drops Kitty graphics on the way there. The native client asks first: see `must_ask` in `blood/client/kitty.blood`.
