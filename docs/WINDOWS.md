# pi-hand — native Windows preview

For a Windows 11 user who already runs Pi 1.8.x. Use the prebuilt private `pi-hand-windows-preview.zip` (not the Linux source tarball). No Bun, WSL, extra npm packages, administrator access or second Pi account. Node 22.19+ (22 LTS or 24 LTS) is already required by Pi. Bash operations use the same Git Bash Pi uses. If `pi` does not yet work, finish the regular Pi installation and configuration first.

pi-hand is MIT-licensed and independent. [Microsoft FreeHand](https://github.com/microsoft/FreeHand) (MIT) inspired its interaction design, visual language, Bash-first workflow and context management. [Pi](https://github.com/earendil-works/pi) supplies the runtime. No upstream affiliation or endorsement is implied. AI coding agents assisted with implementation, tests, review and documentation under human direction. The ZIP and installed directory contain `LICENSE.md` and `THIRD_PARTY_NOTICES.md`.

## Install

Verify the ZIP's SHA-256 against the supplied checksum, extract it with Explorer and open PowerShell in the extracted `pi-hand` folder. `pi --version` should report 1.8.x. Use a new destination, separate from your projects.

```powershell
.\install.ps1
$hand = "$env:LOCALAPPDATA\pi-hand\pi-hand.ps1"
& $hand --self-test
& $hand --demo
```

If PowerShell script execution is restricted, **do not change policy**. Use the same JavaScript installer and client directly. If `node` isn't on PATH, use Pi's existing `$env:LOCALAPPDATA\pi-node\current\node.exe` instead.

```powershell
node .\install.mjs
node "$env:LOCALAPPDATA\pi-hand\windows\start.mjs" --self-test
node "$env:LOCALAPPDATA\pi-hand\windows\start.mjs" --demo
```

Use only one installation method. Both default to `%LOCALAPPDATA%\pi-hand`, refuse an existing folder, download nothing and leave Pi, PATH, registry and profiles alone. To upgrade, choose a new folder (`-Destination` or `--destination`); to remove, delete only that pi-hand folder. Check a failed install before removing an incomplete folder.

## Use

From a project in a Windows terminal, run `& $hand` (or the Node command above without `--demo`). Pi handles your normal login, settings, models, extensions, trust and saved sessions, including an inherited `PI_CODING_AGENT_DIR`. The standalone app loads pi-hand for that process with `--hand`; it does not register itself globally. `/status`, `/help`, `/resume`, `/quit` are local controls. Normal prompts can spend provider tokens and execute Bash. Alternatively use the native Pi interface with `pi -e "$env:LOCALAPPDATA\pi-hand" --hand`.

The installer detects the official managed `bin\pi.cmd`/`pi.ps1` layout and global npm shims. It follows the managed installation's active release at startup. For other package directories use `-PiRoot 'C:\...\node_modules\@earendil-works\pi-coding-agent'` or `--pi-root` (pins that folder); `-NodePath` can select the same node.exe Pi uses. Custom launcher aliases, wrappers and stand-alone EXEs without the SDK are not emulated. The client and RPC child use the installed Pi libraries and CLI directly. Reinstall if the installation moves. Incompatible upgrades stop rather than falling back to another Pi.

## Qualification boundaries

The host-side ZIP tests use real Pi 1.8.0 and Node on Linux with simulated Windows installation layouts. They are not a Windows desktop pass. `--workspace` file recovery is disabled on Windows. PowerShell resume hints select history, not prior launch flags. Graphics and clipboard support depend on the terminal and Pi libraries. The demo and self-test use disposable offline profiles with a loopback provider; they recognize the official Portable Git directory and standard Git for Windows locations, not arbitrary custom shell settings.

For a Windows 11 x64 VM run on the interactive SPICE desktop, use an authorized disposable guest with an existing Pi installation. Verify both the managed and global npm layouts independently. Record OS, terminal, Pi and Node versions. Test new install and refusal to overwrite, `--self-test` (real Bash, Unicode, no replay, disabled tools), `--demo` (resize, Ctrl+O, cancellation, normal shell restoration), then normal startup from a path with spaces, `/status` and `/quit` without submitting a prompt. Verify Pi still works separately. Do not copy host credentials, change the clean snapshot or initiate live trials as part of this check.
