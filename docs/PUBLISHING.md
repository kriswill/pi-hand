# GitHub and npm release checklist

Public [GitHub repository](https://github.com/kriswill/pi-hand) and [npm package](https://www.npmjs.com/package/@kriswill/pi-hand). The [Pi catalog](https://pi.dev/packages/@kriswill/pi-hand) indexes npm metadata and may lag a release. The Git checkout remains `private: true` so `npm publish` from the root is not the release path. No token is stored in this repository. A package returning 404 is not a reservation or proof of permission to publish.

## Before each release

1. MIT is approved for pi-hand. Check [LICENSE.md](../LICENSE.md), [third-party notices](../THIRD_PARTY_NOTICES.md) and rights to every asset, including the fixture image. Confirm both files ship unchanged in source, runtime, npm and Windows distributions. Licensing approval is not authorization to push or publish.
2. Inspect the complete history to be shared (`git log --stat`, `git rev-list --objects HEAD`), not just the last diff. Never include local agent settings, sessions, exports, credentials, traces or recovery directories. Use an empty repository and review visibility before adding any remote. Only push the reviewed branch after explicit authorization, not all local refs or the old private RC tag. Keep `main` protected, require CI and review. Check actions are allowed by repository policy.
3. Require explicit authorization for integration, remote changes and publication. Protect release tags (`v*`) and the GitHub **npm** environment. Require a reviewer and limit deployment to release tags. Leave the repository variable `NPM_PUBLISH_ENABLED` unset until the registry binding and publication approval are complete.

## Run CI locally

Use Linux with Node 24, npm 11.5.1+ (current npm 11 recommended), Bun 1.5.0, Bash, tmux, Python 3 and zip. Package installation fetches public dependencies; agent tests use synthetic data, explicit loopback providers and isolated projects. No model account, Nix setup or patched system `pi` is required.

```sh
bun install --frozen-lockfile --ignore-scripts
bun run ci
# For the tarball alone:
bun run pack:npm
bun run check:npm
tar -tzf dist/npm/pi-hand.tgz
sha256sum dist/npm/pi-hand.tgz
```

`ci.yml` runs on PRs, pushes to main, manual dispatch and calls from the release workflow. Linux installs the upstream Pi version declared in `devDependencies` with npm in a temporary prefix. The isolated terminal passes the selected CLI path through `PI_HAND_TEST_BIN` so `--demo` cannot fall back to a host installation. It tests the source, both UIs and project controls, the staged npm package and Windows ZIP. The release artifact is a single JavaScript package with external Pi peers. Bun is used for bundling, not compiling an executable. The extension is TypeScript loaded by Pi. The checked tarball has an exact file allowlist and no install scripts. CI then installs that same tarball on Linux, macOS and Windows for account-free RPC self-tests. Windows also tests the ZIP installer against the npm shim. Hosted tests are not desktop qualification. Local `bun run check` can still exercise your own `pi` for compatibility; results from a customized host are not the release baseline.

## Dependency lifecycle policy

1. **Publish no install hooks.** The private checkout has development commands. The generated npm manifest omits `scripts` entirely, and `release.yml` rejects a tarball that includes them.
2. **Document `--ignore-scripts` by default.** Keep the flag in npm and Bun install and upgrade examples, including PowerShell.
3. **Keep scripts disabled.** CI, `setup-dev` and both self-updaters pass `--ignore-scripts` explicitly. The update tests check the actual package-manager arguments.
4. **Review dependency hooks before release.** Block new or changed install hooks in the fresh consumer graph. Reviewing a hook does not enable it.

To check a public release independently, run `npm view @kriswill/pi-hand@latest scripts --json` (or substitute `@next`). Expect no scripts. This checks pi-hand’s own manifest, not its dependencies. To verify operation, follow the [installation instructions](../README.md#standalone-terminal) with `--ignore-scripts` and run `pi-hand --self-test`.

`bun run check:npm` and the Linux, macOS and Windows consumer jobs inspect the **fresh npm installation of the tested tarball**, not the checkout lockfile. They install with `--ignore-scripts` and scan the installed packages, including nested and scoped copies, before starting the client. The table appears in the log and GitHub job summary. No extra install or scanner dependency is required.

- Check `preinstall`, `install`, `postinstall` and npm’s implicit `node-gyp rebuild` for `binding.gyp`. Development and publishing hooks such as `prepare` on registry packages are not consumer install hooks.
- **Reviewed** means inspected and still disabled, not permission to execute. The `protobufjs@7.6.6` postinstall only warns about version ranges. The review pins its package, hook, exact command and the SHA-256 of the referenced script.
- New hooks and changes to reviewed versions, commands or script contents block qualification. Inspect the installed manifest and script before updating `scripts/check-lifecycle.mjs` in a reviewed change. Do not enable scripts to make the gate pass.
- **Scripts required for operation: 0** means that the installed RPC self-test passed with lifecycle scripts disabled. It does not cover every provider or a future dependency resolution. If the probe fails or cannot run, the result is unverified and CI fails.

## Registry setup and release

- `0.1.0-rc.2` was staged from the [validated artifact](https://github.com/kriswill/pi-hand/actions/runs/49444690933) at `00aa24c` and approved interactively. `latest` was moved from npm’s empty `0.0.0-stage` placeholder to the RC; `next` initially pointed to it. Never republish this version. Subsequent prereleases default to `next`.
- The GitHub `npm` environment requires owner approval and accepts only `v*` tags. Use npm 11.15.0+ for `npm trust` commands (OIDC publishing itself requires 11.5.1+). If no binding exists, configure the [npm trusted publisher](https://docs.npmjs.com/trusted-publishers/) with two-factor authentication: `npm trust github @kriswill/pi-hand --repo kriswill/pi-hand --file release.yml --env npm --allow-publish`. The [registry grants staging for new bindings](https://docs.npmjs.com/trusted-publishers/); `--allow-publish` requests direct publication. Verify effective permissions with `npm trust list @kriswill/pi-hand`. A new binding expires if it does not complete a successful publish within two days. Use GitHub-hosted runners. Enable `NPM_PUBLISH_ENABLED=true` only after binding and approval. Never store an npm token in CI.
- Bump the source manifest to an unused semver, review, merge and wait for green CI. A manual **npm release** run always validates without publishing, even if run on a tag. Inspect its artifacts, version, integrity and printed digest. When authorized, set the repository variable `NPM_JS_TAG` to the exact upcoming JavaScript tag (for example `v0.2.0-rc.3`), then push that signed `v<package.json version>` tag at the reviewed commit. Remove the tag opt-in after publication. This is required in addition to `NPM_PUBLISH_ENABLED=true` and approval of the `npm` environment; `NPM_NATIVE_TAG` does not authorize a JavaScript release. No branch push or PR can trigger publishing.
- `release.yml` requalifies the tag, checks its name against the packed version and reuses the tested tarball without rebuilding it. The publish job checks its SHA-256 digest before upload and verifies registry integrity, provenance and channel afterward. Retries verify existing bytes rather than republishing. Only the publish job has OIDC write access. Stable releases go to `latest`. Check provenance and dist-tags on npm after publication. The workflow does not create a GitHub Release. Never move a public tag or reuse a published version.

## Choose the npm channel before tagging

`main` accepts `vX.Y.Z` and `vX.Y.Z-rc.N` tags matching the tested JavaScript manifest on commits reachable from `main`. Never reuse the published `v0.2.0-rc.2`. The separate `native-bun` branch owns the compiler, platform tests and `vX.Y.Z-native` releases on the `native` channel. `main` excludes those tags and rejects platform dependencies. Do not merge the experimental release workflow back into `main`.

There is no paired native release or automatic branch sync. To qualify an experiment without publication, manually run **npm release** (`release.yml`) with **Branch: native-bun** and download the resulting test artifacts. An experimental Git tag alone does not authorize npm publication. See the [native qualification guide](https://github.com/kriswill/pi-hand/blob/native-bun/docs/NATIVE-NPM.md#qualification).

Leave `NPM_LATEST_TAG` unset for a normal prerelease (`next`). To make a particular prerelease the default install, set the **repository** variable to its exact upcoming Git tag before starting validation or pushing the tag. For example, for a hypothetical RC.5:

```sh
gh variable set NPM_LATEST_TAG --body v0.1.0-rc.5
```

The validation summary previews the channel. Check the version and channel in the publish job name before approving the `npm` deployment. Only a tag push can publish; a manual run cannot. The variable is read during validation, so changing it after validation does not redirect a pending approval. Reject an unexpected deployment.

Publishing to `latest` leaves `next` unchanged. After publication, verify both with `npm view @kriswill/pi-hand dist-tags` and remove the override with `gh variable delete NPM_LATEST_TAG`. A stale value or wildcard cannot select a different release. This does not retag already published packages.
