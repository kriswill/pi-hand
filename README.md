# pi-hand

A private, local [Pi](https://pi.dev/) extension for testing a FreeHand-style coding workflow: a small prompt, one shell and enough feedback to manage a long conversation. No fork, daemon or provider of its own.

**Working today:** `--hand` narrows the active tool list to Bash if already enabled and uses a short default preamble. Pi still supplies trusted project files, skills, appended instructions and the working directory. Explicit custom or forced prompts win. `/hand` shows mode, active tools and context usage, without calling a model. Without the flag, the extension registers the flag and command but does not change tools or prompts.

**Not yet implemented:** custom shell output, model-facing telemetry, editable context, checkpointing and integrations. The current profile uses Pi's own Bash, persistence and compaction. Tool selection is not a sandbox. Other extensions can still change the request.

## Run it

Run commands from this checkout in a normal shell. Tested with Pi 1.8.0, Bun 1.4.5 on Linux. Pi loads TypeScript directly; the extension has no runtime dependencies beyond Pi.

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
bun run check                    # strict types, unit tests and host Pi smoke test
PI_HAND_TEST_BIN="$PWD/node_modules/.bin/pi" bun run smoke  # pinned npm CLI, optional
npm pack --dry-run --ignore-scripts   # inspect the future package boundary only
```

`tests/smoke.ts` uses a temporary home and project, an isolated Pi config, synthetic instructions, and a loopback streaming fixture. It checks the provider request, not just the TUI. It needs permission to bind localhost, not a real model account. `bun test` alone is the fast unit suite. The SDK's CLI shadows the system Pi in Bun scripts; the smoke test prefers host Pi and prints its path.

- [Specification](docs/SPEC.md) — design, invariants and proposed features.
- [Implementation and comparison plan](docs/PLAN.md) — milestones and acceptance criteria.
- [Agent conventions](AGENTS.md) · [FreeHand kickoff](docs/FREEHAND.md).

Start `freehand` here and ask it to read and follow `docs/FREEHAND.md`, or run `freehand -p - < docs/FREEHAND.md` for the bounded noninteractive assignment. This starts real model work, unlike the smoke test.

Private and unpublished. `private: true`, `UNLICENSED` and an explicit file allowlist are intentional. A public npm scope, license and distribution process are future owner decisions.
