import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

// Keep the managed path used by existing shell launchers and manual functions.
export function devLauncher(modules: string, checkout: string) {
  const windows = process.platform === "win32";
  const bin = join(modules, ".bin", windows ? "pi-hand-dev.mjs" : "pi-hand");
  const entry = pathToFileURL(
    join(checkout, windows ? "scripts/dev-windows.ts" : "tui/main.ts"),
  ).href;
  mkdirSync(join(modules, ".bin"), { recursive: true });
  writeFileSync(
    bin,
    `#!/usr/bin/env bun
const source = new URL(${JSON.stringify(entry)});
if (!await Bun.file(source).exists()) throw Error("Source checkout missing. Run bun run setup-dev from the desired checkout.");
globalThis[Symbol.for("pi-hand.dev.source")] = import.meta.path;
if (process.argv.length === 3 && process.argv[2] === "--self-test") {
  await import(new URL("../tests/native-rpc.ts", source).href);
} else {
  await import(source.href);
}
`,
    { mode: 0o755, flag: "wx" },
  );
  return bin;
}
