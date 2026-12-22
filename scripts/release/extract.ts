import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { present } from "../../src/values.ts";
import { clean, requireThat, run } from "./io.ts";

// Bun.Archive.files() coalesces duplicate names. Check the full central
// directory with Info-ZIP before decompressing only the expected members.
export async function extract(name: string, archive: string, dir: string) {
  const expected =
    name === "pi-hand-npm"
      ? ["pi-hand.tgz"]
      : ["pi-hand-windows.zip", "pi-hand-windows.zip.sha256"];
  const listing = run("zip", ["-sf", archive], {
    LC_ALL: "C",
    ZIP: "",
    ZIPOPT: "",
  });
  const rows = listing.split("\n");
  const total = /^Total (\d+) entries \((\d+) bytes\)$/u.exec(rows.pop() ?? "");
  requireThat(
    total &&
      Number(total[1]) === expected.length &&
      Number(total[2]) <= 64_000_000 * expected.length &&
      rows.shift() === "Archive contains:" &&
      rows.length === expected.length &&
      expected.every((file) => rows.includes(`  ${file}`)),
    "Unexpected artifact ZIP inventory or size",
  );
  const files = await new Bun.Archive(Bun.file(archive), {
    format: "zip",
  }).files(expected);
  for (const file of expected) {
    const entry = present(files.get(file));
    requireThat(
      entry.size > 0 && entry.size <= 64_000_000,
      `Invalid size for ${file}`,
    );
    writeFileSync(join(dir, file), await entry.bytes(), { flag: "wx" });
  }
}
if (import.meta.main) {
  const [name, archive, dir] = process.argv.slice(2);
  try {
    await extract(present(name), present(archive), present(dir));
  } catch (error) {
    process.stderr.write(
      clean(
        error instanceof Error
          ? error.message
          : "Artifact ZIP extraction failed",
      ) + "\n",
    );
    process.exitCode = 1;
  }
}
