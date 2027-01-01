// When Tab stops reading saved sessions. tests/complete.test.ts has what it finds.
import { expect, spyOn, test } from "bun:test";
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { savedSessions } from "../tui/complete-sessions.ts";
import { tree } from "./config-fixture.ts";

/** Reads a folder of sessions with the real limits. Loading Pi has taken 5 s before, and
 * each look at the clock takes `step` ms. The names have the opposite order of the times. */
function read(count: number, step: number) {
  const t = tree();
  const old = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = t.at("agent");
  let now = 5000;
  const clock = spyOn(performance, "now").mockImplementation(
    () => (now += step),
  );
  try {
    const cwd = t.dir("project");
    const dir = SessionManager.create(cwd).getSessionDir();
    mkdirSync(dir, { recursive: true });
    for (let n = 1; n <= count; n++) {
      const id = `01234567-89ab-7def-8000-${String(n).padStart(12, "0")}`;
      const file = join(dir, `2026-12-19T06-15-18-755Z_${id}.jsonl`);
      const entries = [
        { type: "session", id, cwd },
        { type: "message", message: { role: "user", content: "x" } },
        { type: "session_info", name: `Title ${n}` },
      ];
      writeFileSync(
        file,
        entries.map((entry) => `${JSON.stringify(entry)}\n`).join(""),
      );
      utimesSync(file, 1_790_000_000 - n, 1_790_000_000 - n);
    }
    now = 5000;
    return { found: savedSessions(cwd), took: now - 5000 };
  } finally {
    clock.mockRestore();
    if (old === undefined) {
      delete process.env.PI_CODING_AGENT_DIR;
    } else {
      process.env.PI_CODING_AGENT_DIR = old;
    }
    t.remove();
  }
}
test("the time that loading Pi took does not count", () => {
  const { found } = read(3, 1);
  expect(found.map(({ value }) => value)).toEqual([
    "00000001",
    "00000002",
    "00000003",
  ]);
  for (const [i, { about }] of found.entries()) {
    expect(about).toMatch(new RegExp(`^Title ${i + 1} · \\S`, "u"));
  }
});
test("a folder that takes too long gives what was read in time", () => {
  const { found, took } = read(100, 6);
  expect(found[0]?.about).toMatch(/^Title \d+ · \S/u);
  // Then the titles are left out, and at the end the sessions.
  expect(found.at(-1)?.about).toMatch(/^Unnamed/u);
  expect(found.length).toBeGreaterThan(10);
  expect(found.length).toBeLessThan(50);
  expect(took).toBeLessThan(1050);
  // No time is left after a folder with very many files.
  expect(read(200, 6).found).toEqual([]);
});
