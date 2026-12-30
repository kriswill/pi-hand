// Writes the colours of the context hive: bun scripts/blood-hive.ts. Blood has no OKHSL,
// and tui/hive-view.ts chooses them in it. tests/native-studio-colors.ts compares both.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { okhslColor } from "@earendil-works/pi-tui";

// Shell, Chat, Images and Other.
const hues = [180, 235, 302, 67];
const themes = [
  { levels: [0.2, 0.31, 0.42, 0.55, 0.68, 0.81], step: 0.04, label: 0.77 },
  { levels: [0.85, 0.74, 0.63, 0.51, 0.39, 0.26], step: -0.04, label: 0.34 },
];
function hex(hue: number, saturation: number, lightness: number) {
  const { r, g, b } = okhslColor(hue, saturation, lightness);
  const value = Math.round(r) * 65_536 + Math.round(g) * 256 + Math.round(b);
  return `0x${value.toString(16).padStart(6, "0")}`;
}
const rows = themes.flatMap(({ levels, step, label }) =>
  hues.map((hue) =>
    [
      ...levels.map((level) => hex(hue, 0.85, level)),
      ...levels.map((level) => hex(hue, 0.85, level + step)),
      hex(hue, 0.92, label),
    ].join(", "),
  ),
);
writeFileSync(
  join(import.meta.dir, "../blood/theme/hive_table.blood"),
  `/// Written by scripts/blood-hive.ts. Dark, then light. For shell, chat, images and other:
/// six steps of heat, the same for every second cell, and the colour of the words.
namespace theme

const HIVE: [u32; ${rows.length * 13}] = [
${rows.map((row) => `    ${row},`).join("\n")}
]
`,
);
