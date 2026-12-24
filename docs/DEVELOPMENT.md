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

A message shown as queued (Enter for steering, Alt+Enter for follow-up) is already with Pi. The client waits for that queue to drain. A terminal paste alone is not an acknowledgment. If text arrives while Pi shuts down, the client reconnects to the session, keeps the text in memory as an **unsent draft**, and defers frontend replacement until you send or clear it. During that reconnect the current frontend talks to a fresh Pi process running the edited extension. A failed build leaves the old frontend running until a successful reload. If their protocols changed, clear the draft and let the full restart finish before continuing. Text received while the restarted client is synchronizing also becomes a draft. While collecting input, the client shows a holding notice and accepts Tab, Shift+Enter, Backspace and Ctrl+U, not full editor controls. Outside Windows, Ctrl+C clears held text. On Windows, use Backspace or Ctrl+U instead. Ctrl+D does not quit while text is held. If reconnection fails, the client warns that the unsent text must be re-entered. Whitespace alone does not delay the restart. A recovered draft cancels any automatic continuation with a visible notice. Review the draft and press Enter to submit, or edit it before sending. No commands or submit keys are replayed. Separate submissions during this interval are joined with newlines.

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

### One-shot dev handoff

Reload normally stops at the restored prompt. In a trusted saved dev session with pi-hand Bash, the assistant can explicitly request one more turn when a source or model reload is pending. Its final reply must start with `Handoff after reload:` followed by the objective, completed work, constraints and outstanding tasks with observable acceptance criteria. Separate prior verification from checks needed after restart. The continuation asks the assistant to verify the restart first, address each task and report direct observations, verification gaps and blockers. Only the marker and nonempty note are checked by the client; a restart does not prove task completion. The note stays an assistant message. On successful restore the client submits a **new, visible, fixed continuation prompt** to the same model. The terminal shows this prompt in cyan with a `↻ [Self-prompt]` label, which also works without color. This uses provider tokens and can run tools under the session’s existing permissions. It never resends the original task, attachments or tool calls.

Every nonempty submission clears the previous handoff, even a local command such as `/status` or a rejected input. A plain message sent before a reload is pending can arm a new handoff, including when steering a run. Manual `/reload`, other slash commands, interrupted or truncated replies and automatic continuations cannot arm it. A failed reload check, session change or five-minute delay after settlement also cancels it. The client passes only a fingerprint across the restart and checks the restored session, message count, final response, model and project trust. If the checks fail, continue manually. No handoff is queued on disk or recovered on ordinary resume.

## Checks and evaluations

Bun provides the checker, linter and formatter. `@types/bun` supplies declarations for the `Bun` global and `bun:test`. Use `bun check --no-script` to run just the checker: bare `bun check` runs the repository’s full `check` script.

Bun lint runs the pinned Cloudflare Oxlint preset with type-aware rules. Bun 1.5 does not support `allowMixedPromiseArrays`, so `await-thenable` runs without that option. Terminal entry points and test programs may use `console.log` and `console.error`. Keep files within **500 lines**, functions within **60 lines** (excluding comments and blanks), complexity at most **12**, and nesting at most **3**. Prefer code with a clear responsibility over extracting one-line wrappers.

`bun run lint:strict` must pass with zero findings. `bun run lint` runs in `check` and CI; its migration baseline is now empty and must stay empty. PR CI also compares against the target branch. Run `bash tests/lint.sh` to exercise the gate in a temporary project.

Use the same typing standard in fixtures and production. TypeScript strict mode is supplemented by checked indexed access, explicit returns and overrides, switch fallthrough checks, and errors for unreachable code and unused declarations. Prefer a discriminated union for mutually exclusive states and a narrow interface for a dependency. Treat external data as `unknown` until checked. Validate every field the declared type promises, not just a tag. Do not use `any`, chained casts, non-null assertions or suppressions to satisfy the checker. Construct complete test values or use real in-memory Pi services.

Run these from the repository root with Bun 1.5.0 and Pi 1.10.0. Compiled executables are built and tested only on `native-bun`.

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
bun run ci:pr                    # Linux PR checks and basic npm install (requires jq)
bun run ci                       # main qualification only; excludes PR checks
```

### Terminal integration

`bun run ci:terminal` uses Bun PTYs and the pinned, unofficial [`libghostty-vt`](https://www.npmjs.com/package/libghostty-vt) binding. The TypeScript terminal suites require Bash and a binding prebuild (Linux x64/arm64 or Apple Silicon macOS). No Ghostty desktop installation, Zig build or install hook is required. Only tests load the native library. The source installer fetches checkout development dependencies, including the binding; npm and Windows distributions do not ship its native files. Keep the separate native Windows ConPTY tests and the tmux checks for installed distributions.

`tests/terminal-driver.ts` sends input through a real PTY. Screen assertions inspect the active Ghostty grid on output or fail with the last screen at the deadline. The standalone suite runs three processes with independent profiles and loopback fixtures. Run one with `bun tests/client-history.ts`, `bun tests/client-presentation.ts` or `bun tests/client-demo.ts`. The demo test sets `PI_HAND_FAST_DEMO=1` to run scripted streaming and edit animation at four times normal speed. This does not accelerate real sessions or change the default demo. Use `bun run client` to include shell privacy and replay.

`tests/smoke.ts` uses a temporary home and project, an isolated Pi config, synthetic instructions, and a loopback streaming fixture. It checks the provider request, not just the TUI. It needs permission to bind localhost, not a real model account. `bun test` alone is the fast unit suite. The SDK's CLI shadows the system Pi in Bun scripts; the smoke test prefers host Pi, falls back to the pinned Bun CLI on Unix, and prints its path. Node-specific signal tests run only when Node is installed.

- [Specification](SPEC.md) — design, invariants and proposed features.
- [Implementation and comparison plan](PLAN.md) — milestones and acceptance criteria.
- [M3e local evaluations](M3e.md) — measurements, controls and limitations.
- [Release checks and publication](PUBLISHING.md) — stock Pi baseline, npm artifacts and release gates.

The root package is private to prevent accidental publication. `bun run pack:npm` prepares the isolated distribution.

## Standalone stream experiment

`bun run preview` renders one scripted loopback turn from a Pi RPC subprocess. It owns the full transcript area, including the prompt background and every connecting line. It clears the current terminal display when run interactively. This is a visual test, **not** a live interactive client or a change to `pi --hand`. See [RPC preview](RPC-PREVIEW.md).

## Credits and license

[Microsoft FreeHand](https://github.com/microsoft/FreeHand) (MIT) inspired pi-hand. Its interaction design, visual language, Bash-first workflow and approach to context management shaped pi-hand. [Pi](https://github.com/earendil-works/pi) provides the underlying agent runtime, RPC interface and terminal components. This is an independent project, not affiliated with or endorsed by Microsoft, Earendil or either upstream project.

Copyright © 2026 Kris Williams. pi-hand is distributed under the [MIT license](../LICENSE.md). Preserve the copyright and license text with copies or substantial portions of the software. See [third-party notices](../THIRD_PARTY_NOTICES.md) for attribution and upstream license texts.

This project was developed with substantial AI assistance. Coding agents wrote and revised code, tests and documentation, ran experiments, and reviewed each other's changes under human direction. Agent review is not an independent human audit. Review the code and permissions before using it with private projects.

## Rolling Pi compatibility

`bash scripts/check-upstream.sh latest` packs the current extension, installs the npm stable Pi CLI in a temporary directory and tests actual loopback requests against that host. This checks extension loading, off/on behavior, prompts, tool restrictions and Bash output, not standalone UI or full upstream compatibility. `bash scripts/check-upstream.sh next` tests a published preview if available, otherwise prints a skip notice.

The separate **Pi extension compatibility** workflow runs weekly and on manual dispatch. Investigate stable failures; the preview job is advisory. Neither changes dependency pins, publishes a package or gates the release. `bun run ci` still qualifies the packaged standalone runtime against pinned Pi 1.10.0.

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

Receipts are derived for each request from the saved call, its result and the decision entry directly after it. Nothing is written to the session, and calls are never hidden or reworded. Exclusions, restores, typed `tidy`, automatic, delegated and manual edits, refusals and unlinked records keep their saved text. So do edits retired by a reset or compaction. A receipt is usually longer than the text it replaces. It corrects the record; it does not save context.

For several summaries at once, the model can edit a file with an ordinary script:

1. `pictx export` alone asks you to approve a private temporary copy of up to 12 unedited eligible outputs, largest first, 128 KiB in total. It contains only results already visible to the model. Approval does not cover recall or any edit.
2. An ordinary Bash command sets `summary` on entries in `.slots` of `working.json`. That command and its output stay in history like any other.
3. `pictx apply` alone checks the whole file against the live branch, then shows the normal confirmation for one summary or one atomic group (4,096 characters in total). Any changed original, order, count or invalid summary rejects everything.

Each export allows one apply. The copy is deleted after that attempt, when the run settles, or on a branch change, compaction or normal exit. A killed process can leave `pi-hand-context-*` in the temporary directory. The directory is private to your user, not a sandbox: other programs you run can read it. For a few short summaries, typed `pictx tidy` uses less context.

In these sessions, an empty `pictx` also lists export and apply. Run `bun tests/dev-receipts.ts` for the loopback wire checks.

### Context reference and settings (development candidate)

In a trusted, saved `bun start` session on Linux or macOS, with Bash, the default prompt and context edits available, the model sees a short pictx reference in the request copy of its system prompt. It lists only the commands this session can use now. No tool call, message or history entry is added. Installed clients, the extension and Windows source sessions do not have it.

When you resume under a different profile, with a model that accepts system messages mid-conversation, pi-hand replaces each superseded pi-hand preamble it recognizes in the request copy with the fixed protections, not only its access hints. It recognizes complete preambles that carry access hints or a guide. A plain one without them, for example from a `--no-tools` or untrusted session, stays. Saved history is unchanged. Installed clients and the `pi --hand` extension do this too. It may cost cache reuse once; this has not been measured. Sessions saved by 0.4.0 or earlier may keep their old hints.

The reference follows current access, so it can change during a run: while a message is queued, after you decline an edit or an export, and while an approved export is open. While a message is queued or after a declined edit, the inline reference drops your introduction as well as the edit commands. Each change, like changed settings, alters the system prompt in the request and may cost cache reuse; this has not been measured.

`pictx system-prompt` in Bash prints **only** that block, never the rest of the prompt or your settings files. Like any command, it stays in history. The reference grants nothing: edits, export and recall keep their own approvals.

```toml
[pictx]
guide = "inline" # inline | first-call | off
introduction = "Retain the measurements you still need."

# Omit this table to inherit. An empty table turns inherited reminders off.
[pictx.reminders]
"20" = "Keep new observations focused."
"40" = "At a natural break, review earlier results with pictx."
"80" = "Before more large reads, use pictx to review earlier results."
```

- `inline` is the default, without reminders. No file is needed.
- `first-call` asks the model to run `pictx` first instead. It is a request, not an enforced call. If an edit is declined or input is queued, the instruction is withdrawn until edits are available again.
- `off` keeps only the fixed protections, which appear in every mode.

#### Settings files

| Start | Settings |
|---|---|
| `bun start --config PATH` | Built-in values plus **only** this file |
| `PI_HAND_CONFIG=PATH bun start` | The same, when `--config` is absent |
| `bun start` | Built in, then your personal file, then this checkout’s approved `.pi-hand/config.toml` |

Start from the checkout’s root, as for every `bun start` session. The session works there, so this is also the only project whose settings apply. On Linux and macOS, this check covers `config show` and every new session, including `--no-session`. Local commands such as `--help` and `--version` and a live reload with its existing choice are exempt. pi-hand refuses other starting directories there: Bun can load code and environment files from the directory it starts in before pi-hand runs. Windows is exempt: two spellings of one path could refuse a correct start, settings are not connected there, and this has not been run on Windows. **Never run Bun from a directory you do not trust.**

- **Personal file:** `$XDG_CONFIG_HOME/pi-hand/config.toml`, or `~/.config/pi-hand/config.toml` when that variable is unset or relative. A broken personal file stops a layered launch before Pi starts, even for sessions that would not use these settings (for example `--hand-read-only`, `--hand-pictx` or `--no-tools`). Fix or remove the file, or select a separate valid file with `--config` or `PI_HAND_CONFIG`.
- **Safe files only:** personal and selected files must be regular files that other users cannot change. For personal settings and private state, you must also own the directories from your home (or external configuration or state root) down, and other users must not be able to write to them. With umask 002, check both files and directories. Run `chmod go-w` on the affected file or named directory if it should be private; do not change shared directories. Links are refused, including those made by Home Manager; use `--config` with the link’s target.
- **Merging:** each key overrides separately, except that a `[pictx.reminders]` table replaces **all** inherited reminders.
- **Limits:** 8 KiB, known keys only, up to 12 whole percentages (1–99), and one line of up to 240 characters per text. Text may mention pictx but not name its commands. This does not judge meaning. Do not put secrets here.

**Checkout settings need two decisions.** Pi must have a saved trust decision for the checkout (run `pi` there, then `/trust`; trust by default does not count). You must then approve the exact contents, shown before the first request. Yes uses the file. No still sends your message with your other settings. Until a new session or a live reload, the last version you declined is skipped without asking, even if the file changes and later returns to it. Any other version asks, unless it is the one you last approved. Esc, a closed dialog or a timeout sends nothing, returns your draft and asks again on the next send. If you choose Yes but the approval cannot be saved, or the file changed while the dialog was open, pi-hand also sends nothing. It says why, returns your text and images, and asks again on the next send if the current contents still need approval. Removing Pi’s trust applies from your next message.

An approval taller than the terminal cannot be answered until you enlarge the window. Esc still cancels and sends nothing.

**While a session runs,** the chosen files stay fixed, including across live reloads. pi-hand rereads them when you send a message to an idle session and keeps one snapshot for that whole run. An invalid edit keeps the last valid settings and warns once; `/hand` marks them `latest edit invalid`. If a session has never had valid settings, nothing is sent and your text and images return to the editor. Changed settings may cost cache reuse, and so may [access changes during a run](#context-reference-and-settings-development-candidate).

`bun start config show` lists the files used or ignored, each value’s source and a 12-character identifier. It never prints your wording, contacts a model or starts a session. It predicts from saved trust and approvals; compare its identifier with `/hand` in the session.

Approvals and reminder markers live in `$XDG_STATE_HOME/pi-hand` (default `~/.local/state/pi-hand`), never beside a settings file. Delete a file under `approvals` there to withdraw that approval. Installed clients reject `--config` and ignore `PI_HAND_CONFIG`. Windows source sessions refuse both.

#### Reminders

Milestones require compatible, enabled per-call telemetry. Pi’s estimate is not an edit target. The first reading establishes a baseline. A jump uses the highest new level, not a backlog. Insufficient headroom, disabled compaction, no eligible originals or a paused edit path substitutes a narrow-read cue. While configured, cues replace overlapping simple pressure prompts, not reserve checks. Each reached configured level (including skipped levels) claims a private empty file in the personal state directory before dispatch. The hash scopes it to session, latest compaction entry and level. Branches sharing a session and compaction share claims conservatively. Reopening, dips and retries cannot replay a claimed level while these files remain. They persist until removed; no automatic cleanup. A failed claim skips the cue. If telemetry is off, the model or prompt is incompatible, or a private marker cannot be written, pi-hand warns locally once per session. Already claimed levels stay silent. This is at-most-once scheduling, not proof the provider received anything.

Results become eligible only after a later message from you. During one long task, a cue is therefore usually the narrow-read text, and its level is still used up. After switching branches in a session, a level reached on the other branch stays silent.

Run `bun tests/inline-guide.ts`, `bun tests/inline-lifecycle.ts`, `bun tests/config-wire.ts` and `bun tests/config-terminal.ts` for the loopback checks. The responder scripts every call and reports synthetic usage, so these checks show delivery, not model behavior or cache use.
