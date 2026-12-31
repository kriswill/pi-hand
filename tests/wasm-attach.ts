// Which pastes name a picture, how a path is shown, and which files an answer names, for
// wasm-lists.ts to ask both clients.
import { homedir } from "node:os";
import { localImageLinks } from "../tui/artifacts.ts";
import { pastedImage } from "../tui/paste.ts";
import type { JsonObject } from "../src/values.ts";

type Random = (n: number) => number;
type Same = (ask: JsonObject, expected: Array<string>) => void;
const parts = [
  String.raw`/ \ . .. ~ ' " % # ? : ; = & + é 你 🏳️‍🌈 a B 1 - _ ( )`.split(" "),
  [" ", String.raw`\ `, "%20", "%2F", "%5C", "%zz", "%C3%A9", "%ff", "\n"],
  ["file:///", "file://", "/image ", "./", "../", "C:", "C:\\", "/C:/"],
  [".png", ".JPG", ".webp", ".gif", ".jpeg", ".txt", "\u202e", "/x/y"],
].flat();
const links = [
  "![a](chart.png)",
  "![a](<my chart.png>)",
  "![b](/tmp/x.JPG 'title')",
  "![c](https://x.org/a.png)",
  "![d](//x/a.png)",
  "![e](a%20b.webp)",
  "![f](../up.gif)",
  "![g](a%zz.png)",
  "`![h](code.png)`",
  "![i][ref]\n\n[ref]: ref.png",
  "| t |\n|---|\n| ![j](cell.png) |",
  "> - ![k](deep/er.png)",
  "![l](notes.txt)",
  "[m](link.png)",
  "# ![n](head.png)",
  "```\n![o](fence.png)\n```",
  "![p](c:/x.png)",
  "![q](./chart.png)",
  "words",
];
export function attachCases(
  random: Random,
  pick: (from: ReadonlyArray<string>) => string,
  same: Same,
  cwd: string,
) {
  const some = (from: ReadonlyArray<string>, most: number, between: string) =>
    Array.from({ length: 1 + random(most) }, () => pick(from)).join(between);
  for (let i = 0; i < 4000; i++) {
    const raw =
      some(
        ["", "/", "./", "../", "file:///", "'/", '"/', "C:\\", " /"],
        1,
        "",
      ) +
      some(parts, 6, "") +
      some(["", "", ".png", ".jpeg", '.gif"', ".png'", ".png "], 1, "");
    for (const windows of [false, true]) {
      // Bun reads file URLs as the system it runs on.
      if (raw.includes("file:") && windows !== (process.platform === "win32")) {
        continue;
      }
      const found = pastedImage(`\u001b[200~${raw}\u001b[201~`, windows);
      same({ ask: "pasted", text: raw, windows }, [found?.path ?? "none"]);
      if (found) {
        same({ ask: "escaped", text: found.path }, [encodeURI(found.path)]);
      }
    }
  }
  const windows = process.platform === "win32";
  for (let i = 0; i < 400; i++) {
    const text = some(links, 8, random(2) ? "\n\n" : " ");
    same(
      { ask: "links", text, cwd, home: homedir(), windows },
      localImageLinks(text, cwd),
    );
  }
}
