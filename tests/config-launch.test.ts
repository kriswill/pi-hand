import { afterAll, afterEach, expect, test } from "bun:test";
import { resolve } from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import {
  clientFlag,
  isolated,
  ownSettings,
  prepare,
} from "../src/config/launch.ts";
import type { Start } from "../src/config/launch.ts";
import { currentHost, stateHome } from "../src/config/source.ts";
import { objectJSON } from "../src/values.ts";
import { parseLaunch, resumeFlags } from "../tui/launch.ts";
import { piCommand, trustHelp } from "../tui/platform.ts";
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

// Settled here once, never again in the Pi process that a project may mislead.
const places = {
  state: stateHome(currentHost()),
  agent: resolve(getAgentDir()),
};
test("--config wins over PI_HAND_CONFIG; both start at the launch folder", async () => {
  t.write("project/a.toml", "");
  t.write("b.toml", "");
  process.env.PI_HAND_CONFIG = "../b.toml";
  expect(await pinned([])).toEqual({
    ...places,
    explicit: t.at("b.toml"),
    via: "PI_HAND_CONFIG",
  });
  expect(await pinned(["--config", "a.toml"])).toEqual({
    ...places,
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
test("in a repository's subfolder, the settings at its root are not used", async () => {
  t.dir("repo/.git");
  t.write("repo/.pi-hand/config.toml", 'pictx.introduction="Root."');
  const sub = t.dir("repo/packages/app");
  expect(await projectAt(sub)).toBeUndefined();
  t.write("repo/packages/app/.pi-hand/config.toml", "");
  expect(await projectAt(sub)).toBe(
    t.at("repo/packages/app/.pi-hand/config.toml"),
  );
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
  const file = t.write("windows/.pi-hand/config.toml", ""),
    checkout = t.at("windows");
  const windows = { checkout, platform: "win32" };
  const own = await pinned([], { ...windows, launch: checkout });
  expect(own.project).toBe(file);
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
  expect(piCommand(bun, undefined, false)).toEqual({
    command: String.raw`'/opt/bun' --no-env-file --config=/dev/null '/o'\''pt/cli.js'`,
  });
  const node = { bin: "/opt/node", entry: "/pi/cli.js", runtimeArgs: [] };
  expect(piCommand(node, "/my profile", false)).toEqual({
    command: "PI_CODING_AGENT_DIR='/my profile' '/opt/node' '/pi/cli.js'",
  });
  const windows = {
    bin: String.raw`C:\Program Files\node.exe`,
    entry: String.raw`C:\o'x\cli.js`,
    runtimeArgs: [],
  };
  expect(piCommand(windows, undefined, true)).toEqual({
    command: String.raw`& 'C:\Program Files\node.exe' 'C:\o''x\cli.js'`,
  });
  expect(piCommand(windows, String.raw`D:\p`, true)).toEqual({
    command: String.raw`$env:PI_CODING_AGENT_DIR = 'D:\p'; & 'C:\Program Files\node.exe' 'C:\o''x\cli.js'`,
  });
  // Never print what a terminal or PowerShell could misread. Say why instead.
  const unsafe = piCommand({ ...node, entry: "/a\u001b[2J" }, "", false);
  expect(trustHelp(unsafe).show).toBe(
    "the command that opens pi-hand’s own Pi cannot be shown safely, because its path or the Pi profile’s contains a control or invisible character",
  );
  const curly = piCommand(windows, "C:\\k\u2019s", true);
  expect(trustHelp(curly).show).toEndWith("contains a curly quote");
});
test("a session names the report to run, never the long command", () => {
  const pi = { command: "'/long/node' '/long/cli.js'" };
  expect(trustHelp(pi, "pi-hand")).toEqual({
    show: "run '/long/node' '/long/cli.js' here and use /trust",
    session: "run pi-hand config show here to see how to save it",
  });
  expect(trustHelp(pi, "pi-hand", "/profile").session).toBe(
    "run pi-hand config show here, with the same PI_CODING_AGENT_DIR, to see how to save it",
  );
  // Not the first pi-hand on PATH: do not name one that may be another.
  expect(trustHelp(pi).session).toBe(
    "add config show to the command that starts pi-hand here to see how to save it",
  );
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
test("the client comes from the personal file or a selected one, never from skipped settings", async () => {
  const before = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = t.at("cfg");
  const launch = t.dir("client");
  const chosen = async (...args: Array<string>) =>
    (await run(args, { launch }))?.wasm;
  try {
    expect(await chosen()).toBe(false);
    t.write("cfg/pi-hand/config.toml", "[client]\nwasm = true");
    expect(await chosen()).toBe(true);
    const off = t.write("off.toml", "client.wasm = false");
    expect(await chosen("--config", off)).toBe(false);
    process.env.PI_HAND_CONFIG = t.write("empty.toml", "");
    expect(await chosen()).toBe(false);
    delete process.env.PI_HAND_CONFIG;
    for (const arg of ["--no-session", "--demo", "--version"]) {
      expect(await chosen(arg), arg).toBeUndefined();
    }
    const unread = await run([], { launch, isolated: false });
    expect(unread?.wasm).toBeUndefined();
  } finally {
    if (before === undefined) {
      delete process.env.XDG_CONFIG_HOME;
    } else {
      process.env.XDG_CONFIG_HOME = before;
    }
  }
});
test("--wasm and --no-wasm choose a client, and exclude each other", () => {
  expect(clientFlag(["--no-mcp"])).toBeUndefined();
  expect(clientFlag(["--wasm", "--no-mcp"])).toBe(true);
  expect(clientFlag(["--no-mcp", "--no-wasm"])).toBe(false);
  expect(() => clientFlag(["--no-wasm", "--wasm"])).toThrow(
    "Use only one of --wasm and --no-wasm.",
  );
});
test("bun start knows --no-wasm and does not follow the setting", () => {
  t.write("start/pi-hand/config.toml", "[client]\nwasm = true");
  const start = (...args: Array<string>) => {
    const child = Bun.spawnSync(
      [process.execPath, "--no-env-file", "start.ts", ...args],
      {
        cwd: resolve(import.meta.dir, ".."),
        env: {
          PATH: process.env.PATH,
          HOME: t.at(),
          XDG_CONFIG_HOME: t.at("start"),
        },
        stdin: "ignore",
      },
    );
    return child.stdout.toString() + child.stderr.toString();
  };
  const shown = start("config", "show");
  expect(shown).toMatch(/wasm +true +personal/);
  // The other client would be built first, and say so.
  for (const args of [[], ["--no-wasm"]]) {
    expect(start(...args)).toBe("pi-hand requires an interactive terminal.\n");
  }
  expect(start("--wasm", "--no-wasm")).toBe(
    "Use only one of --wasm and --no-wasm.\n",
  );
});
test("the self-test reads the user's choice as a launch does, never a project's file", async () => {
  const folder = t.dir("self-test");
  t.write("self-test/.pi-hand/config.toml", "not TOML");
  t.write("profile/trust.json", JSON.stringify({ [folder]: true }));
  const own = (isolated = true) => ownSettings({ launch: folder, isolated });
  process.env.PI_HAND_CONFIG = "../chosen.toml";
  await expect(own()).rejects.toThrow(/file not found\. Nothing was started/u);
  t.write("chosen.toml", "[client]\nwam = true\n");
  expect(await own()).toMatchObject({
    path: t.at("chosen.toml"),
    ignored: "client.wam.",
  });
  await expect(own(false)).rejects.toThrow("settings are off");
  const names = ["XDG_CONFIG_HOME", "PI_CODING_AGENT_DIR"] as const;
  const before = names.map((name) => [name, process.env[name]] as const);
  try {
    delete process.env.PI_HAND_CONFIG;
    process.env.XDG_CONFIG_HOME = t.dir("no-settings");
    process.env.PI_CODING_AGENT_DIR = t.at("profile");
    await expect(run([], { launch: folder })).rejects.toThrow(
      /^The project configuration .*Nothing was started/u,
    );
    expect(await own()).toEqual({});
    expect((await own(false)).off).toContain("--no-env-file");
  } finally {
    for (const [name, value] of before) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
  }
});
