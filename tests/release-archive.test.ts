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

test("the ZIP subprocess reports a concise rejection without a Bun stack trace", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hand-zip-error-"));
  try {
    const archive = join(dir, "bad.zip");
    await Bun.Archive.write(archive, { other: "missing" });
    const result = helper(archive, dir, {});
    expect(result.exitCode).toBe(1);
    expect(result.stderr.toString().trim()).toBe(
      "Unexpected artifact ZIP inventory or size",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

for (const key of ["ZIP", "ZIPOPT"]) {
  test(`the ZIP subprocess ignores inherited ${key}=-q`, async () => {
    const dir = mkdtempSync(join(tmpdir(), "hand-zip-env-"));
    try {
      const archive = join(dir, "valid.zip");
      await Bun.Archive.write(archive, { "pi-hand.tgz": "correct" });
      const result = helper(archive, dir, { [key]: "-q" });
      expect(result.exitCode).toBe(0);
      expect(readFileSync(join(dir, "pi-hand.tgz"), "utf8")).toBe("correct");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}
function helper(archive: string, dir: string, env: Record<string, string>) {
  return Bun.spawnSync(
    [
      process.execPath,
      "--no-env-file",
      join(import.meta.dir, "../scripts/release/extract.ts"),
      "pi-hand-npm",
      archive,
      dir,
    ],
    {
      env: { ...process.env, ZIP: "", ZIPOPT: "", ...env },
      stdout: "pipe",
      stderr: "pipe",
    },
  );
}
