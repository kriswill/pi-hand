import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "consumer policy "));
  function add(name: string, scripts = {}, version = "1.0.0", parent = dir) {
    const path = join(parent, "node_modules", name);
    mkdirSync(path, { recursive: true });
    writeFileSync(
      join(path, "package.json"),
      JSON.stringify({ name, version, scripts }),
    );
    return path;
  }
  const client = add("@kriswill/pi-hand");
  mkdirSync(join(client, "bin"));
  const launcher = join(client, "bin/pi-hand.mjs");
  writeFileSync(launcher, 'console.log("probe",process.argv[2])');
  const run = () => {
    const result = Bun.spawnSync(
      [
        process.execPath,
        join(import.meta.dir, "../scripts/check-lifecycle.mjs"),
        dir,
      ],
      {
        cwd: dir,
        env: { ...process.env, GITHUB_STEP_SUMMARY: join(dir, "summary") },
      },
    );
    const output = result.stdout.toString();
    expect(result.exitCode).toBe(output.includes("\nPASS\n") ? 0 : 1);
    return output;
  };
  return {
    add,
    launcher,
    run,
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

test("new hooks block the client, including nested scoped packages and implicit node-gyp", () => {
  const f = fixture();
  try {
    const parent = f.add("parent", { preinstall: "unused", install: "unused" });
    f.add("@scope/nested", { postinstall: "unused" }, "2.0.0", parent);
    writeFileSync(join(f.add("addon"), "binding.gyp"), "{}");
    const out = f.run();
    expect(out).toMatch(/@scope\/nested\s+2.0.0\s+postinstall\s+New/);
    expect(out).toMatch(/addon\s+1.0.0\s+install\s+New/);
    expect(out).toMatch(/New scripts +4/);
    expect(out).toMatch(/Unreviewed scripts +4/);
    expect(out).not.toContain("probe --self-test");
    expect(out).toContain("FAIL");
  } finally {
    f.cleanup();
  }
});

test("review does not extend to a different version, command, missing or edited script", () => {
  const f = fixture();
  try {
    const scripts = { postinstall: "node scripts/postinstall" };
    const path = f.add("protobufjs", scripts, "7.6.6");
    mkdirSync(join(path, "scripts"));
    f.add("protobufjs", scripts, "7.6.7", f.add("other"));
    f.add("protobufjs", { postinstall: "different" }, "7.6.6", f.add("third"));
    expect(f.run()).toMatch(/Changed scripts +3/);
    writeFileSync(
      join(path, "scripts/postinstall.js"),
      'throw Error("never run")',
    );
    const out = f.run();
    expect(out).toMatch(/Changed scripts +3/);
    expect(out).toMatch(/Unreviewed scripts +3/);
    expect(out).not.toContain("probe --self-test");
    expect(out).toContain("FAIL");
  } finally {
    f.cleanup();
  }
});

test("only report zero required scripts after a successful consumer probe", () => {
  const f = fixture();
  try {
    f.add("library", { prepare: "build", prepublishOnly: "publish" });
    const out = f.run();
    expect(out).toContain("probe --self-test");
    expect(out).toMatch(/Scripts required for operation +0/);
    expect(out).toContain("PASS");
    writeFileSync(f.launcher, "process.exit(1)");
    const failed = f.run();
    expect(failed).toMatch(/Scripts required for operation +not verified/);
    expect(failed).toContain("FAIL");
  } finally {
    f.cleanup();
  }
});
