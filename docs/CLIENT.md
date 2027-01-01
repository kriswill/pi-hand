# Standalone pi-hand terminal

The standalone terminal runs Pi in RPC mode in your current directory. Global npm and Bun installs use the Pi version supplied with the package, not a system `pi`. The [source launcher](RELEASE.md) `./pi-hand` runs under Bun and uses `pi` on PATH. To keep Pi’s own interface, see the [extension guide](EXTENSION.md).

## Install from npm

Use Node.js 24, npm and Bash. See [Windows setup](WINDOWS.md) for PowerShell commands or [Linux source installation](RELEASE.md) for the Bun launcher.

```sh
npm install -g --ignore-scripts @kriswill/pi-hand
pi-hand --version
pi-hand --self-test
pi-hand --demo
```

Keep `--ignore-scripts` for npm and Bun installs and upgrades. pi-hand does not require dependency install scripts. For a local install, omit only `-g` and run `npx --no-install pi-hand` in that directory. For global installs, use `pi-hand` instead of `./pi-hand` throughout this guide.

### The short name `ph`

From the release after 0.7.1, npm and Bun installs also have the command `ph`. It is short for `pi-hand` and takes the same options.

If something else already has the name `ph` in the same folder, `npm install -g` and `pi-hand --update` stop with `EEXIST`. A pi-hand that you already have is not changed and keeps working. Find out what it is: another program, or a link, file or folder that was left there. Remove it if you do not need it, then try again. Do not use `--force`: it replaces what is there. `--update` in 0.7.1 and earlier shows only the code `EEXIST`.

Bun gives no such warning when another Bun package has a `ph`: the command then starts pi-hand. If you install the other program again, it takes `ph` back.

If a file that Bun did not make is at `ph`, Bun stops with `EEXIST` after it has replaced pi-hand. `pi-hand --update` then repeats the [setup](#bun-global-installs) by itself, if you started it from the release after 0.7.1 or later. After an update from 0.7.1 or earlier, or a manual `bun add -g`, run the setup by hand:

```sh
bun --no-env-file --config=/dev/null "$(bun pm bin -g)/pi-hand" --setup
```

If another `ph` comes first on your PATH, `pi-hand --doctor` shows its path. `pi-hand` always works.

### Check the installation

`pi-hand --self-test` shows a line for each check as soon as it ends:

- **Installation:** the runtime, the version of Pi, Bash, and whether the WebAssembly modules load.
- **Your settings:** whether your [personal settings file](#settings), or the one chosen with `PI_HAND_CONFIG`, would stop a launch. Names that pi-hand ignores are a warning. The file is only read, its values are never shown, and a project’s file is not looked at.
- **Pi with a stand-in model:** Pi starts with pi-hand’s extension, runs a Bash command, keeps unusual file names intact, resumes a session without sending anything again, leaves an omitted result out of the next request, and offers no tools with `--no-tools`.
- **Screen:** today’s client and the one behind `--wasm` each draw their first screen. This needs no terminal.

`✓` passed, `!` is a warning, `✗` failed, and `–` was skipped because it needs a check that failed. The exit code is 1 if a check failed, otherwise 0. The self-test needs no account and no network, and works in a temporary folder that it removes.

It does **not** check your sign-in, real models or providers, your Pi profile and other extensions, or how your terminal shows colors, keys and pictures.

### JavaScript and experimental releases

`main` ships one JavaScript package for Node and Bun. No platform-specific frontend is required. Compiled builds live on the [experimental native-bun branch](https://github.com/kriswill/pi-hand/tree/native-bun). They are tested on demand, not published alongside every JavaScript release.

**Switching from `0.2.0-rc.2`:** That published release included native packages and its updater knows only `latest` and `next`. Close all sessions first. To return to stable JavaScript, use `npm install -g --ignore-scripts @kriswill/pi-hand@latest` or `bun add -g --ignore-scripts @kriswill/pi-hand@latest && bun run pi-hand --setup` with your existing package manager. The `next` channel can lag behind `latest`.

The optional `@native` npm channel is only available after an explicit experimental publication. It uses the same package name and `pi-hand` executable, so switching channels replaces the installed variant. It is not a side-by-side install. `0.2.0-native` sorts below `0.2.0-rc.2`; do not expect an automatic switch.

### Bun global installs

Install with Bun **instead of** npm. Use Bash and Bun 1.5.0 or later on Linux or macOS. Node is not needed. Run this from your home folder:

```sh
bun add -g --ignore-scripts @kriswill/pi-hand && bun run pi-hand --setup
```

The published launcher names Node in its first line, because npm and Bun build their Windows launchers from it. `--setup` changes that line to `#!/bin/sh` in your installed copy. `pi-hand` then starts with Bun, or with Node if Bun is missing. It looks for Bun in `${BUN_INSTALL:-$HOME/.bun}/bin` and `~/.bun/bin`, then on PATH, and after that for Node in the same places. It skips relative folders and folders inside `node_modules`, so a project’s packages cannot supply Bun or Node. Other folders that you put on PATH are trusted.

- **If it ends with `Script not found "pi-hand"`**, Bun’s folder for global commands is not on your PATH. This happens when Bun comes from a package manager, as on Arch, and not from bun.com. Add the folder that Bun names after installing to PATH, then run `bun run pi-hand --setup` again.
- **After a manual `bun add -g`**, run `bun run pi-hand --setup` again: Bun installs the published file. `pi-hand --update` repeats the setup for you.
- **After updating from 0.4.2 or earlier with `--update`**, run `bun run pi-hand --setup` once. The old updater does not know this step.
- Running it twice is harmless. On npm installs, Windows, the ZIP and checkouts it changes nothing.
- **Custom folders** set with `BUN_INSTALL_GLOBAL_DIR`, `BUN_INSTALL_BIN` or Bun’s config work too, as do linked folders. Setup looks beside `node_modules` for a Bun lock file that names pi-hand. If it cannot tell who installed pi-hand, it changes nothing and prints the command that starts it directly.

For [self-update](#updates) and the handoff from Node, with `BUN_INSTALL` unset, pi-hand recognizes `~/.bun`, `~/.cache/.bun` and an absolute `$XDG_CACHE_HOME/.bun` by the location of the running package. An explicit `BUN_INSTALL` takes precedence. Without the setup, `pi-hand` needs Node to start and then hands off to Bun before loading Pi.

`bun run pi-hand` picks a script, file or local package named `pi-hand` in the current folder first, and it needs Bun’s global bin directory on PATH. Setup names the file it looked at. If that is another copy, or you see `Script not found`, name the installed file:

```sh
bun --no-env-file --config=/dev/null "$(bun pm bin -g)/pi-hand" --setup
```

The two flags keep Bun from loading the current folder’s `.env` or `bunfig.toml`.

### Switching between npm and Bun

Installing twice can leave two `pi-hand` commands. **PATH order, not installation order, normally decides which runs.** Use `pi-hand --doctor` to see the active copy, runtime, Pi dependency versions, Bash and launchers in absolute PATH directories. In the terminal, `/status` and `/usage` show the runtime and installation type. The **Frontend** row identifies the running code (`JavaScript` or `TypeScript source`) and platform. On Unix, the doctor also checks `$BUN_INSTALL`, `~/.bun`, `~/.cache/.bun` and `$XDG_CACHE_HOME/.bun` for launchers outside PATH. Compare `bun pm bin -g` with `command -v pi-hand` before updating or removing a package. Diagnostics inspect files without running other launchers. They cannot see shell aliases, cached commands or every custom installation.

`/update` and `--update` warn about other recognized copies on PATH. Only the active installation can be updated. A bare command may target a different copy. Use the same launcher by absolute path with `--update` and verify the destination before confirming. If you want just one copy, close your sessions and choose **one** direction:

```sh
# npm → Bun
npm uninstall -g @kriswill/pi-hand
bun add -g --ignore-scripts @kriswill/pi-hand && bun run pi-hand --setup
```

```sh
# Bun → npm
bun remove -g @kriswill/pi-hand
npm install -g --ignore-scripts @kriswill/pi-hand
```

Reopen your shell and run `pi-hand --version` and `pi-hand --self-test`. Both installs use the same Pi profile by default. Removing the global package does not remove that profile or its sessions. On 0.1.2, use `type -a pi-hand` in Bash or `Get-Command pi-hand -All` in PowerShell instead of `--doctor`.

### Using both interfaces

The default prompt identifies the standalone harness as pi-hand, built on Pi. In `pi --hand`, it identifies Pi with the pi-hand profile. Your custom or forced system prompt still takes precedence.

The standalone client uses its bundled extension under separate internal names. You can keep `npm:@kriswill/pi-hand` installed for `pi --hand`. In the standalone terminal, `/hand` and `/context` use the bundled copy. Pi still decides which other extensions and project settings to load.

If both a checkout and a catalog copy register `--hand`, updated public copies skip registration in the standalone terminal. If two older copies still conflict at startup, press Enter to cancel or type `yes` to retry once with `--no-extensions`. This keeps the bundled profile but disables other extensions, including MCP and any extension-based safeguards. It does not edit Pi settings. For a permanent fix, check `pi list` and your user and project `settings.json` for duplicate pi-hand sources. Keep only the one you want for `pi --hand`. `pi-hand --doctor` flags common checkout/catalog combinations without running extensions. It cannot predict project trust or every extension filter.

## Connect a provider

The installed client runs as `pi-hand` (PowerShell: `pi-hand.cmd`) and includes its own Pi runtime. No global Pi is needed. From a [source checkout](RELEASE.md), run `./pi-hand` with Bun and `pi` on PATH instead.

Existing Pi profiles and [provider environment variables](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/docs/providers.md) work as before. With no model selected, use `/login` in a fresh empty session. Type to filter by provider name or ID, model family or sign-in method (for example `github-copilot oauth`, `Gemini` or `subscription`). **Saved** marks a method stored in Pi’s profile, not a verified connection. Choose **Anthropic Claude Pro/Max** to sign in through your browser with a Claude subscription, or **Anthropic API key** for a [Console key](https://console.anthropic.com/settings/keys). ChatGPT uses browser sign-in; OpenAI and Google also have API-key options. Press Esc to dismiss. The client closes its empty RPC session, lets Pi’s `auth login` command take over the terminal and reopens with the same options. Only enter keys at Pi’s hidden prompt, never in chat. Pi manages its own credential store.

Use `/model` to select a model, then `/status` to check your selection locally. Neither verifies account access with the provider. After Ctrl+C or an empty model list, check your Pi profile and retry `/login`. With existing work, open a fresh session in another terminal to sign in, then restart the original client. The picker reads the local `pi auth login` registry, not just providers with available chat models. External-only entries explain setup instead of starting login. Providers registered only by interactive extensions are outside this CLI registry; use Pi directly for those, logout and trust settings. A source checkout uses its SDK version for discovery; keep `pi` on PATH at the matching version.

### Model preference

In the standalone client, choosing a model with `/model` also sets the default for future pi-hand launches after Pi accepts the selection. This does not change Pi’s own defaults. Launches with `--model`, `--provider`, `--session`, `--continue` or `--no-session` neither read nor update the preference. The demo ignores it too. Use `--provider NAME --model ID` together to select a provider explicitly. `--thinking LEVEL` applies to the restored model for this launch only. If Pi cannot honor it, check the displayed level or use `/effort` before sending a prompt.

If the saved model is unavailable, check `/status` before sending a prompt. Choose another model with `/model` or reconnect with `/login`. To reset the preference, remove only `pi-hand-model.json` from the Pi agent directory (`~/.pi/agent` or `PI_CODING_AGENT_DIR`). It contains just the provider and model IDs.

## Settings

pi-hand works without a settings file. In a trusted, saved session with Bash, the default prompt and [editable context](EXTENSION.md#usage-and-context), the model sees a short reference to the `pictx` commands this session offers. It is part of the system prompt in each request. It adds no tool call, message or history entry, and it grants nothing: edits and recall keep their own approvals. `pictx system-prompt` in Bash prints it. It also makes the model responsible for setting aside output it no longer needs, and says that only Pi or you, with `/compact`, can compact the session. A launch with `--hand-telemetry` also explains the [context signals](M2.md#context-signals). `first-call` and `off` leave out these instructions, but not a counter line you asked for. `--hand-read-only` does not use these settings, so there `first-call` and `off` do not remove the compaction rule.

To change it, use [`config set`](#change-a-setting), or create `~/.config/pi-hand/config.toml` (on Windows, `%APPDATA%\pi-hand\config.toml`):

```toml
[pictx]
guide = "inline" # inline | first-call | off
introduction = "Retain the measurements you still need."

# Reminders are off unless you list them, and need active telemetry.
# Keys are context percentages.
[pictx.reminders]
"40" = "At a natural break, review earlier results with pictx."
"80" = "Before more large reads, use pictx to review earlier results."
```

- `inline` is the default. `first-call` asks the model to run `pictx` first instead; it is a request, not an enforced call. `off` keeps only the fixed protections, which appear in every mode.
- Every key is optional. These settings change no tool, edit mode, recall or approval. Those [for each launch](#set-once-what-would-need-an-option) can.
- **Unknown tables and keys** are ignored, so a file for a later version works too. `pi-hand config show` names them at the file, and the session warns once, so look there for a typing mistake. For your personal or selected file it does so even where the model gets no guidance, for example in a folder without trust. They never reach the model. A known key with a wrong value is still an error, and so is anything but a percentage in `[pictx.reminders]`. pi-hand 0.7.0 and earlier refuse a file with an unknown key, `[client]` included, and do not start.
- **Limits:** 8 KiB, up to 12 whole percentages (1–99), and one line of up to 240 characters per text. Text may mention pictx but not name its commands. It must be fully visible: control characters, characters that draw nothing and blanks other than an ordinary space are refused, and the error names the code point. Some emoji contain one, usually `U+FE0F`; use an emoji without it. Do not put secrets here: your wording is sent to the model.

Run `pi-hand config show` to see which files are used or ignored and why, where each value comes from and a 12-character identifier. It never prints your wording, contacts a model or starts a session. It predicts from saved trust and approvals; compare its identifier with `/hand` in the session.

### Change a setting

From the release after 0.7.1, a command reads or changes one setting:

```sh
pi-hand config get edits          # prints only the value that applies in this folder
pi-hand config set edits confirm  # changes your own file
pi-hand config unset edits        # takes the value out again
```

| Name | Values | Built in |
| --- | --- | --- |
| `guide` | `inline`, `first-call`, `off` | `inline` |
| `introduction` | text in quotes | a short sentence |
| `wasm` | `on`, `off` | `off` |
| `telemetry` | `on`, `off` | `off` |
| `feedback` | `on`, `off` | `off` |
| `edits` | `auto`, `confirm`, `off` | `auto` |
| `strategy` | `passive`, `selective` | `passive` |

- With `wasm`, `telemetry` and `feedback`, `true` and `false` work for `on` and `off`. For these three, `config get` always prints `on` or `off`; the file and `config show` say `true` or `false`.
- `config get reminders` prints one line for each level. To change reminders, edit the file.
- `set` and `unset` change your personal file, or the one that `--config` or `PI_HAND_CONFIG` names. They say which file, and where a project’s value wins in this folder. They never change a project’s file. A change applies from the next start; `guide` and `introduction` also apply in open sessions that use the file, from your next message.
- Only that one value changes. Comments, order, line ends and unknown keys stay. `unset` also keeps a comment that stands behind the value. A missing file is created with its folder, for you only.
- A file that pi-hand [would not read](#which-file-applies), a read-only one, one with a second hard link or another owner, and one that something else changes at the same moment stay as they are. Then, and if pi-hand does not understand the file well enough, it says what to add or replace by hand. That is the way with NixOS and Home Manager, where the file is a link.

### Set once what would need an option

From the release after 0.7.1, four settings under `[client]` stand for an option at every start, in both clients:

```toml
[client]
telemetry = true   # as --hand-telemetry
feedback = true    # as --hand-feedback
edits = "confirm"  # as --hand-confirm-edits; "off" is --hand-read-only
strategy = "selective"  # as --hand-strategy selective
```

- An option about the same subject wins for one launch: `--hand-telemetry` or `--no-hand-telemetry`, `--hand-feedback` or `--no-hand-feedback`, `--hand-auto-edits`, `--hand-confirm-edits` or `--hand-read-only`, and `--hand-strategy`. With `--hand-pictx`, `strategy` does not apply.
- The resume command printed on exit repeats which of these options you typed, not those from your settings.
- As with `wasm`, a project’s file cannot set them, also if you name its `.pi-hand/config.toml` with `--config` or `PI_HAND_CONFIG`, and they do not change the identifier of `config show`.
- The model can edit context without a saved session too. So `--no-session` reads `edits`, and nothing else, from your personal file. If that file is broken, it does not start, unless you add one of the three options for edits. In a launch [with settings off](#launchers-and-the-project-folder) no file is safe to read: `edits` does not apply, and the session says so at your first message. `--demo` ignores all four. It has a scripted model in a temporary folder, and approves the one clean-up in that script by itself.
- They are for pi-hand’s own launcher. Pi with the extension does not read them.
- pi-hand 0.7.0 and earlier refuse a file with these names and do not start. 0.7.1 ignores them and says so, so `edits` does not protect you there.

### Large outputs

From the release after 0.7.1, you can choose how the model treats large outputs of its commands:

```sh
pi-hand strategy            # which one is in use, where it comes from, and both
pi-hand strategy selective  # changes your own file, as config set strategy selective
```

- **`passive`** is built in. The model tidies up between tasks, if it expects that to pay.
- **`selective`**: below each successful output of about 1,000 tokens or more, the model reads its size and that of the context, in tokens. It judges what the current work needs of it. If most is noise, it starts its next command with `pictx drop`, or with `pictx keep TEXT` and the facts that still matter, and tries a narrower command below. After the facts comes one line that is exactly `pictx run`, and the command stands below it. What is above that line never runs; without the line, no command runs. This works at once, in the middle of a turn. Only the output is replaced; the command stays.

You do not see the line with the size: it is not in the chat, in what you copy or in the saved output. The original stays in the session. `/hand context undo`, the Studio and `pictx restore ID` bring it back, as with other edits. pi-hand 0.7.1 and earlier do not know these edits. Opened there, all edits of the conversation can stop applying, also those you made by hand, and after a finished turn a dropped output is left out together with its command. This lasts until you open it with a newer version again; nothing is lost.

If an output cannot be edited, for example because the command failed, its reply had several commands or you have changed it yourself, the model reads why in one line, and its next command still runs. While [edits](#set-once-what-would-need-an-option) are on `confirm` or `off`, in a folder without trust, and where nobody can answer questions, the model gets only the size and the advice to use narrower commands. The setting `guide` does not change any of this. `--hand-strategy selective` or `--hand-strategy passive` chooses for one launch.

### Choose the client

To start the preview of the next client without typing `--wasm`, add this to your personal file:

```toml
[client]
wasm = true
```

- `--wasm` or `--no-wasm` on the command line comes first, then the file, then today’s client. The two options exclude each other.
- It counts in your personal file and in a file chosen with `--config` or `PI_HAND_CONFIG`. In a project’s `.pi-hand/config.toml`, `[client]` is ignored, also if you name that file, and pi-hand says so: a project does not choose your client.
- `--no-session`, `--demo` and a launch with settings off do not read this setting, so they start today’s client unless you add `--wasm`. `bun start` in a checkout ignores the setting too.
- With `wasm = true`, a session that you started with `--no-wasm` prints a resume command with `--no-wasm`.
- It does not change the identifier, approvals or what the model sees.
- pi-hand 0.7.0 and earlier refuse a file with `[client]` or any other unknown key and do not start. Remove them before you go back to one of those versions.

### Which file applies

| Start | Settings |
|---|---|
| `pi-hand --config PATH` | Built-in values plus **only** this file |
| `PI_HAND_CONFIG=PATH pi-hand` | The same, when `--config` is absent |
| `pi-hand` | Built in, then your personal file, then the project’s approved `.pi-hand/config.toml` |

- **Personal file:** `$XDG_CONFIG_HOME/pi-hand/config.toml`, or `~/.config/pi-hand/config.toml` when that variable is unset or relative. A broken personal file stops the launch before Pi starts, even for sessions that would not use these settings (for example `--hand-read-only`, `--hand-pictx` or `--no-tools`), but not one with a selected file. With `--no-session` it does so unless an option [decides about edits](#set-once-what-would-need-an-option). So does a `~/.config` that pi-hand cannot read. Fix or remove the file, or select a valid one with `--config` or `PI_HAND_CONFIG`.
- **Project file:** only in the folder where you start pi-hand. Parent folders are not searched. It applies only while the session works in that folder: a session resumed or switched to from another folder runs without it.
- **Selected file:** a relative path starts at the folder where you ran the command. The printed resume command repeats the file; for a project’s file it is left out if the path leads to another folder than at the start. `PI_HAND_CONFIG` set to nothing stops the launch; unset it instead. A selected file needs a saved session, so `--no-session` refuses it. The demo reads no settings, and `--no-session` only `edits` from your personal file.
- **Merging:** each key overrides separately, except that a `[pictx.reminders]` table replaces **all** inherited reminders. An empty table turns them off.
- **Safe files only:** personal and selected files must be regular files, not links, that other users cannot change. For personal settings and private state, you must also own the directories from your home (or external configuration or state root) down, and other users must not be able to write to them. With umask 002, check both files and directories. Run `chmod go-w` on the affected file or named directory if it should be private; do not change shared directories. Home Manager makes links; use `--config` with the link’s target. [Windows](WINDOWS.md#settings) has different rules.

### Project settings need two decisions

Pi must have a saved trust decision for the folder or one of its parent folders; the nearest one counts. Trust by default does not. Without a decision, the session tells you, and `pi-hand config show` prints what to run in that folder. For an npm or Bun install, that is the full command for the Pi that pi-hand brought along, with the same runtime and Pi profile, so you need no separate `pi`. If a path in it contains a character that a terminal could misread, `config show` says so instead of printing it: install pi-hand, or keep the Pi profile, under a plain path. From a source checkout or the Windows ZIP, run your own `pi`. In Pi, use `/trust`, choose **Trust** and quit. It applies from your next message. It is also saved when you choose **Yes, and remember it** in pi-hand’s [question at startup](#trust-a-folder), which does not ask about a folder that has only pi-hand settings. You must then approve the exact contents, shown before the first request:

- **Yes** uses the file. If the approval cannot be saved, or the file changed while the dialog was open, pi-hand says why, sends nothing and returns your text and images.
- **No** still sends your message with your other settings. Until a new session, the last version you declined is skipped without asking. Any other version asks, unless it is the one you last approved.
- **Esc**, a closed dialog or a timeout sends nothing, returns your draft and images, and asks again on the next send.

An approval taller than the terminal cannot be answered until you enlarge the window. Removing Pi’s trust applies from your next message.

Approvals and reminder markers live in `$XDG_STATE_HOME/pi-hand` (default `~/.local/state/pi-hand`), never beside a settings file. Delete a file under `approvals` there to withdraw that approval.

### While a session runs

The chosen files stay fixed. pi-hand rereads them when you send a message to an idle session and keeps one snapshot for that whole run. An invalid edit keeps the last valid settings and warns once; `/hand` marks them `latest edit invalid`. A project file whose trust or approval is gone is dropped even then. If a session has never had valid settings, nothing is sent and your text and images return to the editor.

The reference lists what the session offers. A queued message or a declined edit does not change it, so the system prompt stays the same; the edit commands are refused until edits are possible again. A changed guide or introduction, trust, tools or model can alter the system prompt and may cost cache reuse.

When you resume a session under a different profile, with a model that accepts system messages mid-conversation, pi-hand replaces each superseded preamble of its own that carries access hints or a guide. It does so in the request copy, with the fixed protections. Plain development preambles from `bun start` are replaced too. Plain installed ones, for example from a `--no-tools` session, stay. Saved history is unchanged. This may also cost cache reuse once. Sessions saved by 0.4.0 or earlier may keep their old hints.

### Reminders

Results become eligible only after a later message from you. During one long task, a cue is therefore usually a request to keep reads narrow, and its level is still used up. After switching branches in a session, a level reached on the other branch stays silent.

Milestones require active per-call telemetry, which is off by default, and a compatible model: start with `--hand-telemetry`, or use `/hand telemetry on` until the next reload or session change. Pi’s estimate is not an edit target. The first reading establishes a baseline. A jump uses the highest new level, not a backlog. Insufficient headroom, disabled compaction, no eligible originals or a paused edit path substitutes a narrow-read cue. While configured, cues replace overlapping simple pressure prompts, not reserve checks. Each reached configured level (including skipped levels) claims a private empty file in the personal state directory before dispatch. The hash scopes it to session, latest compaction entry and level. Branches sharing a session and compaction share claims conservatively. Reopening, dips and retries cannot replay a claimed level while these files remain. They persist until removed; no automatic cleanup. A failed claim skips the cue. If telemetry is off, the model or prompt is incompatible, or a private marker cannot be written, pi-hand warns locally once per session. Already claimed levels stay silent. This is at-most-once scheduling, not proof the provider received anything.

### Launchers and the project folder

Bun reads `.env` and `bunfig.toml` from the current folder before a program starts. The installed `pi-hand` command turns that off for itself and for the Pi process it starts, so a project cannot redirect your settings, state or Pi profile. The `./pi-hand` script turns it off only for itself. If you run Bun on the installed file directly, pass `--no-env-file --config=/dev/null` as in the [update command](#updates). Without them the session starts with settings off and no reference, and tells you why; `--config`, `PI_HAND_CONFIG` and `config show` are refused. pi-hand cannot undo environment changes Bun has already made in such a start.

From a source checkout, `./pi-hand` starts the `pi` on your PATH. If that is a Bun program that reads the project’s `.env`, the project still cannot supply approvals or saved trust: pi-hand decides both locations before Pi starts, and leaves the project file out if that Pi uses another profile folder. It cannot stop such a `pi` from obeying the project in other ways. A `bunfig.toml` can run code inside it before pi-hand loads, and an `.env` can point it to another Pi profile. In folders you do not trust, use the npm client or a `pi` that runs on Node.

## Updates

The installed client checks public npm tags once at startup and shows newer versions in the idle footer. `/update` checks again without installing anything, sending credentials or calling the model. The demo and extension never check. Source builds check only on request.

Close all sessions. With [multiple installations](#switching-between-npm-and-bun), use the absolute path to the intended launcher instead of relying on PATH. For a single standard global install, run `pi-hand --update` (`pi-hand.cmd --update` on Windows with npm). If a Bun install was never [set up](#bun-global-installs) and Node is missing, start the updater with Bun:

```sh
bun --no-env-file --config=/dev/null "$(bun pm bin -g)/pi-hand" --update
```

Check the installer, destination and exact version. Type `yes` to install or press Enter to cancel. The updater disables lifecycle scripts and verifies the new launcher. Restart pi-hand yourself. There is no automatic rollback.

- **Bun self-update** requires `~/.bun`, `~/.cache/.bun`, `$XDG_CACHE_HOME/.bun` or an absolute `BUN_INSTALL`. The updater looks for Bun in `${BUN_INSTALL:-$HOME/.bun}/bin` at the NixOS system path or in `/usr/bin`, not on PATH. Without a Bun there, upgrade manually. After any manual upgrade below, run `bun run pi-hand --setup`. For cache installs on 0.2.0 or 0.2.1, verify `bun pm bin -g` points to the intended directory and run `bun add -g --ignore-scripts @kriswill/pi-hand@latest`. The updater uses public npm in a clean environment, not your personal registry configuration. For 0.1.2 and earlier, Windows or a custom Bun layout, upgrade manually with `bun add -g --ignore-scripts @kriswill/pi-hand@latest`.
- **npm** needs Node’s adjacent npm CLI and the public registry. For split Node/npm installs or RC.4 and earlier, use `npm install -g --ignore-scripts @kriswill/pi-hand@latest`.
- **System-wide npm installs** on Linux and macOS (for example under `/usr`): if you cannot write there, `--update` asks nothing, changes nothing and prints the `sudo npm install` command if that can help. pi-hand never runs sudo itself. The command names the install’s prefix, because npm can use another one under sudo. On a read-only file system, or if the path cannot be shown safely, it names no command: use your original installer. If npm or Bun fails, you see a known error code or the exit code. For `EEXIST`, see [the short name `ph`](#the-short-name-ph).
- For linked checkouts, local dependencies, ZIP installs or custom registries, use your original installer. If an update fails, check `pi-hand --version` before retrying.
- Both installers default to `latest`. Set `PI_HAND_UPDATE_CHANNEL=next` in the session and upgrade shell for prerelease checks. `next` can lag behind `latest`; the updater never downgrades.
- Set `PI_HAND_NO_UPDATE_CHECK=1`, `PI_OFFLINE=1` or `PI_SKIP_VERSION_CHECK=1` to disable all checks, including `--update`.

## Commands

From the release after 0.7.1, the first word after `pi-hand` or `ph` says what to do. Without a word, pi-hand starts a new session in this folder. `pi-hand help` shows all of this on one page.

| Command | The same as |
| --- | --- |
| `continue`, `c`, `-c` | `--continue`: go on with the latest session |
| `resume ID`, `r ID`, `-r ID` | `--resume ID`: open a saved session |
| `resume`, `r`, `-r` | a new session that opens the list of `/resume` |
| `login` | a new session that opens `/login` |
| `wasm`, `w` | `--wasm`: the next client. `continue`, `resume`, `login`, `demo` or options can follow: `wasm resume ID`, or `w r ID` |
| `demo`, `doctor`, `self-test`, `update`, `setup` | the option with that name |
| `setup herdr` | `--setup=herdr`: put pi-hand into the + menu of [the herdr app](#the-herdr-app) |
| `icon` | `--icon`: print the path of pi-hand’s icon |
| `completions`, `completions SHELL` | [Tab completion](#tab-completion) for bash, zsh, fish or PowerShell |
| `version`, `-v` | `--version` |
| `config`, `config show` | `config show`: your settings and where they come from |
| `config get NAME`, `config set NAME VALUE`, `config unset NAME` | [read or change one setting](#change-a-setting) |
| `strategy`, `strategy NAME` | show or choose [how the model treats large outputs](#large-outputs) |
| `help`, `-h`, `--help` | the short page |
| `help flags` | the options, as `--help` printed them before; without `--icon` and `--setup=herdr` |

`resume` without an ID and `login` open their list once, as soon as the client takes commands. A question that comes first, such as whether to trust the folder, waits for your answer. Esc closes the list and leaves you in the new, empty session. If you have already begun to type, paste or attach something, nothing opens, and a line says what to type later. Both start a new session, so they refuse `--continue`, `--session` and `--resume`, and `resume` also `--no-session`.

Options change one launch. They follow the command: `pi-hand resume ID --model X`, `pi-hand config --config PATH`. A line that starts with an option means what it did in earlier releases. `bun start` and the `pi-hand` script of a checkout take the same commands.

A mistake prints a line or two on the error output, ends with exit code 1 and starts nothing. A typo gets a suggestion: `Unknown command: updtae. Did you mean "update"?` An install from source (`install.sh`) has no `self-test`.

In a terminal the help has colors: commands in your [highlight](#theme-and-highlight), which is darkened for a light terminal only if your saved theme is light, or if it follows the system and the terminal sets `COLORFGBG` to a light background. Without a terminal, or with `NO_COLOR`, it is the same text without them.

### The herdr app

From the release after 0.7.1, `pi-hand setup herdr` puts pi-hand, with its icon, into the + menu of the herdr app. Run it on the computer where the app runs. The app lists pi-hand only if it finds the `pi-hand` command.

It works in `$HERDR_APP_HOME`, or else in `~/.config/herdr-app`. It copies the icon to `my-icons/pi-hand.png` there and adds this under `"programs"` in `programs.json`:

```json
"pi-hand": { "name": "pi-hand", "icon": "my-icons/pi-hand.png", "tint": false, "run": ["pi-hand"] }
```

- You see both changes first. Only `yes` or `y` makes them. Without a terminal nothing changes, and it prints what to do by hand.
- Everything else in the file stays as it is. If `programs.json` is a link, the file that it leads to is changed.
- If you already have an entry `pi-hand`, your fields stay and only missing ones are added. If another picture is at `my-icons/pi-hand.png`, it stays if your entry names it. Otherwise the question says that it will be replaced.
- If a file cannot be written, as with NixOS or Home Manager, nothing changes. It says why and prints what to add and, if needed, the command that copies the icon.
- If `programs.json` cannot be read or is not what pi-hand expects, nothing changes. It says what is wrong. Repair that, then run the command again.

`pi-hand icon` prints the full path of the icon, a PNG of 256 × 256 pixels, for other menus and launchers.

### Tab completion

From the release after 0.7.1, Tab completes commands, options and this folder’s saved sessions, for `pi-hand` and `ph`. Add one line to the settings of your shell, then open a new one. `pi-hand completions` shows these lines too. pi-hand never changes the files itself.

In `~/.bashrc`:

```bash
eval "$(pi-hand completions bash)"
```

In `~/.zshrc`. Completion itself must be on in zsh, as for most tools: `autoload -Uz compinit && compinit`, before or after this line. Without it the line does nothing.

```zsh
eval "$(pi-hand completions zsh)"
```

In `~/.config/fish/config.fish`:

```fish
pi-hand completions fish | source
```

In the `$PROFILE` of Windows PowerShell 5.1 or PowerShell 7 on Windows. [How to open it, and what to do if Windows does not run scripts](WINDOWS.md#tab-completion):

```powershell
pi-hand completions powershell | Out-String | Invoke-Expression
```

After `resume`, Tab offers up to 50 sessions, the latest first. zsh, fish and PowerShell show the title and age of each, bash only the IDs. In a folder with very many sessions, some can come without title or age, or out of order. In bash 3, which macOS brings, file paths after `--config` and `--session` are not completed. Inside double quotes, bash leaves out file names with `$`, `` ` `` or `!`, which would mean something else there.

At Tab the shell asks the pi-hand that you typed, so there is nothing to renew after an update. That only reads the saved sessions: no network, no settings, nothing written. It works for a name on PATH or an absolute path, not for `./pi-hand`, which could belong to the project that you are in. If `ph` is another program when the shell starts, or an alias, a function or a completion of your own, only `pi-hand` gets completion. In PowerShell, a completion of your own for `ph` has to be [registered after our line](WINDOWS.md#tab-completion).

## Start and stop

- `./pi-hand --demo` uses a disposable home, project and loopback provider. Watch the chart, expand the failed Bash check with Ctrl+O, and follow the streamed Markdown diff. The demo plays without input. After the repair it automatically confirms one exclusion of the synthetic 300-row width trace. Only the disposable demo approves by itself. By default, the model edits its context in real sessions without asking. The setting [`edits`](#set-once-what-would-need-an-option), `--hand-confirm-edits`, `--hand-read-only` and the experiment `--hand-pictx --hand-proposals` change that. The animation uses estimated message tokens from the committed edit, not provider usage. The demo checks the next request before reporting the result.
- Pi then compacts the conversation. The demo checks for the summary in the next request and shows a before/after width graphic and retests the sample footer at 32, 40 and 80 columns. Each verified row gets a ✅ Pass. The commands and compaction are real; the model replies, summary and usage that triggers compaction are scripted. No live account is needed. On true-color terminals without native graphics the demo can show a PNG thumbnail. Press Esc to interrupt, type `demo` when idle for a fresh disposable session, `/status` for usage or `/quit` to exit.
- `./pi-hand` uses your Pi installation, credentials, active extensions and session settings. The client sends no startup prompt. Normal prompts may incur costs and may execute commands. `--hand` is not a sandbox. There is no implicit `--approve`. Use `/login` for supported providers.
- <a id="trust-a-folder"></a>**Trust a folder:** if Pi finds settings, skills or extensions that belong to the folder and has no decision for it, pi-hand opens with a question and starts Pi when you have answered. **Yes, and remember it** trusts the folder and the folders in it, and Pi saves that. **Yes, for this session** saves nothing. **No, continue without trust** leaves those resources out. Choose with ↑↓, `j` and `k` or a number and press Enter, or click. It starts at **No**, and Esc or Ctrl+C quits. Without trust, the model cannot show pictures in the chat, among other things. If you name a session of another folder, the question is about that folder. An answer never holds for other folders that the session moves to; Pi leaves out their resources until you trust them. pi-hand does not ask if a decision for the folder or a parent is saved, or if Pi’s `defaultProjectTrust` is `always` or `never`. To save a “no” or change a decision, use `/trust` in Pi. If you have an extension that decides about trust itself, pi-hand cannot know and asks anyway: your answer then counts for this session, and later the extension decides again.
- `./pi-hand --wasm` starts a preview of the next client, which is written in Blood and runs as WebAssembly inside the same Node or Bun. Sessions, settings and sign-in are shared with today’s client, so you can go back and forth. The printed resume command opens the same client. If the preview cannot start, it says why and does not open today’s client instead. To start it without the option, [set it as your default](#choose-the-client); `--no-wasm` then starts today’s client for one launch.
- `./pi-hand --wasm --demo` plays the same demo in that client. Any key stops it, and `demo` plays it again.
- With `--wasm`, a display formula can have color: `\textcolor{red}{x}` or `\color{red} x`. Red, orange, yellow, lime, green, teal, cyan, blue, violet, purple, magenta, pink, brown and gray are shades made for your theme: readable on its background, a little closer to your highlight, and the one nearest to it is your highlight itself, unless another color would be too much like it. Other colors, such as `\textcolor{#336699}{x}`, stay as written. A copied PNG or SVG has such shades too, and copied LaTeX keeps the names. A symbol in a sentence or a table has the color of its formula. A display formula that cannot be a picture is text without color.
- With `--wasm` in herdr, copying a picture or a formula as PNG asks for the computer whose clipboard should get it. herdr passes copied text on to whoever looks, but no pictures, and does not say who looks. pi-hand first has herdr run a small check on every computer that it is connected to: whether pictures can be put on its clipboard, and whether the Herdr app is open there. The check changes nothing and does not read the clipboard. The list leaves out computers without a clipboard that herdr can reach, such as a server, or a Mac where herdr runs as a system service. Those with the app open come first, and among them the one you used last. One that takes longer than 1.5 seconds stays in the list as “did not answer”. The list ignores Enter for its first half second, and if something else has opened meanwhile, nothing is copied. On Linux a copy needs a systemd user session and `wl-copy` or `xclip`.
- With `--wasm`, a session that you open again shows how long each run took, unless its history is very long.
- With `--wasm`, `md ⧉` and `table ⧉` copy formulas as GitHub reads them: one that stands by itself becomes a `math` code block, and one in a sentence stands between dollars, with backticks inside them where Markdown would misread it. Everything else stays as the model wrote it.
- `./pi-hand help flags` lists supported flags (`--help` in 0.7.1 and earlier), including `--continue`, `--resume ID`, `--session PATH`, `--no-session`, `--provider`, `--model`, `--tools`, `--no-tools`, `--no-extensions` and `--no-mcp`. Some options affect other extensions and permissions: choose them deliberately.
- [Atomic housekeeping](M3.md#atomic-housekeeping-standalone-client) combines up to 12 exclusions and summaries into one reversible decision.
- Errors wrap inside the transcript rail. Consecutive identical errors share one entry with a repeat count.
- Model edits appear on the transcript rail with the estimated token change and the save notice, including `/hand context undo`.
- [Grouped exclusions](M3.md#grouped-exclusions-standalone-client) are available by default. Use `--hand-confirm-edits` to preview edits instead of applying them automatically, or `--hand-read-only` to block model edits and recall. The setting [`edits`](#set-once-what-would-need-an-option) does either at every start, and `--hand-auto-edits` undoes it for one. The standalone launcher preserves these choices through development reloads and printed resume commands. Printed resume commands also preserve explicit `--hand-pictx` mode and its experiment flags. For the explicit experiment use `--hand-pictx --hand-proposals --hand-batch`. The experiment requires typed approval. Operator restore works without the flags.
- `--hand-strategy passive|selective` chooses [how the model treats large outputs](#large-outputs) for one launch. `instructed`, `pressure-aware`, `size-aware`, `adaptive` and `actionable` select experimental [review guidance](M3e.md#review-guidance): add `--hand-feedback --hand-pictx` to activate it. Proposals remain a separate choice. `selective` does not go with `--hand-pictx`.
- `pi-hand --hand-telemetry` and `bun start --hand-telemetry` send [per-call branch counters](M2.md#m2c--per-call-telemetry) to compatible models in trusted projects. They are off by default. Reloads keep an explicit `--hand-telemetry` or `--no-hand-telemetry`. `/hand telemetry` checks availability. `/hand telemetry on` and `/hand telemetry off` override the launch setting only until session replacement or reload. On a default launch, that means **on resets to off**.
- `./pi-hand --hand-feedback` enables [Bash feedback](M2.md#m2b--optional-model-feedback). When per-call telemetry is active, the estimate appears only in telemetry; strategy guidance can still appear on Bash results. `--hand-feedback` without `--hand-telemetry` shows the Bash estimate alone. Neither flag changes `/status` or `/hand stats`.
- Enter `/quit` or `/exit` to restore the previous shell screen without printing the transcript. These are the only quit controls on Windows. While [prompts are held here](#waiting-prompts), pi-hand asks you to deal with them first. On other platforms, Ctrl+D on empty input also quits. For a saved project conversation, a clean exit prints a command like `pi-hand resume deadbeef` or `bun start resume deadbeef` (with `--resume` in 0.7.1 and earlier). It says `ph` if you typed that, if `ph` comes first on your PATH and if it starts this copy. Where pi-hand cannot know what you typed, it says `pi-hand`: on Windows, and in Bun if your shell does not set `$_`, such as fish, or if `/bin/sh` is Bash, as on macOS, after `--setup`. Run it in the same project and Pi profile. The short ID is the last eight hex digits of Pi’s session UUID, extended as needed for uniqueness. You can also pass the full dashed UUID to `--resume`. In PowerShell, installed launcher hints name the `.cmd` launcher explicitly. Missing or ambiguous IDs are rejected rather than opening another project or guessing. Custom files and sessions without a unique short ID keep the quoted `--session PATH` form. The hint preserves live source mode and explicit `--hand-telemetry`, `--no-hand-telemetry`, `--hand-confirm-edits`, `--hand-read-only` and `--hand-feedback` flags, and `--hand-strategy` with `passive` or `selective`. With `--hand-pictx`, it also preserves that mode and its experiment flags. It retains `--no-tools`, `--no-mcp`, `--no-extensions` and safe `--tools` lists. Unsafe tool lists suppress the hint. Reapply your model and any other options not shown. No hint is printed for the demo, `--no-session`, empty or missing files, unsafe path characters, failed shutdown or an unresolved session change.
- Esc aborts a run. The app asks Pi to abort outstanding work and closes RPC input. After three seconds the client requests termination; after five it forces exit and reports a failure. This does not undo prior commands.

## Command discovery

Type `/` to browse up to eight commands at a time. Names match case-insensitively: exact, prefix, then substring. ↑/↓ move, Tab completes, Enter runs an exact or deliberately selected command. Unselected partial names complete first except for help and status. On Windows and WSL, [Ctrl+Q](WINDOWS.md#follow-ups-and-new-lines) during a run queues a template or skill only if you typed its exact name. Esc dismisses the menu without dropping the draft. `?` on an empty line toggles shortcuts. `/help` groups the same catalog, including commands Pi reports; prompts and skills can invoke a model. `@` [finds a file](#find-a-file).

Comparison with the 25 commands in FreeHand 0.1.5, in an isolated local session:

- Conversation: `/clone` copies the whole conversation into a new session at once. `/fork` first asks how much: all of it, or what came before one of your prompts. See [Forks](#forks). `/context` opens the [working context inspector](#review-working-context). `/diff` and `/undo CODE` are opt-in file controls, not conversation undo. `/copy` opens the local clipboard picker. [`/compact`](#compact-the-conversation) summarizes earlier messages. `/thinking` and `/export` are not built in here. Context undo does not revert files.
- Session: `/new`, `/rename TITLE`, `/status`, `/quit` (also `/exit`). Use `/resume` for project sessions, `--resume ID`, `--continue` or `--session PATH` at startup. Before `/new`, `/fork`, `/clone` or `/resume`, send staged images or remove them with `/detach`. If a submission comes back while you are typing, the client holds it in memory. Use `/recover` with an empty editor and no staged images, then send or clear the recovered draft. `/detach` removes staged images, so attach them again if needed. Switching sessions won’t discard this work for you. If an extension switches sessions unexpectedly, the client holds your draft, staged images and any earlier held drafts in memory for the original session. Return to it on the same connection and use `/recover` once per draft. If you can’t reopen the original session, `/recover parked` explicitly imports the most recently parked draft into the current editor without sending it. If Pi had not acknowledged a submission, check the original session before resending: it may already have been accepted. `/recover discard-all-parked` permanently clears parked drafts from other sessions without importing them. Parked work blocks automatic reload and sign-in, not session switching. Exiting loses parked work.
  - In a trusted project with the default prompt, the model can name a saved session on a successful Bash call and revise its title when the topic shifts. No separate model request is made. `/status` shows the title, the session ID and, for a fork, its original. Use `/rename TITLE` to keep your own name, even if it matches the suggested one. Existing manual names stay yours after resume. Naming guidance lives in an optional Bash field, not the system prompt. After a manual rename, Pi records a Bash declaration without that field on the next turn. Providers that support in-place tool changes can reuse the earlier prefix; others may refresh their prompt cache. A custom prompt also disables the field. If another extension overrides the prompt after tool selection, pi-hand filters the outgoing declaration without editing the saved transcript. If another extension immediately replaces a suggested name, pi-hand leaves that replacement alone.
  - `/resume` shows unnamed conversations as `Unnamed` beside their ID. Browsing never requests titles or edits old sessions. A resumed conversation can get a title as you work. Text-only conversations may remain unnamed.
- Model: `/model` and `/effort` show Pi's available choices; type to filter, Enter selects and Esc cancels. `/usage` shows the session overview, not provider account limits. The overview echoes `/status` or `/usage` above the grid, locally only; neither command adds a session message. Model, effort, rename and fork changes are idle-only. Pi owns configuration and persistence.
- Setup: [`/theme`](#theme-and-highlight) changes the appearance, `/skills` lists registered skill commands and `/help` shows supported keys. Use `/login` for [provider setup](#connect-a-provider). No local `/logout`, `/mcp`, `/vim`, `/mouse`, `/init` or `/review`. A Pi extension can supply additional commands. Use Pi for other authentication and trust settings.

Pi skill expansions appear as `/skill:NAME` followed by your request. Click the row or use Ctrl+O to inspect the instructions, including on resume. This only changes presentation: Pi still sends and records the complete skill. Failed calls show validation reasons or exit status before the command. Click to see the full submitted arguments and output.

### Compact the conversation

`/compact` asks Pi to replace earlier messages with a summary from the model. Add guidance for that summary if you like: `/compact keep the test results`. You can request it even when ordinary prompts are refused. The summary request must still fit and can fail. It is one compaction, which Pi never follows with a run by itself. The summary can take more than one model request, and each can be billed.

- **Only while idle:** during a run, a shell command, a settings or session change, a reload or another compaction, pi-hand says what to wait for and keeps your text.
- **While it works** the status line says `Compacting…`, for as long as Pi takes. A prompt you send meanwhile [waits here](#waiting-prompts) and goes out once afterwards, also if the compaction fails. If prompts already wait after a Stop, the new one stays in the editor instead: send it again after the compaction, and the others follow. Drafts and staged images stay.
- **To cancel,** press Esc, or Ctrl+C except on Windows. This asks Pi to stop and can come too late; the result line says what happened. Prompts that wait here then follow your next one, which you can send once the compaction has ended. If an extension cancels, they go out by themselves.
- **The result** is one line, with the tokens before and Pi's estimate after, or Pi's own error, such as `Nothing to compact (session too small)`. If you or an extension stop it, the line says `Compaction cancelled`. An automatic compaction ends with one such line too. After a successful compaction, the footer shows `?` until the next reply.

An extension command named `compact` is not reachable here.

### Find a file

Type `@` at the start of a word to list the project’s files and folders, also after `(`, a quote, `/command` or `!cat`. Type more to narrow the list. Paths that start with your text come first, then names that start with it, names that contain it, paths that contain it, and paths with its letters in that order. Shorter paths come first in each group. The list keeps 30 matches.

- ↑/↓ move. Enter, Tab or a click takes the row and never sends the prompt. Esc closes the list and keeps your text. While a list is still being read, Enter and Tab wait for it and then do what they do with the list there. If a row is already marked, they are for that row only. Any other key cancels that. If the first list takes longer than a second, Enter and Tab no longer wait. Ctrl+Q and Alt+Enter queue the text as typed.
- A file goes in as its path and a space. A folder goes in with `/`, and the list shows what is in it. After a `/`, only what is in that folder matches. Backspace takes you back to the folder above. The `@` itself leaves the prompt. **Only the path is sent**, not the file’s contents.
- Paths with spaces get quotes, unless you typed one right before the `@`. Then you close it yourself. To search for a name with a space, type `@"` first. A path at the start of a prompt never runs as a command: `!date` goes in as `./!date` and `/etc/hosts` in quotes.
- In a Git project, the list has tracked and new files, including hidden ones, without what Git ignores. Without Git, or in a folder that a larger repository ignores, pi-hand reads the folders itself for up to a second and 50,000 entries, without `node_modules` and without following links. Nothing needs to be installed.
- `@../`, `@~/`, `@/etc/` and, on Windows, `@C:/` list that one folder. So does a Git repository inside the project. On Windows you can type `\` too; paths go in with `/`, or with `\` after `!cmd:`.
- Names with control or invisible characters or a double quote are left out, and so is a project folder named `~`. After `!`, only names made of letters, digits, spaces and `._-/~+,=@:[]` are offered, because a shell can act on others.

### Syntax highlighting

Click `md ⧉` above a completed reply to copy its Markdown, including headings and fences that are hidden on screen. `code ⧉` copies just the code, even when folded. `table ⧉` copies the Markdown table. These individual actions apply to top-level blocks. Expand a tool to copy the command or output from the corresponding row; the verified status footer is excluded. Older unmarked results retain their text. Copies use the available source, not the screen rows, so the rail, soft wraps and syntax colors stay out. Truncated output stays truncated.

`image ⧉` sends the original transcript image bytes (PNG, JPEG, GIF or WebP up to 10 MiB) to `wl-copy` on Wayland or `xclip` on X11. There is no path lookup or remote image transfer. Text uses Pi’s normal clipboard backend, including its remote terminal fallback. A check mark means the helper accepted the request, not that another application has pasted it.

No mouse? Use `/copy`, type to filter, then ↑/↓ and Enter, or Esc to cancel. The list includes completed replies, blocks, transcript images and expanded tool details; it does not fetch earlier sessions. Nothing is sent to the model.

Click a tool row or press Ctrl+O to see the highlighted command. The standalone client uses Pi’s built-in highlight.js grammars for labeled Markdown fences, expanded Bash and Python commands, and Bash command receipts. The `$` prefix keeps its usual color; `!` and `!!` are green after exit 0 and red otherwise. Simple Bash commands separated by `;` appear on separate lines under one prompt. Original and inserted lines align under the first command. Quoted text and heredoc bodies keep their semicolons. When the shell structure is ambiguous, the client leaves the remaining lines unsplit and uses Pi’s Bash colors. A short divider separates the command from its output, which is never interpreted as code. For output ending in a newline, pi-hand records a separator offset in Bash result details so the display can avoid an extra blank row before the footer. It does not change the command or result text sent to the model.

In `bash`, `sh` and `shell` blocks, the client colors leading program names and common subcommands such as `git status` and `pictx inspect`. Simple Python, Node and Bun invocations get language-specific colors inside complete heredocs and quoted `-c` (Python) or `-e` (Node and Bun) snippets. Try `./pi-hand --demo`: expand the Bash width check and compare it with the Python example in the final reply. The example is displayed, not executed. Highlighting is display-only, follows light/dark changes and falls back to plain text with `NO_COLOR` or for snippets longer than 16,384 UTF-16 code units.

## Review working context

**Edit your context. Keep your history.** The Context Studio shows what the model gets, entry by entry.

1. Open it with `/context`, with **F7** or with a click on the `context` meter. F7 and the click keep a half-written prompt. It opens when no task runs and no prompts wait.
2. Press `z` for the largest entry. Press `z` again to go back.
3. Press Enter to read all of it, and Esc to return.
4. Press `s` for a summary by the model (asks before sending), `e` to write one, or `d` to omit the entry.
5. Answer the question. It names the entry and shows the size before → after. No is the default.
6. Press `u` to undo the last edit, and `u` again to redo it. `r` restores the selected entry.
7. Press Esc to close.

**What can be edited:** each entry says it.

- **Editable:** a Bash command with its output, when it was the only command in its reply, it succeeded, and its turn is finished and not the latest. Also images that you attached to an earlier message. If a message has more than one, each says its place, such as `PNG · 800×600 · 2 of 3`.
- **Not yet:** a command or an image in the latest turn. After your next message it is editable, or says why not. With the strategy [`selective`](#large-outputs) the model itself can replace an output there. Such an entry is editable at once.
- **Protected:** stays as it is. The line below the panes says why, for example “the command failed”.
- **Conversation:** messages, replies and other text, never edited. The list shows no label for them.
- **Restorable:** changed already, for example omitted or summarized together with others. Only `r` is left, which brings the original back.

`s`, `e` and `d` answer with the same words where they can do nothing. Saved history never changes.

### Studio reference

The newest entries come first. The preview follows the selection; narrow terminals stack the panes. **Working** describes the entry as pi-hand would send it, not a prediction of the next request. An omitted result stays visible here as history. A summary replaces the output, not the command.

Rows show estimated working tokens for the whole entry, including the command that stays after a summary and parts that are not displayed. `You` marks your messages, `Local` a private receipt, `?` no estimate, and `~0` a reported zero. **Largest match** names the largest known entry among all matches, also a protected one. It leaves out local, omitted and hidden entries. Size says nothing about relevance.

Filtering keeps your selection. If the filter hides it, nothing is selected for editing until you click a match or use the arrows. **Backspace** outside search returns to where you were, once; use it before undoing an edit that hid its entry. In the list, a click on the sort label in the top border does the same as `z`. In Hive, sorting keeps focus.

| Key | Action |
| --- | --- |
| ↑/↓ or `k`/`j` · `g`/`G` | In the list, select a row · jump to first/last |
| Tab / Shift+Tab · `z` | Cycle All, Commands, Conversation, Images, Edited and Omitted · toggle working tokens ↓ / newest within each search tier (exact before fuzzy; unknown last by size) |
| `/` · Enter | Search descriptions, commands, output, messages and summaries locally · keep matches without selecting a different entry. If focus is hidden, use ↑/↓ or click a match to select it. Use quotes for an exact substring; otherwise matching characters can have gaps but must stay in order. |
| Ctrl+N/P · Ctrl+D/U · PgDn/PgUp · Home/End | Scroll preview by line, half page, page or to either end |
| Enter · `v` · `y` | Expand or collapse the preview · toggle formatted/plain text · copy original display text |
| ↑/↓ or `k`/`j` · `[` / `]` | In expanded preview, scroll · switch to previous/next entry |
| `s` · `e` · `d` | Ask for a summary · write or edit one · omit a command and its output. A reply that also has text or reasoning stays, with its command; only the output goes |
| `r` · `u` | Restore the selected original · undo the most recent edit; right after an undo it reads **Redo** and does the edit again |
| `?` · Esc | Open scrollable help · return to the previous mode, then close |

Click a filter tab, **Search**, a row, or a footer shortcut. When only one tab fits, click its label to cycle filters. Scroll the wheel over either pane or drag the preview scrollbar. Markdown, shell commands, simple source-file reads, JSON, diffs and diagnostics get formatting where recognized. Assistant tool calls display descriptions and multiline commands instead of escaped JSON. Embedded Python and JavaScript scripts use their own syntax colors when recognized. Press `v` for the plain representation, including serialized arguments but not terminal control sequences.

**Pi estimate** shows estimated context tokens against the model’s capacity. Pi can use reported usage plus estimated additions, or estimate its own session projection. Working rows show pi-hand edits at once. Pi counts an edit only with the next reported request. Until then a number such as `−9,535` or `+9,535` behind the estimate says what edits and undo changed since, also an estimate. It is missing when the change is not known, for example after omitting an image. After compaction, usage can be unknown until Pi has usable new usage data.

**History** — Press `H` (Shift+H) or click **H History** beside the List/Hive shortcut. This read-only chart is available in the idle, trusted standalone client with Bash enabled, in the session’s own project, without `--hand-read-only`. It opens on demand. If a step can’t be shown, pi-hand returns to the list and gives the reason there. If the session or its settings changed, it closes and says so. The whole view closes the same way when Pi opens another session. Each local number is a retained response in order, not elapsed time. Input tokens include fresh input, cache reads and cache writes. These are reported readings, not remaining space, cost or reconstructed requests. A checkpoint can retire older readings and renumber the rest. Omitting, summarizing or restoring a result doesn’t rewrite its recorded measurements.

- Move with ←/→, the wheel or a click. The vertical cursor and ▲ mark the selection. On short traces, each dot sits in its own clickable column; its stem measures from zero. Dense single readings use half blocks. Click selects, never opens the preview. **Home** and **End** pin the first or last reading. A long trace groups adjacent readings: ◆ marks the low and high (one diamond if they share a cell), and ┃ spans the range, not an observed path. The scale stays fixed across zoom levels. Axis numbers below the plot refer to the first response in a column. Enter zooms into the entire group. The selected reading survives a resize. Esc returns one level at a time, then to the inspector.
- **C** marks a checkpoint, **E** a verified saved edit and **?** missing input. Events after the last response are separate. Marks can be incomplete, for example when an extension hides part of a turn or a checkpoint leaves a fragment. No mark does not mean no change. Differences appear only between comparable neighbors.
- Filters and search limit previews, not the trace. When **Enter Preview** appears, one verified Bash result sits between those responses. Read its working form now, including a saved summary instead of the original. Proximity doesn’t establish cause. Page Up/Down scrolls the preview, Ctrl+U/D moves half a page, and Home/End jumps to either end. Esc returns to the chart. Copy, edit and recall are unavailable here.

The inspector covers the current branch’s working context, not other branches or pre-compaction history. System messages are absent; hidden reasoning and hidden extension messages use placeholders. Omitted entries remain searchable. Edits that the model made as a group are restored together.

### Model questions

In trusted standalone sessions with pi-hand Bash enabled, the model can pause to ask for a choice or a short answer. The **Model question** panel replaces the prompt temporarily; your draft stays intact. Click a choice, use the arrows, or press its number. **Enter sends your answer to the model** and records it in the conversation. Esc skips without sending what you typed. Questions expire after at most two minutes. Do not enter secrets. Answers are for clarification, not authorization; approvals still use their own dialogs.

### Context hive (experimental)

Press `b` or click **Hive** in `/context`. Each entry occupies one terminal cell. The oldest is at top left. The focused block turns white on dark backgrounds or black on light ones; the map takes 36–44 columns in split view, leaving the rest for the preview. Below 85 columns the preview stacks underneath. Click a cell, use the arrows, or move with `h` left, `j` down, `k` up and `l` right. Enter expands the preview. Press `?` for the legend.

- **Spectrum:** the map and strip share four colors: teal for shell and tool results, blue for chat, violet for images and amber for other entries. Click a segment or percentage to switch filters, and click the active category again for All. The strip measures matches unless you have marks, in which case it measures your whole marked set.
- **Heat:** higher contrast means more estimated tokens. In monochrome, look for denser shading. The separate header meter shows how much of the context is used, as on the prompt line. `t` switches between the working projection and the original. `z` orders by the active measure. The scale is fixed (0, 1+, 128+, 512+, 2,048+, 8,192+). The two totals read original → working. The strip breaks down the active measure by kind. These are Pi estimates, not billing or model attention. A Bash pair includes its command and result. An image counts separately from its message, at Pi’s fixed 1,200-token estimate; an omitted image still has a short marker. Private `!!` commands count as zero.
- **Find:** `/` searches locally. Nonmatches fade without moving the blocks. Arrows skip them. Tab cycles filters. Latest means the latest user message and following entries, not a guess about relevance. Locks are manual or batch decisions, not every protected item. Logs finds Bash or tool output of at least 8 KiB. Summaries shows replaced results.
- **Edit one entry:** `f` shows only entries you can change. `z` switches between branch order and largest heat first. Preview an older command, then write a summary (`e`), request a draft (`s` when available), or omit it (`d`). Older images can be omitted individually. Confirm before saving. Press `f` again for All, or use Edited and `r` to restore.
- **Compare without editing:** Space, Shift-click, or a second click on the focused cell marks it. Gold bands indicate marks. In monochrome, `#` shows focus, `+` marks and `@` both. `a` adds all current matches. Marked totals include hidden marks. `m` switches between Marked and All. Clear marks with `c` before editing or undoing. Marks never leave the inspector and are cleared when you leave Hive. Esc backs out of search, selection, and Hive in turn.

**Confirmations:** Use ←/→ or Tab to choose, then Enter to activate. Any other key, except Shift and the like by itself, goes back to No. Click either button directly, or press Esc to cancel. Only complete prompts accept input. At 80×24 a summary of 500 characters fits if it is plain text, also in Chinese, Japanese or Korean. Text with many characters that need a mark, such as joined emoji, can need more room. The notice then names a size that works. Challenge-bound batch reviews still require typed approval.

**Images:** user attachments appear separately after their message and under Images. Select an attachment to see its stored format, dimensions and decoded file size (not a token estimate). Previews are centered and fit the pane without stretching or upscaling. Click the preview or press Enter to use the full width; Esc returns to the list. Kitty terminals display a locally converted PNG preview of saved JPEG screenshots. The attachment stays in its original format. Oversized or unsupported images can fall back to a text label. The parent text still uses an image placeholder.

On older original user messages, `d` asks to omit just the selected attachment from future requests. A text marker takes its place; the message and other attachments stay. These manual edits do not remove images from Pi’s original compaction input; a new checkpoint retires edits.

**Requesting a draft:** `s` asks before sending. Check the command and output for sensitive data. Choosing **Yes** sends the selected text, with terminal controls removed, to the named provider and model in a separate, potentially billable request with a summary instruction, no tools and no other conversation messages. This requires a trusted project, a configured non-virtual model and at most 64 KiB of input. Press Esc while drafting to stop waiting and request cancellation. Cancellation does not retract a sent request or guarantee that it is free. Each reply’s reported usage counts toward `/usage`, even if you regenerate or discard the draft, unless the session or branch changed while drafting. If a provider returns no price after cancellation or failure, `/hand stats` and per-call telemetry show the known subtotal plus the number of unpriced drafts, for example `~$0.02 + 1 unreported`. Without a known price, cost stays unknown. Draft review takes the full pane. ↑/↓ scroll without switching entries. Press `a` to continue to save confirmation, `e` to edit, `g` to regenerate (asks again), or Esc to cancel.

**Summary comparison:** The final save step labels a requested draft as a model summary, even after you edit it or regenerate it, open the saved one again with `e`, undo or redo. Whoever wrote a summary first stays its author. Every confirmation names the entry and compares estimated tokens before → after, for the call (or the whole reply, if that stays) and result together (`?` means unavailable), not provider billing. It shows the complete replacement, marking ambiguous spaces with `␠`, hidden characters, literal markers and the joining parts of an emoji (skin tone, flag, family) with `⟨U+…⟩`, because terminals draw those in different widths, and words that can wrap internally with `⟦…⟧`. A wrap inside those brackets adds no space; an ordinary word break represents one space. These display marks are not saved. No or Esc saves nothing, but the text is offered again when you press `e` on that entry, until you close the Studio. After revising, `r` restores the original, while `u` returns to the previous summary.

**Saving:** a separate **Yes** applies the change to future requests. Summaries replace output only. Canceling cannot retract a sent request. Writing a summary yourself, omitting and restoring make no model requests. Manual summaries have the same limit as `/hand context summarize`: one nonblank line, up to 500 UTF-16 code units, without control characters. Model drafts also exclude format characters and line separators.

`/hand context list` still shows the text inventory with IDs and protection status.

## Running Bash yourself

Type `!` at the start of the prompt. The `›` disappears, the borders and `!` turn pink, and the footer shows who sees the output **before you press Enter**. Type another `!` to change the same draft to private mode. On an otherwise empty `!` prompt, Backspace returns to the regular `›` prompt without running anything. From `!!`, Backspace removes one `!` at a time.

```text
! shell · shared with your next message · !! runs without sharing
!! shell · not sent to the model · Pi can still save it locally
```

The hints shorten to `! shared` or `!! private` on narrow terminals and still work with `NO_COLOR`. These modes also apply to [one-command shell selectors](#choose-a-shell-for-one-command).

- `!git status` runs Bash in the project and makes the command and output available to the model on your next turn. Enter runs the command immediately, but **does not start a model turn**. The result has a rail of its own, from `╭─` to `╰─`. An output of more than six rows is folded: click it or press Ctrl+O. After a failure its last six rows stay. The last row is the exit status. The model will see the output with your next message, even if the command failed; the footer says so while you type.
- `!!git status` runs the same command but excludes the command and output from model context. The client skips editor history for `!!`. **This is not a secret channel:** Pi can still save both in the session and display them on resume. Extensions can see commands, and any files changed are still changed.

A shared `!` result enters the session immediately. If you explicitly compact the session before sending a message, Pi can include that result in the model request for the summary. Use `!!` from the start to exclude it from model context.

Run one command at a time while idle, outside the demo. Press Esc to cancel, or Ctrl+C except on Windows. Output and exit status appear when Pi finishes; this is not an interactive shell. Staged images stay attached to your next prompt. Both forms run with your permissions, independently of which tools the model can use.

### Choose a shell for one command

Use `!shell: command` or `!!shell: command`. Without a selector, Pi uses its usual shell. The selector applies only to this command, not the model’s tools or your next input. A leading `word:` is reserved for selectors; use `!bash: foo:bar` to run a literal command named `foo:bar`. Drive paths and URLs pass through.

| Example | Interpreter |
| --- | --- |
| `!bash: echo "$BASH_VERSION"` | Bash |
| `!sh: pwd` | POSIX sh |
| `!zsh: echo "$ZSH_VERSION"` | Zsh |
| `!fish: echo $version` | Fish |
| `!nu: ls` or `!nushell: ls` | Nushell (`nu`) |
| `!!pwsh: Get-Location` | PowerShell 7 (`pwsh`) |
| `!powershell: Get-Date` | Windows PowerShell (`powershell`) |
| `!cmd: dir` | Windows Command Prompt (Windows only) |

Pi still starts its usual Bash-compatible shell (Git Bash on Windows). The client quotes the script as one argument for the selected executable on that shell’s PATH. PowerShell runs without profiles or interactive prompts. A missing executable fails rather than retrying the script in Bash. Pi extensions, saved history, and the model for `!` see the expanded invocation, such as `exec sh -c 'pwd'`. The editor recalls your original `!sh: pwd` spelling. `!!` keeps the same privacy limits described above.

## Controls

| Action | Control |
| --- | --- |
| Submit, or steer an active run | Enter |
| Queue a follow-up | Alt+Enter (terminal support varies); [Ctrl+Q on Windows and WSL](WINDOWS.md#follow-ups-and-new-lines) |
| Review, cancel, edit or reorder waiting prompts | ↑ with an empty editor, or click the count ([details](#waiting-prompts)) |
| Open the [Context Studio](#review-working-context) and keep the draft | F7, or click the `context` meter |
| Copy selected text | Release the mouse after dragging (not in the prompt with `--wasm`, see below). On Windows, Ctrl+C copies it again and [does nothing else](WINDOWS.md#copy-and-stop) |
| Get back a draft cleared with Ctrl+C (not on Windows) | ↑ with an empty editor |
| Add a line | Ctrl+J, or Shift+Enter if your terminal distinguishes it from Enter (otherwise it submits) |
| Copy original content | Click ⧉ or type `/copy` |
| Expand a tool group or long script | Click its row; Ctrl+O toggles all |
| Navigate | Mouse wheel, Page Up/Down, End |
| Look around in a long prompt (with `--wasm`) | Mouse wheel over the prompt, its scroll bar, Alt+Page Up/Down. The cursor stays, and typing goes back to it |
| Select in the prompt (with `--wasm`) | Drag over it; double click for a word, triple click for a line; or Shift with the arrows, Home, End and Page Up/Down. Ctrl+Shift or Alt+Shift with ← → goes by words, Ctrl+Shift+Home/End to the start and the end. Ctrl+A selects everything |
| Cut, copy and paste in the prompt (with `--wasm`) | Ctrl+X, Ctrl+C, Ctrl+V. Typing, pasting and deleting replace what is selected. Without a selection, Ctrl+C keeps its usual meaning |
| Undo and redo in the prompt (with `--wasm`) | Ctrl+Z and Ctrl+Y (or Ctrl+Shift+Z), a word at a time. On macOS and Linux, Ctrl+Z suspends the client once nothing is left to undo |
| Delete a word in the prompt (with `--wasm`) | Alt or Ctrl with Backspace or Delete |
| Preview a local image without attaching it | `/preview PATH`, then Ctrl+P to open or Esc to cancel |
| Choose a Markdown chart from a reply | `/preview`, filter and press Enter, then review the path and press Ctrl+P |
| Add PNG, JPEG, GIF or WebP images (four maximum, 10 MiB combined) | `/image PATH` (local path, including `~/`) |
| See what was copied (with `--wasm`) | A line above the prompt says how many characters went to the clipboard, or that an image did. When you come back to the terminal with an image on the clipboard, it says so, once until you copy something else. It does not look on Windows, on GNOME with Wayland, over SSH, or in Herdr, where the clipboard may be on another computer |
| Paste a clipboard image | Ctrl+V (Wayland PNG via `wl-paste`, otherwise Pi’s native clipboard if available) |
| Review a pasted image path | Ctrl+A to stage, Ctrl+T for literal text, Esc to discard |
| Discard staged images | `/detach 2` removes image #2, `/detach` clears all, Backspace at draft start drops the newest, Ctrl+_ undoes a fresh addition ([Ctrl+Z on native Windows](WINDOWS.md#undo) and with `--wasm`) |
| Undo an edit in the prompt | Ctrl+_ or Ctrl+-; [Ctrl+Z on native Windows](WINDOWS.md#undo) and with `--wasm` |
| Recover a draft held while you were typing | `/recover` with an empty editor and no staged image; `/recover parked` for one from another session |
| Start another session when idle | `/new` |
| Session overview, including while busy | `/status` |
| Last call, run and branch accounting | `/hand stats` |
| [Manual context inventory and edits](M3.md) | `/hand context` |
| Local help | `/help` |

The standalone client distinguishes image bytes from *text* pasted by terminals such as Herdr. A bracketed paste containing one absolute path, `./` or `../` path or local `file:///` URL with a supported image suffix offers a choice. No file is opened until you select **attach** with the full path visible. The preview uses percent escapes (`%20` for a space, `%25` for `%`) so wrapping cannot hide part of a filename. Enter does not approve. Typed paths, captions containing a path and `/image` arguments keep their ordinary text behavior. If the terminal intercepts Ctrl+V or doesn't mark pastes, use `/image PATH` instead.

**Some terminals keep these keys.** Windows Terminal uses Ctrl+Shift with Home, End, ↑ and ↓, and Alt+Shift with the arrows, for itself. On a Mac, Ghostty and Herdr keep ⌘C and ⌘V, so use Ctrl there too; where a terminal passes ⌘ on, ⌘C, ⌘X, ⌘Z, ⇧⌘Z and ⌘ with the arrows work as well. Home goes to the start of the line, since Ctrl+A selects everything.

**Preview is local.** Markdown never opens a file automatically. `/preview` lists up to 12 distinct local Markdown image paths from the latest settled reply containing `![`. It skips code samples and network URLs and resolves relative paths from the launch directory. `/preview PATH` also works for local images not referenced in Markdown. Both require a separate Ctrl+P with the complete escaped path visible, and load at most 10 MiB. The preview is a local transcript row, not a Pi message. It doesn't attach the picture, replace your staged images or survive a transcript rebuild. Review the path before opening, including links outside your project.

**Local display.** `/preview` and `/image` expand a leading `~/` without running shell syntax. `/preview` still waits for Ctrl+P. In a trusted standalone session with Bash active, the model can show a requested chart directly in chat with `pi-hand:show {"path":"~/Documents/chart.png"}`. This is a Bash action, not a slash command. The path and receipt are part of the conversation. Display alone never uploads or stages pixels. In automatic mode the model can separately request the exact displayed image for one provider call without confirmation. The session keeps at most 32 recent displays and 32 MiB of base64 in memory. They expire on restart or eviction, and cannot be recalled from another model or without the original visible receipt. `/preview` stays local and never creates a recall reference. The display accepts PNG, JPEG, GIF and WebP up to 10 MiB and 16 megapixels. The action rejects explicit UNC paths and URLs. Ordinary Markdown never opens files.

**Automatic image eviction.** On a later user turn, images from completed turns become short references in model requests. Your chat and saved attachments stay intact. The model can use `pictx image ID` to reanalyze one referenced image for one request. An explicit omission in `/context` overrides this; restoring a manually omitted image keeps it included while that restore is active. `--hand-read-only` and `--hand-confirm-edits` disable automatic image handling, including display recall.

**Attachments go to the model.** Each `[Image #N]` is a local draft marker, not editable text. On narrow terminals a compact list appears above the editor. The latest image gets a thumbnail. Adding another image keeps the earlier ones and a failed addition leaves the existing selection intact. Removing one doesn't renumber the others. Add a caption and submit; Pi receives the selected images in order, not the markers or filenames. Images may be persisted by Pi and sent to a remote provider. Slash commands don't submit images. Clipboard reads can be cancelled with Esc. Recovering a held draft restores its attachments; text history alone does not. If an extension switches sessions, staged images and held drafts stay in memory with the original session. The client never automatically reads image paths from model output. Transcript images, including local previews, fit the text column and the visible chat height, leaving one row for a caption when possible. They shrink as the pane, editor or dialogs leave less space, but never grow past the original pixel size. Kitty displays fitting images at 1:1. Text thumbnails use Pi’s cell-size estimate and fall back to a label for images smaller than one cell. Staged thumbnails stay compact beside the editor (up to six rows). The standalone client displays native graphics in Kitty-compatible terminals. Pi 1.10 disables iTerm2 graphics in alternate-screen mode, so ordinary sessions there show image labels. [Windows Terminal](WINDOWS.md#windows-terminal-shortcuts-and-pictures) can show small PNG previews using colored text cells. Unsupported terminals and formats show a label instead. PNG is the most portable. Use a direct Ghostty window for graphics; tmux normally falls back to text.

Collapsed Bash failures show the final status first. When later output would hide a line beginning with `FAIL`, `FAILED`, `ERROR` or `FATAL`, the preview reserves up to two rows for the last such diagnostic and retains the end of the log. Expand for the complete result in its original order.

After handled commands the client reconciles Pi’s active messages, even for branch changes within one session. If that refresh fails, submission stays blocked. Use `/sync` to retry.

Pi extension commands returned by `get_commands` are available. Input hints are not prefilled text. The client keeps Pi’s above/below-editor widget rows separate from status entries and limits each area to six rows or a sixth of terminal height, whichever is smaller. Pi RPC exposes string widgets, not component factories or custom panels. Confirmation requires typing `yes`; Esc cancels a dialog. While a dialog is open, the normal editor, progress, staged previews and footer give it room. If the whole prompt and its input cannot fit, the client shows a resize notice and ignores typing, including Enter. Enlarge the terminal to review the full prompt or press Esc to cancel. The separate input panel is not a password manager. Use native Pi for secrets, full interactive slash commands, custom extension panels and remapped shortcuts. This client has its own fixed keys. Resume rebuilds user, assistant, Bash and tool rows, not the previous screen's timings or all Pi-specific entries. Long histories and multiple platforms still need evaluation.

### Waiting prompts

Prompts you send during a run wait in Pi. A count such as `[3 queued] ↑ review` appears above the editor. Press ↑ with an empty editor, or click the count, to take them back. If only one of your own waits and the editor is empty, ↑ returns it there with its pictures, unsent. A click does the same while Pi still holds the prompt. If pi-hand already holds it, for example because you closed the list after a Stop, a click opens a list with that one row. In all other cases a list opens and any draft stays in the editor; nothing in the list reaches the model while it is open. A prompt that an extension sends meanwhile still goes to Pi.

| In the list | Control |
| --- | --- |
| Select | ↑/↓ or click |
| Cancel a prompt | Delete, or **Remove** |
| Edit a prompt | Enter, then Enter to save or Esc to leave it as it was |
| Reorder | Alt+↑/↓, or drag ⠿. Steering prompts always go before follow-ups |
| Undo a change | Ctrl+Z, or **Undo** |
| Close and keep the changes | Esc, or **Done** |

The Esc hint says what closing does:

- **Esc done, resumes:** the rest go back to Pi in order, with their pictures. This also applies if the reply ended while the list was open, so closing the list can start the next prompt. That one gets a request of its own, even if Pi is set to send all follow-ups together.
- **Esc done, waits for your next prompt:** nothing starts. The prompts follow behind the next one you send. This applies after a Stop (Esc, **Stop**, or Ctrl+C except on Windows), and whenever you open the list while Pi is idle. The count then says `wait for your next prompt`. If prompts already wait, a new one that you send before Pi has finished stopping returns to the editor with `Not queued · Pi is stopping`; send it again a moment later.

If you stop just after closing the list, a prompt that is already on its way to Pi can still start, like any prompt that you have just sent. Input handlers of extensions run again for each prompt that goes back.

While prompts wait, in Pi or in the list, the model cannot change its own context, and `/hand context` changes wait too. If pi-hand cannot make sure of that, the list stays closed and a note says `Queue unchanged · pi-hand could not pause context changes`. The rule for prompts in Pi relies on Pi's own count, which misses a waiting prompt when an equal one starts the next run.

Sometimes pi-hand cannot tell which picture belongs to which prompt, for example if two have the same text and Pi had to resize their pictures, if the same picture waits twice beside another, or if an extension queued the same text. It then leaves Pi's queue alone until those prompts have gone out, each once and with its own pictures, and a note such as `Queue unchanged · two equal prompts wait` says so. After a Stop they go out only with your next prompt, and the note says that instead; `/new` keeps them as drafts of the session you leave. If that becomes unclear only while Pi hands its queue back, none of them is sent by itself: one returns to the editor and `/recover` brings the others.

If Pi has just taken a prompt, pi-hand waits until it knows which one. Esc cancels the wait. If you write or attach something meanwhile, the list stays closed, the prompts go back unchanged and a note says `Queue unchanged · open it again when ready`. *Already sent* means that the model has that prompt or is about to get it, so it cannot be cancelled. Press Esc to stop the run instead.

`held` in the count gives the reason that prompts have not gone back: Pi is compacting, Pi refused one, the selected model takes no images, or pi-hand's extension in Pi has not come back after a reload. Pi-hand tries again after a compaction, when the extension is back, when you send another prompt, or when you select a model that takes the pictures. Prompts held here must be sent or removed before `/new`, `/fork`, `/clone`, `/resume`, `/login` or `/quit`.

Limits:

- Prompts taken back exist only in memory. They are lost if pi-hand or Pi is killed.
- While an extension command runs or a session is still loading, input is paused: the count stays, without `↑ review`, and no further prompt is taken back or returned. If the command opened another session and started a run there, input opens once Pi has answered the command: your prompts steer or queue in the new session. Its earlier messages load when the run ends. Input pauses for that moment, and your text and pictures stay in the editor. Until then a result of an earlier call shows only as such, without its text and pictures. Pi’s commands name no session. If an extension opens another session by a timer just as you press Enter, the prompt can still land there.
- If the session changes, also if an extension opens another one by itself, prompts that had not gone out become drafts of the session they came from. If the list was open, or a question had just closed it, they keep the texts you saved there. A prompt you had removed without Done is a draft again, with its original text. Use `/recover parked` for each; the session that got a draft last comes first. An extension command that switched sessions and was then rejected is held the same way, and a note says so once the history has loaded. If Pi may already have accepted one, a note says so and pi-hand never sends it again by itself.
- If an extension opens the same session file again while prompts wait in Pi, Pi drops them. The count stays, also when you queue more, and ↑ brings back those that pi-hand can tell apart. For those in doubt, use `/new` and then `/recover parked`. Until then the rule about context changes does not cover them.
- Opening the list drops messages that another extension queued without showing them, as Pi's own Alt+↑ does. A prompt that an extension queued can be moved or removed, not edited, and loses its pictures. If one starts with `/`, the list stays closed because returning it would run a command.
- A template or skill is expanded again when it goes back.

## Client structure

`tui/main.ts` starts and stops Pi and the terminal. `client.ts` wires a fresh set of controls per connection. Follow input from `keys.ts` to `submit.ts`; `drafts.ts` keeps attachments and held drafts. Follow incoming RPC events through `events.ts` to `session-sync.ts`, which verifies session identity and waits for both messages and commands before enabling input. `screen.ts` lays out the terminal. Reload recovery and scripted demo playback live in `restart.ts` and `playback.ts` respectively.

## Evidence

`bun run check` includes strict typing, protocol output tests and the extension smoke suite. `bun run client` tests the standalone executable in isolated Bun PTYs backed by Ghostty VT with a temporary project, a synthetic confirmation extension and a loopback provider. It checks transmitted image bytes, fallback dimensions, an actual tool result, independent mouse clicks, keyboard expansion, visible prose after folded scripts, resume without replay, queueing, cancellation and disabled Bash. Additional tests cover rapid input during session replacement, extension-initiated session changes and a deliberately stalled fake RPC process. Use a [supported test host](DEVELOPMENT.md#terminal-integration) with Bash and Pi. No live providers are needed.

On Linux, a direct Ghostty 1.4.0 demo on Wayland showed the synthetic PNG. The chart’s green and red pixel values were verified in the demo window. Tests cover both iTerm2 protocol bytes from the image component and the label fallback after alternate-screen startup, not a macOS desktop.

## Theme and highlight

Open `/theme` and use ↑/↓ and Enter to pick **system**, **light**, **dark** or **highlight**. Esc cancels. System queries the terminal’s current light/dark scheme and listens for changes. If the terminal doesn’t report a scheme, it uses the reported background, then `COLORFGBG`, then dark. Light and dark paint the harness screen without changing your terminal settings.

Choose a swatch (tangerine, violet, blue, teal, green or rose) or select **custom** and type a color. You can also skip the menu:

```text
/theme light
/theme violet
/theme #3f5eaa
/theme rgb(63, 94, 170)
/theme hsl(220, 60%, 45%)
```

Changes apply immediately. The swatch and saved preference keep the exact color you enter. If that color would be hard to read against the background, pi-hand lightens or darkens it for text and navigation. The standalone client saves both choices in `pi-hand-theme.json` in your Pi agent directory (`~/.pi/agent` or `PI_CODING_AGENT_DIR`). The demo ignores this file and only changes its own screen. To restore the defaults, run `/theme system` and `/theme tangerine` (`#FF9500`).

## Activity and motion

The `π   pi-hand` header fades from a contrasting shade to your highlight color. While working, a highlight travels across the name on the same three-second cycle as the activity label. It rests on the gradient when idle or in reduced motion. A dim `┆` connects the last stream row to the activity dot. Scrolling back keeps the status visible without connecting it to older messages. The standalone status line uses a pulsing dot in your highlight color and a three-second highlight across the phase label, based on an isolated FreeHand 0.1.5 loopback comparison. Thinking, shell execution, writing, retries and compaction use the actual Pi event stream. The activity clock requests a redraw every 100 ms while visible and stops at settlement, during dialogs and on exit. At narrow widths the interrupt hint takes priority over the token count.

- `PI_HAND_REDUCED_MOTION=1 ./pi-hand --demo` keeps static colors and a once-per-second elapsed clock.
- `NO_COLOR=1 ./pi-hand --demo` disables pi-hand text colors and motion. A dumb terminal selects the same fallback. This does not disable image protocols, terminal cursor styling or controls supplied by the terminal library.

After a saved operator or model edit, the client compares estimates of projected non-system message tokens. A change larger than 0.5% of capacity lifts the context track above the editor, pulses a diamond, snaps to the new level at 3.8 seconds and settles at about 7.2 seconds. The result stays inline. This uses numeric RPC notifications, not tool descriptions or model text. The track represents estimated working messages, not provider usage; the footer returns to Pi's reported value. Small changes, reduced motion, monochrome and cramped layouts skip the motion. After compaction, both estimates use Pi’s current projection, including the summary and retained tail. A small follow-up edit leaves an active animation running. Missing estimates leave the normal decision notice alone. Declines never animate. Dialogs take priority and stop the stage. No motion event enters session history or a model request.

The footer reads Pi’s context estimate after completed messages (including tool results) and successful compaction, even while the run continues. It coalesces rapid updates, rounds to a whole percent and shows `?` when Pi has no estimate. Streaming text alone does not change Pi’s saved context estimate. This display does not require model telemetry.

After a successful or length-limited run, an amber notice appears below completion if fresh session statistics report at least 85% occupancy. It points to `/context` when available, otherwise `/status`. It will not repeat until a settlement below 75%, a successful compaction or a session change. This is local display only, independent of model telemetry, prompts, editing authority and saved history.

These are local presentation options, not Pi configuration changes. Streaming events can redraw between clock ticks. The effect approximates the reference, not its exact frame timing or terminal palette.

Standalone Markdown tables use the dim rail color (`#585858`) for grid rules and column separators, during streaming and after settlement. Cell content retains Pi’s native styling. Very narrow views keep Pi’s raw Markdown fallback. Literal box diagrams are left alone; if an identical top outline also occurs literally in the source, that grid conservatively retains native styling.

Default recall requires separate approval for each request. For preauthorized, request-only recall from individual model exclusions, see [bounded evidence recall](M3.md#m3f3--bounded-evidence-recall) before adding `--hand-recall` to `--hand-pictx`. This consents to sending excerpts to the current provider, including after resume.

## Project sessions and file recovery

Use `/resume` while idle to filter Pi's saved sessions for this working directory. Type to filter by name or ID, even before the list is there: until you press Esc or open a session, what you type is only a filter. Each row has the ID that `--resume` accepts, the name and the local time of the last activity. Forks are listed under their original, and `fork of` names the session each one was copied from. In a narrow terminal a row leaves out the time first, then the relation; the line below the list always has the relation of the selected session. The open session is marked `current`; Enter on it closes the list. For the selected session only, pi-hand reads its file and shows the latest prompt on one line. For a fork that is a prompt from after the copy. Commands run with `!!` and system messages are never shown there. If an original was moved, removed or belongs to another folder, its fork says `Original not in this project`. `started from` marks a session that an extension opened from another one without copying anything. Enter asks Pi to switch at once, and what you type after it stays in the editor until that session is ready. Esc cancels. The default Pi session directory is searched; for a custom file use `--session PATH`. Finish pending work, remove attachments and resolve held drafts and checkpoints first. Demo and transient clients cannot browse. No historical prompt is run again.

### Forks

A fork is a new session that begins with a copy of this one. The original stays as it is. Files in your project are shared, not copied, so an edit in a fork is visible in the original too.

- `/clone` copies the whole conversation.
- `/fork` lists `Copy whole conversation` and your prompts, newest first. If you choose a prompt, the fork stops before it, and its text returns to the editor. Nothing is sent until you press Enter. Pi returns only text, so attach pictures again. A skill prompt returns as you typed it, `/skill:NAME request`. Text that would run as a command, such as a template that begins with `!`, returns with `> ` in front. A fork from before the first prompt is not saved until you send a message.

The transcript then names both sessions with their IDs. A fork gets the original's name with a number, such as `Valve B closes early · fork 1`. An unnamed original stays unnamed. The model can retitle the fork later only if it could retitle the original. `/rename` always wins. Forks that an extension makes with Pi's own fork call get such a name too; the extension can name them again afterwards.

Forking needs a saved session with at least one message. An extension can cancel it.

`--workspace` additionally enables a **local operator** checkpoint in a trusted project with pi-hand Bash. This is separate from Pi's conversation history, and is not a model tool. Use an isolated worktree and stop concurrent writers before recovery.

1. Before the task, `/checkpoint src/example.ts` remembers the current file (including uncommitted content) in RAM. One non-hidden, owned regular UTF-8 file, up to 64 KiB. No directories, links, special mode bits or binary data. No automatic snapshots.
2. `/diff` shows one escaped hunk spanning all changes since the checkpoint, **including any changes by you or other processes**, and a one-use confirmation code. This is local terminal output, not a model message.
3. Only if all changes should be reversed, type `/undo CODE`. This checks the reviewed content, inode, mode and timestamp again. It moves the displaced version into a private `.pi-hand-*/before-undo` directory in the workspace and restores the original bytes and mode without replacing a newly created target. On conflict inspect the reported files; do not retry blindly. Do not commit backups; remove them yourself after inspection. This is not a filesystem transaction, does not restore extended metadata and does not cover file creation, deletion or a hostile workspace.
4. `/discard` forgets the checkpoint without writing. Exit and session switches also forget it. A checkpoint is not a durable backup.
