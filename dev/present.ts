import type { Annotation } from "./bubble.ts";
import type { Screen } from "../tests/terminal-screen.ts";
import type { CellInfo, CellStyle } from "libghostty-vt";

// Send visible cells, not raw terminal bytes, links or scrollback.
export function frame(
  screen: Screen,
  label: string,
  point?: readonly [number, number],
  note?: Annotation,
) {
  const { vt } = screen;
  const { cols, rows } = vt.snapshot();
  const { palette } = vt.colors();
  const rgb = (c: CellStyle["fg"]) =>
    c && "palette" in c ? palette[c.palette] : c;
  function style(cell: CellInfo | undefined) {
    const s = cell?.style;
    const fg = rgb(s?.fg)?.join(";") ?? "",
      bg = rgb(s?.bg)?.join(";") ?? "";
    const key = s?.inverse ? `${bg}:${fg}` : `${fg}:${bg}`;
    const text = glyph(cell);
    return { key, text };
  }
  const lines = Array.from({ length: rows }, (_, y) => {
    const runs: Array<[string, string]> = [];
    for (let x = 0; x < cols; x++) {
      const cell = vt.cellAt({ x, y });
      if (cell?.isWideContinuation) {
        continue;
      }

      const { key, text } = style(cell);
      const prev = runs.at(-1);
      if (prev?.[0] === key) {
        prev[1] += text;
      } else {
        runs.push([key, text]);
      }
    }
    return runs;
  });
  return JSON.stringify({ label, point, lines, note });
}

function glyph(cell: CellInfo | undefined) {
  return cell?.style?.invisible ? " " : cell?.text || " ";
}
