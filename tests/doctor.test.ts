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
import { inventory } from "../tui/doctor.ts";

test.skipIf(process.platform === "win32")(
  "absolute PATH order is independent of active copy; aliases collapse and candidates never execute",
  () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "pi hand ")));
    try {
      const copy = (prefix: string, dir: string, version: string) => {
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
        expect(both.rows).toHaveLength(2);
        expect(both.rows[0]).toContain(a.bin);
        expect(both.rows[1]).toStartWith("active · ");
        expect(both.rows[1]).toContain(b.bin);
      }
      expect(inventory(npm.home, alias).other).toBe(false);
      expect(inventory(npm.home, bun.bin).other).toBe(true);
      chmodSync(bun.file, 0o644);
      expect(inventory(npm.home, bun.bin).rows).toEqual([]);
      const odd = join(base, "odd\x1b[2J\n\u202e");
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
