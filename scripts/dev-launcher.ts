import { lstatSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

// Replace only the staged Bun bin link, never its target or the public launcher.
// Both the generated shell command and the original manual function use this path.
export function devLauncher(modules: string, checkout: string) {
  // Bun generates binary shims on Windows. Leave those alone.
  const windows = process.platform === "win32";
  const bin = join(modules, ".bin", windows ? "pi-hand-dev.mjs" : "pi-hand");
  if (!windows && !lstatSync(bin).isSymbolicLink())
    throw Error(`Expected a Bun bin link: ${bin}`);
  const entry = pathToFileURL(
    join(checkout, windows ? "scripts/dev-windows.ts" : "tui/main.ts"),
  ).href;
  if (!windows) unlinkSync(bin);
  writeFileSync(
    bin,
    `#!/usr/bin/env bun
if (process.argv[2] === "-j" || process.argv[2] === "--source") {
  process.argv.splice(2, 1);
  const source = new URL(${JSON.stringify(entry)});
  if (!await Bun.file(source).exists()) throw Error("Source checkout missing. Run bun run setup-dev from the desired checkout.");
  globalThis[Symbol.for("pi-hand.dev.source")] = import.meta.path;
  await import(source.href);
} else {
  await import("../@kriswill/pi-hand/bin/pi-hand.mjs");
}
`,
    { mode: 0o755, flag: "wx" },
  );
  return bin;
}
