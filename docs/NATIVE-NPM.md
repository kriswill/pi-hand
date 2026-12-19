# Native npm pilot: Apple silicon

The pilot produces a pair of **private tarballs for local testing**, not a release. The normal `bun run pack:npm` and release workflow still ship the JavaScript client.

```sh
bun install --frozen-lockfile --ignore-scripts
for mode in full trim; do
  bun run pack:npm "$mode"
  bun scripts/check-native.ts "$mode"
done
```

Run on macOS arm64 with Bun 1.5.0, Node 24, npm, Bash and tmux. Each `dist/native/<mode>/` holds `pi-hand.tgz` (launcher, JS fallback, extension, assets) and `native.tgz` (`@kriswill/pi-hand-darwin-arm64`, same version, OS/CPU restricted). A loopback registry serves these archives under their real names; npm and Bun fetch the pinned Pi peers and their dependencies normally. The checks use temporary home directories and prefixes, not the operator's global installs or Pi profile.

- **`npm install -g` and `bun add -g`:** the package declares the binary as an exact optional dependency. The JS shim keeps package-manager ownership of the command and passes the selected interpreter, installed peer entries and package root to the frontend. Pi RPC still runs with Node or Bun, **not** the compiled executable. The shim accepts the binary only from the package's own `node_modules` or hoisted beside the package, never from `NODE_PATH`, the home directory, the working directory or another ancestor. A missing, mismatched or non-executable binary uses the JS client; there is no postinstall download. The frontend never receives `BUN_BE_BUN`, and receives `BUN_OPTIONS` only when the interpreter is Bun, so under Node neither reaches the session or the commands it runs. `--doctor` and `--update` stay in the original JS launcher path.
- **`pi install npm:@kriswill/pi-hand`:** Pi loads `src/index.ts` in the host as before. It may install the optional artifact, but it need not execute it. The check installs through Pi and exercises the installed extension both off and on against a loopback provider.
- **`--trim`:** the client is bundled, but Pi peers load from disk, including resources resolved relative to those peers. Bun's experimental trimmer cannot infer every call in dynamically loaded code. Compare both flavors on each dependency update. On the pilot host the platform tarball was about 31.7 MB trimmed versus 68.7 MB full (decimal, compressed). The check exercises the native frontend's RPC self-test, real terminal session switching against the pinned SDK Pi, a JS-only install, the fallback from an unusable binary, and planted packages and Bun variables that must be ignored.

**Before release:** use a new shared version; audit redistributable Bun/runtime licenses and notices, binary signing, and the platform/architecture matrix. Add reviewed CI build and artifact-verification jobs, including a decision on which flavor to ship. Qualify interactive demo assets, clipboard, login handoff and update behavior on shipping targets. Publish the matching platform package before the wrapper only with separate release authorization. This pilot does not modify publishing permissions or qualify Windows, Intel macOS or Linux binaries.
