import { expect, test } from "bun:test";
import {
  readFileSync,
  readdirSync,
  mkdtempSync,
  rmSync,
  mkdirSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import {
  archiveExtras,
  runtimeFiles,
  layout,
  stageRuntime,
} from "../scripts/runtime.mjs";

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

test("all runtime layouts stage nested extension modules and only source ships raw client modules", () => {
  const root = mkdtempSync(join(tmpdir(), "hand-layout-"));
  try {
    const nested = "src/archfixture/deep/probe.ts";
    const client = "tui/sub/client.ts";
    for (const file of [nested, client]) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), "nested");
    }
    for (const target of ["windows", "source", "npm"]) {
      const plan = layout(target, [nested, client]);
      expect(plan.files.includes(client)).toBe(target === "source");
      const dest = join(root, target);
      stageRuntime(
        {
          files: plan.files.filter((file) => file === nested),
          aliases: [],
          bundles: [],
        },
        dest,
        root,
      );
      expect(readFileSync(join(dest, nested), "utf8")).toBe("nested");
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the source archive lists no hidden file, which scripts/package.sh rejects", () => {
  expect(archiveExtras.filter((path) => /(?:^|\/)\./u.test(path))).toEqual([]);
});

test("the Windows ZIP carries smol-toml's runtime files and license, npm only depends on it", () => {
  const packaged = "node_modules/smol-toml/";
  const shipped = layout("windows", []).files.filter((file) =>
    file.startsWith(packaged),
  );
  const runtime = readdirSync("node_modules/smol-toml", { recursive: true })
    .map(String)
    .filter((file) =>
      /^(?:LICENSE|package\.json|dist.*(?<!\.d)\.c?[jt]s)$/u.test(file),
    )
    .map((file) => packaged + file.replaceAll("\\", "/"));
  expect(shipped.toSorted()).toEqual(runtime.toSorted());
  expect(layout("npm", []).files.join()).not.toContain("node_modules");
});
