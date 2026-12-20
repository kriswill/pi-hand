import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

// Match the running package, not whichever launcher is first on PATH. An
// explicit BUN_INSTALL is authoritative even when invalid or mismatched.
export function bunPrefix(entry: string) {
  const configured = process.env.BUN_INSTALL;
  const prefixes = configured
    ? [configured]
    : [join(homedir(), ".bun"), join(homedir(), ".cache/.bun")];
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
