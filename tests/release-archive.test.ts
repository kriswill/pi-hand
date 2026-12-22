import { test, expect } from "bun:test";
import {
  mkdtempSync,
  rmSync,
  readFileSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { extract } from "../scripts/release/extract.ts";

test("release extraction rejects missing, extra, duplicate, empty and oversized archive members before writing", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hand-zip-"));
  const archive = join(dir, "artifact.zip"),
    file = "pi-hand.tgz",
    dest = join(dir, file);
  const unpack = () => extract("pi-hand-npm", archive, dir);
  try {
    const cases: Array<Record<string, string>> = [
      { other: "missing" },
      { [file]: "good", other: "extra" },
      { [file]: "" },
    ];
    for (const entries of cases) {
      await Bun.Archive.write(archive, entries);
      await expect(unpack()).rejects.toThrow();
    }
    const zip = Buffer.from(
      await new Bun.Archive(
        { [file]: "one", "pi-hand.tmp": "two" },
        { format: "zip" },
      ).bytes(),
    );
    for (
      let i = zip.indexOf("pi-hand.tmp");
      i >= 0;
      i = zip.indexOf("pi-hand.tmp")
    ) {
      zip.write(file, i);
    }
    writeFileSync(archive, zip);
    await expect(unpack()).rejects.toThrow();
    await Bun.Archive.write(archive, { [file]: new Uint8Array(64_000_001) });
    await expect(unpack()).rejects.toThrow();
    expect(existsSync(dest)).toBe(false);
    await Bun.Archive.write(archive, { [file]: "correct" });
    await unpack();
    await expect(unpack()).rejects.toThrow();
    expect(readFileSync(dest, "utf8")).toBe("correct");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
