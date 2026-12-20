import { required } from "./required.ts";
import { expect, test } from "bun:test";
import {
  mkdtempSync,
  realpathSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ShellOutput } from "../src/output.ts";
import { headTail } from "../src/head-tail.ts";

function fixture(run: (dir: string) => void) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "pi-hand-test-")));
  try {
    run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("no artifact at the exact budget, including four-byte characters", () => {
  fixture((dir) => {
    const output = new ShellOutput(dir);
    const text = "🐈".repeat(40_000);
    output.append(Buffer.from(text));
    expect(output.finish().text).toBe(text);
    expect(readdirSync(dir)).toEqual([]);
  });
});

test("preserves raw bytes and both ends across UTF-8 splits and ring wraps", () => {
  fixture((dir) => {
    const log = Buffer.from(`BEGIN${"猫🐈012345".repeat(85_000)}END`);
    for (const size of [997, 160_000, 190_000, log.length]) {
      const output = new ShellOutput(dir);
      for (let i = 0; i < log.length; i += size) {
        output.append(log.subarray(i, i + size));
      }
      const { text, path, error } = output.finish();
      expect(error).toBeUndefined();
      expect(text === headTail(log.toString())).toBe(true);
      expect(statSync(required(path)).mode & 0o777).toBe(0o600);
      expect(readFileSync(required(path)).equals(log)).toBe(true);
    }
  });
});

test("cancel discards partial files; write failures do not lose the preview", () => {
  fixture((dir) => {
    const data = Buffer.alloc(200_000, "a");
    const output = new ShellOutput(dir);
    output.append(data);
    expect(readdirSync(dir)).toHaveLength(1);
    expect(output.finish(true).path).toBeUndefined();
    expect(readdirSync(dir)).toHaveLength(0);
    const failed = new ShellOutput(join(dir, "missing"));
    failed.append(data);
    const result = failed.finish();
    expect(result.path).toBeUndefined();
    expect(result.error).toContain("ENOENT");
    expect(result.text).toBe(headTail(data.toString()));
  });
});
