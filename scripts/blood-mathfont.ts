// Writes the font of blood/mathfont: bun scripts/blood-mathfont.ts STIXTwoMath.otf. It is
// STIX Two Math, https://github.com/stipub/stixfonts, under the SIL Open Font License 1.1.
// macOS has it in /System/Library/Fonts/Supplemental.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readFont } from "./font-outlines.ts";
import type { Stretch } from "./font-outlines.ts";

const [file] = process.argv.slice(2);
if (!file) {
  throw Error("usage: blood-mathfont.ts STIXTwoMath.otf");
}
const font = readFont(readFileSync(file));
// What LaTeX has a name for, and what people write in \text.
const blocks = `
20-7e a0-17f 2b0-2ff 300-338 370-3ff 2010-2044 2057-2057
20d0-20f0 2100-214f 2190-21ff 2200-22ff 2308-2323 239b-23b7 23dc-23e1
25a0-25ff 2660-266f 27c0-27ff 2900-297f 2a00-2a3f 2a7d-2ab0 1d400-1d7ff
`
  .trim()
  .split(/\s+/u)
  .map((range) => range.split("-").map((code) => Number.parseInt(code, 16)));
const characters = blocks
  .flatMap(([first = 0, last = 0]) =>
    Array.from({ length: last - first + 1 }, (_, i) => first + i),
  )
  .flatMap((code) => {
    const glyph = font.characters.get(code);
    return glyph ? [{ code, glyph }] : [];
  });

// Glyphs get new numbers: 0 is none.
const numbers = new Map<number, number>();
const glyphs: Array<number> = [];
function number(glyph: number) {
  const known = numbers.get(glyph);
  if (known !== undefined) {
    return known;
  }
  glyphs.push(glyph);
  numbers.set(glyph, glyphs.length);
  return glyphs.length;
}
const codes = characters.map(({ code, glyph }) => [code, number(glyph)]);
const first = [...glyphs];
/** Only for glyphs that a character has. */
function stretches(all: Map<number, Stretch>) {
  return first.flatMap((glyph) => {
    const found = all.get(glyph);
    return found ? [{ glyph: number(glyph), ...found }] : [];
  });
}
const tables = {
  down: stretches(font.maths.vertical),
  across: stretches(font.maths.horizontal),
};
for (const { variants, parts } of Object.values(tables).flat()) {
  for (const { glyph } of [...variants, ...parts]) {
    number(glyph);
  }
}

const rows = (all: ReadonlyArray<number>, size = 16) =>
  Array.from(
    { length: Math.ceil(all.length / size) },
    (_, i) => `    ${all.slice(i * size, (i + 1) * size).join(", ")},`,
  ).join("\n");
const table = (name: string, type: string, all: ReadonlyArray<number>) =>
  `const ${name}: [${type}; ${all.length}] = [\n${rows(all)}\n]\n`;
function write(name: string, text: string) {
  writeFileSync(
    join(import.meta.dir, `../blood/mathfont/${name}.blood`),
    `/// Written by scripts/blood-mathfont.ts from STIX Two Math.\n/// Copyright 2001-2021 The STIX Fonts Project Authors, SIL Open Font License 1.1.\nnamespace mathfont\n\n${text}`,
  );
}

const outlines = glyphs.map((glyph) => font.outline(glyph));
const { corrections, accents } = font.maths;
const flat = Object.entries(tables).map(([name, all]) => {
  const starts: Array<number> = [];
  const data: Array<number> = [];
  for (const { glyph, variants, correction, parts } of all) {
    starts.push(glyph, data.length);
    data.push(
      variants.length,
      parts.length,
      correction,
      ...variants.flatMap((v) => [number(v.glyph), v.size]),
      ...parts.flatMap((p) => [number(p.glyph), ...p.numbers]),
    );
  }
  return [
    `/// A glyph, and where its larger forms are in the next table.\n${table(`${name.toUpperCase()}_AT`, "u32", starts)}`,
    `/// How many forms and parts, a correction, then a glyph and a size for each form, and for\n/// each part a glyph, two connectors, its length, and whether it repeats.\n${table(name.toUpperCase(), "i32", data)}`,
  ].join("\n");
});
write(
  "metrics",
  [
    `const SIZE: f32 = ${font.size}.0\nconst OVERLAP: f32 = ${font.maths.overlap}.0\n`,
    `/// Its MATH constants, in the order of the table.\n${table("CONSTANTS", "i32", font.maths.constants)}`,
    `/// A character and its glyph, in order.\n${table("CODES", "u32", codes.flat())}`,
    `/// For each glyph: its width, the lowest and the highest point, the italic correction, and\n/// where an accent goes, or -1.\n${table(
      "GLYPHS",
      "i16",
      glyphs.flatMap((glyph, i) => {
        const [, low = 0, , high = 0] = outlines[i]?.bounds ?? [];
        return [
          font.width(glyph),
          low,
          high,
          corrections.get(glyph) ?? 0,
          accents.get(glyph) ?? -1,
        ];
      }),
    )}`,
    ...flat,
  ].join("\n"),
);
let at = 0;
const starts = outlines.map(({ path }) => (at += path.length) - path.length);
write(
  "paths",
  [
    `/// Where the path of each glyph starts.\n${table("PATH_AT", "u32", [...starts, at])}`,
    `/// The paths, as in SVG, but up is positive.\nconst PATHS: str = "${outlines.map(({ path }) => path).join("")}"\n`,
  ].join("\n"),
);
process.stdout.write(
  `${codes.length} characters, ${glyphs.length} glyphs, ${Math.round(at / 1024)} KB of paths\n`,
);
