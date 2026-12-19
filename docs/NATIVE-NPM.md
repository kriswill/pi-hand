# Native npm packages

RC.2 targets a trimmed native terminal with a JavaScript fallback. It is **not** a self-contained replacement for Pi. The wrapper still needs Node or Bun and uses that interpreter for the Pi CLI. The extension, themes and WASM stay on disk. The separate `bun run pack:npm` build is a JavaScript-only compatibility test, not the native release artifact.

## Build

Use Bun 1.5.0, Node 24 and npm on Linux or macOS. The compiler can download target runtimes on first use. From the repository root:

```sh
bun install --frozen-lockfile --ignore-scripts
bun run pack:npm full                 # current platform only
bun run pack:npm full win32-x64       # one specific target
bun run pack:npm full all             # one wrapper and all five native packages
bun run pack:npm trim all             # private trimmed builds
bun run pack:npm release all          # five publishable trimmed packages and wrapper
node scripts/check-native-release.mjs # check release tarballs and print SHA-256 digests
```

| Platform | x64 | ARM64 | Executable |
| --- | --- | --- | --- |
| Linux (glibc) | `linux-x64` | `linux-arm64` | `pi-hand` |
| macOS | JavaScript only | `darwin-arm64` | `pi-hand` |
| Windows | `win32-x64` | `win32-arm64` | `pi-hand.exe` |

On macOS, only Apple Silicon running an ARM64 interpreter selects a native frontend. Intel Macs and x64 interpreters under Rosetta use the JavaScript client.

Each `dist/native/<full|trim|release>/<target|all>/` contains `pi-hand.tgz` and one `<target>.tgz` per selected platform. x64 uses Bun's baseline CPU target. The wrapper declares exact-version optional dependencies named `@kriswill/pi-hand-<target>`, restricted by `os`, `cpu` and, on Linux, `libc`. Keep each set together: **installing the wrapper tarball alone does not install the adjacent tarballs**. Use the checks below rather than installing test artifacts into your regular profile. `full` and `trim` packages remain private; `release` requires `all` and uses the Bun 1.5.0 runtime archives pinned by SHA-512 in `scripts/bun-runtime.mjs`.

## Check

```sh
# After building release all, on a matching host with Bash (Git Bash on Windows):
bun scripts/smoke-native.ts release all
# More extensive installer and terminal checks on Linux/macOS with tmux:
bun scripts/check-native.ts release all
```

Use the same flavor and selection as the build; omit `all` for a host-only build. The smoke test runs offline after dependencies are installed. It extracts the wrapper and host package into a temporary directory, checks the actual native frontend and Pi RPC through Node and Bun, and tests JavaScript fallback with a damaged binary. The **Native frontends** workflow runs on relevant pull requests, manual dispatch and calls from the release workflow. It tests both the full private pilot and the release set on matching runners. It cannot publish. A successful cross-build alone does not demonstrate that the binary runs on its target.

Run `bun scripts/check-native.ts release all --consumer` on each target to install from the loopback registry and execute the generated npm shim, including `.cmd` on Windows. The installer suite serves local archives from a loopback registry. npm and Bun fetch public Pi peers normally. It uses temporary homes and prefixes for npm, Bun and Pi installs, including terminal session switching, the host-loaded extension, missing optional dependencies and launcher resolution. No model account is needed.

## Runtime and release boundaries

- On POSIX, Node remains resident to supervise the child and forward termination signals. Bun can replace the launcher process. The JavaScript shim selects only a matching package nested under the wrapper or hoisted beside it. It checks the executable format and CPU before launching. Missing, mismatched or truncated packages and failed spawns fall back to JavaScript. A frontend that starts and then exits or crashes is never replayed. No postinstall download is used.
- Pi RPC uses the original Node or Bun interpreter, not the compiled frontend. `--doctor` and `--update` stay in JavaScript. The embedded runtime never receives `BUN_BE_BUN`; under Node it does not receive `BUN_OPTIONS` either. `pi install` still loads the extension in the host.
- Compare both flavors on dependency updates. Bun's experimental `--trim` cannot infer every call in dynamically loaded Pi code.
- Each platform package includes `native.js` (the compiler input), Bun's upstream license and relinking instructions. macOS CI checks code signature integrity; this is **not** Apple Developer ID signing or notarization. Windows builds do not carry an Authenticode signature. See the [release gates](PUBLISHING.md#native-release-gates) before any publication.
