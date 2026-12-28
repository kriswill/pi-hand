// Replies, commands and tool results must look the same in both clients, apart from
// their colours. Run by scripts/blood-build.ts.
import assert from "node:assert/strict";
import { initTheme } from "@earendil-works/pi-coding-agent";
import {
  setCapabilities,
  stripTerminalSequences,
} from "@earendil-works/pi-tui";
import type { JsonObject } from "../src/values.ts";
import { sections } from "../tui/sections.ts";
import type { Mark } from "../tui/copy.ts";
import { callCases } from "./native-calls.ts";
import { colorCases } from "./native-colors.ts";
import { historyCases } from "./native-history.ts";
import { random } from "./native-random.ts";
import { samples } from "./native-samples.ts";

const [client] = process.argv.slice(2);
if (!client) {
  throw Error("usage: native-reading.ts NATIVE_CLIENT");
}
initTheme("dark");
// The native client cannot make a link clickable, so it prints where one leads.
setCapabilities({ images: null, trueColor: true, hyperlinks: false });
type Case = { ask: JsonObject; expected: Array<string> };
const cases: Array<Case> = [];
const bare = (row: string) => stripTerminalSequences(row).trimEnd();
function drawn(draw: (mark: Mark) => ReadonlyArray<string>) {
  const marks: Array<string> = [];
  const rows = draw((row, source) => {
    if (source) {
      marks.push(`${source.kind} ${row}`);
    }
  });
  return [...rows.map(bare), ...marks];
}
function reply(text: string, width: number) {
  const expected = sections(text, text).flatMap(({ draw }) =>
    drawn((mark) => draw(width, true, mark)),
  );
  cases.push({ ask: { ask: "reply", text, width }, expected });
}
colorCases((ask, expected) => cases.push({ ask, expected }));
historyCases((ask, expected) =>
  cases.push({ ask, expected: expected.map(bare) }),
);
callCases((ask, draw) => cases.push({ ask, expected: drawn(draw) }));
for (const text of samples()) {
  // In a column of one, Pi breaks the frame around a wide character.
  for (const width of [80, 64 + random(60), text.includes("| --") ? 64 : 24]) {
    reply(text, width);
  }
}

const run = Bun.spawn([client, "--check-lists"], {
  stdin: new Blob([
    cases.map(({ ask }) => `${JSON.stringify(ask)}\n`).join(""),
  ]),
  stdout: "pipe",
  stderr: "inherit",
});
const answers = (await new Response(run.stdout).text()).trimEnd().split("\n");
assert.equal(await run.exited, 0);
assert.equal(answers.length, cases.length);
// Pi leaves an empty row before a coloured word that is too long for its row. The
// native client does not.
const long = /^[ │]*(?:\(?ht|\(d|su)/u;
const closed = (rows: Array<string>) =>
  rows.filter((row, i) => /[^\s│]/u.test(row) || !long.test(rows[i + 1] ?? ""));
const same = (got: Array<string>, expected: Array<string>) =>
  Bun.deepEquals(got, expected) ||
  Bun.deepEquals(closed(got), closed(expected));
const wrong = cases.flatMap(({ ask, expected }, i) => {
  const got: unknown = JSON.parse(answers[i] ?? "");
  return Array.isArray(got) && same(got.map(String), expected)
    ? []
    : [
        `${JSON.stringify(ask)}\nTYPESCRIPT\n${expected.join("\n")}\nNATIVE\n${Array.isArray(got) ? got.join("\n") : String(got)}`,
      ];
});
if (wrong.length) {
  throw Error(
    `${wrong.length} of ${cases.length} differ\n${wrong
      .toSorted((a, b) => a.length - b.length)
      .slice(0, Number(process.env.SHOW ?? 3))
      .join("\n\n")}`,
  );
}
console.log(
  `Reading: ${cases.length} replies, commands and colours are alike in both clients.`,
);
