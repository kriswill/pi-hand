# M1b: opt-in Bash

Pi 1.8.0 lets `session_start` inspect active tools and their source before registering a replacement. The extension only overrides active, built-in Bash with `--hand`. Pi’s `createBashToolDefinition` still constructs the spawn context and translates termination errors. A per-call `BashOperations` wrapper passes the stream to `ShellOutput` instead of Pi’s tail accumulator. The command runs once. This is a text tool for the profile, not a replacement for stock structured output in codemode.

The capture keeps two 160,000-byte windows, enough for 40,000 UTF-8 code points each. Above that size the suffix rotates and the raw stream goes to disk. Smaller overflows are saved at completion. Only the outer edges of the decoded windows survive formatting. Synchronous file writes bound the queue but slow storage can delay the event loop. See [README](../README.md) for ownership and cleanup.

## Evidence and limits

- Linux, Bun 1.4.5, Pi 1.8.0. `bun run check` tests host Pi through the loopback OpenAI completions fixture. The same fixture can run with `PI_HAND_TEST_BIN="$PWD/node_modules/.bin/pi" bun run smoke`.
- Off-mode Bash schema matches stock. Excluding Bash leaves no tools. A fixture extension’s existing Bash implementation still executes under `--hand`. The opt-in schema requires a description. Missing descriptions and out-of-range timeouts did not execute. A command-prefix counter, stderr, model environment and timeout were checked.
- In the second POST, a 60,018-byte ASCII line exiting 7 and a 315,018-byte Unicode line each retained both ends in 40,000 code points plus metadata. The overflow files matched exactly. All 2,202 lines of an 8,819-byte log survived without a file. Stock limits remain as measured in [M1a](M1a.md).
- Tests exercise cancellation against Pi’s local backend, file-open failure, owner-only permissions and byte recovery across split UTF-8 sequences. No physical disk-full simulation, interactive TUI verification, live provider comparison or cross-platform claim. Other extensions can change the loadout after registration.
