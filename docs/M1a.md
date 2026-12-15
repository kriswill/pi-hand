# M1a: Bash text in the next request

Historical baseline at `71d88de`, before the Bash override. Linux, Bun 1.4.5, Pi 1.8.0 (custom Nix host executable and a separate pinned upstream npm CLI). Run `bun run smoke` and `PI_HAND_TEST_BIN="$PWD/node_modules/.bin/pi" bun run smoke`.

The loopback OpenAI completions fixture requests one `cat fixture.log; exit N` call per run. Stock Pi and `--hand` both have only Bash enabled. The second POST contained identical output tails across profiles and builds:

| Synthetic ASCII input | Exit | Tool text before notice | Total text observed |
| --- | ---: | ---: | ---: |
| 60,018 bytes, one line | 7 | last 51,200 bytes | 51,341 characters |
| 8,819 bytes, 2,202 lines | 0 | last 2,000 lines (8,004 bytes) | 8,101 characters |

`BEGIN_MARK` was gone; `END_MARK` survived. Both notices included a temporary path (so totals can vary). Each file matched the entire input and was removed with the fixture home. Only the failure appended `Command exited with code 7`.

Pi 1.8.0's `dist/core/tools/bash.js` formats a truncated snapshot before returning text. `truncate.js` defines 50 KiB and 2,000 lines. The separate 1 MiB structured-output read is not the text sent here. The notice and status survived beyond 50 KiB: no second cut was observed at that size. This does not establish a universal serialization ceiling or test other provider adapters.

`src/head-tail.ts` works on decoded strings, not streams. It budgets 40,000 Unicode code points by default (not bytes, tokens or grapheme clusters), including `\n[… omitted …]\n`. Overflow splits the remaining allowance evenly, odd point to the head. If both ends and the marker won't fit, it uses `…` instead; zero returns empty. It only scans a bounded prefix and copies bounded edge windows. It is not wired into Pi.

For M1b, first verify off-mode and disabled-tool isolation. Try wrapping `BashOperations` via `createBashTool` to capture chunks before snapshot truncation without running the command twice. Stream to bounded edge buffers and a private overflow file. Check multibyte results on the wire: 40,000 code points can exceed 50 KiB. A text-only result hook cannot recover the missing head.
