import { afterAll, expect, test } from "bun:test";
import { isDeepStrictEqual } from "node:util";
import { merge, parseSettings } from "../src/config/schema.ts";
import { readToml, smol } from "../src/config/toml.ts";
import type { Parser } from "../src/config/toml.ts";

// The same files through both parsers. Bun uses its own, Node smol-toml.
const bun: Parser = (text) => Bun.TOML.parse(text);
const node = await smol();
const native = Bun.TOML.parse;
afterAll(() => {
  Bun.TOML.parse = native;
});
async function outcome(text: string, parser: Parser) {
  try {
    const settings = await parseSettings(text, parser);
    const { config, revision } = merge([{ origin: "personal", settings }]);
    return { config, revision, ignored: settings.ignored };
  } catch (error) {
    return error instanceof Error ? error.message : "";
  }
}
const valid = [
  "",
  "# only a comment\n",
  "[pictx]",
  '[pictx]\r\nguide = "off" # why\r\n',
  "pictx.guide = 'first-call'",
  'pictx = { guide = "inline", introduction = "A b." }',
  'pictx = {\n  guide = "off", # spread\n}',
  String.raw`"pictx"."introduction" = "Quoted \"keys\" caf\u00e9 \U0001F600."`,
  '[pictx]\nintroduction = """One \\\n   line."""',
  "[pictx]\nintroduction = '''Back\\slash'''",
  '[pictx.reminders]\n"20" = "A"\n40 = "B"\n[pictx]\nguide = "off"',
  '[pictx]\nreminders.20 = "A"\nreminders."40" = "B"',
  "[pictx.reminders]",
  '\ufeff[pictx]\nguide = "off"',
  "[client]",
  "[client]\nwasm = true",
  'client.wasm = false\n[pictx]\nguide = "off"',
];
const malformed = [
  "broken =",
  "[pictx",
  "[pictx]\n[pictx]",
  '[pictx]\nguide = "off"\nguide = "off"',
  'pictx = {}\n[pictx.reminders]\n20 = "A"',
  'pictx.reminders.20 = "A"\n[pictx.reminders]\n40 = "B"',
  '[pictx]\nguide = "off" introduction = "x"',
  '[pictx]\nguide = "off',
  "[pictx]\nguide = off",
  '[pictx]\nintroduction = "bad \\q escape"',
  '[pictx]\nintroduction = "a\nb"',
  '[pictx]\rguide = "off"',
  '[pictx]\nintroduction = "\\uD800"',
  "[pictx]\nguide = 01",
  "[pictx]\nguide = 99999999999999999999",
];
// A later version may know these. Each with the names that are ignored.
const unknown: Array<[string, Array<string>]> = [
  ["other = 1", ["other"]],
  ["when = 07:32:00\n[pictx]\nother = {}", ["pictx.other", "when"]],
  ["[client]\nother = true\nwasm = true\n[[b]]", ["client.other", "b"]],
  ['__proto__ = "x"', ["__proto__"]],
  ['[__proto__]\nguide = "off"', ["__proto__"]],
  ['[pictx.__proto__]\nguide = "off"', ["pictx.__proto__"]],
];
const refused = [
  "pictx = true",
  "pictx = []",
  "pictx = 1979-05-27",
  "[[pictx]]",
  "[pictx]\nguide = 0",
  '[pictx]\nguide = "on"',
  "[pictx]\nguide = 1979-05-27T07:32:00Z",
  "[pictx]\nguide = {}",
  "[pictx]\nintroduction = 07:32:00",
  "[pictx]\nintroduction = inf",
  '[pictx]\nintroduction = ["a"]',
  '[pictx]\nintroduction = ""',
  "[pictx]\nreminders = []",
  "[pictx]\nreminders = 1979-05-27",
  "[pictx.reminders]\n20 = false",
  "[pictx.reminders]\n20 = {}",
  '[pictx.reminders]\n0 = "x"',
  '[pictx.reminders]\n2.5 = "x"',
  "client = true",
  "[[client]]",
  '[client]\nwasm = "true"',
  "[client]\nwasm = 1",
  "[client]\nwasm = 1979-05-27",
  "other = 1\n[client]\nwasm = 1",
  '[pictx]\nother = 1\nguide = "on"',
  '[pictx.reminders]\n__proto__ = "x"',
];
test("both parsers give equal settings and identifiers", async () => {
  for (const text of valid) {
    const result = await outcome(text, node);
    expect(result, text).toHaveProperty("revision");
    expect(result, text).toEqual(await outcome(text, bun));
  }
});
test("unknown tables and keys are ignored and named, by both parsers alike", async () => {
  const { config, revision } = merge([]);
  for (const [text, ignored] of unknown) {
    const result = await outcome(text, bun);
    expect(result, text).toEqual({ config, revision, ignored });
    expect(await outcome(text, node), text).toEqual(result);
  }
});
test("both parsers refuse malformed files and bad values by the same rule", async () => {
  for (const text of malformed) {
    expect(await outcome(text, bun), text).toBe("is not valid TOML");
    expect(await outcome(text, node), text).toBe("is not valid TOML");
  }
  for (const text of refused) {
    const rule = await outcome(text, bun);
    expect(rule, text).toBeString();
    expect(rule, text).not.toBe("is not valid TOML");
    expect(await outcome(text, node), text).toBe(rule);
  }
});
const read = (parser: Parser, text: string) => {
  try {
    return JSON.stringify(parser(text));
  } catch {
    return "refused";
  }
};
// Random token soup. Only what a settings file could be written from.
test("neither parser accepts or reads a file the other does not", () => {
  const tokens =
    String.raw`[ ] . = , { } # é " ' - _ + 1 1.5 true 07:32 pictx reminders "20" 20 "x" 'x' """x""" "\e" "\u0041" "" __proto__`
      .split(" ")
      .concat(" ", "\t", "\n", "\n", "\r\n", "\r", "[pictx]\n", '= "x"\n');
  let seed = 11,
    accepted = 0;
  const next = (n: number) => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
    return (seed >> 8) % n;
  };
  for (let i = 0; i < 40_000; i++) {
    const size = next(10) + 1;
    const text = Array.from(
      { length: size },
      () => tokens[next(tokens.length)],
    );
    const input = text.join("");
    const mine = read(bun, input);
    // Local times print differently; the settings accept neither.
    if (!input.includes("07:32")) {
      expect(read(node, input), JSON.stringify(input)).toBe(mine);
    }
    accepted += Number(mine !== "refused");
  }
  expect(accepted).toBeGreaterThan(1000);
});
test("a parse error is final: the other parser is never asked", async () => {
  const text = '[pictx]\nguide = "off"';
  Bun.TOML.parse = () => {
    throw Error(`near ${text}`);
  };
  await expect(readToml(text)).rejects.toThrow(/^is not valid TOML$/u);
  Bun.TOML.parse = native;
  expect(isDeepStrictEqual(await readToml(text), native(text))).toBe(true);
});
test("without a built-in parser smol-toml reads the file", async () => {
  Reflect.set(Bun.TOML, "parse", undefined);
  try {
    const settings = await parseSettings('[pictx]\nguide = "off"');
    expect(settings).toEqual({ guide: "off" });
  } finally {
    Bun.TOML.parse = native;
  }
});
