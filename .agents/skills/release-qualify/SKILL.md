---
name: release-qualify
description: Establish the original qualifying main run and validate its exact release artifact. Use when waiting for CI or checking if pi-hand is ready to tag.
---

Run `bun run release qualify VERSION --watch --timeout 120`. A watcher timeout stops the observer only. Check `qualified`, not just a green build, a skipped retry or a PR. Use `bun run release diagnose --run ID` for individual jobs. See [failure modes](references/failure-modes.md).

Run `bun run release inspect VERSION --record` and compare the original run, artifact ID, archive SHA-256, inner SHA-256, SHA-512, version and channel. The outer ZIP digest is **not** the tarball digest. Check no scripts and no changed rights. Only if dispatch was authorized, `bun run release validate VERSION --expect MERGE_SHA --channel CHANNEL --apply`. This is nonpublishing, but a remote write. Wait and re-read status. Verify the manual run used the same SHA and artifact before passing to `release-publish`. Never rebuild an already qualified commit.
