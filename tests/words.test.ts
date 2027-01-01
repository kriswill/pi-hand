// The first word after pi-hand, as today's options. What the clients do with those has
// tests of its own.
import { expect, test } from "bun:test";
import { chmodSync, symlinkSync } from "node:fs";
import { delimiter, join } from "node:path";
import { prepare } from "../src/config/launch.ts";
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
  version: "--version",
  "-v": "--version",
  config: "config show",
  "config show": "config show",
  "config --config a.toml": "config show --config a.toml",
  "config show --config=a.toml": "config show --config=a.toml",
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
    "--self-test anything at all",
    `${pinFlag} {"explicit":"/a"} --thinking low`,
  ]) {
    expect(words(split(line), "ph")).toEqual(split(line));
  }
  expect(words(["--resume", ""], "ph")).toEqual(["--resume", ""]);
  expect(words(["--nope", "--help"], "ph")).toEqual(["--help"]);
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
  "--no-mcp resume 25ff63a8": "A command comes first: ph resume",
  "--model m -c": "A command comes first: ph continue",
  "--no-mcp foo": "Unexpected word: foo. See ph help.",
  "--nope": "Unsupported option: --nope\nSee ph help flags.",
  "--model=m": "Unsupported option: --model=m\nSee ph help flags.",
  "resume 25ff63a8 -x": "Unsupported option: -x\nSee ph help flags.",
  "doctor now": "Unexpected word after doctor: now. See ph help.",
  "--doctor now": "Unexpected word: now. See ph help.",
  "login now": "Unexpected word after login: now. See ph help.",
  "doctor --no-mcp": "doctor takes no options: --no-mcp. See ph help.",
  "resume 25ff63a8 now": "Unexpected word after resume: now. See ph help.",
  "config get": "Unexpected word after config: get. See ph help.",
  "config show now": "Unexpected word after config show: now. See ph help.",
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
