# M1c: Terminal presentation

The default interactive `--hand` view uses Pi’s header, working indicator, tool rows, a named outcome widget and footer. A synthetic turn at 100 columns, with blank lines and startup notices omitted:

```text
 ╭─ pi-hand  /hand for status
 test task
 ├─ ✓ Show sample output · 0.0s
 OK
 ╰─ ✓ Worked for 0.0s
```

Pi retains control of input, shortcuts, user and assistant messages, and terminal reporting. Each Bash call gets its own expandable row; no guessing file operations from shell text. A failed command and a failed run are different: an agent can recover from a nonzero exit. An unrecovered length stop reads “Reply cut short”, not success. The latest assistant stop reason and Pi's final `agent_settled` signal determine the summary. A widget keeps that summary visible when expanding results without adding messages to the session.

The timeline is partial. Pi can rebuild older rows before `session_start`, so history after reload or resume may use Pi's native renderer. Only new calls owned by pi-hand get compact rows. The footer caches the context estimate by model and session leaf. `?` means unknown, not zero. Detailed accounting belongs to M2.

## Reproduce

Run `bun run check` and `bun run tui` on Linux. The latter launches isolated tmux servers on private sockets with disposable homes, projects, sessions and the same synthetic loopback provider as the smoke suite. It needs tmux and Bash. Set `PI_HAND_TEST_BIN` for another Pi executable. Optionally point `PI_HAND_TEST_OPEN_TUI` at an already installed, trusted pi-open-tui package directory for both load orders. No installation or live account is needed.

- Tested Pi 1.8.0, Bun 1.4.5, tmux 3.8. Compared stock Bash, UI off, automatic and explicitly requested presentation. Verified expansion, 100→36→100 column resizing, reload, errors, Escape, retries, queued input, footer statuses and single completion. Print-mode smoke tests compare declarations with the UI flag set; unit tests also check RPC/JSON gating.
- Compared both serialized requests (messages and tools) and saved message roles, content and error flags for the same UI-on/off turn, normalizing the command duration. No display markers entered either representation.
- Auto yielded to synthetic and installed pi-open-tui 0.4.10 in either load order. Detection is conservative: `/open-tui` can be registered while its UI is disabled. Pi 1.8.0 exposes no header/footer owner query, and an unrelated editor mounted later cannot be detected at startup. Use `--hand-ui off` for unrecognized conflicts. No global hooks or dynamic ownership claims.
