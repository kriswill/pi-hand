import { fitsCapture } from "./geometry.ts";
import type { CellInfo, CellStyle, RGB } from "libghostty-vt";
import { visibleWidth } from "@earendil-works/pi-tui";
import { objectJSON } from "../src/values.ts";
import { Screen } from "../tests/terminal-screen.ts";

// Render only the isolated VT cell grid. Never load links, external assets or
// terminal graphics, and never pass screen text to the shell or SVG attributes.
function hex(color: RGB) {
  return "#" + color.map((c) => c.toString(16).padStart(2, "0")).join("");
}
function xml(text: string) {
  return text
    .replaceAll(/[\p{Cc}]/gu, "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}
function glyph(cell: CellInfo | undefined) {
  return cell?.text.trim() && !cell.isWideContinuation && !cell.style?.invisible
    ? xml(cell.text)
    : "";
}
function svg(view: Screen) {
  const vt = view.vt;
  const { cols, rows } = vt.snapshot();
  const { palette } = vt.colors();
  const color = (v: CellStyle["fg"], fallback: RGB) =>
    hex((v && "palette" in v ? palette[v.palette] : v) ?? fallback);
  const rects: Array<string> = [],
    texts: Array<string> = [];
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const cell = vt.cellAt({ x, y });
      const style = cell?.style;
      const fg = color(style?.fg, [218, 218, 218]),
        bg = color(style?.bg, [20, 20, 20]);
      rects.push(
        `<rect x="${10 * x}" y="${21 * y}" width="10" height="21" fill="${style?.inverse ? fg : bg}"/>`,
      );
      const text = glyph(cell);
      if (text) {
        texts.push(
          `<text x="${10 * x}" y="${21 * y + 16}" fill="${style?.inverse ? bg : fg}">${text}</text>`,
        );
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${cols * 10}" height="${rows * 21}">${rects.join("")}<g font-family="DejaVu Sans Mono" font-size="16">${texts.join("")}</g></svg>`;
}
export function screenshot(view: Screen) {
  const bin = Bun.which("magick");
  if (!bin) {
    throw Error("PNG requires ImageMagick (magick). Use observe for text.");
  }
  const result = Bun.spawnSync([bin, "svg:-", "png:-"], {
    stdin: Buffer.from(svg(view)),
    timeout: 6000,
  });
  if (
    !result.success ||
    !result.stdout.length ||
    result.stdout.length > 4_000_000
  ) {
    throw Error("Could not render PNG. Use observe for text.");
  }
  return {
    type: "image" as const,
    mimeType: "image/png",
    data: result.stdout.toString("base64"),
  };
}

function validRow(row: unknown, width: number): row is string {
  return typeof row === "string" && visibleWidth(row) <= width;
}
export function capture(raw: string) {
  if (raw.length > 2_000_000) {
    throw Error("Presenter frame too large");
  }
  const { width, rows } = objectJSON(raw);
  if (
    typeof width !== "number" ||
    !Array.isArray(rows) ||
    !fitsCapture(width, rows.length)
  ) {
    throw Error("Invalid presenter size");
  }
  const view = new Screen(width, rows.length, () => {});
  try {
    for (const [i, row] of rows.entries()) {
      if (!validRow(row, width)) {
        throw Error("Invalid presenter row");
      }
      view.vt.vtWrite(Buffer.from(`\u001b[${i + 1};1H\u001b[0m${row}`));
    }
    return {
      text: `Presentation · ${width}×${rows.length}`,
      image: screenshot(view),
    };
  } finally {
    view.vt.close();
  }
}
