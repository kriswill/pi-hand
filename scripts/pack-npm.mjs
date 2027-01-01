// Only this generated package is publishable. No checkout lifecycle scripts or release credentials.
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { runtimeFiles, layout, stageRuntime } from "./runtime.mjs";
import pkg from "../package.json" with { type: "json" };
import assert from "node:assert/strict";

process.chdir(resolve(import.meta.dirname, ".."));
assert.equal(process.argv.length, 2, "Usage: pack:npm");
const runtime = runtimeFiles();
const dest = resolve("dist/npm");
mkdirSync(dest, { recursive: true });
const stage = mkdtempSync(join(dest, ".pack-"));
const output = join(dest, "pi-hand.tgz");
rmSync(output, { force: true });
try {
  const {
    name,
    version,
    description,
    license,
    author,
    repository,
    homepage,
    bugs,
    keywords,
    publishConfig,
    pi,
    dependencies,
  } = pkg;
  const manifest = {
    name,
    version,
    description,
    license,
    author,
    repository,
    homepage,
    bugs,
    keywords,
    publishConfig,
    pi,
    type: "module",
    engines: { node: ">=22.19.0 <23 || >=24" },
    bin: { "pi-hand": "bin/pi-hand.mjs", ph: "bin/pi-hand.mjs" },
    dependencies,
    peerDependencies: Object.fromEntries(
      Object.keys(pkg.peerDependencies).map((key) => [
        key,
        pkg.devDependencies[key],
      ]),
    ),
  };
  const plan = layout("npm", runtime);
  assert.equal(license, "MIT");
  // Check the catalog contract against the files shipped, not just the checkout.
  assert(keywords.includes("pi-package"));
  assert.equal(new URL(pi.image).protocol, "https:");
  for (const path of [...pi.extensions, pi.changelogPath]) {
    assert(plan.files.includes(path.replace(/^\.\//, "")), path);
  }
  assert(
    readFileSync(pi.changelogPath, "utf8")
      .split("\n")
      .includes(`## ${version}`),
    "Missing release notes",
  );
  const files = stageRuntime(plan, stage);
  writeFileSync(
    join(stage, "package.json"),
    JSON.stringify(manifest, null, 2) + "\n",
  );
  files.push("package.json");
  const [packed] = JSON.parse(
    execFileSync("npm", ["pack", "--json", "--ignore-scripts"], {
      cwd: stage,
      encoding: "utf8",
    }),
  );
  assert.deepEqual(packed.files.map((f) => f.path).sort(), files.sort());
  assert.equal(packed.name, "@kriswill/pi-hand");
  assert.equal(packed.version, version);
  renameSync(join(stage, packed.filename), output);
  console.log(
    `${packed.id}: ${files.length} files, ${packed.size} bytes\n${packed.integrity ? packed.integrity + "\n" : ""}${output}`,
  );
} finally {
  rmSync(stage, { recursive: true, force: true });
}
