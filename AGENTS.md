# Working on pi-hand

- Read `README.md`, `docs/SPEC.md` and `docs/PLAN.md`. Check `git status` first; preserve unrelated work.
- This is a private, local Pi extension. No remote, publication, global installation, host edits or changes to Pi, FreeHand or coordinator checkouts. Use a topic branch and signed commits. Seek independent review before integration.
- Prefer documented Pi APIs and small TypeScript modules. Pi supplies runtime peers. Keep off-mode inert and respect disabled tools, explicit instructions and project trust.
- Use synthetic data, temporary directories and the loopback fixture. Never commit sessions, credentials, private traces or `.pi/` settings. Ask before live provider experiments.
- `bun install --frozen-lockfile --ignore-scripts` then `bun run check`. Test what Pi actually sends, not only what the UI shows. Update docs and report evidence and gaps.
