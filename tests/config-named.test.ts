// A project's file that somebody names by hand: known by its typed or its real path,
// decided once at launch and kept for the session and for the one that resumes it.
import { afterAll, beforeEach, expect, test } from "bun:test";
import { renameSync, rmSync, symlinkSync, unlinkSync } from "node:fs";
import { answer } from "../src/config/answer.ts";
import { prepare } from "../src/config/launch.ts";
import { clientSettings } from "../src/config/schema.ts";
import { resolvePin } from "../src/config/resolve.ts";
import { explicitPin, pinFlag, readPin } from "../src/config/source.ts";
import type { Files } from "../src/config/source.ts";
import { resumeFlags } from "../tui/launch.ts";
import { memory, tree } from "./config-fixture.ts";
import { required } from "./required.ts";

const t = tree();
const names = [
  "XDG_CONFIG_HOME",
  "XDG_STATE_HOME",
  "PI_CODING_AGENT_DIR",
  "PI_HAND_CONFIG",
] as const;
const before = names.map((name) => [name, process.env[name]] as const);
afterAll(() => {
  for (const [name, value] of before) {
    if (value === undefined) {
      delete process.env[name];
    } else {
      process.env[name] = value;
    }
  }
  t.remove();
});
const launch = t.dir("project");
const off = '[client]\nedits = "off"\n';
beforeEach(() => {
  process.env.XDG_CONFIG_HOME = t.at("cfg");
  process.env.XDG_STATE_HOME = t.at("state");
  process.env.PI_CODING_AGENT_DIR = t.at("agent");
  delete process.env.PI_HAND_CONFIG;
  rmSync(launch, { recursive: true });
  t.dir("project");
});
const start = async (file: string) =>
  required(
    await prepare(["--config", file], {
      launch,
      platform: "linux",
      isolated: true,
    }),
  );
const resumed = (pin: string) =>
  resumeFlags(
    { args: [pinFlag, pin], telemetry: undefined, cwd: "/", bin: "", env: {} },
    false,
  );
const edits = async (files: Files) =>
  clientSettings((await resolvePin(files, memory())).layers).edits.value;
const posix = process.platform !== "win32";

test.skipIf(!posix)(
  "the folder behind a linked .pi-hand is the one of the launch",
  async () => {
    t.write("project/first/config.toml", '[pictx]\nintroduction = "First."\n');
    t.write("project/second/config.toml", '[pictx]\nintroduction = "No."\n');
    symlinkSync("first", t.at("project/.pi-hand"));
    const pin = readPin(required((await start(".pi-hand/config.toml")).pin));
    unlinkSync(t.at("project/.pi-hand"));
    symlinkSync("second", t.at("project/.pi-hand"));
    if ("unread" in pin) {
      throw Error(pin.unread);
    }
    const { layers } = await resolvePin(pin, memory());
    expect(layers[0]?.settings.introduction).toBe("First.");
    expect(layers[0]?.path).toBe(t.at("project/first/config.toml"));
  },
);
test.skipIf(!posix)(
  "the user's own file stays theirs when a project links to its folder",
  async () => {
    const mine = t.write("cfg/pi-hand/config.toml", off);
    symlinkSync(t.at("cfg/pi-hand"), t.at("project/.pi-hand"));
    const { args, pin } = await start(mine);
    expect(args).toEqual(["--hand-read-only"]);
    expect(resumed(required(pin))).toEqual(["--config", `'${mine}'`]);
    process.env.PI_HAND_CONFIG = mine;
    const inherited = await prepare([], { launch, isolated: true });
    expect(inherited?.args).toEqual(["--hand-read-only"]);
    const named = explicitPin(mine, "--config", launch);
    const get = { verb: "get", name: "edits" } as const;
    expect((await answer(get, named, memory())).text).toBe("off");
  },
);
const own = (name: string, platform: string) =>
  !explicitPin(name, "--config", launch, platform).project;
test("capital letters count only on Linux", () => {
  for (const platform of ["linux", "darwin", "win32"]) {
    const exact = platform === "linux";
    expect(own(".pi-hand/config.toml", platform)).toBe(false);
    expect(own(".pi-hand/Config.toml", platform)).toBe(exact);
    expect(own(".Pi-Hand/config.toml", platform)).toBe(exact);
    expect(own("x.pi-hand/config.toml", platform)).toBe(true);
    expect(own(".pi-hand/x/config.toml", platform)).toBe(true);
    expect(own("config.toml", platform)).toBe(true);
  }
});
test.skipIf(!posix)(
  "a project's file is one by the typed or the real path, also when it is resumed",
  async () => {
    t.write("project/kept/config.toml", off);
    symlinkSync("kept", t.at("project/.pi-hand"));
    t.write("other/.pi-hand/config.toml", off);
    symlinkSync(t.at("other/.pi-hand"), t.at("project/alias"));
    for (const [name, path] of [
      [".pi-hand/config.toml", "project/.pi-hand/config.toml"],
      ["alias/config.toml", "other/.pi-hand/config.toml"],
    ] as const) {
      const { args, pin } = await start(name);
      expect([name, args]).toEqual([name, []]);
      expect(resumed(required(pin))).toEqual(["--config", `'${t.at(path)}'`]);
      expect((await start(t.at(path))).args).toEqual([]);
      const named = explicitPin(name, "--config", launch);
      const set = { verb: "set", name: "edits", value: "auto" } as const;
      await expect(answer(set, named, memory())).rejects.toThrow(
        "is a project’s file",
      );
    }
  },
);
test.skipIf(!posix)(
  "only another folder under its path leaves out the command to resume",
  async () => {
    t.write("project/kept/config.toml", off);
    symlinkSync("kept", t.at("project/.pi-hand"));
    const text = required((await start(".pi-hand/config.toml")).pin);
    const pin = readPin(text);
    if ("unread" in pin) {
      throw Error(pin.unread);
    }
    const command = ["--config", `'${t.at("project/.pi-hand/config.toml")}'`];
    // As an editor saves it: a new file under the old name.
    t.write("project/kept/new", off);
    renameSync(t.at("project/kept/new"), t.at("project/kept/config.toml"));
    expect(await edits(pin)).toBe("auto");
    expect(resumed(text)).toEqual(command);
    rmSync(t.at("project/kept/config.toml"));
    expect(resumed(text)).toEqual(command);
    rmSync(t.at("project/kept"), { recursive: true });
    expect(resumed(text)).toEqual(command);
    unlinkSync(t.at("project/.pi-hand"));
    expect(resumed(text)).toEqual(command);
    t.dir("project/.pi-hand");
    expect(resumed(text)).toBeUndefined();
  },
);
test("a project's file that is not there yet is known by its name", async () => {
  const set = { verb: "set", name: "edits", value: "auto" } as const;
  for (const name of [
    ".pi-hand/config.toml",
    "../elsewhere/.pi-hand/config.toml",
  ]) {
    const named = explicitPin(name, "--config", launch);
    await expect(answer(set, named, memory())).rejects.toThrow(
      "is a project’s file",
    );
  }
});
