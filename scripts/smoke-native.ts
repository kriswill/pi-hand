// Offline: extract the matching tarballs under dist so the pinned checkout
// peers are available. No global install, registry, tmux or POSIX shell needed.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { isolatedEnv } from "../tui/platform.ts";
import { host, nativeBuild } from "./native-targets.mjs";
import pkg from "../package.json" with { type: "json" };

const { dest, targets, release, flavor } = nativeBuild(
  process.argv[2],
  process.argv[3],
);
assert(targets.includes(host), `No ${host} artifact selected`);
const home = mkdtempSync(resolve("dist", "pilot check "));
const env = isolatedEnv(home, join(home, "agent"));
const modules = join(home, "node_modules");
const wrapper = join(modules, pkg.name);
const name = `${pkg.name}-${host}`;
const native = join(modules, name);
const entry = join(wrapper, "bin/pi-hand.mjs");
function unpack(id: string, directory: string) {
  mkdirSync(directory, { recursive: true });
  // Git Bash tar treats an absolute Windows drive letter as a remote host.
  const archive = relative(directory, join(dest, `${id}.tgz`)).replaceAll(
    "\\",
    "/",
  );
  execFileSync("tar", ["-xf", archive, "--strip-components=1"], {
    cwd: directory,
  });
  return JSON.parse(readFileSync(join(directory, "package.json"), "utf8"));
}
function test(runtime: string, expected: boolean) {
  const output = execFileSync(runtime, [entry, "--self-test"], {
    cwd: home,
    env,
    encoding: "utf8",
    timeout: 90000,
  });
  assert.match(output, /Native Pi RPC/);
  assert.equal(
    output.includes("Native frontend RPC check passed."),
    expected,
    output,
  );
}
try {
  const main = unpack("pi-hand", wrapper),
    platform = unpack(host, native);
  assert.equal(main.private, release ? undefined : true);
  assert.equal(platform.private, release ? undefined : true);
  assert.equal(platform.piHandNative.flavor, flavor);
  assert.equal(main.version, pkg.version);
  assert.deepEqual(
    main.optionalDependencies,
    Object.fromEntries(targets.map((t) => [`${pkg.name}-${t}`, pkg.version])),
  );
  assert.equal(platform.name, name);
  assert.equal(platform.version, pkg.version);
  assert.deepEqual(platform.os, [process.platform]);
  assert.deepEqual(platform.cpu, [process.arch]);
  if (process.platform === "darwin") {
    execFileSync("/usr/bin/codesign", [
      "--verify",
      "--strict",
      join(native, "pi-hand"),
    ]);
  }
  test("node", true); // hoisted
  const nested = join(wrapper, "node_modules", name);
  mkdirSync(dirname(nested), { recursive: true });
  renameSync(native, nested);
  test(process.execPath, true); // Bun, nested
  const exe = join(
    nested,
    process.platform === "win32" ? "pi-hand.exe" : "pi-hand",
  );
  assert.equal(statSync(exe).size, platform.piHandNative.bytes);
  truncateSync(exe, 4096); // still has a valid CPU header, but must not execute
  test("node", false);
  writeFileSync(exe, Buffer.alloc(128));
  platform.piHandNative.bytes = 128;
  writeFileSync(join(nested, "package.json"), JSON.stringify(platform));
  test("node", false);
  console.log(
    `${host}: native RPC via Node and Bun, damaged executable fallback passed.`,
  );
} finally {
  rmSync(home, { recursive: true, force: true, maxRetries: 4 });
}
