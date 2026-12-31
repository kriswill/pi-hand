// The launcher of the client as WebAssembly, where no module is needed.
import { expect, test } from "bun:test";
import {
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { alarm } from "../dev/wasm-alarm.ts";
import { clipboards } from "../dev/wasm-picture.ts";
import { stampOf } from "../dev/wasm-scan.ts";
import { zones } from "../dev/wasm-start.ts";
import { undone } from "../dev/wasm-terminal.ts";

test("a bell rings although it is set again every moment", async () => {
  let rings = 0;
  const bell = alarm(() => rings++);
  const end = performance.now() + 120;
  while (performance.now() < end) {
    bell.set(20);
    await Bun.sleep(1);
  }
  bell.off();
  expect(rings).toBeGreaterThan(1);
});
test("a bell can be moved forward and taken away", async () => {
  let rings = 0;
  const bell = alarm(() => rings++);
  bell.set(5000);
  bell.set(5);
  await Bun.sleep(40);
  expect(rings).toBe(1);
  bell.set(5);
  bell.set(undefined);
  await Bun.sleep(40);
  expect(rings).toBe(1);
});
test("a bell is late when nobody lets it ring", () => {
  const bell = alarm(() => {});
  bell.set(1);
  expect(bell.late()).toBe(false);
  Bun.sleepSync(30);
  expect(bell.late()).toBe(true);
  bell.off();
  expect(bell.late()).toBe(false);
});
test("only modes that were switched on are switched off", () => {
  expect(undone("\u001b[>31u\u001b[?u")).toBe("\u001b[<u");
  expect(undone("\u001b[?1016h\u001b[?1016$p\u001b[?2027h")).toBe(
    "\u001b[?1016l\u001b[?2027l",
  );
  expect(undone("\u001b]11;?\u001b\\")).toBe("");
});
test("the clock's changes agree with the clock", () => {
  const now = Date.UTC(2026, 11, 30);
  const all = zones(now);
  const week = 604_800_000;
  for (let at = now - 261 * week; at < now; at += week) {
    const zone = all.findLast(({ from }) => from <= at);
    expect(zone?.ahead).toBe(-new Date(at).getTimezoneOffset());
  }
});
test("a session's stamp changes with it, and a link has none", () => {
  const folder = mkdtempSync(join(tmpdir(), "hand-stamp-"));
  try {
    const file = join(realpathSync(folder), "a.jsonl");
    writeFileSync(file, "one");
    const first = stampOf(file);
    expect(stampOf(file)).toBe(first);
    writeFileSync(file, "three");
    expect(stampOf(file)).not.toBe(first);
    if (process.platform !== "win32") {
      symlinkSync(file, `${file}.link`);
      expect(() => stampOf(`${file}.link`)).toThrow();
    }
    expect(() => stampOf(folder)).toThrow();
  } finally {
    rmSync(folder, { recursive: true });
  }
});
const names = (platform: NodeJS.Platform, env: NodeJS.ProcessEnv) =>
  clipboards({ env, platform }).map(({ program }) => program);
test("a Wayland session copies to its own clipboard and no other", () => {
  const wayland = { WAYLAND_DISPLAY: "x" };
  expect(names("darwin", {})).toEqual(["/usr/bin/osascript"]);
  expect(names("darwin", wayland)).toEqual(["wl-copy"]);
  expect(names("linux", { ...wayland, DISPLAY: ":0" })).toEqual([
    "wl-copy",
    "xclip",
  ]);
  expect(names("linux", {})).toEqual([]);
  expect(names("win32", wayland)).toEqual([]);
});
