import { afterAll, afterEach, expect, test } from "bun:test";
import { isolated, prepare } from "../src/config/launch.ts";
import type { Start } from "../src/config/launch.ts";
import { objectJSON } from "../src/values.ts";
import { parseLaunch, resumeFlags } from "../tui/launch.ts";
import { piCommand } from "../tui/platform.ts";
import { tree } from "./config-fixture.ts";
import { required } from "./required.ts";

const t = tree();
afterAll(t.remove);
const saved = process.env.PI_HAND_CONFIG;
delete process.env.PI_HAND_CONFIG;
afterEach(() => void delete process.env.PI_HAND_CONFIG);
afterAll(() => {
  if (saved !== undefined) {
    process.env.PI_HAND_CONFIG = saved;
  }
});
const project = t.dir("project");
const run = (args: Array<string>, more: Partial<Start> = {}) =>
  prepare(args, { launch: project, isolated: true, ...more });
async function pinned(args: Array<string>, more?: Partial<Start>) {
  return objectJSON(required((await run(args, more))?.pin));
}

test("--config wins over PI_HAND_CONFIG; both start at the launch folder", async () => {
  t.write("project/a.toml", "");
  t.write("b.toml", "");
  process.env.PI_HAND_CONFIG = "../b.toml";
  expect(await pinned([])).toEqual({
    explicit: t.at("b.toml"),
    via: "PI_HAND_CONFIG",
  });
  expect(await pinned(["--config", "a.toml"])).toEqual({
    explicit: t.at("project/a.toml"),
    via: "--config",
  });
  await expect(run(["--config", "none.toml"])).rejects.toThrow(
    /file not found\. Nothing was started/u,
  );
});
const projectAt = async (launch: string) =>
  (await pinned([], { launch })).project;
test("an installed client's project is the launch folder, never a parent", async () => {
  t.write("project/.pi-hand/config.toml", "");
  t.dir("project/nested");
  expect(await projectAt(project)).toBe(t.at("project/.pi-hand/config.toml"));
  expect(await projectAt(t.at("project/nested"))).toBeUndefined();
});
test("users cannot supply the internal pin, except through a dev reload", async () => {
  const args = ["--hand-settings", "{}"];
  const inline = ["--hand-settings={}"];
  const checkout = { launch: project, checkout: project };
  for (const input of [args, inline]) {
    for (const start of [{}, checkout, { reload: true }]) {
      await expect(run(input, start)).rejects.toThrow("is internal");
    }
    expect(() => parseLaunch(input, "")).toThrow("Unsupported option");
  }
  expect(await run(args, { ...checkout, reload: true })).toEqual({ args });
});
test("Bun without both isolation flags is recognized; Node needs none", () => {
  const flags = ["--no-env-file", "--config=/dev/null"];
  expect(isolated(true, flags)).toBe(true);
  expect(isolated(true, ["--no-env-file", "--config=NUL"])).toBe(true);
  expect(isolated(false, [])).toBe(true);
  for (const missing of [
    [],
    flags.slice(0, 1),
    flags.slice(1),
    ["--no-env-file", "--config=./bunfig.toml"],
  ]) {
    expect(isolated(true, missing)).toBe(false);
  }
});
test("without isolation no settings file is chosen and selections are refused", async () => {
  const off = { isolated: false };
  const why = /settings are off.*--no-env-file/u;
  const pin = await pinned([], off);
  expect(Object.keys(pin)).toEqual(["unread"]);
  expect(pin.unread).toContain("--no-env-file and --config=/dev/null");
  await expect(run(["--config", "a.toml"], off)).rejects.toThrow(why);
  await expect(run(["config", "show"], off)).rejects.toThrow(why);
  process.env.PI_HAND_CONFIG = "a.toml";
  await expect(run([], off)).rejects.toThrow(why);
  expect(await run(["--version"], off)).toEqual({ args: ["--version"] });
});
test("unsaved sessions have no settings, and refuse a selected file", async () => {
  expect(await run(["--no-session"])).toEqual({ args: ["--no-session"] });
  await expect(run(["--no-session", "--config=a.toml"])).rejects.toThrow(
    "needs a saved session",
  );
});
test("bun start must begin in its checkout; local commands and reload are exempt", async () => {
  const elsewhere = { launch: t.at(), checkout: project };
  for (const args of [[], ["--no-session"], ["config", "show"]]) {
    await expect(
      run(args, { ...elsewhere, platform: "linux" }),
    ).rejects.toThrow("Start from the checkout");
  }
  for (const args of [["--help"], ["--version"]]) {
    expect(await run(args, elsewhere)).toEqual({ args });
  }
});
test("a Windows checkout starts either way, with settings only from its own folder (synthetic)", async () => {
  const windows = { checkout: project, platform: "win32" };
  expect(await pinned([], { ...windows, launch: project })).toHaveProperty(
    "project",
  );
  const other = await pinned([], { ...windows, launch: t.at() });
  expect(other.unread).toContain("Start from the checkout");
});
const hinted = (file: string, windows: boolean) =>
  resumeFlags(
    {
      args: ["--hand-settings", JSON.stringify({ explicit: file })],
      cwd: "/",
      bin: "",
      env: {},
    },
    windows,
  );
test("the command for pi-hand's own Pi is complete and quoted for its shell", () => {
  const bun = {
    bin: "/opt/bun",
    entry: "/o'pt/cli.js",
    runtimeArgs: ["--no-env-file", "--config=/dev/null"],
  };
  expect(piCommand(bun, undefined, false)).toBe(
    String.raw`'/opt/bun' --no-env-file --config=/dev/null '/o'\''pt/cli.js'`,
  );
  const node = { bin: "/opt/node", entry: "/pi/cli.js", runtimeArgs: [] };
  expect(piCommand(node, "/my profile", false)).toBe(
    "PI_CODING_AGENT_DIR='/my profile' '/opt/node' '/pi/cli.js'",
  );
  const windows = {
    bin: String.raw`C:\Program Files\node.exe`,
    entry: String.raw`C:\o'x\cli.js`,
    runtimeArgs: [],
  };
  expect(piCommand(windows, undefined, true)).toBe(
    String.raw`& 'C:\Program Files\node.exe' 'C:\o''x\cli.js'`,
  );
  expect(piCommand(windows, String.raw`D:\p`, true)).toBe(
    String.raw`$env:PI_CODING_AGENT_DIR = 'D:\p'; & 'C:\Program Files\node.exe' 'C:\o''x\cli.js'`,
  );
  // Never print what a terminal or PowerShell could misread.
  expect(piCommand({ ...node, entry: "/a\u001b[2J" }, "", false)).toBe(
    undefined,
  );
  expect(piCommand(windows, "C:\\k\u2019s", true)).toBeUndefined();
  // A checkout runs a pi command instead of a file it brought.
  expect(piCommand({ bin: "pi" }, undefined, false)).toBeUndefined();
});
test("a resume command names the explicit file, quoted for its shell", () => {
  expect(hinted("/it's.toml", false)).toEqual([
    "--config",
    String.raw`'/it'\''s.toml'`,
  ]);
  const file = String.raw`C:\it's.toml`;
  expect(hinted(file, true)).toEqual(["--config", String.raw`'C:\it''s.toml'`]);
  expect(hinted("C:\\it\u2019s.toml", true)).toBeUndefined();
  expect(hinted("/a\nb", false)).toBeUndefined();
});
