# Install pi-hand on Windows

Use **PowerShell** in Windows Terminal. The [npm package](https://www.npmjs.com/package/@kriswill/pi-hand) installs the standalone client and its matching Pi runtime. You don't need a separate Pi installation, Bun or WSL. Already have Pi? The npm client uses its own Pi version but shares your normal Pi profile. To use your existing Pi executable instead, see [other options](#other-options).

Developing pi-hand from a checkout? Use the [Bun development setup for PowerShell](DEVELOPMENT.md#windows-powershell) instead of the npm installation below.

## 1. Check prerequisites

```powershell
node --version
npm.cmd --version
```

Use [Node.js 24 LTS](https://nodejs.org/) with npm. If these commands already work with Node 24, skip reinstalling it. For Bash commands use [Git for Windows](https://gitforwindows.org/) with its default installation location, or the Portable Git already installed by Pi. Reopen the terminal after installing prerequisites.

Inside pi-hand, use `!cmd: dir` for CMD, `!powershell: Get-Date` for Windows PowerShell, or `!!pwsh: Get-Location` for PowerShell 7 without including the result in model context. [Shell selectors](CLIENT.md#choose-a-shell-for-one-command) still require Git Bash and can appear in saved sessions.

## 2. Install and verify

```powershell
npm.cmd install -g --ignore-scripts @kriswill/pi-hand
pi-hand.cmd --version
pi-hand.cmd --self-test
```

`--ignore-scripts` skips dependency install scripts. pi-hand does not need them. If PowerShell cannot find `pi-hand.cmd`, see [Command not found](#command-not-found).

The default install follows `latest`. For the separate prerelease channel (which can lag `latest`), use `npm.cmd install -g --ignore-scripts @kriswill/pi-hand@next` **instead**. Both install the same command. From the release after 0.7.1, `ph.cmd` is short for `pi-hand.cmd`. If npm stops with `EEXIST`, [something else has that name](CLIENT.md#the-short-name-ph). `npm.cmd` and `pi-hand.cmd` use Windows command shims so you don't have to change PowerShell's script execution policy.

The self-test uses a temporary profile and a local simulated provider. No login or paid API call is needed. It shows a line for each check and ends with a line such as `13 checks passed in 3.0 s.` A line with `✗` says what is wrong. [What it checks](CLIENT.md#check-the-installation)

Watch the self-playing demo without a model account:

```powershell
pi-hand.cmd --demo
```

Click the tool row to expand its command and output. To quit on Windows, enter `/quit` or `/exit`. Ctrl+C, Ctrl+D and Ctrl+X are not quit shortcuts.

### Copy and stop

**Ctrl+C only copies.** Drag over text to select it: pi-hand copies it when you release the mouse, and Ctrl+C copies it again. With nothing selected, Ctrl+C does nothing. It never stops a run, cancels a command, closes a list or dialog, or changes your draft. For Windows Terminal's own selection, use Shift+drag; the terminal then handles Ctrl+C itself.

**Esc stops and closes.** It stops a run or a shell command, and closes a menu, picker or dialog. If something is open during a run, the first Esc closes it and the next one stops the run. After Esc closes the list of [waiting prompts](#waiting-prompts) or cancels the wait for it, some terminals cannot tell a held Esc from a second press. pi-hand then shows `↓ then Esc stops the job`: press ↓ or another key, then Esc.

Plain console questions outside pi-hand's screen, such as Pi's sign-in, still use Ctrl+C to cancel. In WSL, Ctrl+C works as on Linux.

### Follow-ups and new lines

While the model works, **Enter** steers the current run and **Ctrl+Q** queues a follow-up for when it finishes. Pi uses the same key on Windows and WSL, because Windows Terminal uses Alt+Enter for fullscreen.

Ctrl+Q does less here than in Pi:

- **When no run or compaction is active, it does nothing** and shows no message. Your draft stays. During a manual compaction, your prompt waits and goes out afterwards. When the model is idle, press Enter to send it. Pi would submit or queue it.
- **It never runs commands or quits.** It queues prompts, prompt templates and skills. Pi would also run extension commands.
- **It queues what you typed, not the highlighted suggestion.** You can type `/review` and press Ctrl+Q while suggestions are open. If the name is not exact or you have moved to another suggestion, nothing is queued and a note says why.
- **It does nothing while something else has the keyboard,** such as a picker, a dialog, a pasted image path or `@` file suggestions. Your draft stays.

Staged pictures go with an ordinary prompt. Templates and skills leave them staged for your next prompt, as Enter does.

If Pi refuses a follow-up, its text and pictures return to the editor, or wait for `/recover` if you have started something else. Nothing marks the draft as a follow-up. During a run, press Ctrl+Q to queue it again; Enter would steer.

Holding Ctrl+Q makes one attempt. Some terminals do not report that a key is still down, so after a refusal Ctrl+Q does nothing until you press another key, and a note says so. After any edit it works at once. Enter and Alt+Enter can try again without another key.

A draft that comes back may carry one of these messages:

- **Not sent:** the connection to Pi was closing and nothing was written. Copy the draft before pi-hand exits.
- **Pi may already have accepted this submission:** the session changed before Pi replied. Check the original session before sending again, or the model may get it twice.

If you forward Alt+Enter to the terminal app, it still queues follow-ups, but without these limits: it also submits when idle and can run commands, including `/quit`.

To add a line, use **Ctrl+J**. **Shift+Enter** also works when the terminal reports it separately. If it doesn't, which can happen over SSH or in WSL, Shift+Enter submits like Enter.

### Waiting prompts

Press ↑ with an empty editor, or click the count above it, to review, cancel, edit or reorder prompts that wait. The keys are the same as [on other systems](CLIENT.md#waiting-prompts), including Ctrl+Z for undo **inside the list**, also in WSL. If a single prompt returns to the editor, a note says whether Ctrl+Q or Enter sends it as before during a run. When Pi is idle, use Enter; Ctrl+Q does nothing.

After Esc or **Stop** ends a run, waiting prompts stay until you send your next one.

### Undo

On native Windows, **Ctrl+Z** undoes one step in whatever you are editing:

- in the prompt, your last edit;
- right after you add a picture, that picture. Press it again to undo text.

Undo stops at text pi-hand put there for you, such as a draft from `/recover` or a prompt that came back. It won't clear that text or bring back an earlier draft, a sent prompt or another session's text. It does not stop work or rewind the conversation, and does nothing in dialogs and pickers (with `--wasm` it does undo in the filter of a list). There is no redo, except with `--wasm`: there Ctrl+Y redoes, both go a word at a time, and WSL has them too. See [selecting and editing](CLIENT.md#controls).

Windows Terminal uses Ctrl+Minus to zoom out, so pi-hand's other undo key, Ctrl+-, only works if you forward it.

WSL keeps Ctrl+- and, without `--wasm`, does not use Ctrl+Z in the prompt. Undo stops at the same places as on native Windows.

The key rules in these three sections are tested on Linux with the Windows and WSL settings selected, not on a Windows desktop or in WSL.

### Windows Terminal shortcuts and pictures

**0.1.0-rc.2 and 0.1.0-rc.3:** Ctrl+O may toggle twice in Windows Terminal. Use the mouse instead. For screenshots, save a PNG and enter `/image C:\path\shot.png`. These builds may show an image label instead of a picture.

**0.1.0-rc.4 and later:** Ctrl+O toggles once. Press Ctrl+V to stage a screenshot, or Alt+V if the terminal intercepts paste. Look for `[Image #1]` before submitting. Text pastes stay text. Backspace at the start of the draft removes the newest attachment. Use `/detach` to clear them all. A screenshot is sent with your next submitted message, not when you paste it.

The Windows clipboard reader accepts Pi’s 32-bit V5 bitmaps up to 10 MiB **before** PNG conversion. A large desktop screenshot can exceed this even if the PNG is small. Save it as a PNG and use `/image PATH` instead. The 10 MiB combined attachment limit still applies.

Windows Terminal can show a small color preview of 8-bit PNGs up to 4 megapixels using text cells. This is not full-resolution graphics. With `NO_COLOR`, unsupported formats or unavailable decoding, expect a label. Previews never replace the original image sent to Pi.

## 3. Start a session

Open a trusted project directory in your terminal and run:

```powershell
pi-hand.cmd
```

Already set up? pi-hand uses your Pi profile, including `PI_CODING_AGENT_DIR` if set. Check `/status` or go straight to work.

### First sign-in

1. In the empty pi-hand session, type `/login` and press Enter. Type to filter by name, ID, model family or method (try `Claude subscription` or `github-copilot oauth`). Choose with the arrow keys and Enter. `saved` means Pi has a stored credential, not that it has been verified. Esc closes the picker.
2. For Claude, choose the method that matches your account:
   - **Anthropic Claude Pro/Max**: follow Pi’s browser sign-in for your subscription. No API key needed.
   - **Anthropic API key**: wait for `Enter Anthropic API key:` and enter your [Console key](https://console.anthropic.com/settings/keys) at Pi’s hidden prompt.
   - Never paste keys or sign-in codes into chat or a shell command.
3. Pi saves the credential in its normal profile and pi-hand reopens. Type `/model`, filter by `anthropic`, select a Claude model and press Enter. This selects a model; it does not sign you in.
4. Type `/status` to check the provider and model without spending tokens. “Configured” means a credential is present, not that the provider has accepted it. Send a coding task when ready. Real prompts may cost money and can run Bash commands that change files.

On a normal launch, `/model` remembers your choice for future pi-hand sessions in this profile. [Explicit launch options](CLIENT.md#model-preference) take precedence.

Ctrl+C cancels Pi’s sign-in prompt, which is outside pi-hand's screen. Retry `/login` in an empty session. If `/model` is empty, check your profile directory, retry sign-in and check `/model` again. For a session with work in progress, open a new PowerShell tab and run `pi-hand.cmd` there for setup. Restart the original client to reload the profile. The demo never signs you in.

From the release after 0.7.1, the first word after `pi-hand.cmd`, `ph.cmd` or the ZIP’s `pi-hand.ps1` says what to do, such as `pi-hand.cmd resume ID`. `pi-hand.cmd help` shows [all commands](CLIENT.md#commands).

Use `/status` to inspect the session, `/help` for commands, `/resume` to select saved work and `/quit` to exit. A printed PowerShell resume command selects history and keeps `--hand-telemetry`, `--no-hand-telemetry`, `--hand-confirm-edits` and `--hand-read-only` when supplied. In explicit `--hand-pictx` mode it also keeps that flag and its experiment options. Reapply other launch restrictions yourself. `--workspace` file recovery is unavailable on Windows.

### Tab completion

From the release after 0.7.1, Tab and Ctrl+Space complete commands, options and this folder’s saved sessions, for `pi-hand` and `ph`, with or without `.cmd`. It works in Windows PowerShell 5.1 and PowerShell 7. Each has a profile of its own. Open it:

```powershell
if (!(Test-Path $PROFILE)) { New-Item -Force $PROFILE }
notepad $PROFILE
```

Add this line, save the file and open a new terminal:

```powershell
pi-hand completions powershell | Out-String | Invoke-Expression
```

If the new terminal says that running scripts is disabled, Windows does not run your profile. This allows your own scripts, for your account only. pi-hand never changes it for you:

```powershell
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
```

With the [ZIP](#other-options), use the full path in that line: `& "$env:LOCALAPPDATA\pi-hand\pi-hand.ps1" completions powershell` instead of `pi-hand completions powershell`.

Windows PowerShell 5.1 does not ask pi-hand after a bare `-` or `--`, so type at least one letter of an option there, such as `--t`. After `resume`, the list shows the title and age of each session. In a folder with very many sessions, some can come without title or age, or out of order. After `--config` and `--session`, PowerShell completes files. At Tab only a `pi-hand` or `ph` with an absolute path runs, never one of the project that you are in, and nothing is written. An alias or a function `ph` of your own, or another program with that name, is left alone. Register a completion of your own for `ph` after our line, because PowerShell keeps only the last one. cmd.exe has no such completion.

## Settings

[Settings](CLIENT.md#settings) work as on other systems. On Windows:

- Your personal file is `%APPDATA%\pi-hand\config.toml`. Approvals and reminder markers live in `%LOCALAPPDATA%\pi-hand-state`, apart from a [ZIP installation](#other-options), so uninstalling keeps them.
- pi-hand still refuses links, oversized files and files that change while being read. It does **not** check who owns or can write to a file or folder. Keep other accounts out of these folders yourself; the defaults inside your user profile normally do.
- To select one file for a session, use `pi-hand.cmd --config .\trial.toml`, or set `$env:PI_HAND_CONFIG`.

These rules are tested with simulated Windows paths, not on a Windows desktop.

## Update or remove

From RC.5, the npm client checks public npm tags at startup. Type `/update` to check again. For standard global npm installs, close all sessions and run `pi-hand.cmd --update`. Confirm the version and destination with `yes`. If the launcher layout is not recognized or you have RC.4 or earlier, use the npm command below. Set `$env:PI_HAND_NO_UPDATE_CHECK = '1'` to disable checks.

When switching from the compiled `0.2.0-rc.2` to a JavaScript release, close all pi-hand sessions first so Windows can remove `pi-hand.exe`.

Update from `latest` (append `@next` for the other channel):

```powershell
npm.cmd install -g --ignore-scripts @kriswill/pi-hand
pi-hand.cmd --version
```

To uninstall either channel:

```powershell
npm.cmd uninstall -g @kriswill/pi-hand
```

This removes the npm CLI, not your Pi settings or saved sessions.

## Troubleshooting

- **No permission to install globally:** in a separate writable folder run `npm.cmd install --ignore-scripts @kriswill/pi-hand`, then `& .\node_modules\.bin\pi-hand.cmd --self-test`. Use the full path to that launcher from your project. Don't run an elevated terminal just to install pi-hand.
- **Bash not found:** check that Git Bash works. The isolated demo and self-test recognize standard Git for Windows locations and Pi's `%USERPROFILE%\.pi\agent\win-git-bash` installation, not arbitrary shell settings from your real profile.

### Command not found

If `npm.cmd` itself is missing, reopen Windows Terminal after installing Node.js. If npm installed pi-hand but PowerShell cannot find `pi-hand.cmd`, check the current user’s global launcher directly:

```powershell
$prefix = npm.cmd prefix -g
& (Join-Path $prefix 'pi-hand.cmd') --version
```

If that prints the version, use `& (Join-Path $prefix 'pi-hand.cmd')` to start immediately, or add the directory for this PowerShell session only:

```powershell
$env:Path = "$env:Path;$prefix"
pi-hand.cmd --self-test
```

For a permanent fix, add the directory printed by `npm.cmd prefix -g` to your **user** Path and reopen Windows Terminal. On Windows the launcher is directly in that directory, not `bin`. This can happen when Node was installed by a different account. If the launcher is missing, check `npm.cmd list -g @kriswill/pi-hand` and reinstall under your own account.

## Other options

**Keep Pi's own terminal.** In a trusted project use `pi install -l npm:@kriswill/pi-hand` and launch `pi --hand`. This registers the extension locally; it doesn't install the standalone command. Avoid loading the same extension twice.

**Use an existing Pi 1.12.x runtime with the standalone client.** If you have the separate `pi-hand-windows.zip` and its checksum from a trusted build, verify the archive, extract it and open PowerShell in the extracted `pi-hand` folder. The ZIP installer downloads nothing and requires an existing Pi installation. Do not use the GitHub source ZIP for this method.

```powershell
.\install.ps1
$hand = "$env:LOCALAPPDATA\pi-hand\pi-hand.ps1"
& $hand --self-test
& $hand --demo
```

If PowerShell blocks scripts, use `node .\install.mjs` instead, then `node "$env:LOCALAPPDATA\pi-hand\windows\start.mjs" --self-test`. If needed, invoke the managed Node executable with `& "$env:LOCALAPPDATA\pi-node\current\node.exe"` in place of `node`.

The ZIP installer detects Pi's managed and global npm layouts. For a custom installation, `-PiRoot` selects the Pi SDK package folder and `-NodePath` selects `node.exe`. Wrappers and standalone executables without the SDK aren't supported. The installer refuses to overwrite an existing directory. For upgrades choose a new `-Destination` (`--destination` with Node); uninstall by deleting only that installation folder. The ZIP includes `smol-toml`, which reads settings files.

## What the automated tests cover

The [Windows public npm check](https://github.com/kriswill/pi-hand/actions/workflows/windows-npm.yml) checks npm metadata nightly at 09:37 UTC. If the package has not changed since the start of the last successful scheduled run, it skips both Windows jobs. The first scheduled run and manual runs always test both channels.

Each hosted Windows job tests installation, version, Pi RPC self-test and removal for `latest` or `next` using a temporary npm prefix without a checkout. It does not verify an interactive Windows 11 desktop, clipboard, graphics, resizing or shell restoration.

pi-hand is an independent MIT project inspired by [Microsoft FreeHand](https://github.com/microsoft/FreeHand) and built on [Pi](https://github.com/earendil-works/pi). No affiliation or endorsement is implied. AI agents helped develop, test and review it under human direction. See `LICENSE.md` and `THIRD_PARTY_NOTICES.md` in the distribution.
