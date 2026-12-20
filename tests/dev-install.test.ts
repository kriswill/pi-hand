import { expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { devLauncher } from "../scripts/dev-launcher.ts";

// Never point the removal command at the developer's home or real Pi profile.
function fixture() {
  const home = mkdtempSync(join(tmpdir(), "dev install "));
  const prefix = join(home, ".local/share/pi-hand-dev");
  const modules = join(prefix, "node_modules");
  const launcher = join(home, ".local/bin/pi-hand-dev");
  const stamp = join(modules, ".pi-hand-dev");
  mkdirSync(join(home, ".local/bin"), { recursive: true });
  mkdirSync(modules, { recursive: true });
  writeFileSync(stamp, "pi-hand setup-dev v1\n");
  const remove = () =>
    Bun.spawnSync([process.execPath, "run", "remove-dev"], {
      cwd: join(import.meta.dir, ".."),
      env: { HOME: home, PATH: process.env.PATH, PI_OFFLINE: "1" },
    }).exitCode;
  return {
    prefix,
    modules,
    launcher,
    stamp,
    remove,
    cleanup: () => rmSync(home, { recursive: true, force: true }),
  };
}

const unix = test.skipIf(process.platform === "win32");
unix(
  "remove-dev restores a manual tree once and preserves unrelated files",
  () => {
    const f = fixture();
    try {
      const original = join(f.prefix, "node_modules.manual");
      mkdirSync(original);
      writeFileSync(join(original, "file"), "original");
      writeFileSync(join(f.prefix, "notes"), "keep");
      expect(f.remove()).toBe(0);
      expect(f.remove()).toBe(0);
      expect(readFileSync(join(f.modules, "file"), "utf8")).toBe("original");
      expect(readFileSync(join(f.prefix, "notes"), "utf8")).toBe("keep");
      expect(existsSync(f.stamp)).toBe(false);
    } finally {
      f.cleanup();
    }
  },
);

unix(
  "remove-dev refuses modified launchers, unknown markers and symlinks",
  () => {
    const f = fixture();
    try {
      writeFileSync(f.launcher, "user launcher");
      expect(f.remove()).not.toBe(0);
      expect(readFileSync(f.launcher, "utf8")).toBe("user launcher");
      expect(existsSync(f.stamp)).toBe(true);
      rmSync(f.launcher);
      writeFileSync(f.stamp, "unrecognized");
      expect(f.remove()).not.toBe(0);
      expect(readFileSync(f.stamp, "utf8")).toBe("unrecognized");
      rmSync(f.stamp);
      const target = join(f.prefix, "target");
      writeFileSync(target, "pi-hand setup-dev v1\n");
      symlinkSync(target, f.stamp);
      expect(f.remove()).not.toBe(0);
      expect(existsSync(f.stamp)).toBe(true);
    } finally {
      f.cleanup();
    }
  },
);

unix(
  "remove-dev cleans an orphaned generated launcher but not an unmarked tree",
  () => {
    const f = fixture();
    try {
      rmSync(f.stamp);
      writeFileSync(
        f.launcher,
        `#!/usr/bin/env sh
exec bun "$HOME/.local/share/pi-hand-dev/node_modules/.bin/pi-hand" "$@"
`,
      );
      expect(f.remove()).toBe(0);
      expect(existsSync(f.launcher)).toBe(false);
      expect(existsSync(f.modules)).toBe(true);
    } finally {
      f.cleanup();
    }
  },
);

unix(
  "dev launcher selects the setup checkout, keeps cwd and reads edits on restart",
  () => {
    const f = fixture();
    try {
      const checkout = join(f.prefix, "checkout's #1");
      const source = join(checkout, "tui/main.ts");
      const bin = join(f.modules, ".bin/pi-hand");
      mkdirSync(join(checkout, "tui"), { recursive: true });
      devLauncher(f.modules, checkout);
      const launch = (...args: Array<string>) =>
        Bun.spawnSync([process.execPath, bin, ...args], { cwd: f.prefix });
      for (const args of [[], ["--session", "some file.jsonl"]]) {
        writeFileSync(
          source,
          `console.log(JSON.stringify([${args.length},process.cwd(),globalThis[Symbol.for("pi-hand.dev.source")],...process.argv.slice(2)]))`,
        );
        expect(JSON.parse(launch(...args).stdout.toString())).toEqual([
          args.length,
          realpathSync(f.prefix),
          realpathSync(bin),
          ...args,
        ]);
      }
      rmSync(source);
      const missing = launch();
      expect(missing.exitCode).not.toBe(0);
      expect(missing.stderr.toString()).toContain("Source checkout missing");
    } finally {
      f.cleanup();
    }
  },
);
