import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";

// Public packages keep npm's packing and metadata. Local dev archives are
// private; check their actual contents because Bun pm pack has no JSON report.
export async function packArchive(stage, dev) {
  if (!dev) {
    const [packed] = JSON.parse(
      execFileSync("npm", ["pack", "--json", "--ignore-scripts"], {
        cwd: stage,
        encoding: "utf8",
      }),
    );
    return packed;
  }
  const filename = "dev.tgz";
  execFileSync(
    process.execPath,
    [
      "pm",
      "pack",
      "--ignore-scripts",
      "--quiet",
      "--gzip-level",
      "1",
      "--filename",
      filename,
    ],
    { cwd: stage },
  );
  const archive = Bun.file(join(stage, filename));
  const entries = await new Bun.Archive(archive).files();
  const { name, version } = await entries.get("package/package.json").json();
  const files = Array.from(entries.keys(), (key) => {
    assert(key.startsWith("package/"));
    return { path: key.slice("package/".length) };
  });
  return {
    name,
    version,
    id: `${name}@${version}`,
    filename,
    files,
    size: archive.size,
  };
}
