# Native npm pilot

This is a **private build for local testing**, not a release or a standalone replacement for Pi. The normal `bun run pack:npm` and release workflow still ship JavaScript. The pilot compiles the terminal with Bun and keeps the Pi CLI, extension, themes and WASM on disk.

## Build

Use Bun 1.5.0, Node 24 and npm on Linux or macOS. The compiler can download target runtimes on first use. From the repository root:

```sh
bun install --frozen-lockfile --ignore-scripts
bun run pack:npm full                 # current platform only
bun run pack:npm full win32-x64       # one specific target
bun run pack:npm full all             # one wrapper and all five native packages
bun run pack:npm trim all             # experimental smaller binaries
```

| Platform | x64 | ARM64 | Executable |
| --- | --- | --- | --- |
| Linux (glibc) | `linux-x64` | `linux-arm64` | `pi-hand` |
| macOS | JavaScript only | `darwin-arm64` | `pi-hand` |
| Windows | `win32-x64` | `win32-arm64` | `pi-hand.exe` |

On macOS, only Apple Silicon running an ARM64 interpreter selects a native frontend. Intel Macs and x64 interpreters under Rosetta use the JavaScript client.

Each `dist/native/<full|trim>/<target|all>/` contains `pi-hand.tgz` and one `<target>.tgz` per selected platform. x64 uses Bun's baseline CPU target. The wrapper declares exact-version optional dependencies named `@kriswill/pi-hand-<target>`, restricted by `os`, `cpu` and, on Linux, `libc`. Keep each set together: **installing the wrapper tarball alone does not install the adjacent tarballs**. Use the checks below rather than installing the pilot into your regular profile.

## Check

```sh
# After building full all, on a matching host with Bash (Git Bash on Windows):
bun scripts/smoke-native.ts full all
# More extensive installer and terminal checks on Linux/macOS with tmux:
bun scripts/check-native.ts full all
```

Use the same flavor and selection as the build; omit `all` for a host-only build. The smoke test runs offline after dependencies are installed. It extracts the wrapper and host package into a temporary directory, checks the actual native frontend and Pi RPC through Node and Bun, and tests JavaScript fallback with a damaged binary. The **Native frontend pilot** workflow runs on relevant pull requests and manual dispatch. It cross-builds both flavors, then runs the smoke test on matching runners. It cannot publish. A successful cross-build alone does not demonstrate that the binary runs on its target.

The installer suite serves the private archives from a loopback registry. npm and Bun fetch public Pi peers normally. It uses temporary homes and prefixes for npm, Bun and Pi installs, including terminal session switching, the host-loaded extension, missing optional dependencies and launcher resolution. No model account is needed.

## Runtime and release boundaries

- The JavaScript shim selects only a matching package nested under the wrapper or hoisted beside it. It checks the executable format and CPU before launching. Missing, mismatched or unusable packages fall back to JavaScript; a frontend that started and exited with an error is not retried. No postinstall download is used.
- Pi RPC uses the original Node or Bun interpreter, not the compiled frontend. `--doctor` and `--update` stay in JavaScript. The embedded runtime never receives `BUN_BE_BUN`; under Node it does not receive `BUN_OPTIONS` either. `pi install` still loads the extension in the host.
- Compare both flavors on dependency updates. Bun's experimental `--trim` cannot infer every call in dynamically loaded Pi code.
- **Before release:** review licenses and runtime notices, signing/notarization, per-artifact provenance and supported platforms. Qualify demo assets, clipboard, login and update behavior natively. Select one flavor and a new shared version. Publishing platform packages before the wrapper requires separate authorization.
