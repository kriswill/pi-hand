# pi-hand changelog

## Unreleased

- New: `ph` is short for `pi-hand` after an install or update with npm or Bun. If something else already has the name `ph` in the same folder, npm stops with `EEXIST` and your pi-hand stays as it was. An update from 0.7.1 or earlier then shows only that code: [what to do](CLIENT.md#the-short-name-ph). Updates from this release on explain it. `--doctor` shows a `ph` that is not this pi-hand, and `help flags` now lists `--self-test`.
- New: commands. The first word after `pi-hand` or `ph` says what to do: `continue`, `resume ID`, `wasm`, `login`, `demo`, `config`, `doctor`, `self-test`, `update`, `setup`, `version` and `help`. `c`, `r` and `w` are short for `continue`, `resume` and `wasm`: `ph w r ID`. `resume` without an ID opens the list of `/resume`, and `login` opens `/login`, unless you have already begun to type. A line that starts with an option works as before, and options can follow a command that starts a session: `pi-hand resume ID --model X`. A typo gets a suggestion and starts nothing. [Details](CLIENT.md#commands)
- New: from the release after 0.7.1, Tab completes commands, options and this folder’s saved sessions in bash, zsh and fish, for `pi-hand` and `ph`. `pi-hand completions` says which line to add to your shell’s settings. [Details](CLIENT.md#tab-completion)
- New: from the release after 0.7.1, Tab and Ctrl+Space complete the same in PowerShell on Windows, 5.1 and 7. Add one line to your `$PROFILE`. [Details](WINDOWS.md#tab-completion)
- New: from the release after 0.7.1, `pi-hand setup herdr` puts pi-hand, with its icon, into the + menu of the herdr app. It shows what it changes and asks first. `pi-hand icon` prints the path of the icon, a PNG. [Details](CLIENT.md#the-herdr-app)
- New: from the release after 0.7.1, `pi-hand config set NAME VALUE` changes one setting in your own file, `config unset NAME` takes it out, and `config get NAME` prints the value that applies. Three new settings under `[client]` replace an option at every start: `telemetry`, `feedback` and `edits` (`auto`, `confirm` or `off`). `--no-hand-feedback` and `--hand-auto-edits` undo them for one launch. With `--no-session`, `edits` counts too, so a broken personal file now stops such a launch unless you add an option for edits. pi-hand 0.7.0 and earlier refuse a file with the new names, and 0.7.1 ignores them. [Details](CLIENT.md#change-a-setting)
- New: from the release after 0.7.1, `pi-hand strategy selective` lets the model see the size of each large output when it arrives, and shorten or drop it at once at the start of its next command, with the facts above a line `pictx run` and the command below it, while the original stays in the session; `--hand-feedback` now keeps its notes in later requests, and the command printed on exit repeats it. [Details](CLIENT.md#large-outputs)
- New, for development: `bun start setup herdr` adds a second entry, `pi-hand dev`, which starts that checkout. `bun start` now refuses if the installed dependencies are not the ones that `package.json` pins. [Details](DEVELOPMENT.md#in-the-herdr-app)
- Changed: `--help` is now one short page, in your `/theme` highlight. `pi-hand help flags` prints the list of options, and an unknown option no longer does.
- Changed: the command printed on exit is now `pi-hand resume ID`, or `pi-hand wasm resume ID`. It says `ph` if you typed that and it starts this copy. pi-hand 0.7.1 and earlier know only `--resume ID`.
- Fixed: if `bun add` fails during `pi-hand --update` after it has replaced the package, pi-hand repeats its setup, so that it still starts without Node. This works for updates started from this release on. If an update from 0.7.1 or earlier fails like this, run `bun --no-env-file --config=/dev/null "$(bun pm bin -g)/pi-hand" --setup`. [Details](CLIENT.md#the-short-name-ph)
- Changed: `pi-hand --self-test` now shows a list with a line for each check, and goes on after a failure. A failed check says what is wrong and, where possible, what you can do. New checks cover the Pi version, Bash, the WebAssembly modules, your own settings file (read only, values are never shown), context editing, and the first screen of both clients. The exit code is 1 if a check failed; warnings leave it at 0. Scripts that looked for its last line should use the exit code. [Details](CLIENT.md#check-the-installation)

## 0.7.1

- New: `wasm = true` under `[client]` in your personal settings file (`~/.config/pi-hand/config.toml`, on Windows `%APPDATA%\pi-hand\config.toml`) makes the preview of the next client your default, and `--no-wasm` starts today’s client for one launch. The command printed on exit opens the same client again. A project’s settings file cannot choose the client. [Details](CLIENT.md#choose-the-client) [#102](https://github.com/kriswill/pi-hand/pull/102)
- Changed: unknown tables and keys in a settings file are now ignored instead of stopping the launch, so a file for a later version still works. `pi-hand config show` and one warning per file in the session name up to three of them and count the rest. Wrong values of known keys are still refused. pi-hand 0.5.0 to 0.7.0 refuse a file with `[client]` or any other unknown key and do not start, so remove those before you go back. [Details](CLIENT.md#settings) [#102](https://github.com/kriswill/pi-hand/pull/102)
- The Context Studio now says for each entry whether you can edit it: **Editable**, **Not yet** (in the latest turn), **Protected** with the reason, or **Conversation**, which is never edited. Before, it said “Protected” for everything that you could not edit, messages included. What can be edited is the same as before. [#99](https://github.com/kriswill/pi-hand/pull/99)
- Fixed in `pi-hand --wasm`: in the herdr desktop app, clicks could miss what was under the pointer, copy buttons included. pi-hand no longer asks for the pointer’s position in pixels, which herdr counted by another cell size than it reported. The line that confirms a copy also no longer moves the conversation up by a row. [#100](https://github.com/kriswill/pi-hand/pull/100)
- Fixed in `pi-hand --wasm`: questions with Yes and No work as in today’s client. → selects Yes, Tab and Shift+Tab switch between Yes and No, Enter confirms what is selected, and Esc cancels. Any other key, except Shift and the like by itself, or a paste goes back to No. Before, another arrow and Enter could save a context edit. Such a question and the approval of a group now also fit small windows, a pasted summary can end with a line break, and a history that cannot load says so. [#100](https://github.com/kriswill/pi-hand/pull/100)
- Fixed in `pi-hand --wasm`: some models wrote the color of a symbol into an ordinary sentence, without the dollar signs around it, and you saw `\textcolor{cyan}{n}` as plain text. The note to the model now says that a symbol in a sentence needs them. [#101](https://github.com/kriswill/pi-hand/pull/101)

## 0.7.0

- New: `pi-hand --wasm` starts a preview of the next standalone client. It is made to look and work the same, and uses less memory in long sessions. The npm download grows from 0.4 to 2.5 MB for it. It combines with the other options, and the command printed on exit keeps it. Formulas there have color: each symbol keeps one through all formulas and the sentences that explain them, in shades that go with the highlight that you chose in `/theme`. Without the option, today’s client starts as before. [#94](https://github.com/kriswill/pi-hand/pull/94)
- Changed: the model’s default instructions in the standalone terminal now say that replies show LaTeX formulas, so you may see more of them. With `--wasm`, they ask it instead to give each symbol a color of its own, until the colors run out. Today’s client shows such formulas as LaTeX source, also in a session that you open again there. After you change between the two clients in one session, the provider may reuse less of its prompt cache for the next request. [#94](https://github.com/kriswill/pi-hand/pull/94)
- Picture previews made of block characters are faster in the standalone terminal. For Kitty-compatible terminals the PNG copies are smaller, but a large photo takes a little longer to prepare, once. A bundled WebAssembly module draws them, along with the header and activity animation. It has no access to files, the network or the terminal. [#94](https://github.com/kriswill/pi-hand/pull/94)
- Fixed: in herdr, text from a copy button now also reaches the clipboard of the computer that you look from. Before, only the computer that runs pi-hand had it. [#94](https://github.com/kriswill/pi-hand/pull/94)
- The result of a `!` or `!!` command now has a rail of its own, and a long output is folded until you click it. The `!` is green after exit 0 and red otherwise. The reminder below each result about who sees it is gone: the footer says so while you type. [#94](https://github.com/kriswill/pi-hand/pull/94)
- The question whether to trust a folder is stricter: Enter confirms a choice only once that has been on the screen for a tenth of a second. Keys that you typed for something else, and that arrive late and all at once, can no longer trust a folder. [#94](https://github.com/kriswill/pi-hand/pull/94)
- The line below attached images now says exactly what to type to remove the last one, and `/detach` with a wrong number says so. [#94](https://github.com/kriswill/pi-hand/pull/94)
- Fixed: a saved context edit now stays when the provider uses the call ID of the edited command again. Before, all edits on that branch then stopped with a warning. To take such an edit back, use restore. Undo also works if that was your latest decision and did not replace an earlier edit. The edit cannot be put back afterwards. Before you go back to 0.6.5, restore such edits or use `/hand context reset`. While one is active, 0.6.5 warns and applies no edits on that branch. [#93](https://github.com/kriswill/pi-hand/pull/93)
- Fixed: with a Bun from a Linux package in `/usr/bin`, a global Bun install of pi-hand now starts with that Bun, and `pi-hand --update` updates it. Before, it ran on Node unless you had run `--setup`, and updating ended with “Update failed” and no reason. Until you have this version, update with `bun add -g --ignore-scripts @kriswill/pi-hand && bun run pi-hand --setup` from your home folder. [#95](https://github.com/kriswill/pi-hand/pull/95)

## 0.6.5

- An older Bash result can now be summarized or omitted also when its reply has text or reasoning beside the command. That reply stays exactly as it is; an omission then replaces only the output with a short note. Before you go back to 0.6.4 or earlier, restore, undo or [reset](M3.md) such edits: while one is active, the older version applies no edits on that branch. [#91](https://github.com/kriswill/pi-hand/pull/91)
- `pictx` alone now shows the model the size of each listed result, and names the largest results it cannot edit, with the reason. [#91](https://github.com/kriswill/pi-hand/pull/91)
- The model now learns when an edit pays. Where a group can be made, as in the standalone terminal, `pictx` alone lists the largest unedited results first and estimates what omitting the large ones together would free and send again, and after how many more requests that breaks even at the current model's prices in Pi. The default instructions there ask for that one group, when the work ahead is long enough, instead of single edits; elsewhere they stay as in 0.6.4. `pictx tidy` also accepts a single result. If 0.6.4 opens a session with such a single-result `tidy`, the edit still applies if its reply was the command alone, but its receipt reads "Proposal queued". [#91](https://github.com/kriswill/pi-hand/pull/91)

## 0.6.4

- Fixed: after a context edit that the model asked for, only one request said whether it was applied, and later ones said “queued” again. Now the model’s normal requests all keep the same text, “Applied at this step” or “Not applied”, also after an undo, a resume or a fork. `--hand-pictx` is unchanged. [#86](https://github.com/kriswill/pi-hand/pull/86)
- Fixed: on Linux and macOS with npm, `pi-hand --update` says before the question when you cannot write to the install, and prints the `sudo npm` command if that can help. If npm or Bun fails, you now see a known error code or the exit code. [#86](https://github.com/kriswill/pi-hand/pull/86)

## 0.6.3

- The standalone terminal opens with a question when a folder has its own Pi settings, skills or extensions: trust it and remember that, trust it for this session, or continue without trust. Pi starts after your answer. Before, it left them out without a word. [#80](https://github.com/kriswill/pi-hand/pull/80)
- `/compact [guidance]` in the standalone terminal asks Pi for one compaction, also when ordinary prompts are refused because the context is full. The summary must still fit and can fail. Every compaction, automatic ones included, now ends with one line: the result, Pi’s error or `Compaction cancelled`. An extension command named `compact` is not reachable there. [#81](https://github.com/kriswill/pi-hand/pull/81)
- Changed: the model no longer gets a line with counters in each request, because that line changed the end of every request. `--hand-telemetry` or `/hand telemetry on` brings it back. Without it the model gets no `REVIEW` or `HIGH` signal and no `[pictx.reminders]`. The numbers in your terminal stay. This default is temporary. [#81](https://github.com/kriswill/pi-hand/pull/81)
- Fixed: since 0.5.0, a waiting prompt or a declined edit changed the system prompt during a session in the standalone terminal, which can cost the provider’s prompt cache. It now stays the same. Permissions are still checked at each use. [#81](https://github.com/kriswill/pi-hand/pull/81)
- The default instructions tell the model that only Pi or you can compact the session, and never to fill the context on purpose. [#81](https://github.com/kriswill/pi-hand/pull/81)
- Known: after a context edit that the model asked for is applied or declined, the model sees the outcome in one request only. Later requests show the earlier “queued” text again. Only that text changes, not the edit. With `--hand-feedback`, its note is in one request and missing in the next, so the end of the conversation still changes.

0.6.2 was not published. Its changes are part of 0.6.3.

## 0.6.1

- Find project files with `@` in the standalone terminal. Type `@` and part of a name. Enter, Tab or a click puts in the path and does not send the prompt. The model gets only the path, not the file. `@../` and `@~/` reach other folders. Nothing else needs to be installed. [#75](https://github.com/kriswill/pi-hand/pull/75)
- In the standalone terminal, `/context` is now the Context Studio. F7 or a click on the `context` meter also opens it while Pi is idle, and keeps your draft. `z` finds the largest entry. Before you save a summary or omit an entry, you see its size before → after. `u` undoes or redoes the last edit. History (`H`) charts the input tokens of each response. [#67](https://github.com/kriswill/pi-hand/pull/67)
- In the standalone terminal, `/fork` first asks how much to copy: the whole conversation, or what came before one of your prompts. `/clone` copies all of it. Both then name the original and the new session, with short IDs. `/resume` lists forks under their original, filters by name or ID, shows the latest prompt of the selected session, and uses local times. [#72](https://github.com/kriswill/pi-hand/pull/72)
- On Windows, Ctrl+C only copies selected text in the standalone terminal. Esc stops a run or a command, and closes lists and dialogs. Linux, macOS and WSL do not change. [#74](https://github.com/kriswill/pi-hand/pull/74)
- Except on Windows, ↑ in the empty editor of the standalone terminal brings back a draft that you cleared with Ctrl+C, but not a `!!` command. [#67](https://github.com/kriswill/pi-hand/pull/67)
- Fixed: prompts, pictures and queue edits could be lost when an extension opened another session. Text typed quickly around `/resume` could reach the wrong session. [#67](https://github.com/kriswill/pi-hand/pull/67) [#72](https://github.com/kriswill/pi-hand/pull/72)
- Fixed: typing while a yes-or-no question opened in the standalone terminal could answer Yes, for example to a context edit. Only ←, → and Tab choose now, and only Enter or a click answers. `h`, `l` and Space no longer do. [#77](https://github.com/kriswill/pi-hand/pull/77)
- Built and tested with Pi 1.12.0. The Windows ZIP now needs an installed Pi 1.12.x instead of 1.10.x. [#71](https://github.com/kriswill/pi-hand/pull/71)

0.6.0 was not published. Its changes are part of 0.6.1.

## 0.5.0

- Take back prompts that wait while Pi is busy. Press ↑ with an empty editor, or click the count, to cancel, edit or reorder them. The rest go to Pi in order, with their pictures. After a Stop they wait for your next prompt; send or remove them before you change sessions. If an extension changes the session, they become drafts that `/recover parked` brings back. [#66](https://github.com/kriswill/pi-hand/pull/66)
- On Windows and WSL, Ctrl+Q also queues a follow-up while Pi is busy, like Alt+Enter. On native Windows, Ctrl+Z now undoes prompt edits and a freshly added picture. [#66](https://github.com/kriswill/pi-hand/pull/66)
- Global Bun installs on Linux and macOS no longer need Node. Install with `bun add -g --ignore-scripts @kriswill/pi-hand && bun run pi-hand --setup`. After updating from 0.4.2 or earlier, run `bun run pi-hand --setup` once from your home folder; later `pi-hand --update` runs do it for you. Repeat it after a manual `bun add -g`. [#68](https://github.com/kriswill/pi-hand/pull/68)
- The standalone terminal reads settings files: `~/.config/pi-hand/config.toml` for you, `.pi-hand/config.toml` for a project that you trust in Pi, after you approve the file, or `--config FILE`. `pi-hand config show` lists what applies and why. See [Settings](https://github.com/kriswill/pi-hand/blob/v0.5.0/docs/CLIENT.md#settings). [#65](https://github.com/kriswill/pi-hand/pull/65)
- In trusted, saved sessions with Bash and the default prompt, the standalone terminal now shows the model a short reference to the `pictx` commands it can use. Set `guide = "off"` under `[pictx]` to remove it. Optional reminders at context percentages are off by default. [#65](https://github.com/kriswill/pi-hand/pull/65)

## 0.4.2

- In the standalone terminal, click ⧉ or use `/copy` to copy a completed reply’s Markdown, a top-level code block or table, or an expanded command or its output without the transcript rail. Image copying requires `wl-copy` on Wayland or `xclip` on X11. These controls copy transcript content, not a Windows Terminal selection. [#60](https://github.com/kriswill/pi-hand/pull/60)
- On Windows, `/quit` and `/exit` are the only in-app quit controls in the standalone client. Ctrl+C at an idle prompt preserves drafts and attachments. It can still cancel work or dismiss a dialog. Ctrl+D and Ctrl+X are not quit shortcuts on Windows. Other platforms keep their existing shortcuts. [#62](https://github.com/kriswill/pi-hand/pull/62)
- The standalone turn counter now shows fresh input, cache reads and cache writes separately alongside output when space permits. [#58](https://github.com/kriswill/pi-hand/pull/58)
- Maintainers can resume a release from live GitHub and npm status. Release rehearsals, artifact extraction and package checks no longer require Python. [#59](https://github.com/kriswill/pi-hand/pull/59) [#61](https://github.com/kriswill/pi-hand/pull/61)

## 0.4.1

- Each Bash check now shows its purpose and outcome. Expand it to see the command and output together. The standalone terminal distinguishes running, successful, failed and interrupted checks and shows turn token counts. [#56](https://github.com/kriswill/pi-hand/pull/56)
- The model can run `pictx` alone to browse eligible earlier Bash checks and see available actions. Purpose and status footers stay out of recalled output and summary drafts. [#56](https://github.com/kriswill/pi-hand/pull/56)
- Compare up to three eligible earlier images in one model request, with a combined 2 MiB limit for groups. A locally displayed image still requires a separate request. [#55](https://github.com/kriswill/pi-hand/pull/55)
- Development reloads now ask for outstanding tasks, acceptance criteria and verification gaps. [#56](https://github.com/kriswill/pi-hand/pull/56)

## 0.4.0

- In trusted interactive sessions with the default prompt, Bash and an image-capable physical model, completed-turn images become references on later turns. `pictx image ID` lets the model reanalyze one visible reference for one request without a dialog. Manual omissions stay protected. Use `--hand-read-only` or `--hand-confirm-edits` to disable automatic image handling.
- `pi-hand:show` displays local images inline. Display alone does not upload pixels. In automatic mode a later reanalysis can send the exact cached image to the same model. `/preview` remains local only. `/preview` and `/image` accept `~/` paths.
- Trusted saved `bun start` sessions use experimental working checkpoints. Set `PI_HAND_DEV_CHECKPOINTS=0` for ordinary compaction. Installed clients keep ordinary compaction.

- Use `bun start` from each checkout. The shared development launcher and its setup and removal commands have been retired.

- Standalone model questions support numbered choices and short text replies. Enter submits; Esc skips and restores the previous draft.

- `/context` opens a full-screen inspector with local fuzzy search, filters, keyboard and mouse controls, and syntax-highlighted previews. For eligible older Bash results, request a model draft with explicit send approval, write a summary yourself, exclude or restore. Saving requires separate confirmation.

- Preview images at the available pane size. Omit or restore a single attachment from an older user message without changing the saved conversation.

- Highlight expanded Bash and Python commands and Bash receipts in the standalone terminal. Simple shell command chains wrap at semicolons, and a divider separates commands from output. Shell code fences and commands recognize simple Python, Node and Bun heredocs and inline scripts.

- Use `/theme` to choose system, light or dark and a preset or custom highlight. The standalone and live development clients remember both choices and default to system and tangerine.

- Discover older, smaller groups of Bash results through a bounded telemetry hint or `pictx review older [page]`. Age alone never edits history.

## 0.3.0

- Run local commands in the standalone terminal with `!git status`. Pi runs the command immediately without starting a model turn. The model can see the result with your next message or during compaction. `!!git status` excludes the command and output from model context, **not** from local Pi history.
- See the sharing mode before pressing Enter. Use `!shell: command` to choose an installed interpreter for one command, including `!zsh:`, `!nu:`, `!pwsh:` and `!cmd:` on Windows. Pi still needs a Bash-compatible shell. See the [shell guide](CLIENT.md#choose-a-shell-for-one-command).
- Protect unsent drafts and staged images when switching sessions. If an extension switches unexpectedly, return to the original session and use `/recover`, or explicitly import work with `/recover parked`. Parked drafts live only in memory and are lost on exit.
- Keep local command replies visible after shell use and refresh the context meter after shared commands. Replaying history no longer double-counts live output. Stale replies no longer overwrite newer session settings, and failed model lookups no longer block reload.
- Validate saved-session identity on reload, retain Pi diagnostics on failed RPC writes, and handle new event kinds from newer Pi hosts without ending the session.
- Split the terminal and extension into smaller modules, centralize distribution assembly, and bring production and test code to zero strict lint findings.

## 0.2.2

- Combine up to 12 exclusions and summaries in one reversible `pictx tidy` transaction in the standalone client.
- Show the context cleanup animation after compaction. Small follow-up edits no longer interrupt it.
- Trusted interactive sessions with the default prompt now apply reversible model context edits without asking. Use `--hand-confirm-edits` for the previous approval workflow or `--hand-read-only` to disable edits and recall. Selective recall still needs separate confirmation by default.
- Recognize Bun global installs in `~/.cache/.bun` or `$XDG_CACHE_HOME/.bun` for startup and `--update` without setting `BUN_INSTALL`. With that variable unset and no known Bun executable, the launcher still runs under Node.
- npm’s homepage now points to [pi-hand.dev](https://pi-hand.dev/). The repository and issue tracker remain on GitHub.
- Linux PR checks include a basic package install. Releases reuse the exact main qualification and verify the public npm download separately from upload. See the [GitHub Release checklist](https://github.com/kriswill/pi-hand/blob/v0.2.2/docs/PUBLISHING.md#create-the-github-release).

## 0.2.1

- Trusted interactive sessions now offer model-selected edits, grouped standalone exclusions and separately confirmed recall. `--hand-read-only` disables proposals and recall. Explicit `--hand-pictx` retains its experiment controls.
- Default context telemetry includes inventory, pressure crossings, review history, projected token change, edit and compaction counts and estimated headroom.
- Model telemetry reports successful compaction once, including Pi’s trigger, the before count and the estimated size of the saved projection afterward.
- During a development reload, late terminal text is recovered as an unsent draft instead of silently discarded. Review it before submitting.
- The standalone context bar now follows Pi’s accounting during a run, including after tool results. The amber notice still waits for completion.
- pi-hand Bash reserves `pictx` by default for trusted metadata inspection. Protected rollover and preauthorized recall remain opt-in.
- Show the pi-hand version in the startup banner and distinguish unnamed sessions by ID in `/resume`. The standalone model can suggest and update session titles during Bash work. `/rename` keeps a title under your control.
- In `pi-hand-dev`, pending reloads appear on the prompt border. A marked assistant handoff can request [one new turn after reload](DEVELOPMENT.md#one-shot-dev-handoff) in a trusted saved session. Manual `/reload` still stops at the prompt.
- The standalone terminal and `pi --hand` now send per-call context, usage, cost and timing counters to compatible models in trusted projects by default. This includes Pi print, JSON and RPC runs with `--hand`. Use `--no-hand-telemetry` to opt out. `/hand telemetry on` and `/hand telemetry off` override the launch setting until session replacement or reload.
- Counters now include elapsed session time, including idle time. When active, they replace the duplicate Bash estimate from `--hand-feedback` without disabling its strategy guidance.

## 0.2.0

- Resume conversations with short, project-local IDs. Full session UUIDs and explicit paths still work.
- `/status` and `/usage` identify the active frontend. `--doctor` warns about possible duplicate profile settings and other launchers. Failed shell runs highlight only the failure count in red.
- Use one JavaScript package for Node and Bun. Keep `--ignore-scripts` when installing or updating. Coming from `0.2.0-rc.2`? Close all sessions first, especially on Windows, then [switch to stable JavaScript](CLIENT.md#javascript-and-experimental-releases).
- Paste clipboard images with `wl-paste` in any Wayland session. Bun installs are tested with Bun 1.5.0.
- The standalone terminal now uses tangerine for the prompt, wordmark, activity and shell previews. Live `pi-hand-dev` uses violet. Pi’s interface is unchanged.
- `pi-hand-dev` runs the live checkout and watches for edits by default. Rerun `bun run setup-dev` once and remove `-j` or `--source` from saved commands. No change to `pi-hand`.

## 0.2.0-rc.3

- Return to one JavaScript package for Node and Bun, without a compiled frontend or platform downloads. Upgrading from RC.2? Close all sessions first, especially on Windows. After publication, use `npm install -g --ignore-scripts @kriswill/pi-hand@next` or `bun add -g --ignore-scripts @kriswill/pi-hand@next` with your existing package manager. Verify with `pi-hand --version` and `pi-hand --self-test`.
- Resume saved conversations with short, project-local IDs. The exit command preserves live development mode. Full session UUIDs and explicit paths still work.
- Show the active frontend in `/status` and `/usage`. Highlight only the failure count in red in folded and expanded tool runs.
- For contributors: `bun run setup-dev` installs a private JavaScript build. `pi-hand-dev -j` runs live TypeScript with tangerine highlights and reloads at idle without replaying the conversation. Use `bun run remove-dev` to undo setup.
- Identify pi-hand and Pi in the default prompt without overriding explicit system prompts.
- Avoid duplicate public profile flags in the standalone terminal. When older copies conflict, offer a one-time isolated retry with confirmation.
- `--doctor` warns about possible duplicate profile settings and common Bun launcher locations outside PATH.

## 0.2.0-rc.2

- The RC.2 release package selects a trimmed native terminal on Linux glibc and Windows (x64 and ARM64) and Apple Silicon. Pi still runs under the original interpreter. Intel Macs and installs without the optional package use JavaScript.
- `pi-hand --self-test` reports a successful native frontend check separately from Pi RPC. See [installation and fallback](CLIENT.md#javascript-and-experimental-releases).

## 0.2.0-rc.1

- Release candidate. Bun installs are now tested with Bun 1.5.0; use that version or later.
- Ctrl+V reads a clipboard image through `wl-paste` in any Wayland session, not only on Linux.
- For contributors: the test suites and the Windows ZIP build now run on macOS. An experimental macOS arm64 native frontend can be built for local testing and is not part of this package. See the [native npm pilot](https://github.com/kriswill/pi-hand/blob/v0.2.0-rc.2/docs/NATIVE-NPM.md).

## 0.1.3

- Standard Bun global installs now run the terminal and Pi under Bun. See the [Bun guide](CLIENT.md#bun-global-installs) for direct launch without Node.
- On Linux and macOS, use `pi-hand --update` to confirm a Bun global upgrade. Coming from 0.1.2 or earlier? Run `bun add -g --ignore-scripts @kriswill/pi-hand@latest` first.
- `pi-hand --doctor` lists the active installation, runtime, Pi dependencies and other launchers on PATH. `/status` shows the runtime. Update checks warn about duplicate installs.
- The standalone package now uses Pi 1.10.0.

## 0.1.2

- Use `/login` in a fresh standalone session to search Pi’s sign-in methods, including Claude Pro/Max and Anthropic API keys. Pi handles credentials. No separate Pi install is needed with npm.
- `/model` remembers your selection for future standalone sessions in the same profile. Explicit `--thinking` takes precedence on restore without changing Pi’s defaults.
- Keep the Pi extension and standalone terminal installed together without duplicate flag errors. Pi still controls project trust.
- Inline images fit the visible conversation without upscaling. Resizing preserves your place while reading older messages.
- The [Windows guide](WINDOWS.md) explains how to launch pi-hand when npm’s directory is missing from PATH.

## 0.1.1

- The Pi catalog listing now links to the standalone demo preview. Installing the extension keeps Pi’s own interface. Start with `pi --hand`, then run `/hand` to check the active profile.
- The [quick start](../README.md) now separates the standalone terminal from the Pi extension. No changes to tools, permissions or model requests.

## 0.1.0

- First release for early adopters. Review and restore older Bash results with `/hand context`.
- The standalone `pi-hand --demo` runs an offline repair, context cleanup, compaction and retest.
