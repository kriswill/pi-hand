import { lstatSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

// Replace only the staged Bun bin link, never its target or the public launcher.
// Both the generated shell command and the original manual function use this path.
export function devLauncher(modules: string, checkout: string) {
  const bin = join(modules, ".bin/pi-hand");
  if (!lstatSync(bin).isSymbolicLink())
    throw Error(`Expected a Bun bin link: ${bin}`);
  const entry = pathToFileURL(join(checkout, "tui/main.ts")).href;
  unlinkSync(bin);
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
}
