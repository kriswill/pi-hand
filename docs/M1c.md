# M1c: Terminal presentation

The interactive `--hand` view adds a startup banner, a native `CustomEditor` with a prompt and empty-input hint, a working indicator and a responsive context meter. A synthetic turn, omitting startup notices and blank lines:

```text
 › test task
 ├─ Show sample output
 ├─ OK
 ╰─ ✓ Worked for 0.0s
```

Consecutive successful Bash calls fold into a count. Ctrl+O reveals each description, command, timeout and result. Failures show a bounded command preview and output tail even when collapsed. No guessing file operations from shell text. A failed command and a failed run are different: an agent can recover from a nonzero exit. An unrecovered length stop reads “Reply cut short”, not success. The latest assistant stop reason and Pi's final `agent_settled` signal determine the summary. A native notification puts completion below the reply rather than at the bottom of a tall window. Subsequent Pi status messages (including tool expansion) can replace it. No presentation messages are saved.

While active, the native working indicator distinguishes Thinking, Writing and Running. It uses a monotonic clock from the first start through settlement, and shows provider-reported output counts when positive. Partial counts are replaced by the completed assistant message’s usage, not added twice. These are live hints, not M2 billing totals. The editor and footer switch to steering hints; input and interruption stay with Pi. Settlement, session restart and shutdown clear the interval.

On dark backgrounds the rails use subdued gray, prompt and meter use violet, and the completion check is green. Light themes keep Pi’s own colors.

The timeline is partial. A display-only Markdown transformer marks ordinary prose with `›` or `├─`, skipping block syntax. Simple wrapped prose and paragraph breaks carry the continuation rail. Complex Markdown retains Pi’s own wrapping. Pi owns user-message backgrounds, gaps, wrapping and startup resource notices. Pi can rebuild older rows before `session_start`, so history after reload or resume may use Pi's native renderer. Only new calls owned by pi-hand get compact rows. The footer caches the context estimate by model and session leaf. `?` means unknown, not zero. Detailed accounting belongs to M2.

## Reproduce

Run `bun run check` and `bun run tui` on Linux. The latter launches real Pi in isolated Bun PTYs using Ghostty VT with disposable homes, projects, sessions and the same synthetic loopback provider as the smoke suite. It needs Bash and a [supported test host](DEVELOPMENT.md#terminal-integration). Set `PI_HAND_TEST_BIN` for another Pi executable. Optionally point `PI_HAND_TEST_OPEN_TUI` at an already installed, trusted pi-open-tui package directory for both load orders. No installation or live account is needed.

- Tested Pi 1.8.0, Bun 1.4.5, tmux 3.8. Compared stock Bash, UI off, automatic and explicitly requested presentation. Verified live steering and interrupt hints, prose reflow, expansion, 100→36→100 column resizing, reload, errors, Escape, retries, queued input, footer statuses and single completion. Print-mode smoke tests compare declarations with the UI flag set; unit tests also check RPC/JSON gating.
- Compared both serialized requests (messages and tools) and saved message roles, content and error flags for the same UI-on/off turn, normalizing the command duration. No display markers entered either representation.
- Auto yielded to synthetic and installed pi-open-tui 0.4.10 in either load order. Detection is conservative: `/open-tui` can be registered while its UI is disabled. Pi 1.8.0 exposes no header/footer owner query, and an unrelated editor mounted later cannot be detected at startup. Use `--hand-ui off` for unrecognized conflicts. No global hooks or dynamic ownership claims.
