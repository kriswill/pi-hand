import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { runtimeFiles } from "../scripts/runtime.mjs";

test("runtime inventory rejects missing nested modules before packing, even without Git", () => {
  const root = mkdtempSync(join(tmpdir(), "pi-hand-inventory-"));
  try {
    const files = runtimeFiles();
    for (const file of files) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), "");
    }
    mkdirSync(join(root, "scripts"));
    const manifest = join(root, "scripts/runtime.files");
    writeFileSync(manifest, files.join("\n") + "\n");
    expect(runtimeFiles(root)).toEqual(files);
    const module = join(root, "src/context/new.ts");
    writeFileSync(module, "");
    expect(() => runtimeFiles(root)).toThrow("Missing: src/context/new.ts");
    rmSync(module);
    writeFileSync(manifest, files.join("\n") + "\nsrc/context/stale.ts\n");
    expect(() => runtimeFiles(root)).toThrow(
      "Unexpected: src/context/stale.ts",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
