// `config get`, `set` and `unset`: one value changes, and not another byte.
import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  linkSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { answer } from "../src/config/answer.ts";
import { change } from "../src/config/change.ts";
import { edited } from "../src/config/edit.ts";
import { order } from "../src/config/names.ts";
import { explicitPin, layeredPin } from "../src/config/source.ts";
import type { Files } from "../src/config/source.ts";
import { smol } from "../src/config/toml.ts";
import { memory, tree } from "./config-fixture.ts";

const t = tree();
const native = Bun.TOML.parse;
const node = await smol();
afterEach(() => {
  Bun.TOML.parse = native;
});
afterAll(t.remove);
const posix = process.platform !== "win32";
const file = "cfg/pi-hand/config.toml";
beforeEach(() => {
  for (const name of ["cfg", "repo"]) {
    rmSync(t.at(name), { recursive: true, force: true });
  }
  t.dir("repo");
});
const host = {
  platform: process.platform,
  home: t.at("home"),
  env: { XDG_CONFIG_HOME: t.at("cfg"), APPDATA: t.at("cfg") },
};
const pin = () => layeredPin(t.at("repo"), host);
async function say(
  line: Array<string> | string,
  files: Files = pin(),
  access = memory(),
) {
  const words = typeof line === "string" ? line.split(" ") : line;
  const asked = order(["config", ...words], (typed) => typed);
  if (typeof asked === "string") {
    throw Error(asked);
  }
  return (await answer(asked, files, access)).text;
}
const now = (path = file) => readFileSync(t.at(path), "utf8");

const telemetry = ["client", "telemetry"] as const;
const guide = ["pictx", "guide"] as const;
type Row = [
  string,
  string,
  readonly [string, string],
  string | boolean | undefined,
  string,
];
const rows: Array<Row> = [
  ["no text", "", telemetry, true, "[client]\ntelemetry = true\n"],
  [
    "no table",
    "# mine\n[other]\nx = 1",
    telemetry,
    true,
    "# mine\n[other]\nx = 1\n\n[client]\ntelemetry = true\n",
  ],
  [
    "a table without the key, and comments around it",
    "[client] # a\nwasm = true # b\n# c\n\n[pictx]\nguide = 'off'\n",
    telemetry,
    true,
    "[client] # a\nwasm = true # b\ntelemetry = true\n# c\n\n[pictx]\nguide = 'off'\n",
  ],
  [
    "an empty table at the end",
    "[client]",
    telemetry,
    false,
    "[client]\ntelemetry = false\n",
  ],
  [
    "a value with a comment after it",
    "[client]\n  telemetry   =  false   # why\nlater = 1979-05-27 07:32:00\n",
    telemetry,
    true,
    "[client]\n  telemetry   =  true   # why\nlater = 1979-05-27 07:32:00\n",
  ],
  [
    "CRLF",
    "[client]\r\nwasm = true\r\n\r\n[x]\r\ny = [1,\r\n  2] # z\r\n",
    telemetry,
    true,
    "[client]\r\nwasm = true\r\ntelemetry = true\r\n\r\n[x]\r\ny = [1,\r\n  2] # z\r\n",
  ],
  [
    "CRLF without the table",
    "[x]\r\ny = 1\r\n",
    telemetry,
    true,
    "[x]\r\ny = 1\r\n\r\n[client]\r\ntelemetry = true\r\n",
  ],
  [
    "an inline table",
    "client = { wasm = true, x = [1, 2] } # a\n",
    telemetry,
    true,
    "client = { wasm = true, x = [1, 2], telemetry = true } # a\n",
  ],
  [
    "an inline table with the key",
    "client = {telemetry=false,wasm=true}",
    telemetry,
    true,
    "client = {telemetry=true,wasm=true}",
  ],
  [
    "an empty inline table",
    "client = {}\n",
    telemetry,
    true,
    "client = { telemetry = true }\n",
  ],
  [
    "a dotted key",
    "client.telemetry = false\nclient.wasm = true\n",
    telemetry,
    true,
    "client.telemetry = true\nclient.wasm = true\n",
  ],
  [
    "another dotted key",
    "client.wasm = true\nx = 1\n[pictx]\n",
    telemetry,
    true,
    "client.wasm = true\nclient.telemetry = true\nx = 1\n[pictx]\n",
  ],
  [
    "quoted names",
    '["client"]\n"telemetry" = false\n',
    telemetry,
    true,
    '["client"]\n"telemetry" = true\n',
  ],
  [
    "text that looks like the key",
    '[other]\na = \'\'\'\n[client]\ntelemetry = false\n\'\'\'\nb = """x\\"""""\n[client]\ntelemetry = false\n',
    telemetry,
    true,
    '[other]\na = \'\'\'\n[client]\ntelemetry = false\n\'\'\'\nb = """x\\"""""\n[client]\ntelemetry = true\n',
  ],
  [
    "text over several lines",
    '[pictx]\nintroduction = """One \\\n  line.""" # a\n[pictx.reminders]\n20 = "A"\n',
    ["pictx", "introduction"],
    String.raw`Say "x" \ é.`,
    '[pictx]\nintroduction = "Say \\"x\\" \\\\ é." # a\n[pictx.reminders]\n20 = "A"\n',
  ],
  [
    "only the table below it",
    '[pictx.reminders]\n20 = "A"\n',
    guide,
    "off",
    '[pictx.reminders]\n20 = "A"\n\n[pictx]\nguide = "off"\n',
  ],
  [
    "a byte order mark",
    "\ufeff[client]\nwasm = true\n",
    telemetry,
    true,
    "\ufeff[client]\nwasm = true\ntelemetry = true\n",
  ],
  [
    "a list of tables",
    "[[x]]\ny = 1\n[[x]]\ny = 2\n",
    telemetry,
    true,
    "[[x]]\ny = 1\n[[x]]\ny = 2\n\n[client]\ntelemetry = true\n",
  ],
  [
    "a wrong value",
    "[client]\ntelemetry = 'on'\n",
    telemetry,
    true,
    "[client]\ntelemetry = true\n",
  ],
  [
    "taken out",
    "[client]\n# a\ntelemetry = true\nwasm = true\n",
    telemetry,
    undefined,
    "[client]\n# a\nwasm = true\n",
  ],
  [
    "taken out, with its comment kept",
    "[client]\r\ntelemetry = true # a\r\n",
    telemetry,
    undefined,
    "[client]\r\n# a\r\n",
  ],
  [
    "taken out at the end",
    "[client]\ntelemetry = true",
    telemetry,
    undefined,
    "[client]\n",
  ],
  [
    "the first taken out of an inline table",
    "client = { telemetry = true, wasm = true }\n",
    telemetry,
    undefined,
    "client = { wasm = true }\n",
  ],
  [
    "the last taken out of an inline table",
    "client = { wasm = true, telemetry = true }\n",
    telemetry,
    undefined,
    "client = { wasm = true }\n",
  ],
  [
    "the only dotted key taken out",
    "client.telemetry = true\nx = 1\n",
    telemetry,
    undefined,
    "x = 1\n",
  ],
  ["not there", "[client]\n", telemetry, undefined, "[client]\n"],
];
test("only the one value changes, with both parsers", async () => {
  for (const parse of [(text: string) => native(text), node]) {
    Bun.TOML.parse = (text) => parse(String(text));
    for (const [what, text, key, value, want] of rows) {
      expect([what, await edited(text, key, value)]).toEqual([what, want]);
    }
  }
});
test("a file that is not understood stays as it is", async () => {
  for (const [text, why] of [
    ["broken =", "is not valid TOML"],
    ["client = 1\n", "only an editor"],
    ["[[client]]\nwasm = true\n", "only an editor"],
    ['[pictx]\nguide = "on"\n', "guide must be"],
    ['"cli\\u0065nt".wasm = true\n"c\\U0000006c" = 1\n', "only an editor"],
  ] as const) {
    await expect(edited(text, telemetry, true)).rejects.toThrow(why);
  }
  await expect(
    edited(
      "client = {\n telemetry = true, # a\n wasm = true\n}\n",
      telemetry,
      undefined,
    ),
  ).rejects.toThrow("comment");
});

test("a missing file is made with its folder, for the user only, and unset makes none", async () => {
  expect(await say("unset edits")).toBe(
    `edits is not set in ${t.at(file)}\nThe value is auto (built in).`,
  );
  expect(existsSync(t.at("cfg"))).toBe(false);
  expect(await say("set edits confirm")).toBe(
    `Changed ${t.at(file)}\nedits: confirm\nIt applies from the next start.`,
  );
  expect(now()).toBe('[client]\nedits = "confirm"\n');
  expect(await say("get edits")).toBe("confirm");
  if (posix) {
    expect(statSync(t.at(file)).mode & 0o777).toBe(0o600);
    expect(statSync(t.at("cfg/pi-hand")).mode & 0o777).toBe(0o700);
  }
});
test("the mode stays, nothing is left beside the file, and the same value writes nothing", async () => {
  t.write(file, "[client]\n", 0o640);
  await say("set telemetry on");
  expect(readdirSync(t.at("cfg/pi-hand"))).toEqual(["config.toml"]);
  const { mode, ino } = statSync(t.at(file));
  if (posix) {
    expect(mode & 0o777).toBe(0o640);
  }
  expect(await say("set telemetry true")).toBe(
    `Already so in ${t.at(file)}\ntelemetry: on`,
  );
  expect(statSync(t.at(file)).ino).toBe(ino);
});
test("get prints only the value, in the words that set takes", async () => {
  t.write(
    file,
    '[client]\nwasm = true\n[pictx]\nintroduction = "Two words."\n[pictx.reminders]\n40 = "A b."\n',
  );
  for (const [name, value] of [
    ["guide", "inline"],
    ["introduction", "Two words."],
    ["reminders", "40 A b."],
    ["wasm", "on"],
    ["telemetry", "off"],
    ["feedback", "off"],
    ["edits", "auto"],
  ] as const) {
    expect([name, await say(["get", name])]).toEqual([name, value]);
  }
  t.write(file, "broken =");
  await expect(say("get edits")).rejects.toThrow("not valid TOML");
});
test("a project's file is never changed, and set says where it wins", async () => {
  const text = '[pictx]\nguide = "first-call"\n';
  const project = "repo/.pi-hand/config.toml";
  t.write(project, text);
  const access = memory();
  // Not approved yet, so it does not win.
  expect(await say("set guide off", pin(), access)).not.toContain("project");
  access.approved = () =>
    new Bun.CryptoHasher("sha256").update(text).digest("hex");
  expect(await say("set guide inline", pin(), access)).toContain(
    "\nIn this folder the project’s file wins: first-call\n",
  );
  expect(await say("unset guide", pin(), access)).toContain("first-call");
  expect(now(project)).toBe(text);
  const named = explicitPin(project, "--config", t.at());
  await expect(say("set guide off", named)).rejects.toThrow("project’s file");
  expect(now(project)).toBe(text);
});
test("a named file is the one that changes", async () => {
  t.write(file, "");
  const named = { explicit: t.at("new/a.toml"), via: "--config" as const };
  expect(await say("set wasm on", named)).toContain(t.at("new/a.toml"));
  expect(now("new/a.toml")).toBe("[client]\nwasm = true\n");
  expect(now()).toBe("");
});
test("a value that no file can have is refused before the file is touched", async () => {
  for (const [words, why] of [
    [["set", "introduction", "x".repeat(241)], "longer than 240"],
    [["set", "introduction", " "], "non-empty"],
    [["set", "introduction", "a\nb"], "U+000A"],
    [["set", "introduction", "pictx exclude"], "names a pictx"],
    [["set", "reminders", "x"], "in an editor"],
    [["set", "edits", "on"], "It can be auto, confirm or off."],
    [["set", "telemetry"], "needs a value: on, off, true or false."],
    [["set", "introduction", "two", "words"], "in quotes"],
    [["unset", "wasm", "on"], "Unexpected word"],
  ] as const) {
    await expect(say([...words])).rejects.toThrow(why);
  }
  expect(existsSync(t.at("cfg"))).toBe(false);
});
const hand =
  "Nothing was changed.\nTo do it by hand, put this line below [client]:\ntelemetry = true";
const whole =
  "put these lines at the end of the file:\n[client]\ntelemetry = true";
async function refused(why: string, files?: Files, end = hand) {
  const said = await say("set telemetry on", files).catch(String);
  expect(said).toContain(why);
  expect(said).toEndWith(end);
}
test.skipIf(!posix)(
  "what the reader refuses is not written, and the line to add is printed",
  async () => {
    const target = t.write("store/config.toml", "[client]\n");
    t.dir("cfg/pi-hand");
    symlinkSync(target, t.at(file));
    await refused("is a link");
    rmSync(t.at("cfg/pi-hand"), { recursive: true });
    symlinkSync(t.at("store"), t.at("cfg/pi-hand"));
    await refused("is a link");
    rmSync(t.at("cfg/pi-hand"));
    // A folder that is a link, with no file behind it.
    symlinkSync(t.dir("empty"), t.at("cfg/pi-hand"));
    await refused("is a link", undefined, whole);
    expect(readdirSync(t.at("empty"))).toEqual([]);
    rmSync(t.at("cfg/pi-hand"));
    expect(now("store/config.toml")).toBe("[client]\n");

    t.write(file, "[client]\n");
    linkSync(t.at(file), t.at("cfg/second"));
    await refused("more than one hard link");
    // Also where reading is allowed.
    await refused("more than one hard link", {
      explicit: t.at(file),
      via: "--config",
    });
    rmSync(t.at("cfg/second"));
    chmodSync(t.at(file), 0o666);
    await refused("changed by other users");
    chmodSync(t.at(file), 0o444);
    if (process.getuid?.() !== 0) {
      await refused("is read-only");
    }
    chmodSync(t.at(file), 0o644);
    const full = `[client]\n#${"x".repeat(8175)}\n`;
    writeFileSync(t.at(file), full);
    await refused("larger than 8 KiB");
    expect(now()).toBe(full);
    writeFileSync(t.at(file), "x".repeat(9000));
    await refused("larger than 8 KiB", undefined, "telemetry = true");
    expect(readdirSync(t.at("cfg/pi-hand"))).toEqual(["config.toml"]);
  },
);
test("a file that changed, came or went in between is not overwritten", async () => {
  const set = (before: () => void) =>
    change(t.at(file), "personal", telemetry, true, before);
  const changed = "changed in the meantime";
  t.write(file, "[client]\n");
  const other = "[client]\nwasm = true\n";
  await expect(set(() => void t.write(file, other))).rejects.toThrow(changed);
  expect(now()).toBe(other);
  await expect(set(() => rmSync(t.at(file)))).rejects.toThrow(changed);
  expect(existsSync(t.at(file))).toBe(false);
  await expect(set(() => void t.write(file, other))).rejects.toThrow(changed);
  expect(now()).toBe(other);
  expect(readdirSync(t.at("cfg/pi-hand"))).toEqual(["config.toml"]);
});
