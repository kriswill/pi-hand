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
{ pkgs, lib, ... }:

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
