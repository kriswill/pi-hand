// Colours as people write them, for native-reading.ts to read in both clients.
import { colorToHex, rgbColor } from "@earendil-works/pi-tui";
import type { JsonObject } from "../src/values.ts";
import { highlight, tangerine } from "../tui/highlight.ts";
import type { RGB } from "../tui/highlight.ts";
import { palette, setPalette } from "../tui/view-style.ts";
import { pick, random, several } from "./native-random.ts";

const hex = (rgb: RGB) => colorToHex(rgbColor(...rgb));
const fixed = [
  "Tangerine",
  " violet ",
  "#Fa0",
  "#1234",
  "#fffffff",
  "rgb(0 255 0)",
  "RGB(0, 255, 0)",
  "rgb(256,0,1)",
  "rgb(,1,2,3,)",
  "rgb(1,2 3)",
  "rgb(1,,2,3)",
  "rgb(0001 2 3)",
  "hsl(-240deg 100% 50%)",
  "hsl(15, 0%, 50%)",
  "hsl(120 100%, 50%)",
  "hsl(120, 101%, 40%)",
  "hsl(0,1,1)",
  "hsl(720.5, 33.3%, 66.6%)",
  "hsl(1., 5%, 5%)",
  "__proto__",
  "",
];
const n = (most: number) => String(random(most));
function made() {
  const gap = pick([", ", " ", ","]);
  switch (random(4)) {
    case 0:
      return `#${several(Array.from("0123456789abcdefABCDEFg"), 7)}`;
    case 1:
      return `rgb(${[n(260), n(256), n(256)].join(gap)})`;
    case 2:
      return `hsl(${[`${pick(["", "-"])}${n(800)}${pick(["", "deg", ".5"])}`, `${n(101)}%`, `${n(101)}${pick(["%", "%", "%", ""])}`].join(gap)})`;
    default:
      return pick(["blue", "teal", "green", "rose", "pink"]);
  }
}
function accent(light: boolean, rgb: RGB, ground?: RGB) {
  setPalette(light, rgb, ground && rgbColor(...ground));
  return colorToHex(palette.accent);
}
export function colorCases(
  add: (ask: JsonObject, expected: Array<string>) => void,
) {
  for (const text of [...fixed, ...Array.from({ length: 2000 }, made)]) {
    const rgb = highlight(text);
    const ground = made();
    add(
      { ask: "highlight", text, ground },
      rgb
        ? [
            hex(rgb),
            accent(false, rgb),
            accent(true, rgb),
            accent(false, rgb, highlight(ground)),
          ]
        : ["none"],
    );
  }
  setPalette(false, tangerine);
}
