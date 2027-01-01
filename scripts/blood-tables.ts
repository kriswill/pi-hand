// Writes the Unicode tables that Blood's standard library lacks:
// bun scripts/blood-tables.ts. Run it again when Bun's Unicode version changes.
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const last = 0x10_ff_ff;
const surrogate = (c: number) => c >= 0xd8_00 && c < 0xe0_00;
const hex = (n: number) => `0x${n.toString(16)}`;

function ranges(set: RegExp) {
  const found: Array<[from: number, to: number]> = [];
  for (let c = 0; c <= last; c++) {
    if (surrogate(c) || !set.test(String.fromCodePoint(c))) {
      continue;
    }
    const open = found.at(-1);
    if (open?.[1] === c - 1) {
      open[1] = c;
    } else {
      found.push([c, c]);
    }
  }
  return found.flat();
}
// Each is a mark, what it follows, and the one character for both. Hangul has a
// rule instead.
function compositions() {
  const found: Array<Array<number>> = [];
  for (let c = 0xc0; c <= last; c++) {
    const text = surrogate(c) ? "" : String.fromCodePoint(c);
    const parts = Array.from(text.normalize("NFD"));
    if (
      parts.length < 2 ||
      (c >= 0xac_00 && c < 0xd8_00) ||
      text.normalize("NFC") !== text
    ) {
      continue;
    }
    const mark = parts.pop() ?? "";
    const base = parts.join("").normalize("NFC");
    found.push([mark, base, text].map((s) => s.codePointAt(0) ?? 0));
  }
  return found
    .toSorted(([a = 0, b = 0], [c = 0, d = 0]) => a - c || b - d)
    .flat();
}
function table(name: string, about: string, values: Array<number>) {
  const rows: Array<string> = [];
  for (let i = 0; i < values.length; i += 12) {
    rows.push(
      `    ${values
        .slice(i, i + 12)
        .map(hex)
        .join(", ")},`,
    );
  }
  return `/// ${about}\npub const ${name}: [u32; ${values.length}] = [\n${rows.join("\n")}\n]\n`;
}
writeFileSync(
  join(import.meta.dir, "../blood/label/tables.blood"),
  [
    "// Written by scripts/blood-tables.ts.\nnamespace label\n",
    table("FORMAT", "Cf, as first and last of each range.", ranges(/\p{Cf}/u)),
    table(
      "OPENING",
      "Ps and Pi, as first and last of each range.",
      ranges(/[\p{Ps}\p{Pi}]/u),
    ),
    table(
      "IDEOGRAPHIC",
      "East Asian scripts, whose words have no spaces between them.",
      ranges(
        /[\p{Script_Extensions=Han}\p{Script_Extensions=Hiragana}\p{Script_Extensions=Katakana}\p{Script_Extensions=Hangul}\p{Script_Extensions=Bopomofo}]/u,
      ),
    ),
    table(
      "PUNCTUATION",
      "P outside ASCII, as first and last of each range.",
      ranges(/(?![!-~])\p{P}/u),
    ),
    table(
      "COMPOSED",
      "A mark, what it follows, and the one character for both, in order.",
      compositions(),
    ),
  ].join("\n"),
);
