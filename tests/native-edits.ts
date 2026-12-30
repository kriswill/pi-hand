// The moving bar of a context edit must look the same in both clients, in every frame.
// Run by scripts/blood-build.ts.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { colorToHex, rgbColor } from "@earendil-works/pi-tui";
import type { JsonObject } from "../src/values.ts";
import { pick, random } from "./native-random.ts";

const [client] = process.argv.slice(2);
if (!client) {
  throw Error("usage: native-edits.ts NATIVE_CLIENT");
}
// Colours and motion are settled when the modules load.
delete process.env.NO_COLOR;
delete process.env.PI_HAND_REDUCED_MOTION;
process.env.TERM = "xterm-256color";
const { decodeEdit } = await import("../src/client-channel.ts");
const { duration, editFrame } = await import("../tui/edit-stage.ts");
const { highlight, tangerine } = await import("../tui/highlight.ts");
const { setPalette } = await import("../tui/view-style.ts");

/** Every letter with its colour. Nobody sees the colour of a space. */
function letters(row: string) {
  const out: Array<string> = [];
  let color = "";
  // eslint-disable-next-line no-control-regex
  for (const [, code, letter] of row.matchAll(/\u001b\[([\d;]*)m|(.)/gu)) {
    if (letter !== undefined) {
      out.push(letter === " " ? " " : `${color} ${letter}`);
      continue;
    }
    const [kind, , r = 0, g = 0, b = 0] = (code ?? "").split(";").map(Number);
    color = kind === 38 ? colorToHex(rgbColor(r, g, b)) : "";
  }
  return out;
}
const cases: Array<{ ask: JsonObject; expected: Array<string> }> = [];
function compare(payload: string, width: number, millis: number) {
  const accent = pick(["tangerine", "violet", "#123456", "#fafafa"]);
  const light = random(2) > 0;
  setPalette(light, highlight(accent) ?? tangerine);
  const edit = decodeEdit(payload);
  const rows = edit ? editFrame(edit, millis / 1000, width) : [];
  const drawn =
    rows.length === 1
      ? letters(rows[0] ?? "")
      : rows.flatMap((row) => ["", ...letters(row)]);
  cases.push({
    ask: { ask: "edit", text: payload, width, millis, accent, light },
    expected: edit ? drawn : ["refused"],
  });
}
const sizes = [0, 7, 9999, 10_000, 10_050, 10_250, 72_000, 199_999, 262_144];
const size = () =>
  random(2) ? random(300_000) : (sizes[random(sizes.length)] ?? 0);
function payload() {
  return JSON.stringify({
    actor: pick(["model", "operator"]),
    before: size(),
    after: size(),
    window: [1, 32_000, 200_000, 262_144][random(4)] ?? 1,
  });
}
for (let i = 0; i < 3000; i++) {
  compare(payload(), 12 + random(200), random(duration * 1000 + 300));
}
// One edit from its first frame to its last.
const whole = payload();
for (let millis = 0; millis < duration * 1000 + 40; millis += 33) {
  compare(whole, 80, millis);
}
for (const bad of [
  "",
  "bad",
  "{}",
  "[]",
  "null",
  '{"actor":"user","before":1,"after":2,"window":3}',
  '{"actor":"model","before":-1,"after":2,"window":3}',
  '{"actor":"model","before":1.5,"after":2,"window":3}',
  '{"actor":"model","before":"1","after":2,"window":3}',
  '{"actor":"model","before":1,"after":2,"window":0}',
  '{"actor":"model","before":1,"after":9007199254740992,"window":3}',
  `{"actor":"model","before":1,"after":2,"window":3,"x":"${"x".repeat(256)}"}`,
]) {
  compare(bad, 80, 500);
}

const answers = execFileSync(client, ["--check-lists"], {
  input: cases.map(({ ask }) => `${JSON.stringify(ask)}\n`).join(""),
  maxBuffer: 2 ** 28,
})
  .toString()
  .trimEnd()
  .split("\n");
assert.equal(answers.length, cases.length);
// Pi's own library leaves the dots of a shortened line without a colour.
const uncolored = (all: ReadonlyArray<unknown>) =>
  all.map((x) => (String(x).endsWith(" .") ? "." : x));
for (const [i, { ask, expected }] of cases.entries()) {
  const answer: unknown = JSON.parse(answers[i] ?? "");
  assert.ok(Array.isArray(answer));
  const short = Number(ask.width) < 26;
  assert.deepEqual(
    short ? uncolored(answer) : answer,
    short ? uncolored(expected) : expected,
    JSON.stringify(ask),
  );
}
console.log(`Context edits: ${cases.length} frames alike.`);
