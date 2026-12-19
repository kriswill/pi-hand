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

`ci.yml` runs on PRs, pushes to main, manual dispatch and calls from the release workflow. Linux installs the upstream Pi version declared in `devDependencies` with npm in a temporary prefix. The isolated terminal passes the selected CLI path through `PI_HAND_TEST_BIN` so `--demo` cannot fall back to a host installation. It tests the source, both UIs and project controls, the staged npm package and Windows ZIP. The compatibility artifact is bundled JavaScript with external Pi peers. The release wrapper and platform archives are built separately by `native.yml`. The extension is TypeScript loaded by Pi. The checked tarball has an exact file allowlist and no install scripts. CI then installs that same tarball on Linux, macOS and Windows for account-free RPC self-tests. Windows also tests the ZIP installer against the npm shim. Hosted tests are not desktop qualification. Local `bun run check` can still exercise your own `pi` for compatibility; results from a customized host are not the release baseline.

## Registry setup and release

- `0.1.0-rc.2` was staged from the [validated artifact](https://github.com/kriswill/pi-hand/actions/runs/49444690933) at `00aa24c` and approved interactively. `latest` was moved from npm’s empty `0.0.0-stage` placeholder to the RC; `next` initially pointed to it. Never republish this version. Subsequent prereleases default to `next`.
- The GitHub `npm` environment requires owner approval and accepts only `v*` tags. Use npm 11.15.0+ for `npm trust` commands (OIDC publishing itself requires 11.5.1+). If no binding exists, configure the [npm trusted publisher](https://docs.npmjs.com/trusted-publishers/) with two-factor authentication: `npm trust github @kriswill/pi-hand --repo kriswill/pi-hand --file release.yml --env npm --allow-publish`. The [registry grants staging for new bindings](https://docs.npmjs.com/trusted-publishers/); `--allow-publish` requests direct publication. Verify effective permissions with `npm trust list @kriswill/pi-hand`. A new binding expires if it does not complete a successful publish within two days. Use GitHub-hosted runners. Enable `NPM_PUBLISH_ENABLED=true` only after binding and approval. Never store an npm token in CI.
- Bump the source manifest to an unused semver, review, merge and wait for green CI. A manual **npm release** run always validates without publishing, even if run on a tag. Inspect its artifacts, version, integrity and printed digest. When authorized, push a signed `v<package.json version>` tag at the reviewed commit. No branch push or PR can trigger publishing.
- `release.yml` requalifies the tag, checks its name against the packed version and reuses the tested tarball without rebuilding it. Only the publish job has OIDC write access. Stable releases go to `latest`. Check provenance and dist-tags on npm after publication. The workflow does not create a GitHub Release. Never move a public tag or reuse a published version.

## Native release gates

1. Run `bun run pack:npm release all` and `node scripts/check-native-release.mjs`. Check [native packaging](NATIVE-NPM.md), the Bun 1.5.0 license, relinking materials, runtime redistribution rights and each platform's signing policy with the owner before enabling publication. `codesign --verify --strict` checks the ad hoc macOS signature, not notarization. No Windows publisher certificate is configured. If production signatures are required, sign **before** packaging and repeat all checks; never modify a tested artifact.
2. Confirm ownership and configure GitHub trusted publishing for **each** package below and the wrapper. The wrapper's existing binding does not cover new names. If npm requires package creation first, complete the owner's separate bootstrap/2FA flow with a distinct placeholder version, not the candidate. Do not put credentials in the workflow. Use `npm trust list <package>` to verify `kriswill/pi-hand`, `release.yml`, environment `npm`, direct publish permission. A registry 404 is not confirmation of ownership.

   ```text
   @kriswill/pi-hand-linux-x64
   @kriswill/pi-hand-linux-arm64
   @kriswill/pi-hand-darwin-arm64
   @kriswill/pi-hand-win32-x64
   @kriswill/pi-hand-win32-arm64
   @kriswill/pi-hand
   ```

3. Require the ordinary CI and both native flavors on all five runners. The protected release workflow calls both workflows again and reuses the exact `native-release` archives. Inspect the six digests and channel on a manual preview. Approval requires `NPM_PUBLISH_ENABLED=true` **and** repository variable `NPM_NATIVE_TAG` set to the exact authorized tag, e.g. `v0.2.0-rc.2`, before pushing it. Remove the tag opt-in after publication. Without it the publish job is skipped, not redirected to the JavaScript build.
4. Only the protected `npm` job publishes. It rechecks the archive digests and publishes with provenance and scripts disabled. Each platform must be visible on the intended channel with matching integrity and provenance before proceeding. The wrapper is always last. If interrupted, rerun only the failed publish job while the exact artifacts are available (three days); do not rerun the build jobs; npm versions are immutable. Never move a Git tag or rebuild an already published version. Verify clean installs, `--version`, `--self-test` and both dist-tags afterward.

## Choose the npm channel before tagging

**0.2.0-rc.2 is restricted to `next`.** Leave `NPM_LATEST_TAG` unset for a normal prerelease (`next`). To make a particular prerelease the default install, set the **repository** variable to its exact upcoming Git tag before starting validation or pushing the tag. For example, for a hypothetical RC.5:

```sh
gh variable set NPM_LATEST_TAG --body v0.1.0-rc.5
```

The validation summary previews the channel. Check the version and channel in the publish job name before approving the `npm` deployment. Only a tag push can publish; a manual run cannot. The variable is read during validation, so changing it after validation does not redirect a pending approval. Reject an unexpected deployment.

Publishing to `latest` leaves `next` unchanged. After publication, verify both with `npm view @kriswill/pi-hand dist-tags` and remove the override with `gh variable delete NPM_LATEST_TAG`. A stale value or wildcard cannot select a different release. This does not retag already published packages.
