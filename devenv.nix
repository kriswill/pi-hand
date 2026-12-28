# The Blood toolchain for the port. Enter with
# `devenv shell`; check with `devenv test`.
#
# Upstream's skill installs into ~/.blood. Here Nix owns the compiler instead,
# from the version and hashes in blood-toolchain.json, and `blood update` is
# replaced by scripts/blood-update.ts: it checks upstream's latest release and
# rewrites that pin (`--check` only reports). `blood toolchain` does not apply.
#
# Bun is not provided: the TypeScript side still uses the Bun that package.json
# names, from the host.
{ pkgs, lib, config, ... }:

let
  # Its Windows archive is for .github/workflows/windows-native.yml.
  pin = lib.importJSON ./blood-toolchain.json;
  inherit (pin) version archives;

  system = pkgs.stdenv.hostPlatform.system;
  archive = archives.${system} or (throw "Blood ${version} has no prebuilt toolchain for ${system}");

  blood = pkgs.stdenvNoCC.mkDerivation {
    pname = "blood";
    inherit version;
    src = pkgs.fetchurl {
      url = "https://github.com/anomalyco/blood/releases/download/v${version}/blood-${version}-${archive.host}.tar.gz";
      inherit (archive) sha256;
    };
    sourceRoot = ".";
    # Prebuilt and signed: install the bytes as released.
    dontConfigure = true;
    dontBuild = true;
    dontFixup = true;
    # `blood` finds std-store beside its own executable, so keep the archive whole.
    installPhase = ''
      runHook preInstall
      mkdir -p $out/libexec/blood $out/bin
      cp -R blood blood-dev std-store share LICENSE THIRD-PARTY-NOTICES.md UNICODE-LICENSE.txt $out/libexec/blood/
      ln -s ../libexec/blood/blood-dev $out/bin/
      runHook postInstall
    '';
  };

  # Everything but the `update` verb goes to the real compiler. Global flags may
  # precede the verb, and some take a value. Anything unknown is upstream's to judge.
  wrapper = pkgs.writeShellScriptBin "blood" ''
    args=("$@")
    i=0
    while [ "$i" -lt "$#" ]; do
      case "''${args[i]}" in
        --db | --slot | --store-branch | --color | --self-profile-trace) i=$((i + 2)) ;;
        --json | --no-color | --format=* | --color=* | --frozen | --read-only-store | --self-profile | --self-profile-json | --all-errors)
          i=$((i + 1))
          ;;
        update)
          command -v bun > /dev/null || {
            echo "blood update: needs Bun on PATH" >&2
            exit 2
          }
          exec bun --no-env-file --config=/dev/null \
            "''${DEVENV_ROOT:?run blood update inside the devenv shell}/scripts/blood-update.ts" \
            "''${args[@]:i+1}"
          ;;
        *) break ;;
      esac
    done
    exec ${blood}/libexec/blood/blood "$@"
  '';
in
{
  packages = [
    wrapper
    blood
    pkgs.nixd
  ];

  env = {
    # Never switch to, or download, a compiler other than this one.
    BLOOD_TOOLCHAIN = "local";
    BLOOD_TOOLCHAIN_AUTO = "0";
    # The skill for exactly this compiler version: $BLOOD_SKILL/SKILL.md
    BLOOD_SKILL = "${blood}/libexec/blood/share/skill";
    # For scripts/blood-build.ts only. nixpkgs' wrapped clang cannot target
    # WebAssembly, but native Blood builds need the wrapper's SDK paths.
    BLOOD_WASM_CC = "${pkgs.llvmPackages.clang-unwrapped}/bin/clang";
    BLOOD_WASM_LD = "${pkgs.llvmPackages.lld}/bin/wasm-ld";
  };

  # What .zed/settings.json starts. Without the zed profile, or on ARM Linux, where
  # upstream has no analyzer yet, the compiler's own server has to do.
  scripts.blood-lsp.exec = ''
    analyzer="${config.devenv.root}/.devenv/profiles/zed/profile/bin/blood-analyzer"
    if [ -x "$analyzer" ]; then exec "$analyzer"; fi
    exec ${wrapper}/bin/blood lsp
  '';

  # Only Zed's dev-extension builder needs Rust, not the Blood build or CI.
  profiles.zed.module =
    let
      overlay = builtins.fetchTarball {
        url = "https://codeload.github.com/oxalica/rust-overlay/tar.gz/59def1d7dacad833286281f8bfa4c8da6a549088";
        sha256 = "0ll4v6hl71q9zm721zah19jh7hxn43r38d1xzrz1kdp8nicrgd36";
      };
      rust = (pkgs.extend (import overlay)).rust-bin.stable.latest.minimal.override {
        targets = [ "wasm32-wasip2" ];
      };
      analyzerArchives = {
        aarch64-darwin = {
          host = "darwin-arm64";
          sha256 = "91a31eee62e35d2923c42da253c9ab3ef06bc5e8787681a08ca5d7ca3d03132d";
        };
        x86_64-linux = {
          host = "linux-x64";
          sha256 = "2c1e320c085f2c31c00984f463fb6ba6884af20e1bb65d42fc909c9cfbf9efde";
        };
      };
      analyzer = pkgs.stdenvNoCC.mkDerivation rec {
        pname = "blood-analyzer";
        version = "0.4.0";
        src = pkgs.fetchurl {
          url = "https://github.com/sharifhsn/blood-analyzer/releases/download/v${version}/blood-analyzer-${analyzerArchives.${system}.host}.tar.gz";
          inherit (analyzerArchives.${system}) sha256;
        };
        sourceRoot = ".";
        dontConfigure = true;
        dontBuild = true;
        dontFixup = pkgs.stdenv.isDarwin;
        nativeBuildInputs = lib.optional pkgs.stdenv.isLinux pkgs.autoPatchelfHook;
        buildInputs = lib.optional pkgs.stdenv.isLinux pkgs.stdenv.cc.cc.lib;
        # The launcher needs its own compiler and std-store. Never put that compiler on PATH.
        installPhase = ''
          mkdir -p $out/libexec $out/bin
          cp -R blood blood-analyzer std-store LICENSE THIRD-PARTY-NOTICES.md UNICODE-LICENSE.txt $out/libexec/
          ln -s ../libexec/blood-analyzer $out/bin/blood-analyzer
        '';
      };
      extension = pkgs.fetchzip {
        url = "https://codeload.github.com/WillCraig/blood-zed/tar.gz/27c410e0ccd4314d8237d622b2932c39e9aebe76";
        extension = "tar.gz";
        sha256 = "1zkpf4vjf4q1g3qv9svziq9fccq98p1gqz8f5a2hb2y1299z00sy";
      };
    in
    {
      packages = [ rust ] ++ lib.optional (analyzerArchives ? ${system}) analyzer;
      env.CARGO_HOME = "${config.devenv.root}/.devenv/zed/cargo";
      # Without a terminal on stdout, Zed reloads the login shell's PATH and loses Rust.
      scripts.zed-blood.exec = ''
        exec zed --foreground --new "$DEVENV_ROOT"
      '';
      scripts.setup-zed.exec = ''
        set -eu
        dest="$DEVENV_ROOT/.devenv/zed/blood"
        mkdir -p "$dest"
        # Keep what cargo and Zed made there, and none of the older sources.
        find "$dest" -mindepth 1 -maxdepth 1 ! -name target ! -name grammars ! -name extension.wasm -exec rm -rf {} +
        cp -R ${extension}/. "$dest/"
        chmod -R u+w "$dest"
        cargo build --locked --target wasm32-wasip2 --manifest-path "$dest/Cargo.toml"
        echo "Zed dev extension: $dest"
      '';
    };

  # The contract `devenv test` asserts: a new project checks, tests, builds and
  # runs, and blood/ still builds the committed tui/hand.wasm.
  enterTest = ''
    set -euo pipefail
    case "$(blood --version | head -n 1)" in
      "blood ${version}" | "blood ${version} "*) ;;
      *) echo "devenv contract: blood is not ${version}" >&2; exit 1 ;;
    esac
    [ -s "$BLOOD_SKILL/SKILL.md" ] || {
      echo "devenv contract: the Blood skill is missing" >&2
      exit 1
    }
    # Both spellings must reach our updater, not upstream's.
    for flags in "" "--color never"; do
      blood $flags update --help | grep -q blood-toolchain.json || {
        echo "devenv contract: blood update is not intercepted" >&2
        exit 1
      }
    done
    if blood --help update | grep -q blood-toolchain.json; then
      echo "devenv contract: blood --help must reach the compiler" >&2
      exit 1
    fi
    work=$(mktemp -d)
    trap 'rm -rf "$work"' EXIT
    cd "$work"
    blood new hello
    cd hello
    blood check
    blood test
    blood build hello.main -o ./hello
    ./hello
    bun --no-env-file --config=/dev/null "$DEVENV_ROOT/scripts/blood-build.ts" --check
  '';
}
