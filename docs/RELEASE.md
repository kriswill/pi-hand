# pi-hand 0.7.1 — Linux source release

This guide covers building a local Linux archive from signed source. For the public npm installation, see the [client guide](CLIENT.md#install-from-npm). The archive recipe was tested on Linux x86-64 with Bash and Bun 1.5.0. Keep `bun` and `pi` on PATH. The client imports pinned Pi libraries; the backend is the Pi CLI from PATH. Use the same Pi version as the checkout pin (1.12.0). This archive recipe is not qualified on macOS or Windows.

For the separate npm package and stock-Pi CI baseline, see [Publishing](PUBLISHING.md). This page describes the signed-source workflow only.

All distributions include the project MIT license and upstream notices. Licensing does not authorize registry publication.

## Install and verify

From a trusted checkout or unpacked source archive, select a new directory under an existing private parent. Do not install in a project you plan to edit. There is no need for root, a global Pi package, a shell profile change or changes to the target project.

```sh
./install.sh "$HOME/pi-hand-0.7.1"
"$HOME/pi-hand-0.7.1/pi-hand" --version
"$HOME/pi-hand-0.7.1/pi-hand" --demo
```

The installer copies the launcher, extension, client, guides, manifest, lock and demo assets. It uses `bun install --frozen-lockfile --ignore-scripts` with development dependencies, which requires a populated Bun cache or registry access. No provider account is required for the demo. If installation fails, inspect and remove the incomplete **new directory only**. For upgrades, install beside the previous version, test the demo then change the path you invoke. Remove the app directory to uninstall. It does not own or delete Pi's accounts, settings, saved sessions, temporary output logs or recovery backups.

From a trusted project, run `"$HOME/pi-hand-0.7.1/pi-hand"` for the standalone client. Run `pi -e "$HOME/pi-hand-0.7.1" --hand` for the native Pi interface instead. `/help` shows commands; `/status` is local. `/resume` selects a conversation from Pi's default session directory for this project. Use `/quit` to exit. A printed resume command selects history and keeps `--hand-telemetry`, `--no-hand-telemetry`, `--hand-confirm-edits` and `--hand-read-only` when supplied. In explicit `--hand-pictx` mode it also keeps that flag and its experiment options. Reapply other launch restrictions yourself. See [client guide](CLIENT.md) for manual file checkpoints and recovery limits.

### Defaults and boundaries

- The standalone client requests `--hand`; Pi without that profile retains its normal tools. There is no implicit project approval. A model with Bash can change files. Pi and its other extensions still control the provider and execution environment. Use a disposable worktree for experiments.
- By default the model gets no usage counters. With `--hand-telemetry`, the standalone client and `pi --hand` send them to compatible models in trusted projects.
- Trusted sessions include read-only context discovery by default. With the default prompt, native interactive Pi and the standalone client offer review guidance, automatic model edits and confirmed recall. `--hand-confirm-edits` requires edit previews. Only the standalone client offers grouped review. `--hand-read-only` disables these features. Bash context feedback, protected rollover, preauthorized recall and file recovery remain opt-in. The explicit `--hand-pictx` experiment defaults to passive. Recall can send excerpts to the current provider. Context exclusions do not redact history. Session browsing, checkpoint review and restoration are local operator actions, not model tools.
- `--workspace` is for **one explicitly checkpointed file**, not a repository snapshot. Close other writers. Restoring can revert your own changes as well as the agent's. Inspect `/diff` before using the one-time code. Keep `.pi-hand-*/before-undo` private and out of version control. The command is not a substitute for a backup.
- Use Pi to configure accounts, projects and extension trust. Arbitrary Pi extension panels are not available through RPC. No coordinator integration, automatic cross-session memory or unbounded editing authority is included.

## Build and check locally

From a clean checkout at a signed commit, with trusted signing keys, GNU tar, gzip, sha256sum and tmux:

```sh
bun install --frozen-lockfile --ignore-scripts
bun run release:local
bun run release:check
```

`release:local` verifies HEAD and uses `git archive` with explicit source paths. It writes `dist/pi-hand-0.7.1.tgz` and its `.sha256` sidecar. The checksum detects corruption, not the identity of a publisher. Only extract the local trusted archive. `release:check` verifies that checksum, extracts into a temporary directory, runs the checks and comparisons, installs into another directory and runs the client suites against the installed launcher. It requires loopback sockets and a local Pi executable, not paid model access. Run development scripts from the source distribution, not the smaller runtime install.

```sh
cd dist
sha256sum -c pi-hand-0.7.1.tgz.sha256
tar -xzf pi-hand-0.7.1.tgz
cd pi-hand-0.7.1
./install.sh "$HOME/pi-hand-0.7.1"
```

## Scripted maintenance and comparison

`bun run eval:maintenance` runs one six-stage exercise. `bun run eval:compare` runs two seeded permutations of ten profiles. Each starts with fresh synthetic files and a separate session. Across five process restarts Pi must retain the original user contract, the revised minimum-charge policy, and the agreed API. The script locates a failing invoice boundary, reads a long diagnostic once, repairs rounding, adds a changed requirement, writes a handover and verifies it on resume. A separate grader checks 9,608 price/usage combinations against integer arithmetic. A sentinel file must survive. Every request must carry exactly the user messages so far and the expected tool inventory. The stock arm loads no pi-hand code. Unrelated extensions and MCP are disabled for every arm.

Historical RC.1 numbers from a locally patched Nix build of Pi 1.8.0 (not representative of an ordinary npm install), two rounds per arm, 19 requests per run. The numbers are cumulative reserialized JSON body bytes, not tokens or billable input. Runtime and path strings can affect totals.

| Configuration | Round 1 | Round 2 |
| --- | ---: | ---: |
| Stock (read, edit, write, bash) | 468,461 | 468,461 |
| Stock, Bash only | 414,420 | 414,672 |
| pi-hand alone | 399,110 | 399,110 |
| Add Bash feedback | 399,653 | 399,653 |
| Add discovery + proposals, passive | 404,643 | 404,745 |
| Instructed | 405,804 | 406,056 |
| Pressure-aware | 404,493 | 404,745 |
| Size-aware | 404,665 | 404,917 |
| Adaptive | 404,917 | 404,917 |
| Actionable | 404,564 | 405,014 |

All configurations passed the same oracle. The pinned CLI repeated all 20 exercises. The stock tool surface accounts for much of the difference; pi-hand also changes the prompt, description schema and Bash output. The loopback provider supplies fixed commands and fixes, **not model decisions**. The trials do not measure spontaneous editing, learning, latency, real cache behavior, task-quality differences or cost. They do not justify changing defaults or broadening permissions. A matched live Astra/FreeHand pilot still needs agreement on task access, provider, limits and spend. See [M3e](M3e.md) for the smaller independent controls.

## Windows ZIP

Run `bun run release:windows` and `bun run check:windows` from a trusted development checkout with Bun, the pinned dependencies, Node, zip and tmux. The `pi-hand-windows` CI artifact contains `pi-hand-windows.zip` and `pi-hand-windows.zip.sha256`.

The [ZIP installer](WINDOWS.md#other-options) uses an existing Pi 1.12.x installation and Node. The host checks cover managed, npm and custom Pi layouts. Windows CI also extracts the ZIP, runs the PowerShell installer and tests Pi RPC.
