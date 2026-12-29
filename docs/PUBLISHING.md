# GitHub and npm release checklist

Public [GitHub repository](https://github.com/kriswill/pi-hand) and [npm package](https://www.npmjs.com/package/@kriswill/pi-hand). The [Pi catalog](https://pi.dev/packages/@kriswill/pi-hand) indexes npm metadata and may lag a release. The Git checkout remains `private: true` so `npm publish` from the root is not the release path. No token is stored in this repository. A package returning 404 is not a reservation or proof of permission to publish.

## Before each release

1. MIT is approved for pi-hand. Check [LICENSE.md](../LICENSE.md), [third-party notices](../THIRD_PARTY_NOTICES.md) and rights to every asset, including the fixture image. Confirm both files ship unchanged in source, runtime, npm and Windows distributions. Licensing approval is not authorization to push or publish.
2. Inspect the complete history to be shared (`git log --stat`, `git rev-list --objects HEAD`), not just the last diff. Never include local agent settings, sessions, exports, credentials, traces or recovery directories. Use an empty repository and review visibility before adding any remote. Only push the reviewed branch after explicit authorization, not all local refs or the old private RC tag. Keep `main` protected, require CI and review. Check actions are allowed by repository policy.
3. Require explicit authorization for integration, remote changes and publication. Protect release tags (`v*`) and the GitHub **npm** environment. Require a reviewer and limit deployment to release tags. Leave the repository variable `NPM_PUBLISH_ENABLED` unset until the registry binding and publication approval are complete.

## Release operator toolkit

In a trusted full checkout, start with `bun run release status` (main's version), or `bun run release plan VERSION`. Pi loads the eight project skills under `.agents/skills`; start with `release`. No global install or project settings are needed. The installed npm client does not include release tools. Use this repository’s current CLI from a clean checkout with the target commit and signed tag fetched. It targets **kriswill/pi-hand** on github.com, not a configurable upstream. It expects Linux, current Bun and GitHub CLI, authenticated read access to Actions and repository variables, Git with signing and verification configured, Node, Info-ZIP (zip), curl, tar, gzip, sha256sum, Bash and jq.

```sh
bun run release --help
bun run release status 0.4.1 --json
bun run release qualify 0.4.1 --watch --timeout 120
bun run release diagnose --run 51007779357
bun run release recover 0.4.1 --explain
bun run release report 0.4.1 --html > /tmp/your-private-directory/status.html
```

`status`, `plan`, `qualify`, `report` and `recover` observe live services. `plan` and `recover` include next-step guidance. `--json` returns structured observations (one object per poll); `--summary` emits GitHub Markdown. `diagnose` reports job and failed step names without dumping logs. `--watch` polls at 15-second intervals, stops at owner approval or a decision point and returns 2 on timeout (in-flight API calls have separate limits). It never cancels GitHub jobs. A successful **status** means the observation succeeded, not that the release passed. Check `state` and `action`. `qualify` needs the original passing job to return success. API failures stop the command, never count as absence.

### One operation at a time

Use a bare stable or `-rc.N` version. Pin `--channel` to the reviewed `latest` or `next` on validation and tagging (required for RCs; stable defaults to `latest`). The following operations preview by default. Add `--apply` only for the specifically authorized step, **not** to the whole list. `--dry-run` rejects `--apply` and `--record`. `--expect` is a full 40-character commit ID. The operator and independent reviewer decide what to release. The toolkit does not infer consent, bypass required checks, merge a PR, approve a deployment, edit a channel override, or run `npm publish` directly.

| Command after `bun run release` | Boundary |
|---|---|
| `prepare VERSION --file BULLETS` | On a clean `release/VERSION` branch based on current main, update only the five versioned files. Use an external Markdown file with bullets, not a heading. Review the diff, test, sign and seek independent review. Identical partial edits are safe to resume. |
| `pr VERSION --expect REVIEWED_SHA --file BODY` | Push only the clean signed release commit and open its PR against main. Use a separate reviewed PR body. Require explicit merge scope and verify the actual merge SHA, not just the head. |
| `validate VERSION --expect MERGE_SHA --channel CHANNEL` | After `qualify` and `inspect`, dispatch the nonpublishing workflow on unchanged main. If the dispatch already exists, observe instead. |
| `tag VERSION --expect MERGE_SHA --channel CHANNEL` | Following validation and separate permission, verify or create the signed local tag, reserve an **absent** `NPM_JS_TAG` with a create-only request, then push exactly the signed object. Check the workflow and wait for the human. |
| `draft VERSION --expect MERGE_SHA --file NOTES` | After registry verification, stage the six downloads and create or finish the matching **unpublished** draft. Only missing files can be uploaded. |
| `publish-page VERSION --expect MERGE_SHA --file NOTES` | Recheck notes, tag, qualification, channel and all six digests. Publish the existing draft. Stable releases become latest; RCs stay prereleases. |
| `repair VERSION --expect MERGE_SHA --file NOTES` | Separately authorized upload of missing public assets only. Conflicting bytes always stop. |
| `cleanup VERSION --expect MERGE_SHA` | After the page is verified, clear only a matching `NPM_JS_TAG`. Require exclusive operator control: GitHub variables have no atomic compare-and-delete. Never clear another release’s gate. Recheck any manual override separately. |

Run `inspect VERSION` to check the qualified archive, npm manifest, notices and inner hashes. `verify VERSION` checks the signed tag, public registry bytes, channel and provenance subject, source, ref and workflow. This compares published statements, not an independent verification of Sigstore signatures. `assets VERSION` also builds the source bundle in a disposable detached worktree, verifies the Windows ZIP and compares expected asset digests. Neither uploads nor retains the staged bytes. `notes VERSION --previous PREVIOUS` produces a starting point from the merged changelog. Review and edit privately; use a bare version title. `audit VERSION` checks the public page and all six digests. Only a successful audit with no outstanding gate for this version reports `COMPLETE`.

### Recovery and receipts

`--record` saves `release.json`, `events.jsonl`, `report.html` and, for artifact checks, `checksums.json` under `${XDG_STATE_HOME:-$HOME/.local/state}/pi-hand/releases/VERSION/` (private directory outside the checkout). Remote writes always journal their intent and create an exclusive local `pending.json` before calling external tools. A lost response leaves it in place. This fence coordinates the same state directory, **not** separate hosts. Use one release operator. Re-run `recover`, check active writers and the exact remote effect, and only with operator agreement archive that one pending file before continuing. Never replay an upload or delete a gate merely because a command timed out. A fresh machine without receipts can observe remote milestones; it cannot infer ownership or authorization. Older releases using different branch conventions, superseded channels or expired artifacts can require manual reconciliation.

For the complete failure matrix see `.agents/skills/release-recover/references/compensation-matrix.md` in the development checkout. `bun --no-env-file tests/release-simulation.ts` exercises the real CLI with disposable stand-ins for Git, npm metadata and GitHub, injecting lost responses after writes. No live publisher is available to the simulation.

## Run CI locally

Use Linux with Node 24, npm 11.5.1+ (current npm 11 recommended), Bun 1.5.0, Bash, jq, tmux and Info-ZIP (zip). Package installation fetches public dependencies; agent tests use synthetic data, explicit loopback providers and isolated projects. No model account, Nix setup or patched system `pi` is required.

```sh
bun install --frozen-lockfile --ignore-scripts
bun run ci:pr  # Linux pull-request path
# Separate main qualification (does not include the PR checks):
bun run ci
# Or rerun individual suites. Only build writes the two distributions:
bun run ci:build          # npm tarball, Windows ZIP and checksum
bun run ci:terminal       # lint fixtures, native and standalone TUI, shell, product
bun run ci:development    # Bun setup and live reload
bun run ci:installed      # login, project trust, updates and settings (requires npm tarball)
bun run ci:packages       # npm lifecycle and ZIP checks (requires both distributions)
bun run ci:distribution   # both of the above in sequence; does not rebuild
bun run ci:consumer       # fresh npm install of that tarball on this host
# For the tarball alone:
bun run pack:npm
bun run check:npm
tar -tzf dist/npm/pi-hand.tgz
sha256sum dist/npm/pi-hand.tgz
```

## One qualification per main commit

A **PR check** tests the proposed change. A **qualification** tests a specific `main` commit and its distributions. **Release validation** selects those same bytes; it never runs CI. **Publication** uploads them to npm. A **GitHub Release** is the separate public release page and downloads. A signed tag alone is not a GitHub Release.

| Event | What runs |
| --- | --- |
| Pull request | Linux format check, offline workflow fixtures, `bun run check` (typecheck, lint, unit and loopback tests), pack, the `release.yml` manifest condition on that package, then an isolated npm install with scripts disabled, license checks, lifecycle scan, RPC self-test, version check and settings launch rules. Beside it, the terminal and development suites of the qualification. No release artifacts. |
| Push to `main` | Build distributions in parallel with terminal and development tests. Check lint, login, update, settings, installed-package and Windows ZIP behavior. Do not repeat PR formatting, typecheck, unit tests or source loopback suites. Ubuntu and Windows consumers install the same npm artifact. Windows also tests the installer. Only then does `qualified` record success. |
| Manual **CI** on `main` | Same guard and qualification as a push. Use for a missing run, for example after a skipped push. A prior pass skips the expensive work. |
| Manual **npm release** on `main` | Check eligibility, package manifest, integrity and proposed channel. No publishing. |
| Signed version tag | Validate the qualified artifact, request protected npm approval if enabled, upload, then independently verify registry availability. |

On a cache miss, `build`, `terminal` and `development` start independently. After `build` succeeds, three groups run in parallel:

- `installed` downloads the npm tarball and tests login, project trust, updates and settings (on Node and Bun) against the frozen checkout dependencies. It needs neither a separate stock Pi installation nor the ZIP.
- `packages` downloads the same tarball and the Windows ZIP with its checksum. It installs pinned stock Pi for npm integration and checks the Windows installer on Linux.
- The checkout-free `consumer` matrix tests fresh installs on Ubuntu and Windows. macOS does not qualify a release: GitHub often has no Mac free. [Nightly coverage](#nightly-and-manual-coverage) tests it.

The `qualified` job requires all of them. An uploaded artifact alone is never a pass. Pull requests run the `linux` check and, beside it, the terminal and development suites. They upload no artifacts and never qualify a release.

Locally, `bun run ci` runs the same tasks sequentially with one temporary stock Pi. Rerun `ci:build` after source changes before testing distributions. Use the `ci:*` commands locally; the internal `scripts/ci.sh task` interface expects GitHub to have set up the job environment. The local consumer checks only the current host, not the native Windows installer. Hosted Linux jobs install only missing system tools (`zip` for building, `tmux` for `development`, `installed`, `packages` and the pull request suites; the terminal job uses [Ghostty VT](DEVELOPMENT.md#terminal-integration)).

`ci.yml` serializes runs by ref and SHA. `scripts/qualified-run.sh` looks only at this repository’s `ci.yml` runs for that exact SHA on `main` (push or manual dispatch). It requires a successful `qualified` job, including prior attempts, not a green PR, a skipped job or an identical tree on another commit. A persistent `pi-hand/main-qualified` commit status prevents an automatic rebuild if run history is lost. The status alone cannot select an artifact. API errors fail closed.

Use **Re-run failed jobs** for a failed qualification. On retry, the build refuses to overwrite qualified artifacts, and the final job refuses to qualify a second run for the same commit. Keep successful artifacts for 90 days, subject to repository retention limits. If a qualifying run or its artifacts are gone, stop: neither rebuild that SHA nor substitute a PR or another commit’s files. Prepare a new reviewed commit on `main` if a new qualification is needed. Never move an existing tag. Hosted checks do not qualify native desktop behavior. Local checks do not confer hosted qualification.

## Nightly and manual coverage

[**Nightly coverage**](../.github/workflows/nightly.yml) runs at 04:23 UTC and from **Actions → Nightly coverage → Run workflow**. Choose `main`; other refs fail before checkout. These read-only checks never qualify, rebuild or publish a package. Its macOS job is the only hosted macOS check. During rollout, keep the existing development gate until the reload repair passes main CI and the new workflow passes both scheduled and manual checks.

- **Development** tests the triggering `main` SHA on Ubuntu. It runs the full `reload` task (checkout smoke, checkpoints, reload, driver and worktrees) even if selection or macOS fails. A manual package selection does not change this source SHA.
- **macOS** tests the newest qualified run by CI run number among the last 20 `main` runs of `ci.yml`. Leave both inputs blank for this search. Only same-repository pushes and manual runs with a successful `qualified` job count. A later skipped duplicate, overall run conclusion or commit status is not proof. The selector checks all attempts (at most 100 jobs and 100 artifacts per run; incomplete evidence fails). A failed-jobs retry can qualify an earlier successful build.
- **To test one exact package on macOS**, for example after an Apple-specific change, supply both `ci_run` (the original qualifying run ID, not the run number) and `ci_sha` (full lowercase main SHA). Compare the package hash in the summary with the candidate. Do not treat a different night's result as evidence for that package. A release does not wait for this check.

The selector checks the run, repository, SHA and build time window for exactly one unexpired `pi-hand-npm` and `consumer-policy` each. The macOS job downloads by immutable ID, verifies each ZIP against its GitHub SHA-256 digest and extracts only the expected file. With Node 24 and no checkout it runs the same script-disabled npm install, lifecycle scan and RPC self-test as the main consumers. Missing, ambiguous or mismatched evidence stops the check; never switch to older artifacts to get a pass.

Watch **Actions → Nightly coverage** for the last scheduled run and last successful SHA for each job. Enable Actions failure notifications and check the schedule daily: missing runs send no failure notification. If a run is missing, check whether scheduling is disabled or delayed, then dispatch on `main`. A queued job or runner-acquisition cancellation with no test steps is a coverage gap, not a package failure. Check the selection summary for run, SHA, job IDs and archive identities; distinguish a selection or download failure from a failed install, lifecycle scan or self-test. Preserve the failure link and use the exact inputs to investigate.

Before relying on these checks, verify a scheduled run, a blank manual run and an exact run/SHA selection on hosted runners. Compare the downloaded archive hashes and member lists on macOS with the main CI artifacts. After a retry of an unrelated job, inspect the CI run ID and `run_attempt` alongside `jobs?filter=all`: compare each build and qualification job’s `id`, `run_id`, `run_attempt`, SHA and timestamps with the original records. Confirm that the same producer and artifact IDs still match. Stop on ambiguous evidence or a later successful build; do not substitute an older build.

Offline contracts: `bash tests/ci-workflow.sh` (including synthetic archive downloads) and `bun test tests/nightly.test.ts` (synthetic GitHub responses). Neither needs a token.

## Dependency lifecycle policy

1. **Publish no install hooks.** The private checkout has development commands. The generated npm manifest omits `scripts` entirely, and `release.yml` rejects a tarball that includes them.
2. **Document `--ignore-scripts` by default.** Keep the flag in npm and Bun install and upgrade examples, including PowerShell.
3. **Keep scripts disabled.** CI, worktree provisioning and both self-updaters pass `--ignore-scripts` explicitly. The update tests check the actual package-manager arguments.
4. **Review dependency hooks before release.** Block new or changed install hooks in the fresh consumer graph. Reviewing a hook does not enable it.

To check a public release independently, run `npm view @kriswill/pi-hand@latest scripts --json` (or substitute `@next`). Expect no scripts. The only dependency is `smol-toml`, at an exact version; the release check refuses any other entry in `dependencies`. This checks pi-hand’s own manifest, not its dependencies. To verify operation, follow the [installation instructions](../README.md#standalone-terminal) with `--ignore-scripts` and run `pi-hand --self-test`.

`bun run check:npm`, the Linux and Windows consumer jobs and the nightly macOS job inspect the **fresh npm installation of the tested tarball**, not the checkout lockfile. They install with `--ignore-scripts` and scan the installed packages, including nested and scoped copies, before starting the client. The nightly job does not block a release. The table appears in the log and GitHub job summary. No extra install or scanner dependency is required.

- Check `preinstall`, `install`, `postinstall` and npm’s implicit `node-gyp rebuild` for `binding.gyp`. Development and publishing hooks such as `prepare` on registry packages are not consumer install hooks.
- **Reviewed** means inspected and still disabled, not permission to execute. The `protobufjs@7.6.6` postinstall only warns about version ranges. The review pins its package, hook, exact command and the SHA-256 of the referenced script.
- New hooks and changes to reviewed versions, commands or script contents block qualification. Inspect the installed manifest and script before updating `scripts/check-lifecycle.mjs` in a reviewed change. Do not enable scripts to make the gate pass.
- **Scripts required for operation: 0** means that the installed RPC self-test passed with lifecycle scripts disabled. It does not cover every provider or a future dependency resolution. If the probe fails or cannot run, the result is unverified and CI fails.

## Registry setup and release

- `0.1.0-rc.2` was staged from the [validated artifact](https://github.com/kriswill/pi-hand/actions/runs/49444690933) at `00aa24c` and approved interactively. `latest` was moved from npm’s empty `0.0.0-stage` placeholder to the RC; `next` initially pointed to it. Never republish this version. Subsequent prereleases default to `next`.
- The GitHub `npm` environment requires owner approval and accepts only `v*` tags. Use npm 11.15.0+ for `npm trust` commands (OIDC publishing itself requires 11.5.1+). If no binding exists, configure the [npm trusted publisher](https://docs.npmjs.com/trusted-publishers/) with two-factor authentication: `npm trust github @kriswill/pi-hand --repo kriswill/pi-hand --file release.yml --env npm --allow-publish`. The [registry grants staging for new bindings](https://docs.npmjs.com/trusted-publishers/); `--allow-publish` requests direct publication. Verify effective permissions with `npm trust list @kriswill/pi-hand`. A new binding expires if it does not complete a successful publish within two days. Use GitHub-hosted runners. Enable `NPM_PUBLISH_ENABLED=true` only after binding and approval. Never store an npm token in CI.
### Prepare and publish

1. Review an unused version, its catalog image tag, changelog and release examples. Merge the release PR. Wait for **CI → qualified** on the exact merge SHA. Record the SHA and original qualifying run ID, not a later run that skipped the work.
2. Run **npm release** manually on `main`. Inspect the summary’s commit, linked qualifying run, version, channel, SHA-256 and SHA-512 integrity. Inspect `pi-hand-npm` from that run. If `main` moved, check the SHA before proceeding. The release workflow reads the qualified run directly; it does not upload another copy.
3. With authorization, set `NPM_JS_TAG` to the exact upcoming tag and push that signed tag at the qualified SHA. Do not tag the PR head. `NPM_NATIVE_TAG` does not enable this JavaScript release. Example in Bash with `sha` set to the reviewed full commit ID and `version` to the bare version:

```sh
tag="v$version"
git fetch origin main
git merge-base --is-ancestor "$sha" origin/main
git tag -s "$tag" "$sha" -m "pi-hand $version"
git verify-tag "$tag"
gh api --method POST repos/kriswill/pi-hand/actions/variables -f name=NPM_JS_TAG -f "value=$tag"
git push origin "refs/tags/$tag"
```

4. Confirm the tag workflow selected the same qualification and digest. The owner approves the **npm** deployment only after checking `Publish v… to npm (latest)` or the intended prerelease channel. Only this job has OIDC write permission. It checks the SHA-256 again before upload.
5. Wait for **verify**. npm can accept a package minutes before the public tarball is downloadable. The read-only check polls roughly every 20 seconds for up to about 20 minutes for the channel, SHA-512, SLSA provenance record and actual tarball bytes. A digest mismatch is a hard failure. A processing timeout is **not** evidence that upload failed. Re-run only **verify**, or run `bash scripts/verify-npm.sh "$version" "$channel" "$integrity"` with the recorded channel and `sha512-…` value. Do not republish. If an upload job itself failed, inspect its receipt and registry state first. A retry can still make the first upload after a failed validation, download or approval. If an earlier attempt reached the upload step and npm returns 404, the workflow refuses another upload. Investigate separately; never move the tag.
6. Confirm `npm view @kriswill/pi-hand dist-tags --json`, check the provenance source, tag, workflow and subject against the release, then continue to the GitHub Release below. After auditing the page, remove `NPM_JS_TAG` only if it still names this tag. Clean up any version-specific channel override you set.

## Choose the npm channel before tagging

`main` accepts `vX.Y.Z` and `vX.Y.Z-rc.N` tags matching the tested JavaScript manifest on commits reachable from `main`. Never reuse the published `v0.2.0-rc.2`. The separate `native-bun` branch owns the compiler, platform tests and `vX.Y.Z-native` releases on the `native` channel. `main` excludes those tags and rejects platform dependencies. Do not merge the experimental release workflow back into `main`.

There is no paired native release or automatic branch sync. To qualify an experiment without publication, manually run **npm release** (`release.yml`) with **Branch: native-bun** and download the resulting test artifacts. An experimental Git tag alone does not authorize npm publication. See the [native qualification guide](https://github.com/kriswill/pi-hand/blob/native-bun/docs/NATIVE-NPM.md#qualification).

Leave `NPM_LATEST_TAG` unset for a normal prerelease (`next`). To make a particular prerelease the default install, set the **repository** variable to its exact upcoming Git tag before starting validation or pushing the tag. For example, for a hypothetical RC.5:

```sh
gh variable set NPM_LATEST_TAG --body v0.1.0-rc.5
```

The validation summary previews the channel. Check the version and channel in the publish job name before approving the `npm` deployment. Only a tag push can publish; a manual run cannot. The variable is read during validation, so changing it after validation does not redirect a pending approval. Reject an unexpected deployment.

Publishing to `latest` leaves `next` unchanged. After publication, verify both with `npm view @kriswill/pi-hand dist-tags` and remove the override with `gh variable delete NPM_LATEST_TAG`. A stale value or wildcard cannot select a different release. This does not retag already published packages.

## Create the GitHub Release

The workflow does not publish a GitHub Release. After npm verification and explicit approval, use the **existing signed tag**. In a clean checkout at that tag, set `tag`, `sha` and `version` as above, `run` to the original **main CI** run ID from the validation summary, and `notes` to a reviewed Markdown file. Include user-visible changes and defaults, opt-outs, pinned npm and Bun commands with `--ignore-scripts`, `pi-hand --self-test`, and versioned guide and comparison links.

```bash
set -euo pipefail
test "$(git rev-parse HEAD)" = "$sha"
test "$(git rev-parse "refs/tags/$tag^{commit}")" = "$sha"
test "$tag" = "v$version"
git verify-tag "$tag"
# Package tracked source at the verified tag, even for a GitHub merge commit.
bash scripts/package.sh --release-tag
assets=$(mktemp -d)
gh run download "$run" -n pi-hand-npm -D "$assets/npm"
gh run download "$run" -n pi-hand-windows -D "$assets"
cp "dist/pi-hand-$version.tgz"{,.sha256} "$assets/"
mv "$assets/npm/pi-hand.tgz" "$assets/pi-hand-$version-npm.tgz"
curl -fsS "https://registry.npmjs.org/@kriswill/pi-hand/-/pi-hand-$version.tgz" | cmp - "$assets/pi-hand-$version-npm.tgz"
(cd "$assets" && sha256sum "pi-hand-$version-npm.tgz" > "pi-hand-$version-npm.tgz.sha256" && sha256sum -c ./*.sha256)
# Stable release only. For an RC replace --latest with --prerelease --latest=false.
gh release create "$tag" --verify-tag --latest --title "$version" --notes-file "$notes" \
  "$assets"/*.tgz "$assets"/*.zip "$assets"/*.sha256
```

Verify the public page, release notes and six asset digests (npm tarball, Linux source bundle, Windows ZIP and three checksums). Compare `gh release view "$tag" --json assets,isDraft,isPrerelease,url` with local `sha256sum` results. Check `gh api repos/kriswill/pi-hand/releases/latest --jq .tag_name` for a stable release. GitHub’s automatic source archives do not replace these files. If the release already exists, inspect it and repair only missing assets with authorization; never replace verified bytes silently.
