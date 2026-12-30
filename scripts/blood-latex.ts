// Writes the symbols of blood/formula: bun scripts/blood-latex.ts. They are Pi's, which
// does not export them. Run it when Pi changes; tests/native-latex.ts compares both.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const source = readFileSync(
  join(root, "node_modules/@earendil-works/pi-tui/dist/latex.js"),
  "utf8",
);
/** The braces after a name, without what is code. */
function body(name: string) {
  const start = source.indexOf(`const ${name} = `);
  const end = source.indexOf(";\n", start);
  if (start < 0 || end < 0) {
    throw Error(`Pi has no ${name} any more`);
  }
  return source.slice(start, end);
}
const word = (text: string) =>
  JSON.stringify(JSON.parse(text))
    .replaceAll("$", "$$$$")
    .replaceAll(
      /[^ -~]/gu,
      (c) => `\\u{${(c.codePointAt(0) ?? 0).toString(16)}}`,
    );
const quoted = /"(?:[^"\\]|\\.)*"/gu;
function table(name: string) {
  const rows = [
    ...body(name).matchAll(
      /^\s+(?:([A-Za-z]+)|("(?:[^"\\]|\\.)*")): ("(?:[^"\\]|\\.)*"),?$/gmu,
    ),
  ].map(
    ([, plain, key, value]) =>
      `        ${key ? word(key) : `"${plain}"`} => .Some(${word(value ?? "")})`,
  );
  const lower = name.toLowerCase();
  return `fn ${lower}(name: str) -> Option<str> {\n    match name {\n${rows.join("\n")}\n        _ => .None\n    }\n}\n`;
}
function set(name: string) {
  const names = [...body(name).matchAll(quoted)].map(([text]) => word(text));
  return `fn is_${name.toLowerCase().replace(/s$/u, "")}(name: str) -> bool {\n    match name {\n        ${names.join(" | ")} => true\n        _ => false\n    }\n}\n`;
}
const tables = ["SYMBOLS", "NEGATED_SYMBOLS", "BLACKBOARD", "SUPERSCRIPTS"];
const sets = ["NAMED_OPERATORS", "LIMIT_OPERATORS", "DISPLAY_LIMIT_SYMBOLS"];
writeFileSync(
  join(root, "blood/formula/tables.blood"),
  `/// Written by scripts/blood-latex.ts from the tables of Pi's LaTeX renderer.
namespace formula

${[
  ...[...tables, "SUBSCRIPTS", "ACCENTS"].map(table),
  ...[...sets, "RELATION_COMMANDS", "SPACING_COMMANDS"].map(set),
  ...["NEGATIVE_SPACING_COMMANDS", "FONT_SWITCH_COMMANDS"].map(set),
  ...["IGNORED_COMMANDS", "SIZE_COMMANDS", "PLAIN_WRAPPERS"].map(set),
].join("\n")}`,
);
