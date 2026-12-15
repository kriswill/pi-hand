# pi-hand

[![npm](https://img.shields.io/npm/v/%40kriswill%2Fpi-hand)](https://www.npmjs.com/package/@kriswill/pi-hand)
[![CI](https://github.com/kriswill/pi-hand/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/kriswill/pi-hand/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/kriswill/pi-hand/blob/main/LICENSE.md)

A Bash-first [Pi](https://pi.dev/) extension and standalone terminal for coding tasks. Keep Pi’s providers, project trust and session history, and use a compact interface with expandable commands, image attachments and reversible working-context edits.

**Inspired by [Microsoft FreeHand](https://github.com/microsoft/FreeHand) (MIT).** Its interaction design, visual language, Bash-first workflow and approach to context management shaped pi-hand. [Pi](https://github.com/earendil-works/pi) provides the underlying agent runtime, RPC interface and terminal components. This is an independent project, not affiliated with or endorsed by Microsoft, Earendil or either upstream project.

[MIT license](LICENSE.md) · [Third-party notices](THIRD_PARTY_NOTICES.md)

![pi-hand reproduces a footer failure, repairs it, trims 300 measurements from working context, compacts the session and passes all three layout checks.](https://raw.githubusercontent.com/kriswill/pi-hand/main/media/demo.gif)

**Try the demo:** `pi-hand --demo` runs offline with scripted replies, real Bash commands and real Pi compaction. The [self-playing walkthrough](docs/CLIENT.md#start-and-stop) shown above is in the source checkout; RC.5 ships the earlier demo.

## Install from npm

The [first public release](https://www.npmjs.com/package/@kriswill/pi-hand/v/0.1.0-rc.2) is a **release candidate**. Use Node 24, npm and Bash (Git Bash on Windows).

```sh
npm install -g @kriswill/pi-hand
pi-hand --self-test  # local RPC checks, no model account
pi-hand --demo       # interactive example with synthetic responses
pi-hand              # normal Pi profile; real prompts can spend tokens
```

The default command installs the `latest` tag. For the separate prerelease channel (which can lag `latest`), use `npm install -g @kriswill/pi-hand@next`. Run `pi-hand --version` to check which build you installed.

**Updating:** If you have RC.4 or earlier, rerun the install command above. From RC.5 the standalone npm client checks public npm tags at startup. Look for the idle footer notice or type `/update`. Close all sessions before running `pi-hand --update` to review and confirm a global upgrade. Set `PI_HAND_NO_UPDATE_CHECK=1` to disable checks. See [update behavior and limitations](docs/CLIENT.md#updates).

For a local install, omit `-g` and run `npx --no-install pi-hand` in that directory. The CLI uses stock Pi 1.8.0 installed alongside the package by npm, not a customized `pi` on PATH. No Bun or Nix setup is required. Use `pi-hand` in place of `./pi-hand` in the examples below.

**Already using Pi?** To load just the extension in your existing Pi, run `pi install -l npm:@kriswill/pi-hand@0.1.0-rc.5` in a trusted project, then start `pi --hand`. Alternatively, after a local npm install, try `pi -e ./node_modules/@kriswill/pi-hand --hand` without registering it. Choose one loading method to avoid duplicate extensions.

**Trust boundary:** this is not a sandbox. Bash can read and change files. Use trusted projects, review commands, and don't treat context exclusion as redaction.

**Windows:** [Install from npm in PowerShell](docs/WINDOWS.md) using `npm.cmd` and `pi-hand.cmd`, or use the optional ZIP with an existing Pi installation. Windows desktop qualification is pending.

## Source install (Linux)

From this checkout or the extracted release archive, with **Pi 1.8.0** and **Bun 1.4.5** on PATH:

```sh
./install.sh "$HOME/pi-hand-rc5"       # refuses an existing destination
"$HOME/pi-hand-rc5/pi-hand" --demo    # local simulation, no model account
```

Run `"$HOME/pi-hand-rc5/pi-hand"` in your project when ready. `/resume` browses saved sessions for that directory. Use `--workspace` for an optional single-file checkpoint, `/diff` and reviewed `/undo CODE`. See [installation, verification and benchmarks](docs/RELEASE.md) for requirements and limitations. No global install or host settings changes.

## Standalone terminal (experimental)

Run from this checkout after `bun install --frozen-lockfile --ignore-scripts`:

```sh
./pi-hand --demo         # self-playing repair, context cleanup, compaction and retest
./pi-hand --help         # supported startup options
./pi-hand                # your normal Pi configuration; send only when ready
```

The standalone app owns the screen. Pi runs as a child in RPC mode with this extension and `--hand`. Use **Ctrl+O** or click tool rows and long scripts to toggle details. **`/preview`** lets you review local Markdown charts without sending them. **`/image PATH`** or Ctrl+V stages images for the next prompt; **`/detach N`** removes one and **`/detach`** clears all. Enter steers during work, Alt+Enter queues a follow-up, Esc interrupts, and Ctrl+D on an empty line exits. See [client controls, privacy and limitations](docs/CLIENT.md).

## Usage on demand

In `./pi-hand`, **`/status`** opens a local overview of the current Pi model, provider, authentication mode, context, session usage and extras. It works during a run. In either interface with `--hand`, **`/hand stats`** breaks down the last model call, observed run and active branch. Neither requests a model response. Unknown prices and missing usage are not zero. See [accounting and limits](docs/M2.md).

## Extension

**Working today:** `--hand` narrows the active tool list to Bash if already enabled and uses a short default preamble. Pi still supplies trusted project files, skills, appended instructions and the working directory. Explicit custom or forced prompts win. `/hand` shows mode, active tools and context usage, without calling a model. Without the flag, the extension registers the flag and command but does not change tools or prompts.

**Per-call telemetry:** `./pi-hand --hand-telemetry` gives compatible models a transient context, branch usage, price and timing update on every agent call, including after `pictx`. Combine with `--hand-feedback` for the Bash fallback and M3e strategies. See [M2c](docs/M2.md#m2c--per-call-telemetry).

**Optional model feedback:** `./pi-hand --hand-feedback` or `pi -e . --hand --hand-feedback` adds a short context estimate to the latest pi-hand Bash result in the next model request only. Off by default. No extra system or user message, saved note or change to `/status`. See [M2b scope](docs/M2.md#m2b--optional-model-feedback).

**Manual working context:** `/hand context` lists older Bash pairs. Confirm an exclusion, manual summary, restore or undo to change future requests without deleting original messages. See [M3 controls and recovery](docs/M3.md). This is not a redaction mechanism.

**Model proposals (opt-in):** `./pi-hand --hand-pictx` enables protected automatic rollover and read-only Bash discovery. For example, `pictx list largest` ranks original result sizes and `pictx find "build log" --min-size 8K` filters descriptions. `pictx impact ID` estimates original and visible pair tokens and relative position, not cache savings. Use `pictx review` for a short ranking or `pictx review ID` for [conditional guidance](docs/M3.md#on-demand-review). Add `--hand-proposals` to let the model propose edits. In the standalone client, add `--hand-batch` separately to review 2–3 exclusions together. Type `yes` to approve a complete preview. During a run, `/hand context grant exclude ID` can preauthorize one exclusion for the next assistant step; `/hand context revoke` cancels unused permission. See [limits and recovery](docs/M3.md).

**Review guidance (experimental):** `./pi-hand --hand-feedback --hand-pictx --hand-strategy pressure-aware` suggests reviewing expensive history under pressure. Use `size-aware` for large results independent of pressure or `adaptive` for one early size check plus pressure guidance. Choose `actionable` for adaptive timing with eligible count, bytes and a largest-ID inspection hint. Use `instructed` for a fixed task-boundary hint or `passive` (default) for neither. Both prerequisites are explicit. Review does not authorize edits. See [measurements and limits](docs/M3e.md#review-guidance).

**Not included:** automatic workspace snapshots, coordinator integration and cross-session memory. Pi still handles persistence and compaction. Tool selection is not a sandbox. Other extensions can still change the request.

## Terminal presentation

Interactive `--hand` shows a pi-hand banner, compact activity and a model/reasoning/context footer. Consecutive successful shell calls fold into a count. Failed calls show a command preview and the last few output lines. **Ctrl+O** (Pi's default) expands commands, timeouts and results. While Pi works, the editor explains steering and the footer shows the configured submit key. The live indicator shows phase, elapsed time and reported output tokens when available. The outcome and elapsed time appear below the reply as a transient Pi status. `/hand` explains which presentation was selected.

- `--hand-ui auto` (default) yields at startup if the `/open-tui` extension command or an existing custom editor is detected.
- `--hand-ui off` keeps the shell and prompt profile without the new presentation.
- `--hand-ui on` requests the presentation even with a competing extension. The last extension setting a header or footer wins. For a clean comparison, use the isolated command below instead of uninstalling other packages.

These flags do not activate `--hand` or change requests, saved messages or noninteractive output. See [M1c evidence and limitations](docs/M1c.md).

### Standalone stream experiment

`bun run preview` renders one scripted loopback turn from a Pi RPC subprocess. It owns the full transcript area, including the prompt background and every connecting line. It clears the current terminal display when run interactively. This is a visual test, **not** a live interactive client or a change to `pi --hand`. See [RPC preview](docs/RPC-PREVIEW.md).

## Bash with `--hand`

When active Bash is Pi’s built-in tool at session start, pi-hand replaces its model-facing definition. It leaves a pre-existing third-party Bash definition alone. The replacement requires a short description and command. Expand the tool row to see the command. Timeout is in seconds (0.001–3,600; default 120). Pi handles the working directory, shell path, command prefix, environment and interruption. User-entered `!` commands are unchanged.

The result shows combined stdout/stderr, exit code or termination reason, and elapsed time. The first and last parts share 40,000 Unicode code points, including the omission marker. Status and file notices are extra. Output is collected during execution and displayed on completion, not streamed to the screen.

**Overflow files can contain sensitive output.** The extension saves the full combined bytes in a new owner-only `pi-hand-<uuid>.log` under the system temporary directory. The model receives its path or a write error. You own the file: remove it once finished. No expiry or automatic cleanup on session exit; system temp cleanup can remove it independently. Timed-out commands retain captured overflow. Cancellation and write failures trigger best-effort removal; crashes can leave partial files. Disk use is not capped.

## Run it

Run commands from this checkout in a normal shell. Tested with Pi 1.8.0, Bun 1.4.5 on Linux. Pi loads TypeScript directly; the extension has no runtime dependencies beyond Pi and its bundled pi-tui and TypeBox.

```sh
# One session, no settings changes. Explicitly load just this extension.
pi --no-extensions --no-mcp --tools bash -e . --hand
```

Try `/hand` before sending a prompt. To compare, start a fresh `pi --no-extensions --no-mcp --tools bash` session. Use the same model and project.

For a project-local install (already done in the original checkout):

```sh
pi install -l .
pi list --approve                # inspect trusted project packages
pi --approve --hand --no-mcp     # normal extension discovery, with this profile enabled
pi remove -l . --approve         # only when you want to uninstall
```

`--approve` trusts **all** project resources for that run; review them first. Without project trust Pi may skip `.pi/settings.json`. That file is machine-local and ignored. In a different trusted test checkout, use `pi install -l "$HOME/src/pi-hand"` there, or use `-e "$HOME/src/pi-hand"` for a one-off. Restart Pi after edits for a clean comparison. No global install or npm publication is needed.

## Develop

```sh
bun install --frozen-lockfile --ignore-scripts
bun run check                    # types, unit tests and loopback suites including M3e
bun run context                  # loopback branch, checkpoint and recovery checks
bun run eval:m3e                 # local search, feedback and context-edit comparisons
bun run eval:efficiency          # measure discovery paths and confirmed grouped proposals
bun run eval:recall              # compare one-helper evidence retrieval with full restoration
bun run pictx                    # discovery, proposals, delegation and provider rejection
bun run tui                      # interactive extension tests (requires tmux)
bun run client                   # standalone RPC terminal tests (requires tmux)
bun run product                  # project session switch and reviewed checkpoint restore
bun run eval:maintenance         # six-stage synthetic invoice exercise
bun run eval:compare             # two scripted rounds of ten profiles
bun run preview                  # one-turn local RPC rendering experiment
PI_HAND_TEST_BIN="$PWD/node_modules/.bin/pi" bun run smoke  # pinned npm CLI, optional
bun run ci                       # full release checks against an isolated stock npm Pi
```

`tests/smoke.ts` uses a temporary home and project, an isolated Pi config, synthetic instructions, and a loopback streaming fixture. It checks the provider request, not just the TUI. It needs permission to bind localhost, not a real model account. `bun test` alone is the fast unit suite. The SDK's CLI shadows the system Pi in Bun scripts; the smoke test prefers host Pi and prints its path.

- [Specification](docs/SPEC.md) — design, invariants and proposed features.
- [Implementation and comparison plan](docs/PLAN.md) — milestones and acceptance criteria.
- [M3e local evaluations](docs/M3e.md) — measurements, controls and limitations.
- [Release checks and publication](docs/PUBLISHING.md) — stock Pi baseline, npm artifacts and release gates.

The root package is private to prevent accidental publication. `bun run pack:npm` prepares the isolated distribution.

## License and development

Copyright © 2026 Kris Williams. pi-hand is distributed under the [MIT license](LICENSE.md). Preserve the copyright and license text with copies or substantial portions of the software. See [third-party notices](THIRD_PARTY_NOTICES.md) for attribution and upstream license texts.

This project was developed with substantial AI assistance. Coding agents wrote and revised code, tests and documentation, ran experiments, and reviewed each other's changes under human direction. Agent review is not an independent human audit. Review the code and permissions before using it with private projects.
