import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

export function defaultBunPrefixes() {
  const cache = process.env.XDG_CACHE_HOME;
  return [
    join(homedir(), ".bun"),
    join(homedir(), ".cache/.bun"),
    ...(cache && isAbsolute(cache) ? [join(cache, ".bun")] : []),
  ];
}

// Match the running package, not whichever launcher is first on PATH. An
// explicit BUN_INSTALL is authoritative even when invalid or mismatched.
export function bunPrefix(entry: string) {
  const configured = process.env.BUN_INSTALL;
  const prefixes = configured ? [configured] : defaultBunPrefixes();
  return prefixes.find(
    (prefix) =>
      isAbsolute(prefix) &&
      entry ===
        join(
          prefix,
          "install/global/node_modules/@kriswill/pi-hand/bin/pi-hand.mjs",
        ),
  );
}

// A cache bin directory holds package launchers, not necessarily Bun itself.
// Never search PATH or infer a trusted executable from XDG_CACHE_HOME. Linux packages
// put Bun in /usr/bin, which only an administrator can write to.
export function bunBinary(prefix: string, exists = existsSync) {
  const win = process.platform === "win32";
  const home = process.env.BUN_INSTALL ? prefix : join(homedir(), ".bun");
  return [
    join(home, win ? "bin/bun.exe" : "bin/bun"),
    ...(win ? [] : ["/run/current-system/sw/bin/bun", "/usr/bin/bun"]),
  ].find((path) => exists(path));
}
