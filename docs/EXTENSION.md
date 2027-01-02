# Use pi-hand in Pi

The [Pi catalog](https://pi.dev/packages/@kriswill/pi-hand) installs the extension with `pi install npm:@kriswill/pi-hand`. Start a new session with `pi --hand`, then type `/hand` to check the active tools and context without calling a model. This keeps Pi’s own interface. For the standalone `pi-hand --demo` shown in the preview, follow the [npm instructions](CLIENT.md#install-from-npm) instead.

To install for one trusted project only, use `-l` instead of the catalog command:

```sh
pi install -l npm:@kriswill/pi-hand@0.7.1
pi --hand
```

Alternatively, after `npm install --ignore-scripts @kriswill/pi-hand` in the project, run `pi -e ./node_modules/@kriswill/pi-hand --hand` for one session. Choose one loading method to avoid duplicate extensions.

## Tools and prompts

`--hand` narrows the active tool list to Bash if already enabled and uses a short default preamble. Pi still supplies trusted project files, skills, appended instructions and the working directory. Explicit custom or forced prompts win. `/hand` shows mode, active tools and context usage, without calling a model. Without the flag, the extension registers the flag and command but does not change tools or prompts.

`pi --hand` reads no pi-hand settings files. The [context reference and its settings](CLIENT.md#settings) belong to the standalone client. If you resume one of its sessions here, the extension replaces a superseded reference with the fixed protections.

## Usage and context

The [standalone terminal](CLIENT.md) enables `--hand` for you. For the options below, replace `pi-hand` with `pi --hand` when using the extension. Grouped approvals require the standalone terminal.

In `pi-hand`, **`/status`** opens a local overview of the current Pi model, provider, authentication mode, context, session usage and extras. It works during a run. In either interface with `--hand`, **`/hand stats`** breaks down the last model call, observed run and active branch. Neither requests a model response. Unknown prices and missing usage are not zero. See [accounting and limits](M2.md).

**Per-call telemetry:** Off by default. With `--hand-telemetry`, `pi --hand` and the standalone terminal give compatible models a transient context, branch usage, price and timing update on every agent call in trusted projects, including after `pictx`. Use `/hand telemetry on` and `/hand telemetry off` for comparisons within a session. A session change or reload resets the override. Plain `pi` does not enable them. Combine with `--hand-feedback` for the Bash fallback and M3e strategies. See [M2c](M2.md#m2c--per-call-telemetry).

**Optional model feedback:** `pi-hand --hand-feedback` or `pi -e . --hand --hand-feedback` adds a short context estimate to the pi-hand Bash results in model requests, only when per-call telemetry is inactive. Each note stays the same in later requests. Off by default. No extra system or user message, note in the saved output or change to `/status`. See [M2b scope](M2.md#m2b--optional-model-feedback).

**Manual working context:** `/hand context` lists older Bash pairs. Confirm an exclusion, manual summary, restore or undo to change future requests without deleting original messages. See [M3 controls and recovery](M3.md). This is not a redaction mechanism.

**Context inspection:** Trusted pi-hand Bash sessions have [read-only metadata inspection](M3.md) by default. The default prompt points the model to `pictx` for eligible evidence. With telemetry on at launch, it explains `until compact`, and in sessions that can edit also `LARGE`, `REVIEW`, `HIGH` and `pressure pending`, but not the other fields. It does not prescribe reviews there. For example, `pictx list largest` ranks original result sizes and `pictx find "build log" --min-size 8K` filters descriptions. `pictx impact ID` estimates original and visible pair tokens and relative position, not cache savings. Use `pictx review` for a short ranking or `pictx review ID` for [conditional guidance](M3.md#on-demand-review).

**Context signals:** In the default profile without `--hand-read-only`, the [monitor](M2.md#context-signals) can signal `REVIEW` at 70% and `HIGH` at 85%. This requires a trusted interactive Pi or standalone session with Bash, the default prompt, known usage and active telemetry on a compatible model. The standalone client’s [85% notice](CLIENT.md#activity-and-motion) is a local reminder for you, not a model instruction.

**Model edits:** In trusted interactive Bash sessions with the default profile and prompt, eligible model edits are automatic, including batches in the standalone client. Use `--hand-confirm-edits` to require approval. By default, Bash excerpt recall requires separate confirmation. `--hand-read-only` blocks model edits and recall and hides [History](CLIENT.md#review-working-context). You can still confirm manual edits.

In the standard profile, optional edit confirmations and default recall dialogs time out after 60 seconds. For experiments, `--hand-pictx` enables protected rollover and selects the experimental strategy controls instead of the default policy. Add `--hand-proposals` to let the model propose edits. In the standalone client, add `--hand-batch` separately to review 2–3 exclusions together. In confirmation mode, type `yes` to approve a complete preview. During a run, `/hand context grant exclude ID` can preauthorize one exclusion for the next assistant step; `/hand context revoke` cancels unused permission. See [limits and recovery](M3.md).

**Review guidance (experimental):** `pi-hand --hand-feedback --hand-pictx --hand-strategy pressure-aware` suggests reviewing expensive history under pressure. Use `size-aware` for large results independent of pressure or `adaptive` for one early size check plus pressure guidance. Choose `actionable` for adaptive timing with eligible count, bytes and a largest-ID inspection hint. Use `instructed` for a fixed task-boundary hint or `passive` (default) for neither. Both prerequisites are explicit. Review does not authorize edits. See [measurements and limits](M3e.md#review-guidance).

**Not included:** automatic workspace snapshots, coordinator integration and cross-session memory. Pi still handles persistence and compaction. Tool selection is not a sandbox. Other extensions can still change the request.

## Terminal presentation

Interactive `--hand` shows a pi-hand banner, compact activity and a model/reasoning/context footer. Consecutive successful shell calls fold into a count. Failed calls show a command preview and the last few output lines. **Ctrl+O** (Pi's default) expands commands, timeouts and results. While Pi works, the editor explains steering and the footer shows the configured submit key. The live indicator shows phase, elapsed time and reported output tokens when available. The outcome and elapsed time appear below the reply as a transient Pi status. `/hand` explains which presentation was selected.

- `--hand-ui auto` (default) yields at startup if the `/open-tui` extension command or an existing custom editor is detected.
- `--hand-ui off` keeps the shell and prompt profile without the new presentation.
- `--hand-ui on` requests the presentation even with a competing extension. The last extension setting a header or footer wins. For a clean comparison, use the isolated command below instead of uninstalling other packages.

These flags do not activate `--hand` or change requests, saved messages or noninteractive output. See [M1c evidence and limitations](M1c.md).

## Bash with `--hand`

When active Bash is Pi’s built-in tool at session start, pi-hand replaces its model-facing definition. It leaves a pre-existing third-party Bash definition alone. The replacement requires a short description and command. Expand the tool row to see the command. Timeout is in seconds (0.001–3,600; default 120). Pi handles the working directory, shell path, command prefix, environment and interruption. User-entered `!` commands are unchanged.

The result shows combined stdout/stderr, exit code or termination reason, and elapsed time. The first and last parts share 40,000 Unicode code points, including the omission marker. Status and file notices are extra. Output is collected during execution and displayed on completion, not streamed to the screen.

**Overflow files can contain sensitive output.** The extension saves the full combined bytes in a new owner-only `pi-hand-<uuid>.log` under the system temporary directory. The model receives its path or a write error. You own the file: remove it once finished. No expiry or automatic cleanup on session exit; system temp cleanup can remove it independently. Timed-out commands retain captured overflow. Cancellation and write failures trigger best-effort removal; crashes can leave partial files. Disk use is not capped.

## Run from a source checkout

Run commands from this checkout in a normal shell. The source extension is tested offline against Pi 1.12.0; see [compatibility checks](DEVELOPMENT.md#rolling-pi-compatibility). Pi loads TypeScript directly; the extension has no runtime dependencies beyond Pi and its bundled pi-tui and TypeBox.

```sh
# One session, no settings changes. Explicitly load just this extension.
pi --no-extensions --no-mcp --tools bash -e . --hand
```

Try `/hand` before sending a prompt. To compare, start a fresh `pi --no-extensions --no-mcp --tools bash` session. Use the same model and project.

For a project-local install (if you also installed pi-hand from npm, read the end of this section first):

```sh
pi install -l .
pi list --approve                # inspect trusted project packages
pi --approve --hand --no-mcp     # normal extension discovery, with this profile enabled
pi remove -l . --approve         # only when you want to uninstall
```

`--approve` trusts **all** project resources for that run; review them first. Without project trust Pi may skip `.pi/settings.json`. That file is machine-local and ignored. In a different trusted test checkout, use `pi install -l "$HOME/src/pi-hand"` there, or use `-e "$HOME/src/pi-hand"` for a one-off. Restart Pi after edits for a clean comparison. No global install or npm publication is needed.

If you also installed pi-hand from npm in your Pi profile and Pi trusts this checkout, `pi --hand` stops here with `Flag "--hand" conflicts with …`, because Pi loads both copies. To use the checkout’s copy here and the installed one everywhere else, turn the npm copy off in the checkout’s `.pi/settings.json`. Keep `".."` and your other settings, and add the npm object to `packages`:

```json
{
  "packages": [
    "..",
    {
      "source": "npm:@kriswill/pi-hand",
      "autoload": false,
      "extensions": ["-src/index.ts"]
    }
  ]
}
```

Without project trust Pi skips this file and uses the installed copy. If you later remove the checkout’s copy, remove the npm object too. Otherwise the next trusted `pi --hand` stops here with `Unknown option: --hand`.
