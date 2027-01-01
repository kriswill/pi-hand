// Settings that stand for a flag: what a launch adds for them, what the command line says
// instead, and what the command that opens the session again repeats.
import { afterAll, beforeEach, expect, test } from "bun:test";
import { symlinkSync } from "node:fs";
import { resolve } from "node:path";
import { prepare } from "../src/config/launch.ts";
import type { Start } from "../src/config/launch.ts";
import { withoutAdded } from "../src/config/flags.ts";
import { report } from "../src/config/show.ts";
import { explicitPin, pinFlag, readPin } from "../src/config/source.ts";
import { parseLaunch, reloadPlan, resumeFlags } from "../tui/launch.ts";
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
const personal = "cfg/pi-hand/config.toml";
beforeEach(() => {
  process.env.XDG_CONFIG_HOME = t.at("cfg");
  process.env.XDG_STATE_HOME = t.at("state");
  process.env.PI_CODING_AGENT_DIR = t.at("agent");
  delete process.env.PI_HAND_CONFIG;
  t.write(personal, "");
});
const split = (line: string) => line.split(" ").filter(Boolean);
const start = async (line: string, more: Partial<Start> = {}) =>
  required(await prepare(split(line), { launch, isolated: true, ...more }));
/** What today's client prints after such a launch. */
async function printed(line: string) {
  const { args, pin } = await start(line);
  const { telemetry, args: left } = parseLaunch(args, "");
  return resumeFlags(
    {
      telemetry,
      args: [...left, pinFlag, required(pin)],
      cwd: "/",
      bin: "",
      env: {},
    },
    false,
  )?.join(" ");
}

// The setting, what was typed, the flags that start, and what is printed.
const table: Array<[string, string, string, string]> = [
  ["", "", "", ""],
  ["telemetry = true", "", "--hand-telemetry", ""],
  ["telemetry = false", "", "", ""],
  [
    "telemetry = true",
    "--no-hand-telemetry",
    "--no-hand-telemetry",
    "--no-hand-telemetry",
  ],
  [
    "telemetry = true",
    "--hand-telemetry",
    "--hand-telemetry",
    "--hand-telemetry",
  ],
  [
    "telemetry = false",
    "--hand-telemetry",
    "--hand-telemetry",
    "--hand-telemetry",
  ],
  ["feedback = true", "", "--hand-feedback", ""],
  ["feedback = false", "", "", ""],
  ["feedback = true", "--no-hand-feedback", "", "--no-hand-feedback"],
  ["", "--no-hand-feedback", "", "--no-hand-feedback"],
  [
    "feedback = true",
    "--hand-pictx",
    "--hand-feedback --hand-pictx",
    "--hand-pictx",
  ],
  [
    "feedback = true",
    "--hand-pictx --hand-feedback",
    "--hand-pictx --hand-feedback",
    "--hand-pictx --hand-feedback",
  ],
  ["", "--hand-feedback", "--hand-feedback", "--hand-feedback"],
  ['strategy = "passive"', "", "", ""],
  ['strategy = "selective"', "", "--hand-strategy selective", ""],
  [
    'strategy = "selective"',
    "--hand-strategy passive",
    "--hand-strategy passive",
    "--hand-strategy passive",
  ],
  [
    'strategy = "passive"',
    "--hand-strategy selective",
    "--hand-strategy selective",
    "--hand-strategy selective",
  ],
  // The experiment has strategies of its own.
  ['strategy = "selective"', "--hand-pictx", "--hand-pictx", "--hand-pictx"],
  ["", "--hand-strategy adaptive", "--hand-strategy adaptive", ""],
  ['edits = "auto"', "", "", ""],
  ['edits = "confirm"', "", "--hand-confirm-edits", ""],
  ['edits = "off"', "", "--hand-read-only", ""],
  ['edits = "off"', "--hand-auto-edits", "", "--hand-auto-edits"],
  ['edits = "confirm"', "--hand-auto-edits", "", "--hand-auto-edits"],
  [
    'edits = "off"',
    "--hand-confirm-edits",
    "--hand-confirm-edits",
    "--hand-confirm-edits",
  ],
  [
    'edits = "confirm"',
    "--hand-read-only",
    "--hand-read-only",
    "--hand-read-only",
  ],
  [
    'telemetry = true\nfeedback = true\nedits = "off"',
    "--no-mcp --model m",
    "--hand-telemetry --hand-feedback --hand-read-only --no-mcp --model m",
    "--no-mcp",
  ],
];
test("each setting starts its flag, the command line wins, and only what was typed is repeated", async () => {
  for (const [text, typed, flags, again] of table) {
    t.write(personal, `[client]\n${text}\n`);
    const { args } = await start(typed);
    expect([text, typed, args]).toEqual([text, typed, split(flags)]);
    expect([text, typed, await printed(typed)]).toEqual([text, typed, again]);
  }
});
test("the two opposites exclude what they undo", async () => {
  for (const [line, message] of [
    [
      "--hand-feedback --no-hand-feedback",
      "Use only one of --hand-feedback and --no-hand-feedback.",
    ],
    [
      "--hand-read-only --hand-auto-edits",
      "Use only one of --hand-auto-edits and --hand-read-only.",
    ],
    [
      "--hand-auto-edits --hand-confirm-edits",
      "Use only one of --hand-auto-edits and --hand-confirm-edits.",
    ],
  ] as const) {
    await expect(start(line)).rejects.toThrow(message);
  }
});
test("a project's file sets none of the three, and a named file does", async () => {
  const all =
    '[client]\ntelemetry = true\nfeedback = true\nedits = "auto"\nstrategy = "selective"\n';
  t.write("project/.pi-hand/config.toml", all);
  t.write("agent/trust.json", JSON.stringify({ [launch]: true }));
  t.write(personal, '[client]\nedits = "off"\n');
  expect((await start("")).args).toEqual(["--hand-read-only"]);
  t.write("project/.pi-hand/config.toml", "client = 1");
  expect((await start("")).args).toEqual(["--hand-read-only"]);
  t.write("named.toml", all.replace("auto", "confirm"));
  expect((await start("--config ../named.toml")).args).toEqual([
    "--hand-telemetry",
    "--hand-feedback",
    "--hand-confirm-edits",
    "--hand-strategy",
    "selective",
  ]);
});
test("selective is not for the experiment, and the next client gets its value too", () => {
  for (const line of [
    "--hand-strategy selective --hand-pictx",
    "--hand-pictx --hand-strategy selective",
  ]) {
    expect(() => parseLaunch(split(line), "")).toThrow(
      "Use --hand-strategy selective without --hand-pictx.",
    );
  }
  const args = split("--hand-strategy selective --no-mcp --hand-feedback");
  expect(withoutAdded(args, ["--hand-strategy"])).toEqual([
    "--no-mcp",
    "--hand-feedback",
  ]);
  expect(withoutAdded(args, ["--hand-feedback"])).toEqual(args.slice(0, 3));
});
const say = (...command: Array<string>) =>
  Bun.spawnSync([process.execPath, "--no-env-file", "start.ts", ...command], {
    cwd: resolve(import.meta.dir, ".."),
    env: {
      PATH: process.env.PATH,
      HOME: t.at("home"),
      XDG_CONFIG_HOME: t.at("cfg"),
      PI_CODING_AGENT_DIR: t.at("agent"),
    },
    stdin: "ignore",
  }).stdout.toString();
test("ph strategy prints the one in use, where it comes from and both", () => {
  expect(say("strategy")).toMatch(
    /^strategy: passive \(built in\)\n\* passive +\S.*\n {2}selective +\S.*\n$/u,
  );
  expect(say("strategy", "selective")).toMatch(
    /^Changed .*config\.toml\nstrategy: selective\nIt applies from the next start\.\n$/u,
  );
  expect(say("strategy")).toMatch(
    /^strategy: selective \(personal\)\n {2}passive .*\n\* selective .*\n$/u,
  );
  expect(say("config", "get", "strategy")).toBe("selective\n");
  say("strategy", "passive");
  expect(say("strategy")).toStartWith("strategy: passive (personal)\n* ");
});
test("a project's file stays one when it is named by hand, also through a link", async () => {
  const project = "project/.pi-hand/config.toml";
  t.write(
    project,
    '[client]\ntelemetry = true\nfeedback = true\nwasm = true\nedits = "auto"\n[pictx]\nguide = "off"\n',
  );
  t.write(personal, '[client]\nedits = "off"\n');
  const lines = [
    "--config .pi-hand/config.toml",
    "--config=.pi-hand/config.toml",
  ];
  if (process.platform !== "win32") {
    symlinkSync(t.at("project/.pi-hand"), t.at("project/other"));
    lines.push("--config other/config.toml");
    // Its name in the folder counts, not where the repository keeps it.
    t.write("project/kept/config.toml", "[client]\ntelemetry = true\n");
    t.dir("linked");
    symlinkSync(t.at("project/kept"), t.at("linked/.pi-hand"));
    lines.push("--config ../linked/.pi-hand/config.toml");
  }
  for (const line of lines) {
    const { args, wasm, pin } = await start(line);
    expect([line, args, wasm]).toEqual([line, [], false]);
    expect(JSON.stringify(readPin(required(pin)))).toContain(".pi-hand");
  }
  process.env.PI_HAND_CONFIG = ".pi-hand/config.toml";
  expect((await start("")).args).toEqual([]);
  const files = explicitPin(".pi-hand/config.toml", "--config", launch);
  const { text } = await report(files, memory());
  expect(text).toContain("Ignored: client. A project file cannot choose");
  expect(text).toMatch(/guide +off +selected/u);
  expect(text).toMatch(/telemetry +false +built in/u);
  // As in a launch without --config, its form does not matter.
  t.write(project, "client = 1");
  expect((await start("")).args).toEqual([]);
});
test("a wrong value stops the launch", async () => {
  for (const [text, why] of [
    ['telemetry = "on"', "telemetry must be true or false"],
    ["feedback = 1", "feedback must be true or false"],
    ["edits = true", 'edits must be "auto", "confirm" or "off"'],
    ['strategy = "adaptive"', 'strategy must be "passive" or "selective"'],
  ] as const) {
    t.write(personal, `[client]\n${text}\n`);
    await expect(start("")).rejects.toThrow(`${why}. Nothing was started.`);
  }
});
const unsaved = (line = "") => start(`--no-session ${line}`);
test("edits also counts without a saved session, and nothing else does", async () => {
  t.write(
    personal,
    '[client]\ntelemetry = true\nfeedback = true\nwasm = true\nedits = "confirm"\nstrategy = "selective"\n',
  );
  expect(await unsaved()).toEqual({
    args: ["--hand-confirm-edits", "--no-session"],
  });
  expect(await unsaved("--hand-auto-edits")).toEqual({
    args: ["--no-session"],
  });
  // Nobody knows what a broken file says. An option decides instead.
  t.write(personal, "broken =");
  await expect(unsaved()).rejects.toThrow(/not valid TOML.*--hand-auto-edits/u);
  for (const flag of ["--hand-confirm-edits", "--hand-read-only"]) {
    expect((await unsaved(flag)).args).toEqual(["--no-session", flag]);
  }
});
async function pinOf(line: string) {
  const { args, pin } = await start(line, { isolated: false });
  expect(args).not.toContain("--hand-read-only");
  return JSON.stringify(readPin(required(pin)));
}
test("where settings are off, the session says that edits is too, unless an option decides", async () => {
  t.write(personal, '[client]\nedits = "off"\n');
  expect(await pinOf("")).toContain("the model can edit context without");
  expect(await pinOf("--hand-auto-edits")).not.toContain("edit context");
});
test("a live reload keeps what came from the settings apart", async () => {
  t.write(personal, '[client]\ntelemetry = true\nedits = "confirm"\n');
  const first = await start("--no-hand-feedback --no-mcp");
  const { telemetry, args } = parseLaunch(first.args, "");
  const config = {
    telemetry,
    args: [...args, pinFlag, required(first.pin)],
    cwd: launch,
    bin: "",
    env: {},
  };
  const state = {
    thinkingLevel: "low" as const,
    isStreaming: false,
    isCompacting: false,
    steeringMode: "all" as const,
    followUpMode: "all" as const,
    sessionId: "x",
    autoCompactionEnabled: false,
    messageCount: 0,
    pendingMessageCount: 0,
  };
  const { args: next } = reloadPlan(config, state);
  expect(next).toContain("--hand-telemetry");
  // The file may say something else by now. The session goes on as it was.
  t.write(personal, "");
  const again = required(
    await prepare(next, { launch, checkout: launch, reload: true }),
  );
  expect(again.args).toEqual(next);
  const reopened = parseLaunch(
    next.filter((_, i) => ![i, i - 1].some((at) => next[at] === pinFlag)),
    "",
  );
  expect(
    resumeFlags(
      {
        ...config,
        telemetry: reopened.telemetry,
        args: [...reopened.args, pinFlag, required(first.pin)],
      },
      false,
    ),
  ).toEqual(["--no-mcp", "--no-hand-feedback"]);
});
test("bun start and the script of a checkout show and use the same settings", () => {
  const root = resolve(import.meta.dir, "..");
  const say = (...command: Array<string>) => {
    const { stdout, stderr } = Bun.spawnSync(command, {
      cwd: root,
      env: {
        PATH: process.env.PATH,
        HOME: t.at("home"),
        XDG_CONFIG_HOME: t.at("cfg"),
        PI_CODING_AGENT_DIR: t.at("agent"),
      },
      stdin: "ignore",
    });
    return stdout.toString() + stderr.toString();
  };
  t.write(personal, '[client]\nedits = "off"\nfeedback = true\n');
  for (const command of [
    [process.execPath, "--no-env-file", "start.ts"],
    ...(process.platform === "win32" ? [] : [[resolve(root, "pi-hand")]]),
  ]) {
    expect(say(...command, "config", "get", "edits")).toBe("off\n");
    expect(say(...command, "config", "get", "feedback")).toBe("on\n");
    const shown = say(...command, "config");
    expect(shown).toMatch(/feedback +true +personal/u);
    expect(shown).toMatch(/telemetry +false +built in/u);
    expect(shown).toMatch(/edits +off +personal/u);
  }
});
