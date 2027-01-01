// The first word after pi-hand, as today's options. What the clients do with those has
// tests of its own.
import { expect, test } from "bun:test";
import { chmodSync, symlinkSync } from "node:fs";
import { delimiter, join } from "node:path";
import {
  clientFlag,
  isClientFlag,
  options as withoutFile,
  prepare,
} from "../src/config/launch.ts";
import { pinFlag } from "../src/config/source.ts";
import { resumeLauncher } from "../tui/doctor.ts";
import { parseLaunch } from "../tui/launch.ts";
import { usage } from "../tui/options.ts";
import {
  commands,
  known,
  Mistake,
  shown,
  typedName,
  words,
} from "../tui/words.ts";
import { tree } from "./config-fixture.ts";

const split = (line: string) => line.split(" ").filter(Boolean);
const table = {
  "": "",
  continue: "--continue",
  "-c": "--continue",
  "continue --no-mcp": "--continue --no-mcp",
  resume: "--open=resume",
  "resume --no-mcp": "--open=resume --no-mcp",
  login: "--open=login",
  "login --model m": "--open=login --model m",
  "resume 25ff63a8": "--resume 25ff63a8",
  "-r 25ff63a8": "--resume 25ff63a8",
  "resume 25ff63a8 --model help": "--resume 25ff63a8 --model help",
  "resume doctor": "--resume doctor",
  wasm: "--wasm",
  "wasm continue": "--wasm --continue",
  "wasm -c --no-mcp": "--wasm --continue --no-mcp",
  "wasm resume 25ff63a8 --model m": "--wasm --resume 25ff63a8 --model m",
  "wasm resume": "--wasm --open=resume",
  "wasm login": "--wasm --open=login",
  "wasm demo": "--wasm --demo",
  "wasm --model m": "--wasm --model m",
  demo: "--demo",
  "demo --no-wasm": "--demo --no-wasm",
  doctor: "--doctor",
  "self-test": "--self-test",
  update: "--update",
  setup: "--setup",
  "setup herdr": "--setup=herdr",
  "setup --no-wasm herdr": "--setup=herdr --no-wasm",
  icon: "--icon",
  completions: "--completions",
  "completions bash": "--completions=bash",
  "completions zsh": "--completions=zsh",
  "completions powershell": "--completions=powershell",
  "completions fish --no-wasm": "--completions=fish --no-wasm",
  version: "--version",
  "-v": "--version",
  config: "config show",
  "config show": "config show",
  "config --config a.toml": "config show --config a.toml",
  "config show --config=a.toml": "config show --config=a.toml",
  c: "--continue",
  r: "--open=resume",
  "r 25ff63a8 --no-mcp": "--resume 25ff63a8 --no-mcp",
  "resume w": "--resume w",
  w: "--wasm",
  "w c": "--wasm --continue",
  "w r": "--wasm --open=resume",
  "w r 25ff63a8": "--wasm --resume 25ff63a8",
  "resume 25ff63a8 --model --wasm m": "--resume 25ff63a8 --model --wasm m",
  "login --no-session": "--open=login --no-session",
  "config --config a.toml show": "config --config a.toml show",
  "config --wasm show": "config --wasm show",
  "config get edits": "config get edits",
  "config set edits auto": "config set edits auto",
  "config set wasm --config a.toml on": "config set wasm --config a.toml on",
  "config unset guide --config=a.toml": "config unset guide --config=a.toml",
  "config set edits -h": "--help",
  strategy: "config strategy",
  "config strategy": "config strategy",
  "strategy --config a.toml": "config strategy --config a.toml",
  "strategy selective": "config set strategy selective",
  "strategy --config a.toml passive":
    "config set strategy --config a.toml passive",
  "strategy -h": "--help",
  "strategy selective -h": "--help",
  help: "--help",
  "-h": "--help",
  "doctor --help": "--help",
  "resume 25ff63a8 -h": "--help",
  "help flags": "--help flags",
};
test("each command is the same as its options, and those stay as they are", () => {
  for (const [typed, options] of Object.entries(table)) {
    expect([typed, words(split(typed), "ph")]).toEqual([typed, split(options)]);
    expect(words(split(options), "ph")).toEqual(split(options));
  }
  for (const { name } of commands) {
    expect(Object.keys(table)).toContain(name);
  }
});
test("today's options come out unchanged, with any value", () => {
  for (const line of [
    "--model resume --thinking high --no-mcp",
    "--session doctor --tools bash,read",
    "--model --nope",
    "--resume",
    "--no-wasm --hand-pictx --hand-strategy adaptive",
    "--config a.toml config show",
    "--wasm config show",
    "--no-wasm --config=a.toml config show",
    "--config a.toml config set telemetry on",
    "--self-test anything at all",
    `${pinFlag} {"explicit":"/a"} --thinking low`,
  ]) {
    expect(words(split(line), "ph")).toEqual(split(line));
  }
  expect(words(["--resume", ""], "ph")).toEqual(["--resume", ""]);
  expect(words(["nope", "--help"], "ph")).toEqual(["--help"]);
});
/** Whether pi-hand took this line before there were commands: tui/main.ts of that time, with
 * the functions that still do the work. */
function taken(line: Array<string>) {
  const args = line.filter((arg) => !isClientFlag(arg));
  const [first = "", ...more] = args;
  if (line[0] === "--self-test" || args.includes("--help")) {
    return true;
  }
  if (!more.length && standalone.includes(first)) {
    return true;
  }
  try {
    clientFlag(line);
    const { rest } = withoutFile(args);
    if (rest[0] === "config") {
      return rest.length === 2 && rest[1] === "show";
    }
    const { short, args: left } = parseLaunch(rest, "");
    return (
      !rest.includes(pinFlag) &&
      (short === undefined ||
        !left.some((arg) =>
          ["--session", "--continue", "--no-session"].includes(arg),
        ))
    );
  } catch {
    return false;
  }
}
const standalone = ["--version", "--doctor", "--setup", "--update", "--demo"];
/** The line, and the line with something more at each place. */
const inserted = (line: Array<string>, more: Array<Array<string>>) => [
  line,
  ...more.flatMap((extra) =>
    Array.from({ length: line.length + 1 }, (_, at) => [
      ...line.slice(0, at),
      ...extra,
      ...line.slice(at),
    ]),
  ),
];
test("a line of options means what it did before there were commands", () => {
  const flags = ["--wasm", "--no-wasm", "--config a.toml", "--config=b.toml"];
  const extras = [...flags, "-h", "--help", "resume", "--nope"].map(split);
  const lines = [
    ...standalone,
    "--self-test",
    "--self-test --help",
    "--help",
    "--config a.toml",
    "--model m --thinking high",
    "--model resume --no-mcp",
    "--resume 25ff63a8",
    "--resume doctor --tools bash,read",
    "--resume -h",
    "--resume 25ff63a8 --continue",
    "--session FILE --hand-pictx",
    "--continue --workspace --hand-telemetry",
    "--hand-strategy adaptive",
    "--model",
    "--no-mcp now",
    "config show",
  ]
    .map(split)
    .flatMap((line) => inserted(line, extras))
    .flatMap((line) => inserted(line, flags.map(split)));
  let took = 0;
  for (const line of lines) {
    const old = taken(line);
    // A command of its own now.
    const fresh = /^(?:-h|resume|config)$/u.test(line[0] ?? "");
    if (old && (!fresh || line[0] === "config") && line[0] !== "-h") {
      took++;
      const told = line[0] === "config" && line.includes("--help");
      expect([line, words(line, "ph")]).toEqual([
        line,
        told ? ["--help"] : line,
      ]);
    } else if (!fresh) {
      let now: Array<string> | undefined;
      try {
        now = words(line, "ph");
      } catch (error) {
        expect(Mistake.is(error)).toBe(true);
      }
      // What is wrong with it is said here or, as before, later.
      expect([line, ["--help"], undefined]).toContainEqual(now);
    }
  }
  expect(lines.length).toBeGreaterThan(5000);
  expect(took).toBeGreaterThan(1000);
  for (const line of [
    "--model --config FILE ID",
    "--resume --config=FILE ID",
    "--session --no-wasm FILE",
    "--self-test --help",
    "config --config FILE show",
  ]) {
    expect([line, taken(split(line))]).toEqual([line, true]);
    expect(words(split(line), "ph")).toEqual(split(line));
  }
});
test("the options that are known here are those that the clients take", async () => {
  const listed = new Set(usage.match(/--[a-z][a-z-]*[a-z]/gu));
  for (const option of listed) {
    expect([option, known.has(option)]).toEqual([option, true]);
  }
  for (const [option, value] of known) {
    const args = value ? [option, "passive"] : [option];
    if (option === "--config" || option === pinFlag) {
      await expect(
        prepare([option], { launch: "/", isolated: true }),
      ).rejects.toThrow(/needs a file path|is internal/u);
    } else if (["--no-hand-feedback", "--hand-auto-edits"].includes(option)) {
      // The launcher takes them out. Neither client knows them.
      expect(() => parseLaunch(args, "")).toThrow("Unsupported option");
      const settled = await prepare(args, { launch: "/", isolated: true });
      expect(settled?.args).not.toContain(option);
    } else if (!/^--(?:no-)?wasm$/u.test(option)) {
      try {
        parseLaunch(args, "");
      } catch {
        // One that starts no session.
        expect((await prepare(args, { launch: "/" }))?.args).toEqual(args);
      }
    }
  }
});

const mistakes: Record<string, string> = {
  updtae: 'Unknown command: updtae. Did you mean "update"?',
  "self-check": 'Unknown command: self-check. Did you mean "self-test"?',
  selftest: 'Unknown command: selftest. Did you mean "self-test"?',
  check: 'Unknown command: check. Did you mean "self-test"?',
  RESUME: 'Unknown command: RESUME. Did you mean "resume"?',
  "wasm resme 25ff63a8": 'Unknown command: resme. Did you mean "resume"?',
  foo: "Unknown command: foo. See ph help.",
  "--no-mcp resume 25ff63a8":
    "Put the command first, then its options: ph resume …",
  "--config a.toml r 25ff63a8":
    "Put the command first, then its options: ph resume …",
  "--model m -c": "Put the command first, then its options: ph continue …",
  "wasm --no-mcp resume 25ff63a8":
    "Put the command first, then its options: ph wasm resume …",
  "--no-mcp --doctor": "Use --doctor alone. See ph help.",
  "login --continue":
    "login starts a new session. Leave out --continue. See ph help.",
  "login --session a.jsonl":
    "login starts a new session. Leave out --session. See ph help.",
  "wasm login --no-mcp --resume 25ff63a8":
    "login starts a new session. Leave out --resume. See ph help.",
  "resume --model m --continue":
    "resume without an ID starts a new session. Leave out --continue. See ph help.",
  "w r --session a.jsonl":
    "resume without an ID starts a new session. Leave out --session. See ph help.",
  "resume --no-session":
    "resume needs saved sessions. Leave out --no-session. See ph help.",
  "setup --wasm --no-wasm":
    "Use only one of --wasm and --no-wasm. See ph help.",
  "wasm resume 25ff63a8 --no-wasm":
    "Use only one of --wasm and --no-wasm. See ph help.",
  "config --no-wasm --wasm":
    "Use only one of --wasm and --no-wasm. See ph help.",
  "--no-mcp foo": "Unexpected word: foo. See ph help.",
  "--nope": "Unsupported option: --nope\nSee ph help flags.",
  "--model=m": "Unsupported option: --model=m\nSee ph help flags.",
  "resume 25ff63a8 -x": "Unsupported option: -x\nSee ph help flags.",
  "doctor now": "Unexpected word after doctor: now. See ph help.",
  "--doctor now": "Use --doctor alone. See ph help.",
  "login now": "Unexpected word after login: now. See ph help.",
  "doctor --no-mcp": "doctor takes no options: --no-mcp. See ph help.",
  "resume 25ff63a8 now": "Unexpected word after resume: now. See ph help.",
  "config got": "Unexpected word after config: got. See ph help.",
  "config get":
    "config get needs a name: guide, introduction, reminders, wasm, telemetry, feedback, edits or strategy. See ph help flags.",
  "config get gide":
    "Unknown setting: gide. It can be guide, introduction, reminders, wasm, telemetry, feedback, edits or strategy. See ph help flags.",
  "config get edits now":
    "Unexpected word after config get edits: now. See ph help flags.",
  "config set edits":
    "config set edits needs a value: auto, confirm or off. See ph help flags.",
  "--config a.toml config set edits on":
    "edits cannot be on. It can be auto, confirm or off. See ph help flags.",
  "config set telemetry on off":
    "Unexpected word after the value of telemetry: off. It takes one word. See ph help flags.",
  "config set edits --auto": "Unsupported option: --auto\nSee ph help flags.",
  "config set edits auto --no-mcp":
    "Unsupported option: --no-mcp\nSee ph help flags.",
  "strategy adaptive":
    "strategy cannot be adaptive. It can be passive or selective. See ph help flags.",
  "strategy selective now":
    "Unexpected word after the value of strategy: now. It takes one word. See ph help flags.",
  "strategy selective --no-mcp":
    "Unsupported option: --no-mcp\nSee ph help flags.",
  "config show now": "Unexpected word after config show: now. See ph help.",
  completion: 'Unknown command: completion. Did you mean "completions"?',
  "completions tcsh": "Unexpected word after completions: tcsh. See ph help.",
  "completions zsh --no-mcp":
    "completions takes no options: --no-mcp. See ph help.",
  "setup herd": "Unexpected word after setup: herd. See ph help.",
  "setup herdr now": "Unexpected word after setup: now. See ph help.",
  "icon now": "Unexpected word after icon: now. See ph help.",
  "help flags now": "Unexpected word after help flags: now. See ph help.",
  "wasm doctor": "Unexpected word after wasm: doctor. See ph help.",
  "wasm wasm": "Unexpected word after wasm: wasm. See ph help.",
};
function wrong(argv: Array<string>) {
  try {
    words(argv, "ph");
  } catch (error) {
    if (Mistake.is(error)) {
      return error;
    }
  }
  throw Error(`Not a mistake: ${argv.join(" ")}`);
}
test("a mistake says what to type instead", () => {
  for (const [typed, message] of Object.entries(mistakes)) {
    const error = wrong(split(typed));
    expect(error.message).toBe(message);
    expect(message).toContain(error.suggested);
  }
});
test("a command that takes no options refuses a settings file, too", () => {
  const plain = ["self-test", "doctor", "update", "setup", "version", "demo"];
  for (const name of plain) {
    for (const file of [
      "--config a.toml",
      "--config=a.toml",
      "--config",
      "--no-wasm --config",
      "--config --wasm a.toml",
    ]) {
      const typed = `${name} ${file}`;
      expect([typed, wrong(split(typed)).message]).toEqual([
        typed,
        `${name} takes no options: --config. See ph help.`,
      ]);
    }
    const line = [`--${name}`, "--config", "a.toml"];
    expect(words(line, "ph")).toEqual(line);
  }
  expect(wrong(split("w demo --config a.toml")).message).toBe(
    "demo takes no options: --config. See ph help.",
  );
});
test("-h and -v work after wasm", () => {
  for (const wasm of ["wasm", "w"]) {
    expect(words([wasm, "-h"], "ph")).toEqual(["--help"]);
    expect(words([wasm, "-v"], "ph")).toEqual(["--wasm", "--version"]);
  }
  expect(wrong(split("w -v --no-mcp")).message).toBe(
    "version takes no options: --no-mcp. See ph help.",
  );
});
test("what was typed is shown short and without control characters", () => {
  const nasty = `\u001b[2J\n\u202e\u009b${"é".repeat(99)}`;
  const safe = `?[2J???${"é".repeat(32)}…`;
  expect(shown(nasty)).toBe(safe);
  for (const argv of [[nasty], ["doctor", nasty], [`-${nasty}`]]) {
    const { message } = wrong(argv);
    expect(message.replaceAll("\n", "")).not.toMatch(
      /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u,
    );
    expect(message.length).toBeLessThan(110);
  }
});

test("the typed name is known from Node, the launcher in front of Bun or the shell", () => {
  expect(typedName({}, "/bin/ph", false)).toBe("ph");
  expect(typedName({ _: "/bin/ph" }, "/bin/pi-hand", false)).toBe("pi-hand");
  expect(typedName({ _: "/bin/ph" }, "/x/pi-hand.mjs", true)).toBe("ph");
  expect(typedName({ _: "/bin/bun" }, "/x/ph", true)).toBe("pi-hand");
  expect(
    typedName({ _: "/bin/ph", PI_HAND_TYPED: "pi-hand" }, "/x", true),
  ).toBe("pi-hand");
  expect(typedName({}, undefined, true)).toBe("pi-hand");
});
test.skipIf(process.platform === "win32")(
  "the printed command says ph only if that starts this copy, first on PATH",
  () => {
    const t = tree();
    try {
      for (const name of ["mine", "other"]) {
        chmodSync(t.write(`${name}/pi-hand`, "#!/bin/sh\n"), 0o755);
        symlinkSync(t.at(name, "pi-hand"), t.at(name, "ph"));
      }
      const active = t.at("mine");
      const launcher = (called: string, ...dirs: Array<string>) =>
        resumeLauncher(
          "source",
          active,
          true,
          active,
          dirs.join(delimiter),
          called,
        );
      const empty = t.dir("empty");
      expect(launcher("ph", empty, active, t.at("other"))).toBe("ph");
      expect(launcher("pi-hand", active)).toBe("./pi-hand");
      expect(launcher("ph", t.at("other"), active)).toBe("./pi-hand");
      expect(launcher("ph", "relative", active)).toBe("./pi-hand");
      expect(launcher("ph", "", active)).toBe("./pi-hand");
      expect(launcher("ph", join(active, "nowhere"))).toBe("./pi-hand");
    } finally {
      t.remove();
    }
  },
);
