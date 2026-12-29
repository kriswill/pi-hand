# Working on pi-hand

- Read `README.md`, `docs/SPEC.md` and `docs/PLAN.md`. Check `git status` first; preserve unrelated work.
- pi-hand is public on GitHub, npm and the Pi catalog. The checkout manifest is intentionally private; `bun run pack:npm` generates the public package. See `docs/PUBLISHING.md`.
- No Python scripts, embedded programs or interpreter dependencies. Use Bun and TypeScript for new tooling and tests. One exception: Blood, in `blood/` with its own tests, for the native client that is replacing `tui/` and for `tui/hand.wasm`. Run `bun run blood:build` after every change to `blood/` and commit what it updates. Keep host-free code in packages with `caps: []`. See `docs/DEVELOPMENT.md`.
- Use a topic branch and signed commits. Seek independent review before integration. Push topic branches or open PRs only when explicitly requested. Do not merge, tag, publish, change remotes or take other remote actions without separate explicit authorization. No global installation, host edits or changes to Pi, FreeHand or coordinator checkouts.
- Keep `bun run lint:strict` and `bun run lint` clean and `lint-baseline.txt` empty. Run `bun run hooks` once per clone: commits then check format, lint and types of the staged files. GitHub does not. Use strict types in production and tests. Validate unknown input and use typed fixtures, not `any`, non-null assertions, unchecked casts or suppressions. See `docs/DEVELOPMENT.md`.
- Prefer documented Pi APIs and small TypeScript modules. Pi supplies runtime peers. Keep off-mode inert and respect disabled tools, explicit instructions and project trust.
- Use synthetic data, temporary directories and the loopback fixture. Never commit sessions, credentials, private traces or `.pi/` settings. Ask before live provider experiments.
- `bun install --frozen-lockfile --ignore-scripts` then `bun run check`. Test what Pi actually sends, not only what the UI shows. Update docs and report evidence and gaps.
