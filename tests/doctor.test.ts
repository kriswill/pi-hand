import { test, expect } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { delimiter, join } from "node:path";
import { tmpdir } from "node:os";
import { foreignShort, inventory, profileWarnings } from "../tui/doctor.ts";

test.skipIf(process.platform === "win32")(
  "absolute PATH order is independent of active copy; aliases collapse and candidates never execute",
  () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "pi hand ")));
    try {
      const copy = (prefix: string, dir: string, version: string) => {
        return copyProvider(base, prefix, dir, version);
      };
      const npm = copy("npm", "lib", "1.0.0");
      const bun = copy(".bun", "install/global", "1.0.1");
      const alias = join(base, "alias");
      symlinkSync(npm.bin, alias);
      for (const [a, b] of [
        [npm, bun],
        [bun, npm],
      ] as const) {
        const both = inventory(
          b.home,
          [a.bin, ".", b.bin, alias, a.bin].join(delimiter),
        );
        expect(both.other).toBe(true);
        expect(both.activeFirst).toBe(false);
        expect(both.rows).toHaveLength(2);
        expect(both.rows[0]).toContain(a.bin);
        expect(both.rows[1]).toStartWith("active · ");
        expect(both.rows[1]).toContain(b.bin);
      }
      expect(inventory(npm.home, alias).other).toBe(false);
      expect(inventory(npm.home, alias).activeFirst).toBe(true);
      for (const relative of [".", ""]) {
        expect(
          inventory(npm.home, relative + delimiter + alias).activeFirst,
        ).toBe(false);
      }
      expect(inventory(npm.home, bun.bin).other).toBe(true);
      const prefixes = [join(base, ".bun"), join(base, ".bun")];
      expect(inventory(npm.home, npm.bin, prefixes).extra).toEqual([
        `Bun global 1.0.1 outside PATH · ${JSON.stringify(join(bun.bin, "pi-hand"))}`,
      ]);
      expect(inventory(bun.home, bun.bin, prefixes).extra).toEqual([]);
      chmodSync(bun.file, 0o644);
      expect(inventory(npm.home, bun.bin).rows).toEqual([]);
      const odd = join(base, "odd\u001b[2J\n\u202e");
      mkdirSync(odd);
      writeFileSync(
        join(odd, "pi-hand"),
        `#!/bin/sh\ntouch '${base}/executed'`,
        { mode: 0o755 },
      );
      const unknown = inventory(npm.home, odd);
      expect(unknown.rows[0]).toContain("unverified launcher");
      expect(unknown.rows[0]).not.toMatch(/[\p{Cc}\p{Cf}]/u);
      expect(unknown.other).toBe(false);
      expect(existsSync(join(base, "executed"))).toBe(false);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  },
);

const line = (active: string, ...dirs: Array<string>) =>
  foreignShort(active, dirs.join(delimiter));
test.skipIf(process.platform === "win32")(
  "doctor names a ph that is not this pi-hand, says nothing otherwise and never runs it",
  () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "pi hand ph ")));
    try {
      const mine = copyProvider(base, "npm", "lib", "1.0.0");
      const second = copyProvider(base, ".bun", "install/global", "1.0.0");
      const checkout = join(base, "checkout");
      const linked = join(base, "linked");
      const other = join(base, "other\u001b[2J\n\u202e");
      for (const dir of [checkout, linked, other]) {
        mkdirSync(dir);
      }
      const script = `#!/bin/sh\ntouch '${base}/executed'`;
      writeFileSync(join(checkout, "pi-hand"), script, { mode: 0o755 });
      symlinkSync(join(checkout, "pi-hand"), join(linked, "ph"));
      const foreign = join(other, "ph");
      writeFileSync(foreign, script, { mode: 0o755 });

      // None, as after an update from a release without it.
      expect(line(mine.home, mine.bin)).toEqual([]);
      for (const { file, bin } of [mine, second]) {
        symlinkSync(file, join(bin, "ph"));
      }
      expect(line(mine.home, mine.bin, other, second.bin)).toEqual([]);
      expect(line(checkout, linked, other)).toEqual([]);

      const [said = "", ...more] = line(mine.home, other, mine.bin);
      expect(more).toEqual([]);
      expect(said).toStartWith("The command ph does not start this pi-hand · ");
      expect(said).toContain(`${base}/other`);
      expect(said).not.toMatch(/[\p{Cc}\p{Cf}]/u);
      // Another copy of pi-hand is not this one either.
      expect(line(mine.home, second.bin, mine.bin)).toEqual([
        `The command ph does not start this pi-hand · ${JSON.stringify(join(second.bin, "ph"))}`,
      ]);
      // A shell passes over a file that it cannot run.
      chmodSync(foreign, 0o644);
      expect(line(mine.home, other, mine.bin)).toEqual([]);
      expect(existsSync(join(base, "executed"))).toBe(false);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  },
);

test("doctor knows the active copy's ph on Windows, not another copy's", () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "pi hand shims ")));
  try {
    const copy = (bin: string, modules: string, extension: string) => {
      const home = join(base, modules, "@kriswill/pi-hand");
      const dir = join(base, bin);
      mkdirSync(home, { recursive: true });
      mkdirSync(dir, { recursive: true });
      const short = join(dir, `ph.${extension}`);
      for (const file of [short, join(dir, `pi-hand.${extension}`)]) {
        writeFileSync(file, "the same", { mode: 0o755 });
      }
      const line = `The command ph does not start this pi-hand · ${JSON.stringify(short)}`;
      return { home, dir, short, line };
    };
    const local = copy("a/node_modules/.bin", "a/node_modules", "cmd");
    const other = copy("b/node_modules/.bin", "b/node_modules", "cmd");
    const bun = copy("c/bin", "c/install/global/node_modules", "exe");
    for (const active of [local, other, bun]) {
      for (const { dir, line } of [local, other, bun]) {
        expect(foreignShort(active.home, dir, true)).toEqual(
          dir === active.dir ? [] : [line],
        );
      }
    }
    for (const { home, dir, short, line } of [local, bun]) {
      writeFileSync(short, "another program");
      expect(foreignShort(home, dir, true)).toEqual([line]);
    }
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("doctor flags checkout plus catalog, not disabled or repeated package references", () => {
  const dir = mkdtempSync(join(tmpdir(), "hand-settings-"));
  try {
    const project = join(dir, ".pi");
    mkdirSync(project);
    const source = "npm:@kriswill/pi-hand@latest";
    const check = (settings: object) => {
      writeFileSync(join(project, "settings.json"), JSON.stringify(settings));
      return profileWarnings(dir, project);
    };
    writeFileSync(
      join(dir, "settings.json"),
      JSON.stringify({ packages: [source] }),
    );
    expect(check({ packages: ["npm:@kriswill/pi-hand"] })).toEqual([]);
    expect(
      check({ packages: [{ source: "../pi-hand", extensions: [] }] }),
    ).toEqual([]);
    expect(check({ extensions: ["!/tmp/pi-hand/src/index.ts"] })).toEqual([]);
    expect(check({ extensions: ["/tmp/pi-hand/src/index.ts"] })[0]).toContain(
      "pi list",
    );
    expect(check({ packages: ["../pi-hand"] })).toHaveLength(1);
    expect(check({ packages: ["../pi-hand-native"] })).toHaveLength(1);
    mkdirSync(join(dir, "extensions"));
    writeFileSync(
      join(dir, "extensions/pi-hand.ts"),
      "throw new Error('must not run')",
    );
    expect(check({})).toHaveLength(1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function copyProvider(
  base: string,
  prefix: string,
  dir: string,
  version: string,
) {
  const home = join(base, prefix, dir, "node_modules/@kriswill/pi-hand");
  const bin = join(base, prefix, "bin");
  mkdirSync(join(home, "bin"), { recursive: true });
  mkdirSync(bin, { recursive: true });
  writeFileSync(
    join(home, "package.json"),
    JSON.stringify({ name: "@kriswill/pi-hand", version }),
  );
  const file = join(home, "bin/pi-hand.mjs");
  writeFileSync(file, `#!/bin/sh\ntouch '${base}/executed'`, {
    mode: 0o755,
  });
  symlinkSync(file, join(bin, "pi-hand"));
  return { home, bin, file };
}
