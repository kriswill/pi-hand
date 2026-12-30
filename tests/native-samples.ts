// Markdown as models write it, and random mixtures of it, for native-reading.ts.
import { pick, random } from "./native-random.ts";

const words = [
  ..."the quick move and link ways 你好世界 naïve 😀 supercalifragilisticexpialidocious snake_case_name 3 * 4 — done. https://example.org/path it’s 1,000".split(
    " ",
  ),
  "**bold**",
  "*soft*",
  "`code span`",
  "`a|b`",
  "~~gone~~",
  "[a link](https://example.com/x)",
  "[**bold** link](docs/a.md)",
  "*mixed **both** ways*",
  "***all***",
  "fine, really;",
];
function sentence(most = 14) {
  // A star at the start of a line would begin a list.
  return Array.from({ length: 1 + random(most) }, () => pick(words))
    .join(" ")
    .replace(/^\*(?= |$)/, "star");
}
const indent = (text: string, by: string) =>
  text
    .split("\n")
    .map((line) => (line ? by + line : line))
    .join("\n");
const cell = () =>
  pick([
    "",
    "x",
    "`a`",
    "**b**",
    "long words in a cell",
    "42",
    "你好",
    "supercalifragilisticexpialidocious",
  ]);
// Pi forgets that an empty column has a width, so none is empty here.
function table() {
  const columns = 1 + random(4);
  const row = (empty = "") =>
    `| ${Array.from({ length: columns }, () => cell() || empty).join(" | ")} |`;
  return [
    row("x"),
    `|${" --- |".repeat(columns)}`,
    ...Array.from({ length: random(4) }, () => row()),
  ].join("\n");
}
function list(depth = 0): string {
  const ordered = !random(3);
  // Inside a paragraph only a list that starts at 1 is one. Pi thinks otherwise.
  const from = depth ? 1 : 1 + random(3) * 4;
  const loose = !random(4);
  return Array.from({ length: 1 + random(4) }, (_, i) => {
    const mark = ordered ? `${from + i}. ` : "- ";
    const task = !ordered && !random(5) ? pick(["[ ] ", "[x] "]) : "";
    const pad = " ".repeat(mark.length);
    const nested =
      depth < 2 && !random(4) ? `\n${indent(list(depth + 1), pad)}` : "";
    const more = loose && !random(3) ? `\n\n${indent(sentence(), pad)}` : "";
    return `${mark}${task}${sentence()}${more}${nested}`;
  }).join(loose ? "\n\n" : "\n");
}
const code = () =>
  `\`\`\`${pick(["", "ts", "bash", "python", "text"])}\n${pick(["let a = 1;\nreturn a;", "echo hi | grep h", "", "x\n\n  y", "one\n".repeat(14).trimEnd(), "a very long line of code that will have to wrap somewhere in the middle of it"])}\n\`\`\``;
const blocks: Array<() => string> = [
  sentence,
  sentence,
  () => `${sentence()}\n${sentence()}`,
  // Pi keeps the spaces before the second line.
  () => `${sentence()}\n${" ".repeat(random(4))}${sentence()}`,
  () => `- ${sentence()}\n${" ".repeat(2 + random(3))}${sentence()}`,
  () => `> ${sentence()}\n> ${" ".repeat(random(3))}${sentence()}`,
  () => `${"#".repeat(1 + random(5))} ${sentence(5)}`,
  () => list(),
  () => list(),
  code,
  table,
  () => "---",
  () => `> ${sentence()}\n> ${sentence()}`,
  // Pi takes a list out of its quote if more text follows at once.
  () => `> ${sentence()}\n>\n> - ${sentence(4)}\n> - ${sentence(4)}\n`,
];
const fixed = [
  "a\n 12 pass\n    x  \nb",
  "- a\n   b\n     c",
  "> a\n>   b",
  "Plain.",
  "- a\n-\n- c\n\nend",
  "# Title\n\nText\n\n## Next\ntext right below",
  "line one\nline two  \nline three",
  "Before:\n- a\n- b\n\nAfter",
  "1. one\n2. two\n   - deep\n     1. deeper\n3. three",
  "- a\n\n  second paragraph\n\n- b",
  "- [ ] open\n- [x] done",
  "> quote\n> > deeper\n\nout",
  "text <!-- hidden --> more\n\n<!-- gone -->\n\nend",
  "| a | b |\n|---|---|",
  "Text\n| a | b |\n|---|---|\n| 1 | 2 |\nmore",
  "press <kbd>x</kbd> or <br> then",
  "Setext\n======\n\nSub\n---\n\npara",
  "Hello **bold and *both* here** done",
  "```\nunclosed",
  "- item\n\n  ```ts\n  const a = 1;\n  ```\n- next",
  "a\tb",
  "[same](https://a.b) and <https://c.d> and mail@example.com",
  "![picture](x.png) after",
  // The spaces before a line must not break what goes on there.
  'see [a](http://x.org\n   "title") end',
  "see [a](\n   http://x.org) end",
  "foo\n   www.example.org bar",
  "see\n   https://x.org/p end\n  and\n   *more*",
  "a `code\n   more` b",
  "",
];
// Pi pulls a table that follows a list or quote at once into it, and a list after a
// table into the table. Only a list
// that starts at 1 can follow a paragraph at once.
function mixture() {
  const tight = !random(5);
  return Array.from(
    { length: 1 + random(5) },
    () => blocks[random(blocks.length)]?.() ?? "",
  ).reduce(
    (all, next) =>
      all +
      (tight &&
      !next.startsWith("|") &&
      !all.endsWith("|") &&
      !/^(?!1\.)\d/.test(next)
        ? "\n"
        : "\n\n") +
      next,
  );
}
export function samples() {
  return [...fixed, ...Array.from({ length: 700 }, mixture)];
}
