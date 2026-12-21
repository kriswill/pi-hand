# Development

To develop the standalone terminal, follow [Linux or macOS](#linux-or-macos) or [Windows PowerShell](#windows-powershell). For the separate Linux source archive, see [Release](RELEASE.md). To test the extension in Pi, see [Run from a source checkout](EXTENSION.md#run-from-a-source-checkout).

## Live checkout

Use [Bun 1.5.0](https://bun.com/docs/installation) (the exact `packageManager` version in `package.json`) and Bash. You don't need Node, npm or a global Pi installation for `setup-dev` or `pi-hand-dev`. Setup installs the checkout dependencies and points the dev launcher at this checkout. It does not pack or install a second copy of pi-hand. It does **not** install Bun or edit your PATH.

### Linux or macOS

Install Bash and the pinned Bun version. In a fresh Bash or zsh shell, check that both are available before running setup:

```sh
command -v bun
command -v bash
bun --version                 # expect 1.5.0
```

If `bun` is missing, follow your installer’s PATH instructions. For the standard Bun installer, the directory is usually `${BUN_INSTALL:-$HOME/.bun}/bin`. If `bun` already works, keep that installation on PATH. `bun pm bin -g` reports the directory for **globally installed packages**, not necessarily the directory containing Bun itself. `setup-dev` installs its launcher separately in `~/.local/bin`.

From the root of your trusted checkout:

```sh
export PATH="$HOME/.local/bin:$PATH"
bun run setup-dev
pi-hand-dev --self-test       # isolated Pi RPC check
pi-hand-dev                   # live TypeScript with automatic reload
```

The `export` lasts only for this shell. To keep it, add that line to your shell startup file (typically `~/.bashrc` for interactive Bash or `~/.zshrc` for zsh), then open a new terminal. To skip the PATH change, launch directly with `"$HOME/.local/bin/pi-hand-dev"`.

### Windows PowerShell

On Windows 11 x64, install [Git for Windows](https://gitforwindows.org/) with Git Bash in its default location and the pinned Windows build of Bun. Close and reopen Windows Terminal, then check in PowerShell:

```powershell
Get-Command bun.exe, git.exe
bun --version                 # expect 1.5.0
```

If `bun` is not recognized, check for `bun.exe` in `$HOME\.bun\bin`. A portable copy can be anywhere; use the directory **containing** `bun.exe`, not the executable itself. If you haven't installed Bun, adding a directory to PATH won't install it.

For the current PowerShell window, run the following from the root of your trusted checkout. Adjust `$bunBin` for a portable installation:

```powershell
$bunBin = "$HOME\.bun\bin"
$env:Path = "$bunBin;$HOME\.local\bin;$env:Path"
bun --version                 # expect 1.5.0
bun run setup-dev
pi-hand-dev --self-test       # isolated Pi RPC check
pi-hand-dev                   # live TypeScript with automatic reload
```

For **future windows**, open **Edit environment variables for your account → User variables → Path → Edit**. Add the Bun directory and `%USERPROFILE%\.local\bin` as separate entries if missing. Keep existing entries. Quit and reopen Windows Terminal, then run `Get-Command bun.exe, pi-hand-dev.cmd` to verify both paths. If only the launcher is missing from PATH, run `& "$HOME\.local\bin\pi-hand-dev.cmd"`.

Windows uses a waiting Bun process to restart the frontend in the same terminal. `--workspace` remains unavailable on Windows.

### Daily development

Run `pi-hand-dev` in the project you want Pi to work in. To edit pi-hand itself, launch from the setup checkout. The launcher runs that checkout’s `tui/main.ts` and pinned Pi CLI under Bun, even if another `pi` is on PATH. `/status` shows `TypeScript source`. Live development shares the standalone [theme preference](CLIENT.md#theme-and-highlight). Use `/theme violet` for the former development highlight. For the packaged client, run `pi-hand` instead.

**Upgrading from the two-mode launcher?** Quit all dev sessions and rerun `bun run setup-dev` once from your trusted checkout. Drop the old `-j` or `--source` flag from aliases and saved commands. To resume, use `pi-hand-dev --resume ID`.

### Live reload

`pi-hand-dev` watches the setup checkout’s `src/` and `tui/` TypeScript files automatically. Save a change or enter `/reload` to restart the frontend and Pi after the current turn. It waits for pending requests, queues, dialogs, drafts, attachments and checkpoints. Clear drafts or use `/recover`, `/detach` or `/discard` as appropriate. It reopens the active session file, not the most recent one, and never replays the previous prompt. A failed syntax or local import check leaves the current session running. Runtime errors in otherwise valid code may still require a manual restart.

A message shown as queued (Enter for steering, Alt+Enter for follow-up) is already with Pi. The client waits for that queue to drain. A terminal paste alone is not an acknowledgment. If text arrives while Pi shuts down, the client reconnects to the session, keeps the text in memory as an **unsent draft**, and defers frontend replacement until you send or clear it. During that reconnect the current frontend talks to a fresh Pi process running the edited extension. A failed build leaves the old frontend running until a successful reload. If their protocols changed, clear the draft and let the full restart finish before continuing. Text received while the restarted client is synchronizing also becomes a draft. While collecting input, the client shows a holding notice and accepts Tab, Shift+Enter, Backspace and Ctrl+U, not full editor controls. Ctrl+C clears held text; Ctrl+D does not quit while text is held. If reconnection fails, the client warns that the unsent text must be re-entered. Whitespace alone does not delay the restart. A recovered draft cancels any automatic continuation with a visible notice. Review the draft and press Enter to submit, or Ctrl+C to clear. No commands or submit keys are replayed. Separate submissions during this interval are joined with newlines.

During startup sync and shutdown, navigation, expansion and image-paste shortcuts are unavailable. On Windows the client does not drain console input during a restart; a stray printable fragment may appear as a draft. This protects text and complete bracketed pastes received by the client, not attachments, partial terminal sequences, crashes, or input the terminal never delivers. For automated reviews, keep a separate report file and wait for the restored prompt before pasting a notification.

Pending reloads appear at the top right of the prompt border, not in the activity stream. When space permits, the notice explains what needs attention, such as a draft, attachment, checkpoint, paste or open menu. It also indicates when reload is waiting for queued work or session synchronization. The green ♻️ line reports elapsed time from shutdown to the new client’s first completed session sync, excluding the wait for idle.

In a trusted, saved dev session with pi-hand Bash enabled, the default prompt tells the model it can request the same deferred restart by calling Bash with exactly `pi-hand:reload`. The dev profile intercepts that command; it is not executed by a shell. It does not add a tool or enable disabled tools. Custom and forced system prompts still take precedence. Reload is off for the demo, `--no-session`, packaged clients, ordinary `./pi-hand` and `pi --hand`. Only use source mode with a checkout you trust: edits become running code automatically.

### Drive an isolated terminal

In a trusted, saved **pi-hand-dev** session started at the root of its own checkout on Linux or macOS, the model can use the existing Bash tool with exactly `pi-hand:drive` followed by one JSON object. This is an internal development action, not a command installed on PATH. It requires active pi-hand Bash. The driver is not shipped. Other projects, `--no-session`, ordinary `pi-hand` and Windows do not get it.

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

Only use synthetic data: observations and screenshots are tool results in the parent conversation. The guest runs the checkout's UI with a temporary project, profile and session, a fixed loopback reply, no tools, no MCP and no automatic extension discovery. It accepts prompts and local commands such as `/`, `/context`, `/theme`, `/help`, `/status`, `/usage`, `/hand` and `/new`. Filesystem completion is disabled. Shell submissions, login, updates and external attachments are blocked. This is test isolation, not an OS sandbox. Run `bun tests/dev-drive.ts` for the loopback wire check. Changes under `dev/` and `scripts/` require `/reload`.


### One-shot dev handoff

Reload normally stops at the restored prompt. In a trusted saved dev session with pi-hand Bash, the assistant can explicitly request one more turn when a source or model reload is pending. Its final reply must start with `Handoff after reload:` followed by the objective, completed work, outstanding steps and checks. The note stays an assistant message. On successful restore the client submits a **new, visible, fixed continuation prompt** to the same model. The terminal shows this prompt in cyan with a `↻ [Self-prompt]` label, which also works without color. This uses provider tokens and can run tools under the session’s existing permissions. It never resends the original task, attachments or tool calls.

Every nonempty submission clears the previous handoff, even a local command such as `/status` or a rejected input. A plain message sent before a reload is pending can arm a new handoff, including when steering a run. Manual `/reload`, other slash commands, interrupted or truncated replies and automatic continuations cannot arm it. A failed reload check, session change or five-minute delay after settlement also cancels it. The client passes only a fingerprint across the restart and checks the restored session, message count, final response, model and project trust. If the checks fail, continue manually. No handoff is queued on disk or recovered on ordinary resume.

### Updating and removing the dev launcher

Quit open `pi-hand-dev` sessions before running setup again. Setup installs frozen checkout dependencies and runs an isolated Pi RPC check before replacing the launcher. Rerun setup when switching checkouts or updating dependencies, not after ordinary source edits. The separate [public packaging and release checks](PUBLISHING.md#run-ci-locally) still use Node and npm.

The `main` and experimental `native-bun` branches share one dev prefix. Running setup from another checkout replaces the active development installation. Check `/status` after switching.

The launcher is `~/.local/bin/pi-hand-dev` (`pi-hand-dev.cmd` on Windows). The development install lives in `~/.local/share/pi-hand-dev`, shared across checkouts. The first upgrade from the manual two-tarball setup saves its previous `node_modules` as `node_modules.manual`. No shell configuration or global `pi-hand` is changed. Like `pi-hand`, the dev command uses your normal Pi profile unless you set `PI_CODING_AGENT_DIR`. Run `pi-hand-dev --self-test` for an isolated check without a model account.

To undo the install, quit `pi-hand-dev` and run `bun run remove-dev`. This removes the generated launcher and marked launcher directory, restores `node_modules.manual` if present, and leaves unrelated files alone. Repeating it is harmless. It does not remove shell functions you added yourself, the global `pi-hand`, your Pi profile, or the checkout’s dependencies and build artifacts.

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
bash tests/dev-bun.sh            # dev lifecycle without Node, npm or host Pi (requires tmux)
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

`bun run ci:terminal` uses Bun PTYs and the pinned, unofficial [`libghostty-vt`](https://www.npmjs.com/package/libghostty-vt) binding. The TypeScript terminal suites require Bash and a binding prebuild (Linux x64/arm64 or Apple Silicon macOS). No Ghostty desktop installation, Zig build or install hook is required. Only tests load the native library. The source installer fetches checkout development dependencies, including the binding; npm and Windows distributions do not ship its native files. Keep the separate native Windows ConPTY tests and the tmux checks for development setup and installed distributions.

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
