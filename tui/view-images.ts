import { present } from "../src/values.ts";

import { padPreview, pngPreview, previewPng } from "./bitmap.ts";
import { monochrome } from "./activity.ts";

import {
  getCapabilities,
  getCellDimensions,
  getImageDimensions,
  imageFallback,
  Image,
  truncateToWidth,
  visibleWidth,
} from "@earendil-works/pi-tui";
import type { Component } from "@earendil-works/pi-tui";

import { paint, indent, lines } from "./view-style.ts";
export type Picture = { type: "image"; data: string; mimeType: string };
export function image(
  original: Picture,
  maxHeightCells = 6,
  demo = false,
  maxWidthCells = 64,
): Component {
  const size = getImageDimensions(original.data, original.mimeType);
  const theme = { fallbackColor: (text: string) => paint("muted", text) };
  if (!size?.widthPx || !size.heightPx) {
    return lines((width) => [
      truncateToWidth(paint("muted", imageFallback(original.mimeType)), width),
    ]);
  }
  const pic = displayPicture(original, size, demo);
  const fallback = new Image(
    pic.data,
    pic.mimeType,
    theme,
    { maxHeightCells, maxWidthCells },
    size,
  );
  const native = nativeImage(fallback, (width, protocol, cell) =>
    frameForImage(
      { pic, theme, size, maxWidthCells, maxHeightCells, fallback },
      width,
      protocol,
      cell,
    ),
  );
  if (pic.mimeType === "image/png" && shouldPreview(demo)) {
    return pngPreview(pic.data, maxHeightCells, native, maxWidthCells);
  }
  return native;
}

// Pi reserves two columns inside Image.render. The inspector already
// supplies its own gutters, so give those columns back to the image.
export function centeredPicture(pic: Picture, width: number, height: number) {
  const component = image(pic, height, true, width);
  const size = getImageDimensions(pic.data, pic.mimeType);
  return () => {
    const rows = component.render(width + 2);
    const cell = getCellDimensions();
    // Graphics escape sequences have no text width. Use the same fit and
    // native-size ceiling as frameForImage; text fallbacks measure directly.
    const scale = size ? fitScale(size, cell, width, height) : 0;
    const columns = size ? Math.ceil((size.widthPx * scale) / cell.widthPx) : 0;
    const top = Math.max(0, Math.floor((height - rows.length) / 2));
    return [
      ...Array<string>(top).fill(""),
      ...rows.map((row) => {
        if (!row) {
          return "";
        }
        const used = visibleWidth(row) || columns;
        return " ".repeat(Math.max(0, Math.floor((width - used) / 2))) + row;
      }),
    ];
  };
}
function fitScale(size: Cell, cell: Cell, cols: number, rows: number) {
  return Math.min(
    1,
    (cols * cell.widthPx) / size.widthPx,
    (rows * cell.heightPx) / size.heightPx,
  );
}
// Keep the converted bitmap only as long as its source is live. A resize
// rebuilds layout, not the attachment. Cache failed conversions too.
const conversions = new WeakMap<Picture, Picture>();
function displayPicture(pic: Picture, size: Cell, demo: boolean): Picture {
  if (
    pic.mimeType === "image/png" ||
    !(getCapabilities().images === "kitty" || shouldPreview(demo))
  ) {
    return pic;
  }
  const cached = conversions.get(pic);
  if (cached) {
    return cached;
  }
  const data = previewPng(pic.data, size.widthPx, size.heightPx);
  const display: Picture = data
    ? { type: "image", mimeType: "image/png", data }
    : pic;
  conversions.set(pic, display);
  return display;
}
type Cell = ReturnType<typeof getCellDimensions>;
function nativeImage(
  fallback: Image,
  draw: (width: number, protocol: string, cell: Cell) => Array<string>,
): Component {
  let last = "",
    frame: ReadonlyArray<string> = [];
  return {
    invalidate() {
      last = "";
      fallback.invalidate();
    },
    render(width) {
      const protocol = getCapabilities().images;
      if (!protocol) {
        return fallback.render(width);
      }
      const cell = getCellDimensions();
      const key = `${protocol}:${width}:${cell.widthPx}:${cell.heightPx}`;
      if (key === last) {
        return frame;
      }
      frame = draw(width, protocol, cell);
      last = key;
      return frame;
    },
  };
}
type ImageStyle = {
  pic: Picture;
  theme: { fallbackColor: (text: string) => string };
  size: Cell;
  maxWidthCells: number;
  maxHeightCells: number;
  fallback: Image;
};
function frameForImage(
  style: ImageStyle,
  width: number,
  protocol: string,
  cell: Cell,
) {
  const { pic, theme, size, maxWidthCells, maxHeightCells, fallback } = style;
  const cols = Math.max(1, Math.min(width - 2, maxWidthCells));
  const scale = fitScale(size, cell, cols, maxHeightCells);
  // A cell-rounded-up destination would stretch a small bitmap. Reserve
  // whole cells in Pi's layout, but omit Kitty's sizing controls at 1:1.
  const columns = Math.ceil(size.widthPx / cell.widthPx),
    rows = Math.ceil(size.heightPx / cell.heightPx);
  const bottom = rows * cell.heightPx - size.heightPx;
  const needsPad =
    protocol === "kitty" && scale === 1 && rows > 1 && bottom > 0;
  const data =
    needsPad && pic.mimeType === "image/png"
      ? padPreview(pic.data, size.widthPx, size.heightPx, bottom)
      : needsPad
        ? undefined
        : pic.data;
  // If padding is unavailable, fit within complete source rows instead.
  const exact = scale === 1 && !!data;
  const component = exact
    ? new Image(
        data,
        pic.mimeType,
        theme,
        { maxWidthCells: columns, maxHeightCells: rows },
        { widthPx: columns * cell.widthPx, heightPx: rows * cell.heightPx },
      )
    : new Image(
        pic.data,
        pic.mimeType,
        theme,
        {
          maxWidthCells,
          maxHeightCells: Math.max(
            1,
            Math.min(maxHeightCells, Math.floor(size.heightPx / cell.heightPx)),
          ),
        },
        size,
      );
  return renderImage(component, fallback, width, cell, size, scale, exact);
}
function renderImage(
  component: Image,
  fallback: Image,
  width: number,
  cell: Cell,
  size: Cell,
  scale: number,
  exact: boolean,
) {
  return component.render(width).map((line) => {
    if (line.startsWith("\u001b_G")) {
      // On very thin images let Kitty infer the sub-cell axis instead of
      // forcing the shorter side to occupy at least one complete cell.
      return line.replace(/,c=(\d+),r=(\d+)/, (_, c, r) => {
        if (exact) {
          return "";
        }
        if (Number(c) * cell.widthPx > size.widthPx) {
          return `,r=${r}`;
        }
        if (Number(r) * cell.heightPx > size.heightPx) {
          return `,c=${c}`;
        }
        return `,c=${c},r=${r}`;
      });
    }
    if (line.includes("\u001b]1337;")) {
      return line.replace(
        /;width=\d+;/,
        `;width=${Math.max(1, Math.floor(size.widthPx * scale))}px;`,
      );
    }
    return line ? present(fallback.render(width)[0]) : line;
  });
}
export function transcriptImage(
  pic: Picture,
  demo = false,
  viewportRows?: () => number | undefined,
): Component {
  let preview: Component | undefined;
  let height = 0;
  return {
    invalidate: () => preview?.invalidate(),
    render(width) {
      if (width < 6) {
        return [];
      }
      // Leave room for a caption or status line. Pi fits the aspect ratio
      // within the remaining text column and caches by width, not height.
      const allocated = viewportRows?.();
      const rows = allocated === undefined ? 15 : Math.max(1, allocated - 1);
      if (!preview || rows !== height) {
        height = rows;
        preview = image(pic, rows, demo, Infinity);
      }
      return preview.render(width - 4).map((row) => indent + row);
    },
  };
}
function shouldPreview(demo: boolean) {
  return (
    (demo || (process.platform === "win32" && process.env.WT_SESSION)) &&
    !monochrome &&
    !getCapabilities().images &&
    getCapabilities().trueColor
  );
}
