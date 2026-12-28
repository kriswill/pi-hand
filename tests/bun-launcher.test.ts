import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setup } from "../tui/bun-launcher.ts";

const unix = test.skipIf(process.platform === "win32");
const source = resolve(import.meta.dirname, "../bin/pi-hand.mjs");
const inherited = process.env.BUN_INSTALL;
let prefix = "";
let entry = "";
const text = () => readFileSync(entry, "utf8");

beforeEach(() => {
  prefix = realpathSync(mkdtempSync(join(tmpdir(), "pi-hand setup ")));
  process.env.BUN_INSTALL = prefix;
  entry = join(
    prefix,
    "install/global/node_modules/@kriswill/pi-hand/bin/pi-hand.mjs",
  );
  mkdirSync(dirname(entry), { recursive: true });
  copyFileSync(source, entry);
  chmodSync(entry, 0o751);
});
afterEach(() => {
  if (inherited === undefined) {
    delete process.env.BUN_INSTALL;
  } else {
    process.env.BUN_INSTALL = inherited;
  }
  chmodSync(dirname(entry), 0o755);
  rmSync(prefix, { recursive: true, force: true });
});

// What the user reads, and the exit code.
function run(file = entry) {
  const out = spyOn(process.stdout, "write").mockReturnValue(true);
  const err = spyOn(process.stderr, "write").mockReturnValue(true);
  try {
    setup(file);
    const said = [...out.mock.calls, ...err.mock.calls].map(([line]) =>
      String(line),
    );
    return { said: said.join(""), code: process.exitCode ?? 0 };
  } finally {
    out.mockRestore();
    err.mockRestore();
    process.exitCode = 0;
  }
}

unix("setup replaces only the first line and spares Bun's cached copy", () => {
  const cached = join(prefix, "cached.mjs");
  linkSync(entry, cached);
  const before = text();
  expect(run()).toEqual({
    said: `"${entry}" now starts with Bun, or with Node if Bun is missing.\n`,
    code: 0,
  });
  expect(text()).toBe(
    before.replace("#!/usr/bin/env node\n", () => "#!/bin/sh\n"),
  );
  expect(readFileSync(cached, "utf8")).toBe(before);
  expect(statSync(entry).mode & 0o777).toBe(0o751);
  expect(readdirSync(dirname(entry))).toEqual(["pi-hand.mjs"]);

  const { ino } = statSync(entry);
  expect(run().code).toBe(0);
  expect(statSync(entry).ino).toBe(ino);
});

unix("setup refuses a launcher it does not know", () => {
  const [first = "", second = "", ...rest] = text().split("\n");
  for (const lines of [
    ["#!/usr/bin/env bun", second, ...rest],
    [first, ...rest],
    ["#!/bin/sh", ...rest],
  ]) {
    writeFileSync(entry, lines.join("\n"));
    const { said, code } = run();
    expect(code).toBe(1);
    expect(said).toContain("Nothing was changed");
    expect(text()).toBe(lines.join("\n"));
  }
});

unix.skipIf(process.getuid?.() === 0)(
  "setup explains a folder it cannot write",
  () => {
    const before = text();
    chmodSync(dirname(entry), 0o555);
    const { said, code } = run();
    expect(code).toBe(1);
    expect(said).toMatch(/^Could not set up .*\(EACCES\)\. Check .*\n$/u);
    expect(text()).toBe(before);
  },
);

unix(
  "setup keeps a file it did not make, and hints only at permissions",
  () => {
    const before = text();
    const taken = `${entry}.${process.pid}.tmp`;
    writeFileSync(taken, "mine");
    expect(run()).toEqual({
      said: `Could not set up "${entry}" (EEXIST).\n`,
      code: 1,
    });
    expect(readFileSync(taken, "utf8")).toBe("mine");
    expect(text()).toBe(before);
  },
);

unix.skipIf(process.getuid?.() === 0)(
  "setup names the file it cannot read",
  () => {
    const other = place("node_modules", "bun.lock");
    const lock = resolve(other, "../../../../../bun.lock");
    chmodSync(lock, 0);
    expect(run(other)).toEqual({
      said: `Could not set up "${other}" (EACCES). Check that you can read "${lock}".\n`,
      code: 1,
    });
  },
);

// A package outside Bun's default folders, with these files around it.
function place(modules: string, ...files: Array<string>) {
  const root = mkdtempSync(join(prefix, "place "));
  const other = join(root, modules, "@kriswill/pi-hand/bin/pi-hand.mjs");
  for (const file of [other, ...files.map((name) => join(root, name))]) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(
      file,
      /bun\.lockb?$/u.test(file) ? '"@kriswill/pi-hand": "1.0.0"' : "",
    );
  }
  copyFileSync(source, other);
  return other;
}
const firstLine = (file: string) => readFileSync(file, "utf8").split("\n")[0];

unix("setup finds Bun's lock beside node_modules", () => {
  for (const other of [
    place("node_modules", "bun.lock", "package.json"),
    place("node_modules", "bun.lockb", "package.json"),
    place("lib/node_modules", "lib/bun.lock", "lib/package.json"),
    // Printed as it is, like a path on Windows.
    place(String.raw`C:\Users/node_modules`, String.raw`C:\Users/bun.lock`),
    place("node_modules/.bun/x/node_modules", "bun.lock", "package.json"),
  ]) {
    const { said, code } = run(other);
    expect(code).toBe(0);
    expect(said).toContain(`"${other}" now starts with Bun`);
    expect(said).toContain('"$(bun pm bin -g)/pi-hand" --setup\n');
    expect(firstLine(other)).toBe("#!/bin/sh");
  }
});

test("setup is not needed for npm, the ZIP and a checkout", () => {
  // Only the lock counts: package.json may say anything.
  const shared = place("lib/node_modules", "lib/bun.lock");
  const lib = resolve(shared, "../../../../..");
  writeFileSync(join(lib, "bun.lock"), '"other": "1.0.0"');
  writeFileSync(
    join(lib, "package.json"),
    '{"dependencies":{"@kriswill/pi-hand":"1.0.0"}}',
  );
  for (const other of [
    shared,
    place("lib/node_modules"),
    place("node_modules", "node_modules/.package-lock.json", "package.json"),
    // npm inside a project that Bun manages.
    place("bun/lib/node_modules", "bun.lock", "package.json"),
    source,
    join(prefix, "zip/bin/pi-hand.mjs"),
  ]) {
    const { said, code } = run(other);
    expect(code).toBe(0);
    expect(said).toContain(
      `not needed for "${existsSync(other) ? other : join(prefix, "zip")}"`,
    );
    if (existsSync(other)) {
      expect(firstLine(other)).toBe("#!/usr/bin/env node");
    }
  }
});

unix("setup says when it cannot tell who installed pi-hand", () => {
  for (const other of [
    place("node_modules"),
    // Bun's own folder can be called lib and have no lock.
    place("lib/node_modules", "lib/package.json"),
    place("elsewhere", "bun.lock", "package.json"),
    place(
      "node_modules",
      "bun.lock",
      "package.json",
      "node_modules/.package-lock.json",
    ),
  ]) {
    const { said, code } = run(other);
    expect(code).toBe(1);
    expect(said).toContain("cannot tell whether Bun installed this copy");
    expect(said).toContain(`--config=/dev/null '${other}'\n`);
    expect(firstLine(other)).toBe("#!/usr/bin/env node");
  }
});
