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
import { checkFile, files, terminalCases } from "./native-pictures.ts";
import { random } from "./native-random.ts";
import { ranCases, shellCases } from "./native-ran.ts";
import { maths } from "./native-maths.ts";
import { samples } from "./native-samples.ts";
import { hiveCases } from "./native-studio-colors.ts";
import { statusCases } from "./native-status.ts";

const [client] = process.argv.slice(2);
if (!client) {
  throw Error("usage: native-reading.ts NATIVE_CLIENT");
}
initTheme("dark");
function clickable(hyperlinks: boolean) {
  setCapabilities({ images: null, trueColor: true, hyperlinks });
}
clickable(false);
type Case = { ask: JsonObject; expected: Array<string> };
const cases: Array<Case> = [];
/** With what a click opens around each link. */
const marked = (row: string) =>
  row
    .replaceAll(
      // eslint-disable-next-line no-control-regex
      /\u001b\]8;[^;]*;([^\u0007\u001b]*)(?:\u0007|\u001b\\)/gu,
      (_, url: string) => (url ? `⟦${url}⟧` : "⟦⟧"),
    )
    // Pi opens some that have no text in this row.
    .replaceAll(/⟦[^⟧]+⟧⟦⟧/gu, "");
const bare = (row: string) => stripTerminalSequences(marked(row)).trimEnd();
function drawn(draw: (mark: Mark) => ReadonlyArray<string>) {
  const marks: Array<string> = [];
  const rows = draw((row, source) => {
    if (source) {
      marks.push(`${source.kind} ${row}`);
    }
  });
  return [...rows.map(bare), ...marks];
}
function reply(text: string, width: number, clicks = false) {
  clickable(clicks);
  const expected = sections(text, text).flatMap(({ draw }) =>
    drawn((mark) => draw(width, true, mark)),
  );
  clickable(false);
  cases.push({ ask: { ask: "reply", text, width, clicks }, expected });
}
colorCases((ask, expected) => cases.push({ ask, expected }));
historyCases((ask, expected) =>
  cases.push({ ask, expected: expected.map(bare) }),
);
hiveCases((ask, expected) => cases.push({ ask, expected }));
statusCases((ask, expected) =>
  cases.push({ ask, expected: expected.map(bare) }),
);
terminalCases((ask, expected) => cases.push({ ask, expected }));
shellCases((ask, expected) => cases.push({ ask, expected }));
ranCases((ask, expected) => cases.push({ ask, expected: expected.map(bare) }));
callCases((ask, draw) => cases.push({ ask, expected: drawn(draw) }));
for (const text of [...samples(), ...maths()]) {
  // In a column of one, Pi breaks the frame around a wide character.
  for (const width of [80, 64 + random(60), text.includes("| --") ? 64 : 24]) {
    reply(text, width);
    if (text.includes("http") || text.includes("](")) {
      reply(text, width, true);
    }
  }
}

async function answersTo(asks: Array<JsonObject>) {
  const run = Bun.spawn([client ?? "", "--check-lists"], {
    stdin: new Blob([asks.map((ask) => `${JSON.stringify(ask)}\n`).join("")]),
    stdout: "pipe",
    stderr: "inherit",
  });
  const said = (await new Response(run.stdout).text()).trimEnd().split("\n");
  assert.equal(await run.exited, 0);
  assert.equal(said.length, asks.length);
  return said.map((line) => {
    const answer: unknown = JSON.parse(line);
    assert.ok(Array.isArray(answer));
    return answer.map(String);
  });
}
const answers = await answersTo(cases.map(({ ask }) => ask));
// Pi leaves an empty row before a coloured word that is too long for its row. The
// native client does not.
const long = /^[ │]*(?:⟦[^⟧]*⟧)?(?:\(?ht|\(d|su)/u;
const closed = (rows: Array<string>) =>
  rows.filter((row, i) => /[^\s│]/u.test(row) || !long.test(rows[i + 1] ?? ""));
const same = (got: Array<string>, expected: Array<string>) =>
  Bun.deepEquals(got, expected) ||
  Bun.deepEquals(closed(got), closed(expected));
const wrong = cases.flatMap(({ ask, expected }, i) => {
  const got = answers[i];
  return got && same(got, expected)
    ? []
    : [
        `${JSON.stringify(ask)}\nTYPESCRIPT\n${expected.join("\n")}\nNATIVE\n${got?.join("\n")}`,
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
const pictures = files();
const prepared = await answersTo(
  pictures.map(({ file, width, rows }) => ({
    ask: "picture",
    text: Buffer.from(file).toString("base64"),
    width,
    rows,
  })),
);
for (const [i, picture] of pictures.entries()) {
  const answer = prepared[i];
  checkFile(picture, answer ?? []);
}
console.log(
  `Reading: ${cases.length} replies, commands and colours are alike in both clients.`,
);
