// Would release.yml accept the package this checkout builds? Run after packing:
//   bun run pack:npm && bun tests/release-manifest.ts
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkManifest } from "../scripts/release/assets.ts";
import { list, run, text } from "../scripts/release/io.ts";
import { field, objectJSON, present } from "../src/values.ts";

const root = join(import.meta.dir, "..");
const parsed: unknown = Bun.YAML.parse(
  readFileSync(join(root, ".github/workflows/release.yml"), "utf8"),
);
const steps = list(field(field(field(parsed, "jobs"), "validate"), "steps"));
const step = steps.find((row) => field(row, "id") === "manifest");
// Run the workflow's own line, so its shell quoting is tested as well.
const conditions = text(step, "run")
  .split("\n")
  .filter((line) => line.startsWith("jq -e "));
assert.equal(conditions.length, 1, "Expected one manifest condition");
const condition = present(conditions[0]);

const archive = join(root, "dist/npm/pi-hand.tgz");
const packed = objectJSON(
  run("tar", ["-xOzf", archive, "package/package.json"]),
);
const version = text(packed, "version");
const work = mkdtempSync(join(tmpdir(), "hand-manifest-"));
function workflowAccepts(manifest: unknown) {
  writeFileSync(join(work, "manifest.json"), JSON.stringify(manifest));
  const { exitCode, stderr } = Bun.spawnSync(["bash", "-c", condition], {
    cwd: work,
    stdout: "ignore",
    stderr: "pipe",
  });
  // jq -e exits 1 for false. Anything else is a broken condition, not a refusal.
  assert(exitCode === 0 || exitCode === 1, `jq: ${stderr.toString()}`);
  return exitCode === 0;
}
function toolsAccept(manifest: unknown) {
  try {
    checkManifest(manifest, version);
    return true;
  } catch {
    return false;
  }
}
// Each entry breaks one clause, so dropping any clause from the workflow fails.
const wrong = {
  "another package name": { name: "pi-hand" },
  "another license": { license: "ISC" },
  "a private package": { private: true },
  scripts: { scripts: { postinstall: "true" } },
  "optional dependencies": { optionalDependencies: { other: "1.0.0" } },
  "another repository": {
    repository: { url: "git+https://github.com/other/pi-hand.git" },
  },
  // npm reads both spellings. `true` bundles every dependency.
  "bundleDependencies list": { bundleDependencies: ["smol-toml"] },
  "bundleDependencies true": { bundleDependencies: true },
  "bundledDependencies list": { bundledDependencies: ["smol-toml"] },
  "bundledDependencies true": { bundledDependencies: true },
  "no dependency": { dependencies: undefined },
  "an empty dependency list": { dependencies: {} },
  "another dependency": { dependencies: { other: "1.9.1" } },
  "another dependency version": { dependencies: { "smol-toml": "1.9.2" } },
  "a dependency range": { dependencies: { "smol-toml": "^1.9.1" } },
  "an additional dependency": {
    dependencies: { "smol-toml": "1.9.1", other: "1.0.0" },
  },
};
try {
  assert(workflowAccepts(packed), "release.yml refuses the packed manifest");
  assert(toolsAccept(packed), "assets.ts refuses the packed manifest");
  for (const [name, change] of Object.entries(wrong)) {
    const manifest = { ...packed, ...change };
    assert(!workflowAccepts(manifest), `release.yml accepts ${name}`);
    assert(!toolsAccept(manifest), `assets.ts accepts ${name}`);
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
console.log(
  `Release manifest: ${version} accepted, ${Object.keys(wrong).length} wrong manifests refused by release.yml and assets.ts.`,
);
