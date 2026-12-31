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
import { alarm } from "../tui/wasm-alarm.ts";
import { clipboards } from "../tui/wasm-picture.ts";
import { pressed } from "../tui/wasm-demo.ts";
import { gallery } from "../tui/wasm-gallery.ts";
import { startPi } from "../tui/wasm-pi.ts";
import { stampOf } from "../tui/wasm-scan.ts";
import { zones } from "../tui/wasm-start.ts";
import { undone } from "../tui/wasm-terminal.ts";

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
  const week = 604_800_000;
  const { TZ } = process.env;
  try {
    // In winter London's clock is not ahead at all.
    for (const zone of ["Europe/London", "America/New_York"]) {
      process.env.TZ = zone;
      const all = zones(now);
      expect(new Set(all.map(({ ahead }) => ahead)).size).toBe(2);
      for (let at = now - 261 * week; at < now; at += week) {
        const { ahead } = all.findLast(({ from }) => from <= at) ?? {};
        expect(ahead).toBe(-new Date(at).getTimezoneOffset());
      }
    }
  } finally {
    if (TZ === undefined) {
      delete process.env.TZ;
    } else {
      process.env.TZ = TZ;
    }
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
test("no picture is made after the end", async () => {
  const pictures = gallery("none.wasm");
  await pictures.close();
  const made = await pictures.make("pictures_draw", new Uint8Array([1]));
  expect(made.length).toBe(0);
});
test("all that Pi has said is heard after it has gone", async () => {
  const size = 3_000_000;
  const say = `require("node:fs").writeSync(1, "x".repeat(${size}))`;
  let got = 0;
  const why = await new Promise<string>((ended) => {
    startPi([process.execPath, "-e", say], process.env, {
      output: (bytes) => (got += bytes.length),
      ended,
    });
  });
  expect(why).toBe("it exited");
  expect(got).toBe(size);
});
test("only a key stops the demo", () => {
  for (const key of [
    "a",
    "\r",
    "\u001b",
    "\u0003",
    "\u001b[97u",
    "\u001b[27;1:1u",
  ]) {
    expect(pressed(key)).toBe(true);
  }
  // The mouse, the focus, a key let go, and what a terminal answers.
  for (const other of [
    "\u001b[<35;10;4M",
    "\u001b[I",
    "\u001b[97;1:3u",
    "\u001b[?31u\u001b[?62;c",
    "\u001b]11;rgb:1717/1717/1717\u001b\\",
    "\u001b_Gi=1;OK\u001b\\",
    "\u001b[48;24;80;528;800t",
  ]) {
    expect(pressed(other)).toBe(false);
  }
});
