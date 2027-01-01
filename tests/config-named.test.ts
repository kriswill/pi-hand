// A project's file that somebody names by hand: known by the file, not by its spelling,
// decided once at launch and kept for the session and for the one that resumes it.
import { afterAll, beforeEach, expect, test } from "bun:test";
import { linkSync, renameSync, rmSync, symlinkSync, unlinkSync } from "node:fs";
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
// Some systems do not tell these two names apart. Then they are one file.
test.skipIf(process.platform !== "linux")(
  "another file beside the project's is the user's",
  async () => {
    t.write("project/.pi-hand/config.toml", "");
    for (const name of [".pi-hand/Config.toml", ".Pi-Hand/config.toml"]) {
      t.write(`project/${name}`, off);
      expect([name, (await start(name)).args]).toEqual([
        name,
        ["--hand-read-only"],
      ]);
    }
  },
);
test.skipIf(!posix)(
  "a project's file is one under any name, in the session and when it is resumed",
  async () => {
    t.write("project/kept/config.toml", off);
    symlinkSync("kept", t.at("project/.pi-hand"));
    linkSync(t.at("project/kept/config.toml"), t.at("project/mine.toml"));
    t.dir("elsewhere");
    linkSync(t.at("project/mine.toml"), t.at("elsewhere/mine.toml"));
    t.dir("linked");
    rmSync(t.at("linked/.pi-hand"), { force: true });
    symlinkSync(t.dir("project/other"), t.at("linked/.pi-hand"));
    t.write("project/other/config.toml", off);
    for (const name of [
      ".pi-hand/config.toml",
      "kept/config.toml",
      "mine.toml",
      "../elsewhere/mine.toml",
      "../linked/.pi-hand/config.toml",
    ]) {
      const { args, pin } = await start(name);
      expect([name, args]).toEqual([name, []]);
      const [flag, file] = required(resumed(required(pin)));
      expect(flag).toBe("--config");
      const again = await start(required(file).slice(1, -1));
      expect([name, again.args]).toEqual([name, []]);
      const named = explicitPin(name, "--config", launch);
      const set = { verb: "set", name: "edits", value: "auto" } as const;
      await expect(answer(set, named, memory())).rejects.toThrow(
        "is a project’s file",
      );
    }
    rmSync(t.at("elsewhere/mine.toml"));
  },
);
test.skipIf(!posix)(
  "the answer of the launch holds when the file or the link is replaced",
  async () => {
    t.write("project/kept/config.toml", off);
    symlinkSync("kept", t.at("project/.pi-hand"));
    const text = required((await start("kept/config.toml")).pin);
    const pin = readPin(text);
    if ("unread" in pin) {
      throw Error(pin.unread);
    }
    // As an editor saves it: a new file under the old name.
    t.write("project/kept/new", off);
    renameSync(t.at("project/kept/new"), t.at("project/kept/config.toml"));
    expect(await edits(pin)).toBe("auto");
    expect(resumed(text)).toBeDefined();
    unlinkSync(t.at("project/.pi-hand"));
    t.write("project/.pi-hand/config.toml", off);
    expect(await edits(pin)).toBe("auto");
    // Neither path would open the same settings again.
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
