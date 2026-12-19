// Only this generated package is publishable. No checkout lifecycle scripts or release credentials.
import { packArchive } from "./pack-archive.mjs";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import pkg from "../package.json" with { type: "json" };
import assert from "node:assert/strict";
import { host, nativeBuild } from "./native-targets.mjs";

process.chdir(resolve(import.meta.dirname, ".."));
const [mode, selection, ...extra] = process.argv.slice(2);
assert(!extra.length, "Usage: pack:npm [full|trim [target|all] | release all]");
if (mode === "dev")
  assert(process.versions.bun, "For dev builds use bun run setup-dev");
const native = mode === undefined ? undefined : nativeBuild(mode, selection);
const dest = native?.dest ?? resolve("dist/npm");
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
    bin: { "pi-hand": "bin/pi-hand.mjs" },
    peerDependencies: Object.fromEntries(
      Object.keys(pkg.peerDependencies).map((key) => [
        key,
        pkg.devDependencies[key],
      ]),
    ),
  };
  if (native) {
    execFileSync("bun", ["scripts/pack-native.mjs", mode, selection ?? host], {
      stdio: "inherit",
    });
    if (!native.release) manifest.private = true;
    manifest.optionalDependencies = Object.fromEntries(
      native.targets.map((target) => [`${name}-${target}`, version]),
    );
  }
  const files = readFileSync("scripts/runtime.files", "utf8")
    .trim()
    .split("\n")
    .filter(
      (p) =>
        p.startsWith("src/") ||
        p.startsWith("docs/") ||
        p === "README.md" ||
        p === "tests/assets/checks.png" ||
        p === "tests/assets/footer.png",
    );
  assert.equal(license, "MIT");
  // Check the catalog contract against the files shipped, not just the checkout.
  assert(keywords.includes("pi-package"));
  assert.equal(new URL(pi.image).protocol, "https:");
  for (const path of [...pi.extensions, pi.changelogPath])
    assert(files.includes(path.replace(/^\.\//, "")), path);
  assert(
    readFileSync(pi.changelogPath, "utf8")
      .split("\n")
      .includes(`## ${version}`),
    "Missing release notes",
  );
  if (native) files.push("bin/native.mjs");
  files.push("bin/pi-hand.mjs", "LICENSE.md", "THIRD_PARTY_NOTICES.md");
  for (const file of files) {
    assert.match(file, /^[a-zA-Z0-9_-][a-zA-Z0-9_./-]+$/);
    assert(!file.includes(".."));
    mkdirSync(dirname(join(stage, file)), { recursive: true });
    copyFileSync(file, join(stage, file));
  }
  writeFileSync(
    join(stage, "package.json"),
    JSON.stringify(manifest, null, 2) + "\n",
  );
  files.push("package.json");
  for (const entry of ["tui/main", "tui/doctor", "tests/native-rpc"]) {
    // Build from the checkout, leaving Pi imports external. Bun inlines the source manifest.
    const out = `${entry}.mjs`;
    execFileSync("bun", [
      "build",
      `${entry}.ts`,
      "--target=node",
      "--format=esm",
      "--packages=external",
      `--outfile=${join(stage, out)}`,
    ]);
    files.push(out);
  }
  const packed = await packArchive(stage, mode === "dev");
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
