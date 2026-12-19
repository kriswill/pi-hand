// Validate the exact six release archives without loading any of their code.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { matchesTarget } from "../bin/native.mjs";
import pkg from "../package.json" with { type: "json" };
import { nativeBuild } from "./native-targets.mjs";

// oven-sh/bun@9749a871ac9f4fec0bc51eea60116890314e5e37 LICENSE.md
assert.equal(
  createHash("sha256").update(readFileSync("BUN-LICENSE.md")).digest("hex"),
  "16f24303cf09bbea532339982d76693e126fc8baa86238279419fa86926eb1ff",
);
const { dest, targets } = nativeBuild("release", "all");
const names = [...targets, "pi-hand"];
assert.deepEqual(
  readdirSync(dest)
    .filter((f) => f.endsWith(".tgz"))
    .sort(),
  names.map((t) => `${t}.tgz`).sort(),
);
const optional = Object.fromEntries(
  targets.map((t) => [`${pkg.name}-${t}`, pkg.version]),
);
let bundle;
for (const id of names) {
  const archive = join(dest, `${id}.tgz`);
  const extract = (file) =>
    execFileSync("tar", ["-xOzf", archive, `package/${file}`], {
      maxBuffer: 8 * 1024 * 1024,
    });
  const manifest = JSON.parse(extract("package.json"));
  const files = execFileSync("tar", ["-tzf", archive], { encoding: "utf8" })
    .trim()
    .split("\n");
  assert.equal(manifest.version, pkg.version);
  assert.equal(
    manifest.repository.url,
    "git+https://github.com/kriswill/pi-hand.git",
  );
  assert(!manifest.private && !manifest.scripts && !manifest.dependencies);
  if (id === "pi-hand") {
    assert.equal(manifest.name, "@kriswill/pi-hand");
    assert.equal(manifest.license, "MIT");
    assert.deepEqual(manifest.optionalDependencies, optional);
    assert.deepEqual(manifest.bin, { "pi-hand": "bin/pi-hand.mjs" });
    assert.deepEqual(manifest.publishConfig, {
      access: "public",
      registry: "https://registry.npmjs.org/",
    });
    const runtime = readFileSync("scripts/runtime.files", "utf8")
      .trim()
      .split("\n")
      .filter(
        (file) =>
          file.startsWith("src/") ||
          file.startsWith("docs/") ||
          file.startsWith("tests/assets/"),
      );
    const expected = [
      ...runtime,
      "bin/pi-hand.mjs",
      "bin/native.mjs",
      "README.md",
      "THIRD_PARTY_NOTICES.md",
      "LICENSE.md",
      "package.json",
      "tests/native-rpc.mjs",
      "tui/main.mjs",
      "tui/doctor.mjs",
    ];
    assert.deepEqual(files.sort(), expected.map((f) => `package/${f}`).sort());
    for (const file of [
      "bin/pi-hand.mjs",
      "bin/native.mjs",
      "src/index.ts",
      "src/standalone.ts",
    ]) {
      assert(extract(file).equals(readFileSync(file)), file);
    }
  } else {
    const [os, cpu] = id.split("-");
    const exe = os === "win32" ? "pi-hand.exe" : "pi-hand";
    assert.equal(manifest.name, `${pkg.name}-${id}`);
    assert.deepEqual(manifest.os, [os]);
    assert.deepEqual(manifest.cpu, [cpu]);
    assert.deepEqual(manifest.libc, os === "linux" ? ["glibc"] : undefined);
    assert(
      !manifest.bin &&
        !manifest.publishConfig &&
        !manifest.optionalDependencies,
    );
    assert.equal(manifest.piHandNative.flavor, "trim");
    assert.equal(`bun@${manifest.piHandNative.bun}`, pkg.packageManager);
    const notices = ["LICENSE.md", "THIRD_PARTY_NOTICES.md", "BUN-LICENSE.md"];
    assert.deepEqual(
      files.sort(),
      [...notices, "native.js", "package.json", exe]
        .map((f) => `package/${f}`)
        .sort(),
    );
    for (const file of notices)
      assert(extract(file).equals(readFileSync(file)), file);
    assert.equal(manifest.license, "SEE LICENSE IN THIRD_PARTY_NOTICES.md");
    const dir = mkdtempSync(join(tmpdir(), "check-native-"));
    try {
      const binary = execFileSync("tar", ["-xOzf", archive, `package/${exe}`], {
        maxBuffer: 128 * 1024 * 1024,
      });
      assert.equal(binary.length, manifest.piHandNative.bytes);
      const file = join(dir, exe);
      writeFileSync(file, binary.subarray(0, 4096));
      assert(matchesTarget(file, os, cpu), id);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    const source = extract("native.js");
    bundle ??= source;
    assert(source.length && source.equals(bundle));
  }
  console.log(
    `${createHash("sha256").update(readFileSync(archive)).digest("hex")}  ${id}.tgz`,
  );
}
