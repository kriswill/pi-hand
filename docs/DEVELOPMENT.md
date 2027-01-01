# Development

## Live checkout

Run these commands from the root of a trusted pi-hand checkout. Use [Bun 1.5.0](https://bun.com/docs/installation) (see `packageManager`) and Bash. No global launcher, Node, npm, build or system Pi is required.

```sh
bun install --frozen-lockfile --ignore-scripts
bun start --self-test         # optional offline RPC check
bun start                     # live TypeScript, pinned local Pi
```

`bun start --demo` uses a temporary profile and loopback provider. `bun start --resume ID` resumes a conversation in this checkout. Use the full printed hint to preserve tool and integration restrictions. A tool list that cannot be safely printed suppresses the hint. `/status` shows `TypeScript source`. Each checkout has its own dependencies, working directory, sessions by project, watchers and driver. Your normal Pi profile, credentials and [theme preference](CLIENT.md#theme-and-highlight) are shared unless you set `PI_CODING_AGENT_DIR`. For the packaged client, use `pi-hand`. See [Release](RELEASE.md) for the Linux source archive and [Run from a source checkout](EXTENSION.md#run-from-a-source-checkout) for extension testing.

Saved, trusted `bun start` sessions use [experimental working checkpoints](#working-checkpoints-in-development) by default. For ordinary Pi compaction, launch with `PI_HAND_DEV_CHECKPOINTS=0 bun start`.

### Linux or macOS

Check `command -v bun`, `command -v bash` and `bun --version`. If Bun is missing, add its installation directory (usually `~/.bun/bin`) to your shell’s PATH.

### Windows PowerShell

Install [Git for Windows](https://gitforwindows.org/) with Git Bash in its default location and the pinned Windows build of Bun. Open a new terminal, check `Get-Command bun.exe, git.exe` and run the same commands above. Windows uses a waiting Bun process to restart the frontend in the same terminal. `--workspace` remains unavailable.

### Migrating from the shared launcher

Quit all old development sessions first. From the trusted revision that installed the launcher, run `bun run remove-dev` **before updating**. If you already updated, use a temporary detached worktree of that earlier revision. The old removal script checks ownership and restores a saved `node_modules.manual` backup if present. If it refuses, inspect its diagnostic rather than deleting directories by hand. No cleanup is needed for a fresh checkout.

`bun start` uses the checkout itself as the project. There is no off-checkout live mode. To resume an unrelated project’s short session ID, run the installed `pi-hand --resume ID` in that project with the same Pi profile.

### Parallel worktrees

From a trusted checkout, create a **new branch from its current commit**. Commit changes you want included first. Git does not copy uncommitted changes. The helper installs frozen dependencies with lifecycle scripts disabled. It does not install a launcher, push, or change the primary checkout.

```sh
bun run worktree feat/search           # print the path; cd there and run bun start
bun run worktree feat/colors --start   # launch in this terminal
bun run worktree feat/map --herdr      # launch in a background tab in this space
bun run worktree list
bun run worktree remove feat/search    # after quitting that session; keeps the branch
```

By default `feat/search` goes to `../wt/<primary-checkout-name>/feat-search` relative to the primary checkout. Branch slashes become dashes; collisions are rejected. `list` and `remove` are reserved names. Removal requires the matching branch at the configured path and refuses the primary or current checkout, locked or dirty worktrees, files marked assume-unchanged or skip-worktree, and ignored files outside the top-level `node_modules/`. It does not close tabs. If installation or launch fails, inspect `git worktree list` and retry the failed step in the new checkout; no automatic rollback deletes work.

**Optional configuration:** copy `.env.example` from the Git repository to `.env` in the **primary checkout** (or use the example below). The helper reads only these settings from that regular, untracked file, even when invoked from a linked worktree. It does not source or copy `.env`. Run outside Git hooks: inherited repository selectors such as `GIT_INDEX_FILE` and `GIT_WORK_TREE` are rejected. The checkout’s `bunfig.toml` disables Bun’s automatic dotenv loading. Export any environment variables you want the agent to inherit in your shell instead. Use absolute paths or `~/…` (no shell expansion).

```dotenv
PI_HAND_WORKTREE_DIR=~/src/wt/pi-hand
PI_HAND_WORKTREE_COMMAND=~/.local/bin/create-worktree
PI_HAND_WORKTREE_LAUNCH=herdr
```

- Omit `PI_HAND_WORKTREE_COMMAND` for normal `git worktree add`. Otherwise it must name **one trusted executable**, not a shell string. It runs in the invoking checkout with three arguments: branch name, absolute destination, and full commit ID. It must register that exact Git worktree and exit successfully. Installation and launch happen afterward. For example, a wrapper can run `git worktree add -b "$1" -- "$2" "$3"` and then register the result with your tools.
- `PI_HAND_WORKTREE_LAUNCH` selects `terminal` (default) or `herdr` for `--start`. `--herdr` always requests Herdr. The helper matches `HC_TERMINAL_ID` in `herdr-app ls`, not the currently selected space. It opens a named tab with `focus: false` in that local space and runs `bun start` in the new directory. It refuses missing or ambiguous matches. Git owns the worktree; Herdr owns the tab. Without a launch flag, neither a tab nor a session starts.

Run `bun tests/dev-worktrees.ts` to exercise two simultaneous checkout sessions, isolated automatic reload and request history with a loopback provider.

### Live reload

`bun start` watches its checkout’s `src/`, `tui/` and `dev/` TypeScript files automatically. Save a change or enter `/reload` to restart the frontend and Pi after the current turn. It waits for pending requests, queues, dialogs, drafts, attachments and checkpoints. Clear drafts or use `/recover`, `/detach` or `/discard` as appropriate. It reopens the active session file, not the most recent one, and never replays the previous prompt. A failed syntax or local import check leaves the current session running. Runtime errors in otherwise valid code may still require a manual restart.

The client creates a submission ID before writing to Pi, so an ID is not an acknowledgment. What happens to a draft depends on what is known:

- **Not sent:** the connection was already closing, so there is no ID and nothing was written. This can happen briefly after an earlier write fails. Copy the draft; it is lost when the client exits.
- **Error from Pi:** Pi replied with an error. The draft returns so you can review it.
- **Uncertain:** the session changed before Pi replied. Check the original session before resending.

If the connection closes after a prompt gets an ID but before Pi replies, the client does not recover that prompt.

If newer work occupies the editor, the returned draft is held in memory. Finish the newer work, then use `/recover`. Staged images also block recovery. `/detach` removes them, so attach them again if needed. Nothing is resent automatically. If you send again during a run, choose Enter for steering or Alt+Enter for follow-up (Ctrl+Q on Windows and WSL).

A message shown as queued is already with Pi. The client waits for that queue to drain. A terminal paste alone is not an acknowledgment. Even spaces alone count as unsent text.

- **During shutdown**, incoming text defers frontend replacement until you send or clear the draft. The current frontend reconnects to the session through a fresh Pi process running the edited extension. A failed build leaves the old frontend running until a successful reload. If the protocols changed, save your text elsewhere before clearing the draft to let the full restart finish.
- **During startup sync**, the frontend has already restarted. Incoming text returns to the editor as an unsent draft.

In either case, recovery cancels the automatic continuation. Review or edit the draft before sending. No commands or submit keys are replayed. Separate submissions during this interval are joined with newlines. If reconnection fails, the client warns that the unsent text must be re-entered.

While collecting input, the client shows a holding notice and accepts Tab, Shift+Enter, Backspace and Ctrl+U, not full editor controls. Ctrl+D does not quit while text is held. On Windows, Ctrl+C only copies selected text, so held text and the restored idle draft stay; Backspace edits held text. Outside Windows, Ctrl+C clears held text or a nonempty idle draft.

During startup sync and shutdown, navigation, expansion and image-paste shortcuts are unavailable. On Windows the client does not drain console input during a restart; a stray printable fragment may appear as a draft. This protects text and complete bracketed pastes received by the client, not attachments, partial terminal sequences, crashes, or input the terminal never delivers. For automated reviews, keep a separate report file and wait for the restored prompt before pasting a notification.

Pending reloads appear at the top right of the prompt border, not in the activity stream. When space permits, the notice explains what needs attention, such as a draft, attachment, checkpoint, paste or open menu. It also indicates when reload is waiting for queued work or session synchronization. The green ♻️ line reports elapsed time from shutdown to the new client’s first completed session sync, excluding the wait for idle.

In a trusted, saved dev session with pi-hand Bash enabled, the default prompt tells the model it can request the same deferred restart by calling Bash with exactly `pi-hand:reload`. The dev profile intercepts that command; it is not executed by a shell. It does not add a tool or enable disabled tools. Custom and forced system prompts still take precedence. Reload is off for the demo, `--no-session`, packaged clients, ordinary `./pi-hand` and `pi --hand`. Only use source mode with a checkout you trust: edits become running code automatically.

### Drive an isolated terminal

In a trusted, saved `bun start` session started at the root of its own checkout on Linux or macOS, the model can use the existing Bash tool with exactly `pi-hand:drive` followed by one JSON object. This is an internal development action, not a command installed on PATH. It requires active pi-hand Bash. The driver is not shipped. Other projects, `--no-session`, ordinary `pi-hand` and Windows do not get it.

```text
pi-hand:drive {"start":[108,44]}
pi-hand:drive {"submit":"A synthetic prompt"}
pi-hand:drive {"wait":"Offline fixture reply."}
pi-hand:drive {"type":"/"}
pi-hand:drive {"key":"Escape"}
pi-hand:drive {"key":"Backspace"}
pi-hand:drive {"submit":"/context"}
pi-hand:drive {"click":"b Hive"}
pi-hand:drive {"screenshot":true}
pi-hand:drive {"stop":true}
```

For a walkthrough use `pi-hand:drive {"present":true}` instead of `start`. The guest PTY follows the available terminal size (34–200 columns, 14–160 rows, up to 14,000 cells). For a fixed test size, use `{"present":[108,36]}` or `resize`. The parent’s model, effort, shortcuts and active context meter stay in the footer. The LIVE divider separates the guest from narration in the prompt area. `?` toggles help, Esc hides the preview without interrupting the turn, and `stop` closes it. The quiet `start` mode remains available.

```text
pi-hand:drive {"note":{"text":"Each cell represents one entry. Brighter cells use more tokens.","target":"Working heat"}}
pi-hand:drive {"ask":{"text":"Which layout is easier to read?","choices":["Side by side","Stacked","No preference"]}}
pi-hand:drive {"ask":{"text":"What would you change?"}}
```

Keep notes brief (1–140 printable characters). Optional `target` highlights the first matching visible label. The explanation normally replaces the prompt. Set `at` to `top-left`, `top-right`, `bottom-left` or `bottom-right` for a floating bubble. The next action clears the note. Notes are not in guest screenshots.

Use `ask` only for presentation feedback, never authorization. Supply 2–5 distinct choices or omit them for a separate single-line input (500 characters). Click, use arrows or type a number to select a choice. **Enter sends the answer to the parent model as a tool result**, not to the guest. Esc skips the question; after two minutes it expires. Unsubmitted text and the parent’s existing draft are not sent. Ask one question at a time and do not request sensitive information.

Screen actions return the active guest terminal; `ask` returns only the answer or a skip notice. `type` enters printable text without submitting; `submit` adds Enter. `key` accepts Enter, Escape, Tab, BackTab, Space, Backspace, arrows (Left, Right, Up, Down), Home, End, PageUp, PageDown, Clear (Ctrl+C) or Expand (Ctrl+O). Use `observe` with `true` to read again, `wait` for a visible substring, `resize` with `[columns,rows]`, or `click`, `up` and `down` (mouse wheel) with a label or **one-based** `[column,row]`. `start: true` defaults to 108×44. Use sequential calls. Guest exit, starting again, stopping, session shutdown or three idle minutes dispose of the child. `screenshot` adds a PNG rendered from the PTY cells with ImageMagick (`magick`); this approximates fonts, not native desktop pixels or inline images.

For visual review, `{"screenshot":true}` captures only the guest. During `present`, use `{"screenshot":"presentation"}` instead to see the latest rendered stage with captions, dividers and the active model/effort/context footer. It preserves the displayed caption. After `ask` finishes, `{"screenshot":"question"}` shows a reconstruction of the most recent question at its last rendered size, with **blank input and the initial selection**, not what the operator typed or selected. Hiding or closing the presentation clears both frames. Captures are on demand, limited to 24,000 cells (up to 240 columns and 200 rows), and sent as PNG tool results. They render terminal cells, not native fonts, desktop pixels, other tabs, scrollback or the underlying conversation.

Only use synthetic data: observations and screenshots are tool results in the parent conversation. The guest runs the checkout's UI with a temporary project, profile and session, a fixed loopback reply, no tools, no MCP and no automatic extension discovery. It accepts prompts and local commands such as `/`, `/context`, `/theme`, `/help`, `/status`, `/usage`, `/hand` and `/new`. Filesystem completion is disabled. Shell submissions, login, updates and external attachments are blocked. This is test isolation, not an OS sandbox. Run `bun tests/dev-drive.ts` for the loopback wire check. Use `/reload` for changes under `scripts/`; restart manually for changes to the launcher itself.

### Run any terminal program

Where `pi-hand:drive` is available, so is `pi-hand:tty`: Bash with exactly that and one JSON request runs any program in blootty, our own terminal without a window. The requests are those of [blootty](#the-new-client), and `{"do":"stop"}` ends the program:

```text
pi-hand:tty {"do":"start","command":["python3","-q"],"cols":90,"rows":24}
pi-hand:tty {"do":"type","text":"6*7\n"}
pi-hand:tty {"do":"photo"}
pi-hand:tty {"do":"keys","keys":["ctrl+d"]}
```

`{"do":"photo"}` is only for `pi-hand:tty`: the model gets a picture of the screen, with colours, fonts and Kitty graphics, drawn by the browser that `bun run photo` uses.

After `start`, input and `resize` it waits until the screen rests, for 2 seconds at most, and answers the screen. It holds one program at a time, starts it in the checkout and stops it after 10 minutes without a request, when a call is cancelled and when the session ends. It needs the devenv shell or an installed `devenv`, which build blootty the first time. Unlike the guest of `pi-hand:drive`, the program is not isolated: it has the same rights as any Bash command. Nothing it copies reaches your clipboard.

### One-shot dev handoff

Reload normally stops at the restored prompt. In a trusted saved dev session with pi-hand Bash, the assistant can explicitly request one more turn when a source or model reload is pending. Its final reply must start with `Handoff after reload:` followed by the objective, completed work, constraints and outstanding tasks with observable acceptance criteria. Separate prior verification from checks needed after restart. The continuation asks the assistant to verify the restart first, address each task and report direct observations, verification gaps and blockers. Only the marker and nonempty note are checked by the client; a restart does not prove task completion. The note stays an assistant message. On successful restore the client submits a **new, visible, fixed continuation prompt** to the same model. The terminal shows this prompt in cyan with a `↻ [Self-prompt]` label, which also works without color. This uses provider tokens and can run tools under the session’s existing permissions. It never resends the original task, attachments or tool calls.

Every nonempty submission clears the previous handoff, even a local command such as `/status` or a rejected input. A plain message sent before a reload is pending can arm a new handoff, including when steering a run. Manual `/reload`, other slash commands, interrupted or truncated replies and automatic continuations cannot arm it. A failed reload check, session change or five-minute delay after settlement also cancels it. The client passes only a fingerprint across the restart and checks the restored session, message count, final response, model and project trust. If the checks fail, continue manually. No handoff is queued on disk or recovered on ordinary resume.

## Blood and WebAssembly

The Blood workspace lives at the repository root, with its packages under `blood/`. Run Blood commands from the root. `client`, with the host-free packages it uses such as `pi`, is a terminal client that is replacing `tui/`: see [the new client](#the-new-client). `hand` draws for today’s client: the wordmark and activity animation and picture previews live there, written in [Blood](https://github.com/anomalyco/blood) and built to `tui/hand.wasm`. The client calls it through `tui/blood.ts`. The module has no imports, so it cannot reach files, the network, the clock or the terminal. The built file is committed: running pi-hand from a checkout does not need Blood.

To change `blood/`, install [devenv](https://devenv.sh) and Bun, then:

```sh
devenv shell            # the pinned Blood compiler and WebAssembly tools
bun run blood:build     # check, lint, test, then write tui/hand.wasm and wasm/
bun run blood:check     # the same, but fail if one of them is stale
blood update --check    # look for a newer Blood; without --check, pin it
```

For automatic activation, install [direnv](https://direnv.net/), review `.envrc` and the devenv configuration, then run `direnv allow` at the repository root. The hook loads the same environment as `devenv shell` and watches `blood-toolchain.json` for pin changes. Check with `direnv exec . blood --version`.

Zed loads direnv directly by default, without a shell hook. After allowing `.envrc`, reopen the trusted project. The Nix extension can then find `nixd` on `PATH` on both macOS and Linux. This is the language server, not the system daemon (`determinate-nixd` or `nix-daemon`). If you disabled direnv in Zed, set `load_direnv` to `"direct"` in your user settings.

### Blood in Zed

From the repository root, prepare the pinned [blood-zed](https://github.com/WillCraig/blood-zed) development extension. The shell supplies Rust and `wasm32-wasip2`. Setup downloads the locked Cargo dependencies and builds a writable copy under `.devenv/zed/`. Treat that directory as generated; rerunning setup replaces the extension sources.

```sh
devenv shell -- setup-zed
```

Quit Zed completely so its extension builder inherits the shell's tools. From an external terminal at the repository root, run:

```sh
devenv shell -- zed-blood
```

Leave the terminal open and don't pipe or redirect its output. The launcher uses `--foreground` so Zed keeps Rust on its `PATH` instead of loading the login shell's environment.

Run `zed: install dev extension` and select the absolute directory printed by `setup-zed` (`.devenv/zed/blood`, not the `blood/` source directory). On macOS, press Cmd+Shift+G in the picker to enter the path. Zed fetches the pinned Tree-sitter grammar and, if needed, the WASI SDK. The extension stays registered until removed; rerun setup and rebuild the extension if you clear `.devenv/`.

Open the repository root in Zed (`zed .` after installation). Blood uses the editor's workspace root to find `workspace.blood` and `package.lock`. The existing extension handles highlighting; `.zed/settings.json` runs `blood-lsp`, which direnv or `devenv shell` puts in `.devenv/profile`. On Apple Silicon and x86-64 Linux it uses [Blood Analyzer 0.4.0](https://github.com/sharifhsn/blood-analyzer/releases/tag/v0.4.0) for references, completion and rename. Its bundled compiler stays private to the server. Builds and tests still use the official Blood compiler. ARM Linux falls back to `blood lsp`, which supports definitions but not references in 0.0.25.

If the extension is already installed, refresh the environment with `devenv shell -- true` and restart the language server in Zed. No extension rebuild is needed for a server-only change. To check Find All References, try `empty_session` in `blood/client/login.blood`: there are two calls and one definition.

### The new client

To use it in this checkout:

```sh
bun start --wasm
```

It starts with the committed modules if they are as new as `blood/`, and replaces the client when you save a change to `blood/`, `src/`, `tui/`, `dev/` or `scripts/`, usually within a few seconds. The next client opens the same session with the prompt you were typing. It waits for a run, a question, an open list, a held draft and a pause in typing. If a build fails, you see why and the running client stays. If a new build of `blood/` ends at once, the one before comes back. If TypeScript was the mistake there is none before, and the next save starts the client again. `/reload` builds and restarts by hand, and the model can ask for it with `pi-hand:reload`; a handoff after a reload is not supported yet. A change to `blood/` needs the Blood compiler, from the devenv shell, direnv or an installed `devenv`; one to TypeScript only restarts the client. On Windows there is no live reload yet.

To see how any terminal program looks, without a window, take a photo of it:

```sh
bun run photo top.png --size 90x20 --sleep 1500 -- top
bun run photo reply.png --wait "? keys" --keys 'explain\r' --wait "Worked for" --sleep 500 -- \
  bun dev/wasm-demo.ts wasm reply.md
```

[blootty](#the-new-client) runs the program, so this needs the devenv shell or an installed `devenv`. A browser based on Chromium then draws it without a window, with colours and fonts: the one in `CHROME_PATH`, or Helium, or `chromium`. It is not Ghostty’s own font renderer, so letters differ slightly from its window. Steps run in order: `--wait` waits up to 15 seconds for a text, `--keys` types, with escapes as in JSON, and `--sleep` waits. The program is stopped after the photo. It runs with your environment and permissions, so use synthetic data. `dev/wasm-demo.ts` runs the new client with an offline model that answers the text of a file, with its own empty settings.

To control a terminal program step by step, `devenv shell -- blootty` runs our own terminal without a window. It is written in Blood (`blood/blootty`), with a pty of its own and Ghostty’s library for the screen, from nixpkgs. It takes one JSON object per line and answers each with one line, either the result or `{"error":"…"}`:

| Request | What it does |
| --- | --- |
| `{"do":"start","command":["top"],"cols":90,"rows":20}` | Always the first. Also takes `cwd`, `env`, and `cell_width` and `cell_height` in pixels |
| `{"do":"type","text":"hello\n"}`, `{"do":"paste","text":"…"}`, `{"do":"raw","text":"…"}` | Types, pastes, or sends the very bytes |
| `{"do":"keys","keys":["ctrl+c","shift+Tab","F7","Enter"]}` | Presses keys. Ghostty’s encoder decides the bytes, by the modes that the program has set |
| `{"do":"mouse","col":4,"row":2}` | Clicks, from column and row 0. `action` is `press`, `release` or `move`; `button` is `left`, `right`, `middle`, or `up` and `down` for the wheel. A `move` with a button is a drag |
| `{"do":"resize","cols":60,"rows":20}` | Changes the size of the window |
| `{"do":"wait","text":"ready"}` | Until the screen shows it, or with `"absent":true` no longer does. `timeout` is 10,000 milliseconds if you do not say |
| `{"do":"rest","quiet":200}`, `{"do":"leave"}` | Until nothing has gone either way for so long, or until the program has ended |
| `{"do":"screen"}` | Lines, cursor, title, size and exit code. `wait`, `rest` and `leave` answer the same |
| `{"do":"cells"}`, `{"do":"pictures"}` | Text in runs of the same look, with colours; Kitty pictures and where Ghostty places them |
| `{"do":"frame"}` | All that is needed to draw the screen, of one moment: its size, that of a cell in pixels, runs with the text of each cell, pictures, and their files as PNG in Base64. `dev/frame.ts` draws it |
| `{"do":"copied"}` | What the program has copied with OSC 52 since the last time, and how often it rang. An empty text means that it emptied the clipboard. None of it reaches the clipboard of this computer |

When the input ends, blootty answers what it has been asked, then stops the program. It also stops it on SIGTERM, SIGINT and SIGHUP. After a SIGKILL, or for what a program leaves behind when it has already ended, processes that ignore a hangup go on, as in any terminal. A program that does not read its input for 10 seconds makes the request fail, and never blocks the others. It runs with your environment and permissions. `blood/blootty` is not a member of the workspace, because only the devenv shell has the library: run `blood check` and `blood test` in its folder, with `BLOOD_CC="$BLOOTTY_CC"`. `bun run blood:build` does both. On Windows `bun scripts/ghostty-windows.ts FOLDER` builds that library first; have the folder in `PATH`, and use the usual Blood compiler. The `Windows client` workflow does that and keeps the library for later runs.

To use it in another folder, or in Node, start it there with `bun --no-env-file --config=/dev/null /path/to/checkout/dev/wasm.ts wasm` or `wasm-node`. `wasm:FOLDER` takes other modules.

`dev/wasm.ts` settles what stays TypeScript, such as settings files and their trust, and then hands the terminal to the client. It takes the options of `pi-hand` except `--workspace`; `--version`, `--doctor`, `--demo` and `config show` still run the TypeScript code. Ctrl+C stops a run, then clears the draft, then quits. While editing, `blood test chat` runs only the tests a change can affect.

The new client opens, resumes, forks, clones and renames sessions, takes `--resume ID`, finds files with `@`, signs in with `/login`, and asks before it uses a project’s settings. On exit it prints the command that resumes the session. It shows Markdown, code in colour, tool calls that fold, and pictures: the file itself in terminals that take the Kitty graphics protocol (the same ones as today’s client), half blocks in others, also in iTerm2. Other formats than PNG are converted, and made smaller if a side is longer than 3,840 pixels. On Windows an old console drops pictures before the terminal gets them, so there the client starts with half blocks and formulas as text, asks, and shows pictures once an answer has come from the terminal itself; `PI_IMAGE_PROTOCOL=kitty` skips the question. Ctrl+Z undoes in the prompt and in the list of waiting prompts. With nothing left to undo it goes back to the shell, except on Windows, and `fg` returns, with the draft; Pi goes on meanwhile until its output is full. Pictures are sent again afterwards, but not if that takes less than 0.4 seconds. Ctrl+O folds or opens all details, `/theme` sets the colours and `/copy` or ⧉ copies. `/model` and `/effort` choose the model, which the next launch remembers like today’s client. Questions from the model appear above the status line, and `!` and `!!` run commands. `/image`, Ctrl+V or a pasted path attach pictures. In herdr, Ctrl+V brings a picture from the computer of whoever looks: herdr puts a file beside the terminal and pastes its path, and the client attaches that without a question. By default herdr keeps Ctrl+V for pictures; with `"ctrl-v": "terminal.paste"` in its `keys.json` it pastes text as well. In other terminals it looks itself, and takes the text or the picture. A paste is inserted once its end has arrived, however long that takes; after a second of silence the screen says so, and Ctrl+C takes what is there. Prompts sent during a run wait in Pi, and ↑ takes them back into a list, by the same rules as in today’s client (see [Waiting prompts](CLIENT.md#waiting-prompts)). Three things differ: a question from Pi leaves an open list and its edits as they are, a window too small for the list keeps the edits until you open it again, and `/quit discard` leaves although prompts wait. `/status` and `/usage` show the session overview, `/skills` lists skills, `/compact` has the conversation summarized, `/context`, F7 or a click on the `context` meter opens [Context Studio](CLIENT.md#review-working-context) with its hive, edits and history, and an amber notice says once when the context is at least 85% full. An edit of the context plays the same moving bar as in today’s client and leaves a line. The meter then follows at once, by Pi’s estimate, where today’s client waits for the next reply. If several programs show the same terminal, each may report its own window size, so the client asks the system for the real one. With `--workspace`, `/checkpoint`, `/diff`, `/undo` and `/discard` keep one file as in today’s client. `/update` asks npm through `tui/wasm-updates.ts`, since the client itself has no network access. Terminals disagree about the width of some characters, such as `ﾊﾞ`, `⚠️` and emoji with a skin tone. The layout goes by one rule, `width` in `blood/label`, and `blood/client/planned.blood` makes each character as wide as that on the terminal at hand, so frames stay straight. In tmux some rows with emoji stay crooked, because tmux redraws them so for any program. Links open with a click in terminals that support it (the same ones as today’s client), and are printed in others. LaTeX formulas in a line appear as text, as in Pi. Those that stand by themselves are drawn as pictures in terminals that take the Kitty graphics protocol, with a `copy ⧉` button that opens a small menu: LaTeX, SVG, or a PNG on a light or a dark background. The menu leaves the draft alone, and typing closes it. `/copy` offers the same. `PI_HAND_MATHS=text` keeps formulas as text, which is also what a terminal without pictures, a formula too wide for the window and one that the font cannot draw get. A picture has a button that copies it too. Copying a PNG needs a clipboard on the same computer, and does not work on Windows. Blood’s own packages lay formulas out and draw them; `blood/mathfont` holds the font, STIX Two Math, which `bun scripts/blood-mathfont.ts /System/Library/Fonts/Supplemental/STIXTwoMath.otf` writes. After an upgrade of Pi run `bun scripts/blood-latex.ts`, which takes over its symbols, and `tests/wasm-latex.ts`. `tests/wasm-formulas.ts` scrolls, resizes and folds a conversation with formulas on real Pi, and checks that no picture ever covers text. `tests/wasm-lists.ts` asks both clients the same 44,400 questions about paths, names, options, pasted pictures and saved sessions, so change `tui/at-files.ts`, `tui/wasm-scan.ts`, `tui/at-list.ts`, `tui/session-list.ts` and their Blood counterparts together. `tests/wasm-reading.ts` shows 12,500 replies, commands, overviews and whole conversations in both, so change `tui/status.ts`, `tui/view*.ts`, `tui/sections.ts` and `tui/intent.ts` together with `blood/reading`. `tests/wasm-edits.ts` compares 3,200 frames of that bar, text and colours, so change `tui/edit-stage.ts` together with `blood/stage`. `tests/wasm-queue.ts` plays 1,500 random conversations with a Pi that queues prompts and compacts, about 350,000 steps, and compares what waits where after each one, so change `tui/waiting.ts`, `tui/pi-queue.ts`, `tui/queue-handoff.ts` and `tui/queue-hold.ts` together with `blood/queue`. `tests/wasm-sessions.ts` plays forks, `/resume`, `/status` and `@` on real Pi. `tests/wasm-inputs.ts` plays models, questions, `!` commands, pictures and waiting prompts. `tests/wasm-studio.ts` opens Context Studio 800 times in both, presses the same random keys and compares each of 40,000 screens and every answer to Pi, so change `tui/inspector*.ts`, `tui/hive*.ts` and `tui/history*.ts` together with `blood/studio`; `bun scripts/blood-hive.ts` writes the colours of the hive. `tests/wasm-context.ts` plays it on real Pi. `tests/wasm-compact.ts` plays `/compact` and Pi’s own compactions. `tests/wasm-launch.ts` plays settings approval, sign-in, a second copy of pi-hand and, in both clients, the question whether to trust the folder (`src/config/trust.ts`). Where the TypeScript client turns out to be wrong, add it to `TYPESCRIPT_BUGS.md` and leave it as it is until the port is done. `blood/label/tables.blood` holds Unicode tables that Blood lacks; `bun scripts/blood-tables.ts` writes it.

### How it runs as WebAssembly

`pi-hand --wasm` and `bun start --wasm` run it inside the Bun or Node that Pi needs anyway, so that npm needs no package for each platform. This branch, `feat/rewrite-blood`, also has the same client as [a program of its own](#the-same-client-as-a-program). The built modules are committed in `wasm/`: with the clang of `devenv shell` they are the same to the byte on macOS and Linux. Another version of clang makes other bytes. The note about color in formulas was chosen by measuring: `bun dev/color-note.ts PROVIDER MODEL` counts how reliably a real model follows it, and takes other wordings as files. `tui/wasm-launch.ts` starts it in a process of its own, which leaves behind what the launcher has loaded. In the npm package the client, its two threads and its two helpers are bundles of their own; `tests/packaged-wasm.ts` runs them there. `tui/wasm-client.ts` has the terminal, Pi, the files and the clock, and starts a new client after Pi has signed in; three modules without any import decide and draw.

| Module | Source | Runs |
| --- | --- | --- |
| `client.wasm` | `blood/wasm/client`: the state, the layout and every frame | On the main thread |
| `pictures.wasm` | `blood/wasm/pictures`: decodes pictures, draws formulas, makes the files to copy | On a thread of its own, from the first picture on |
| `sessions.wasm` | `blood/wasm/sessions`: what a saved session holds, and which one `--resume ID` means | On a thread that ends with its answer, and once before the client starts |

Only what works without detours goes into a module. Anything that needs the system is a request, which `tui/wasm-asks.ts` answers in TypeScript, where today’s or Pi’s own code can often do it: `tui/at-files.ts` lists the files for `@`. `tui/wasm-scan.ts` reads the sessions for `/resume`, and `tui/wasm-picture.ts` the pictures for `/image` and the clipboard. A module takes itself to be on a POSIX system, also on Windows, so its code gets the kind of path as an argument. `blood/client/seam.blood` lists the requests and their answers. `blood/client/gate.blood` decides when a key can answer something new, such as the question about trust or the list of computers: behind the frame that shows it, the client asks the terminal for a mode that none has. What arrives before the answer was typed for something else, however late it is. A short pause for reading follows, and with a terminal that never answers a time limit takes over. Use it for whatever else a stray Enter must not confirm. `blood/client` is the client itself, and its only capability is `.Env`: what the launcher tells it. `blood/wasm` has the exports of each module. One more, `blood/wasm/check`, is only for tests: it answers what the client decides and draws, and `tests/wasm-check.ts` asks it.

`bun run blood:build` builds the modules and plays `tests/wasm-client.ts`, `tests/wasm-compact.ts`, `tests/wasm-failures.ts`, `tests/wasm-sessions.ts`, `tests/wasm-launch.ts`, `tests/wasm-inputs.ts`, `tests/wasm-formulas.ts`, `tests/wasm-blootty.ts`, `tests/wasm-stop.ts`, `tests/wasm-copying.ts`, `tests/wasm-context.ts` and `tests/wasm-links.ts` with them in Bun and Node. Each takes `wasm`, `wasm-node` or `wasm:FOLDER`. The tests that compare both clients take `CHECK_WASM` instead, and need no terminal: `tests/pi-frames.ts`, `tests/wasm-lists.ts`, `tests/wasm-queue.ts`, `tests/wasm-studio.ts`, `tests/wasm-reading.ts`, `tests/wasm-edits.ts` and `tests/wasm-latex.ts`. To run one by itself, build what it asks in the devenv shell: `BLOOD_CC=$BLOOD_WASM_CC blood build wasm_check.check_lists --release --target wasm32-unknown-unknown --emit cdylib -o /tmp/check.wasm`. In the same way, `screen.screen_text` makes the file for `SCREEN_WASM`, which reads the screen for tests with pictures, and on Windows for all. `tests/wasm-reload.ts` tests live reload. `/checkpoint` and its companions run `tui/checkpoint.ts`, as in today’s client. In a Wayland session a picture is only ever copied to its clipboard, on any system, which is also how `tests/wasm-copying.ts` keeps off the real one.

We test Windows on a computer of our own before a push, not on GitHub, whose runners take many times as long. `bun scripts/windows-check.ts BLOOTTY.exe SCREEN.wasm CHECK.wasm` plays all terminal tests there, several at once, in Bun and in Node, and compares both clients: a minute or two with 16 processors. It needs Bun, Node, Git Bash and `bun install`, but no compiler: the three files can be built on another computer. A word at the end picks tests by name, such as `launch` or `wasm-node`. Only checks and tests of the Blood compiler itself need one there; the `Windows client` workflow runs those too, and somebody has to start it by hand. It is not part of release qualification.

Commit `tui/hand.wasm`, `wasm/`, `blood/hand.sha256` and `blood/wasm.sha256` with the source change. If a merge conflicts in them, build again. The unit tests compare those fingerprints, so they catch a forgotten rebuild without Blood. They cannot tell whether a module really came from those sources. `bun run blood:check` can: it builds them again and compares every byte. The commit hook does the same with the staged files, without the tests, when a commit touches `blood/` or a module: a few seconds inside `devenv shell`. Without the compiler it only compares the fingerprints, and says so. GitHub does not build them, to save its time. Never take a module from somebody else’s pull request: build it yourself. `devenv test` checks the toolchain and those files. After `blood update`, enter the shell again, follow `blood guide upgrading`, run `blood pkg update` at the repository root, move the analyzer version and hashes in `devenv.nix` to a release for the same Blood version, rebuild and review Blood’s notices in `THIRD_PARTY_NOTICES.md`. The version and hashes are in `blood-toolchain.json`. The compiler’s own guide for agents is `$BLOOD_SKILL/SKILL.md`.

### The same client as a program

Only the branch `feat/rewrite-blood` has it, and no release does. It shares everything in `blood/client` with the modules, and answers the client’s requests in Blood, where the modules leave them to `tui/wasm-asks.ts`. It still needs Bun or Node, for Pi.

```sh
bun start --native
```

This reloads live, like `--wasm`. If a new build ends at once, the one before comes back. To use it in another folder, build it and start it there:

```sh
devenv shell -- blood build native.main --release -o /tmp/pi-hand-native
bun --no-env-file --config=/dev/null /path/to/checkout/dev/wasm.ts /tmp/pi-hand-native
```

To make it easy to bring up to date, it is a layer on `main`: merge `main` into it, and never the other way. What belongs to it alone is in files of its own:

- `blood/native`: the program’s `main`, which alone may take hold of the system.
- `blood/client/main.blood`: the loop, one run of the client with one Pi, and the command line.
- `blood/client/host.blood`, `native_link.blood`, `native_copy.blood`, `native_paste.blood`, `image_file.blood`, `native_file.blood` and `native_dev.blood`: files and sessions, Pi, the clipboard, pictures, checkpoints and live reload.
- `blood/checkpoint` and `blood/files/git.blood`: what the modules have in TypeScript.

If `main` gets a new request in `seam.blood`, `work` or `settle` in `host.blood` must answer it too. `bun run blood:build` plays the terminal tests of the modules with the program as well, and `tests/native-host.ts`, `tests/native-checkpoint.ts` and `tests/wasm-reload.ts` for what only it does.

Blood’s own host runs it, which cannot do all that `tui/wasm-terminal.ts` can. Mouse reports that arrive after Ctrl+Z, or after the client has quit, reach the shell. `kill %1` does not end a stopped client. If another program stops and continues it, the terminal’s keyboard mode stays off. If the client is ended from outside, or its terminal closes, Pi only learns it from its closed input: one that hangs goes on.

## Checks and evaluations

Bun provides the checker, linter and formatter. `@types/bun` supplies declarations for the `Bun` global and `bun:test`. Use `bun check --no-script` to run just the checker: bare `bun check` runs the repository’s full `check` script.

Bun lint runs the pinned Cloudflare Oxlint preset with type-aware rules. Bun 1.5 does not support `allowMixedPromiseArrays`, so `await-thenable` runs without that option. Terminal entry points and test programs may use `console.log` and `console.error`. Keep files within **500 lines**, functions within **60 lines** (excluding comments and blanks), complexity at most **12**, and nesting at most **3**. Prefer code with a clear responsibility over extracting one-line wrappers.

`bun run lint:strict` must pass with zero findings. `bun run lint` runs in `check`; its migration baseline is now empty and must stay empty. Run `bash tests/lint.sh` to exercise the gate in a temporary project.

Run `bun run hooks` once per clone. Each commit then checks format, lint and types of the staged files, and that the committed modules still come from `blood/`, with the staged text and the project’s settings. It changes no file and leaves unstaged work alone. If you already have Git hooks, or this is an unpacked source archive, it changes nothing and tells you so. It does not see that a change breaks another file: `bun run ci` checks the whole project. GitHub runs none of the three.

`devenv shell` sets a guard for the worktree it is entered in. Both the Git that enters the shell and the Git that commits must be 2.54 or later: an older one does not run the guard. From then on `git commit` there runs the same check inside that shell and is refused outside it, also in the shell of another worktree. For one commit, use `devenv shell -- git commit`. Other worktrees and your own hooks stay as they are, and `bun run hooks` is not needed.

- A fresh clone or worktree has **no guard until its shell was entered once**. A branch without `scripts/devenv-guard.sh` has none either.
- `git commit --no-verify` skips it. Commits that Git makes itself during a merge or rebase are neither checked nor refused.
- To turn it off for the clone: `git config hook.pi-hand-devenv.enabled false`. To turn it on again: `git config --unset hook.pi-hand-devenv.enabled`.

Use the same typing standard in fixtures and production. TypeScript strict mode is supplemented by checked indexed access, explicit returns and overrides, switch fallthrough checks, and errors for unreachable code and unused declarations. Prefer a discriminated union for mutually exclusive states and a narrow interface for a dependency. Treat external data as `unknown` until checked. Validate every field the declared type promises, not just a tag. Do not use `any`, chained casts, non-null assertions or suppressions to satisfy the checker. Construct complete test values or use real in-memory Pi services.

Run these from the repository root with Bun 1.5.0 and Pi 1.12.0. Compiled executables are built and tested only on `native-bun`.

```sh
bun install --frozen-lockfile --ignore-scripts
bun run typecheck                # Bun built-in checker; no standalone TypeScript compiler
bun run lint                     # required: no new lint diagnostics or stale entries
bun run lint:strict              # full audit; zero findings required
bun fmt --check path/to/file.ts  # check formatting without rewriting files
bun run check                    # types, lint, unit tests and loopback suites including M3e
bun tests/dev-windows.ts         # Windows 11: ConPTY reload with a disposable checkout and local model fixture
bun tests/dev-reload.ts          # source reload and session restoration (Ghostty VT)
bun start --self-test
bun run context                  # loopback branch, checkpoint and recovery checks
bun run eval:m3e                 # local search, feedback and context-edit comparisons
bun run eval:efficiency          # measure discovery paths and confirmed grouped proposals
bun run eval:recall              # compare one-helper evidence retrieval with full restoration
bun run pictx                    # discovery, proposals, delegation and provider rejection
bun run tui                      # interactive extension tests (Ghostty VT)
bun run client                   # standalone RPC terminal tests (Ghostty VT)
bun run product                  # project session switch and reviewed checkpoint restore
bun run eval:maintenance         # six-stage synthetic invoice exercise
bun run eval:compare             # two scripted rounds of ten profiles
bun run preview                  # one-turn local RPC rendering experiment
PI_HAND_TEST_BIN="$PWD/node_modules/.bin/pi" bun run smoke  # pinned npm CLI, optional
bun run ci:pr                    # the smoke test that a pull request gets (requires jq)
bun run ci                       # every suite; run it before a merge and before a release
```

### Terminal integration

`bun run ci:terminal` uses Bun PTYs and the pinned, unofficial [`libghostty-vt`](https://www.npmjs.com/package/libghostty-vt) binding. The TypeScript terminal suites require Bash and a binding prebuild (Linux x64/arm64 or Apple Silicon macOS). No Ghostty desktop installation, Zig build or install hook is required. Only tests load the native library. The source installer fetches checkout development dependencies, including the binding; npm and Windows distributions do not ship its native files. Keep the separate native Windows ConPTY tests and the tmux checks for installed distributions.

`tests/terminal-driver.ts` sends input through a real PTY. Screen assertions inspect the active Ghostty grid on output or fail with the last screen at the deadline. The standalone suite runs three processes with independent profiles and loopback fixtures. Run one with `bun tests/client-history.ts`, `bun tests/client-presentation.ts` or `bun tests/client-demo.ts`. The demo test sets `PI_HAND_FAST_DEMO=1` to run scripted streaming and edit animation at four times normal speed. This does not accelerate real sessions or change the default demo. Use `bun run client` to include shell privacy and replay.

`tests/smoke.ts` uses a temporary home and project, an isolated Pi config, synthetic instructions, and a loopback streaming fixture. It checks the provider request, not just the TUI. It needs permission to bind localhost, not a real model account. `bun test` alone is the fast unit suite. The SDK's CLI shadows the system Pi in Bun scripts; the smoke test prefers host Pi, falls back to the pinned Bun CLI on Unix, and prints its path. Node-specific signal tests run only when Node is installed.

- [Specification](SPEC.md) — design, invariants and proposed features.
- [Implementation and comparison plan](PLAN.md) — milestones and acceptance criteria.
- [M3e local evaluations](M3e.md) — measurements, controls and limitations.
- [Release checks and publication](PUBLISHING.md) — stock Pi baseline, npm artifacts and release gates.

### Waiting prompts

Prompts go straight to Pi's queue, unless earlier ones are held here. Only when the user asks does the client send `clear_queue`, keep the rows and return what is left, one `prompt` at a time, each after the reply to the one before. `tui/pi-queue.ts` follows Pi's queue, `tui/queue-handoff.ts` moves prompts in and out, `tui/waiting.ts` holds them and `tui/queue-controls.ts` owns the keys and the list.

**The unknown stretch.** Pi takes prompts out of its queue right after `turn_end`, after `agent_end` and as a run starts, but announces each only later, with its `message_start`. In between, `clear_queue` can return a prompt that the model gets anyway. So the client asks only when nothing is in that state, and removes from the reply whatever Pi announces after its queue was emptied. The stretch ends with an assistant `message_start`, `agent_settled` or the status `pi-hand:announced`. The bundled extension publishes that status from its context hook, which Pi runs after all announcements of a turn and before the request. Without it, the user would wait for the provider's first response. `agent_end` does not end it: if prompts wait, Pi's `continue()` takes one before `agent_start`, and an extension with a slow `agent_start` handler delays that event. A compaction between `agent_end` and `agent_start` is safe from its start to its end, because Pi goes on only afterwards. A compaction in mid-run is not, because Pi may have a prompt in hand. Nor is the wait before an automatic retry, because no event marks its end.

**Pi's list is not its queue.** `queue_update` and the reply to `clear_queue` carry a list for display. The loop drains other queues, in `agent.js`. For every user `message_start`, `agent-session.js` removes the first equal text from the list, also when that message opened a run and was never queued. An equal prompt then waits in the queue, unseen, and `clear_queue` removes it without returning it. So `PiQueue` keeps a row that leaves the list, counts it and brings it back with the next clear. Only the row's own announcement removes it. If a steered prompt and a follow-up have the same text, the row that left the list may not be the one announced. Their pictures tell. If Pi resized them, nothing does. The first user message of a run that starts from idle announces no row.

**Two prompts can be on their way to Pi at once,** because an extension command does not wait behind a returned prompt. `PiQueue` remembers each until its own reply, by ID, and only then decides which new row is its own. A row without an owner counts as an extension's and has no pictures.

**In doubt, leave Pi's queue alone.** Pi sends what stays there once, with its own pictures. So `PiQueue.doubt` gives a reason, and the client sends no `clear_queue`, while a row is left of which nobody can tell whose pictures it has. That happens if a prompt with pictures got one of several new rows, because an input hook can change its text and queue an equal one, if one of several equal prompts with different pictures was announced after Pi had resized them, and if the picture of the announced one waits in both lanes beside a different one. Prompts without pictures need no such rule. If the doubt arises after `clear_queue`, every candidate becomes an uncertain draft.

**One question keeps the context rules strict.** While prompts wait, the model may not change its own context, and Pi's `hasPendingMessages` cannot see the ones held by the client. So the bundled extension (`src/hold.ts`) keeps one question open over RPC, `ctx.ui.input` with the title `pi-hand:waiting` and a placeholder of that mark again, the state and the session ID. Any other question goes to the user. `tui/queue-hold.ts` answers `waiting` or `clear` when that changes, before the dialog code sees the question. The next question confirms the answer, and only then does the client send `clear_queue`. A command would not do: anyone can type one, and Pi sends an unknown one to the model. Pi drops an answer whose question is gone. `promptsWait` is the one answer for every rule: ask it, never `hasPendingMessages`. It can only add to what Pi says.

The question belongs to one instance of the extension and names its session. At `session_shutdown` it ends, and the status `pi-hand:over` tells the client, which then moves no prompt until the next instance asks. An instance that replaces another counts as `waiting` until it has an answer. If it names another session, which an extension can open at any time, the client first refreshes its session and parks what waited as drafts of the old one. Until that refresh, `QueueHandoff` keeps the new session's queue events in a buffer, because the old session's rows must not change; replies to `prompt` and `clear_queue` keep their place among them, since only the update right before a reply shows which row it means. Pi replies right after it lists a prompt, so a prompt whose reply comes after the next session's question went to that session, also if the old one had listed the same text. The scripted demo has no list and always answers `clear`.

**After a Stop** Pi keeps its queue and sends it along with the next prompt. Prompts held by the client do the same: `QueueHandoff` releases them only when a prompt of the user's own has started or joined a run. A prompt without a reply when the session changes becomes an uncertain draft, which pi-hand never sends again by itself.

**The list** (`tui/queue-panel.ts`, `tui/queue-layout.ts`). [CLIENT.md](CLIENT.md#waiting-prompts) has the keys. The rules behind them:

- **Place.** The list sits directly above the prompt and takes only the rows it needs, up to about half the screen. A read-only copy replaces the prompt, so clicks cannot reach the draft. A tall draft is summarized if the list needs its rows. Transcript search is off while the list is open.
- **Too little room.** Below 32 columns or 10 rows, or when other content leaves too little, one line remains and only Escape works. With an open edit, changes, or an Escape just used to cancel, it closes the list and keeps everything as it was. The same applies if the line cannot show what Escape would do. The count reopens it. Scrolling the conversation up during a run can cause this too, because the busy line then moves next to the prompt.
- **Clicks.** Buttons keep their columns, Stop at the right edge. Save and Cancel sit above the text, away from Done. Repeating the click that opened the list, or that pressed Save, presses nothing else. If the rows move during a drag, the drag is cancelled.
- **Keys.** Plain K/J also selects and Alt+K/J reorders, but letters stay literal in an edit. In an edit, Ctrl+Z on native Windows undoes typing, not list changes.
- **Nothing unseen goes out.** Prompts sent while a list with kept edits is closed are not in it when it reopens. A hint counts them and says whether Done sends them. If one arrives after the last frame, Done asks the user to look first.
- **Escape acts on one surface per press.** Terminals may not mark repeats, so after Escape closes the list, a question ignores it until its release or another key.
- **Loss of the keyboard,** for example to a question, drops list changes and keeps the prompts held. Until F6, keys reach nothing else, so none can answer the question by accident. The count then brings back an unfinished edit.
- **Quitting** is refused while prompts are held. If the list cannot be opened, for example while the session is not ready, `/quit` asks the user to type `discard`. SIGTERM, and SIGINT outside Windows, quit at once.

`tests/queue-fixture.ts` shows the list alone with a synthetic terminal. `tests/queue-pi.ts` adds a stand-in for Pi's queue.

`bun run pack:npm && bun tests/packaged-queue.ts` plays every scene on Node and Bun, with the npm package in a terminal, real Pi and captured request bodies. Add `node` or `bun` and a scene name to run one. `bun run release:windows && bun tests/packaged-queue.ts zip` starts the installed Windows ZIP with Node on this system.

**When Pi is upgraded,** run those two commands. Also read Pi's `agent-loop.js` for each `getSteeringMessages` and `getFollowUpMessages` call: every one must come after `turn_end` or `agent_start`, with every taken message announced before `transformContext`. Look for every other `drain()` in `agent.js`: only `continue()` may take a prompt before the client sees an event, and only after `agent_end`. In `_handlePostAgentRun`, compaction must still finish before `continue()`. In `agent-session.js`, check that `clearQueue` still empties both of Pi's queues and emits an empty `queue_update` before its reply, that `_queuePrompt` still emits its `queue_update` right before the `queued` reply, that a replaced session emits nothing after the next one's `session_start`, and that `_handleAgentEvent` still removes the first equal text, steering first, for every user message. If Pi stops doing that for a message that was not queued, hidden rows are no longer needed. In `prompt()`, an extension command must still run at once, before input hooks and during a compaction, and without a session entry.

The root package is private to prevent accidental publication. `bun run pack:npm` prepares the isolated distribution.

## Standalone stream experiment

`bun run preview` renders one scripted loopback turn from a Pi RPC subprocess. It owns the full transcript area, including the prompt background and every connecting line. It clears the current terminal display when run interactively. This is a visual test, **not** a live interactive client or a change to `pi --hand`. See [RPC preview](RPC-PREVIEW.md).

## Credits and license

[Microsoft FreeHand](https://github.com/microsoft/FreeHand) (MIT) inspired pi-hand. Its interaction design, visual language, Bash-first workflow and approach to context management shaped pi-hand. [Pi](https://github.com/earendil-works/pi) provides the underlying agent runtime, RPC interface and terminal components. This is an independent project, not affiliated with or endorsed by Microsoft, Earendil or either upstream project.

Copyright © 2026 Kris Williams. pi-hand is distributed under the [MIT license](../LICENSE.md). Preserve the copyright and license text with copies or substantial portions of the software. See [third-party notices](../THIRD_PARTY_NOTICES.md) for attribution and upstream license texts.

This project was developed with substantial AI assistance. Coding agents wrote and revised code, tests and documentation, ran experiments, and reviewed each other's changes under human direction. Agent review is not an independent human audit. Review the code and permissions before using it with private projects.

## Rolling Pi compatibility

`bash scripts/check-upstream.sh latest` packs the current extension, installs the npm stable Pi CLI in a temporary directory and tests actual loopback requests against that host. This checks extension loading, off/on behavior, prompts, tool restrictions and Bash output, not standalone UI or full upstream compatibility. `bash scripts/check-upstream.sh next` tests a published preview if available, otherwise prints a skip notice.

The separate **Pi extension compatibility** workflow runs weekly and on manual dispatch. Investigate stable failures; the preview job is advisory. Neither changes dependency pins, publishes a package or gates the release. `bun run ci` still qualifies the packaged standalone runtime against pinned Pi 1.12.0.

### Pi 1.12.0 upgrade

Pi 1.10.0 and 1.12.0 ship the same RPC server implementation, RPC declarations and RPC documentation. There is no command, reply or event migration for the standalone terminal. Pi still owns queue delivery, session changes and settlement; the frontend still waits for `agent_settled`. The extension hooks pi-hand uses are unchanged, so `pi --hand` and its flags work as before.

Pi now supports image and decision models in `models.json`, separate from chat models. Pi also chooses Radius's recommended model when no explicit, resumed or saved selection takes precedence, and handles credential refreshes across session replacement. The Radius billing badge and the `@` file completion change are native Pi UI features; pi-hand does not add the badge or change its input handling in this upgrade. Pi 1.12.0 also carries a semver parsing fix and corrects timing in a Bash timeout message. TypeBox stays at 1.3.27 to match Pi.

On macOS, the Pi 1.12.0 qualification passed all 51 packaged queue scenes on each of Node and Bun. The installed Windows ZIP passed follow-up cancellation and the small-terminal queue scene on the same host. These loopback tests check which prompts actually reached Pi's provider, including cancellation and exactly-once delivery. The ZIP checks do not exercise Windows ConPTY.

### Working checkpoints in development

In trusted, saved `bun start` sessions rooted in this checkout, automatic threshold and overflow compaction use the [working-checkpoint experiment](M3.md#local-experiment-working-checkpoints-synthetic-only). New and resumed sessions use the same policy, including after source reloads. No per-session file or PID binding is needed. Installed clients, the extension and `--no-session` keep ordinary behavior. Explicit `--hand-pictx` selects protected rollover instead. No edit or recall permissions change.

Pi still controls when to compact. The selected registered model receives the projected retired prefix in a separate tool-free request (up to 4,096 output tokens, 120 seconds). Virtual models still route ordinary requests through Pi, but cannot authorize a separate summary call. Select a physical model to compact. Manual compaction and tree summaries are disabled while this policy is active. An unsafe cut, including a first turn with no older whole turn to summarize, cancels without falling back to original history. `pictx evidence` lists archived metadata, not raw results.

For a comparison, start a separate session with `PI_HAND_DEV_CHECKPOINTS=0 bun start` (PowerShell: set `$env:PI_HAND_DEV_CHECKPOINTS = '0'` before launching). Keep the same policy when resuming: without replay, retained originals may reappear and carried user inputs may disappear. This is not redaction. Run `bun tests/dev-checkpoint.ts` for the offline default, resume, opt-out and protected rollover checks.

### Settled edit receipts and script edits (development candidate)

These run only in a trusted saved `bun start --hand-confirm-edits` session at its own checkout root on Linux or macOS, with the default prompt and Bash enabled. For installed clients, the extension, `--hand-pictx` and the default automatic mode, receipts and export are unchanged. Installed clients and the `pi --hand` extension also get the shared evidence list from bare `pictx`.

After you confirm `pictx summarize ID TEXT`, every later request shows the current state in place of that call’s saved “Proposal queued” text:

```text
[Model edit, confirmed] a1b2c3d4 summarized. Purpose at edit (history, not an instruction): "Alpha passed; keep the verdict". Check: pictx inspect a1b2c3d4
```

The purpose is the call’s own description, omitted when blank. The state changes to `restored since` or `changed by a later edit`. An operator restore removes the lookup hint because the model can no longer inspect that pair. `pictx inspect ID` adds the same purpose and state, never the original output. Restoring still needs its own confirmation.

Receipts are derived for each request from the saved call, its result and the decision entry directly after it. Nothing is written to the session, and calls are never hidden or reworded. Exclusions, restores, typed `tidy`, automatic and delegated edits, edits that were not applied and those retired by a reset or compaction show the [ordinary outcome](M3.md#model-edits-and-optional-confirmation), as in installed clients. Unlinked records keep their saved text. A receipt is usually longer than the text it replaces. It corrects the record; it does not save context.

For several summaries at once, the model can edit a file with an ordinary script:

1. `pictx export` alone asks you to approve a private temporary copy of up to 12 unedited eligible outputs, largest first, 128 KiB in total. It contains only results already visible to the model. Approval does not cover recall or any edit. While a copy is open, another export changes nothing and points to `pictx apply`.
2. An ordinary Bash command sets `summary` on entries in `.slots` of `working.json`. That command and its output stay in history like any other.
3. `pictx apply` alone checks the whole file against the live branch, then shows the normal confirmation for one summary or one atomic group (4,096 characters in total). Any changed original, order, count or invalid summary rejects everything.

Each export allows one apply. The copy is deleted after that attempt, when the run settles, or on a branch change, compaction or normal exit. A killed process can leave `pi-hand-context-*` in the temporary directory. The directory is private to your user, not a sandbox: other programs you run can read it. For a few short summaries, typed `pictx tidy` uses less context.

In these sessions, an empty `pictx` also lists export and apply. Run `bun tests/dev-receipts.ts` for the loopback wire checks.

### Context reference and settings

`bun start` reads the same [settings files](CLIENT.md#settings) as an installed client, with the same code in `src/config/`. Only these points differ:

- **The project is the checkout.** Its `.pi-hand/config.toml` is the project file. On Linux and macOS, start new sessions and `bun start config show` from the checkout’s root. pi-hand refuses other starting directories: Bun can load code and environment files from the directory it starts in before pi-hand runs. `--help`, `--version` and a live reload are exempt. On Windows, a start from elsewhere runs with settings off instead, and says so. **Never run Bun from a directory you do not trust.**
- **Isolation.** The checkout’s own `bunfig.toml` turns automatic `.env` loading off for `bun start`. `./pi-hand` works in any project, so it passes `--no-env-file --config=/dev/null` to Bun, like the npm launcher. `./pi-hand` starts the `pi` on your PATH: if that is itself a Bun program without those flags, Bun reads the project’s files for it. Approvals and saved trust stay out of the project’s reach, but [other effects do not](CLIENT.md#launchers-and-the-project-folder).
- **Live reloads** keep the session’s chosen files. A project version you declined may be offered again after one.
- **Export and settled receipts** stay in `bun start --hand-confirm-edits` sessions.

The `pi --hand` extension reads no settings files. Every client replaces superseded pi-hand preambles when a session is resumed under another profile.

`Bun.TOML.parse` reads the file where it exists. Node loads [`smol-toml`](https://github.com/squirrelchat/smol-toml) when it first has a file to parse, and never otherwise. An error from either is final. pi-hand checks the parsed values itself, so both give the same settings and identifier.

**Keep the cached prefix.** The system prompt and tools must stay byte-identical during a session. Momentary state (a waiting message, a declined edit, an open export, counters) must not change them. Neither must another branch. Earlier messages must not change either, except through `pictx` edits and recall, the [outcome that `--hand-pictx` shows for one request](M3.md#model-edits-and-optional-confirmation), older images, compaction and the opt-in `--hand-telemetry` and `--hand-feedback` notes. A manual rename removes the title field from the Bash tool. Describe what the session offers, check permission when a command is used, show live numbers in the terminal. Guards: `stablePrompt` in `tests/config-stable.ts`; `unchangedHistory`, `switched` and `toggled` in `tests/compaction-guidance.ts`; `settledOutcomes` in `tests/declined-wire.ts`, which `tests/dev-receipts.ts` runs.

Run `bun tests/inline-guide.ts`, `bun tests/inline-lifecycle.ts`, `bun tests/config-wire.ts` and `bun tests/config-terminal.ts` for the loopback checks. The responder scripts every call and reports synthetic usage, so these checks show delivery, not model behavior or cache use.
