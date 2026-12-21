import { present, field, isRecord } from "../src/values.ts";
import type {
  PhotonImage,
  Rgba,
  SamplingFilter,
  resize,
  padding_bottom,
} from "@silvia-odwyer/photon-node";
import { createRequire } from "node:module";
import { getCellDimensions } from "@earendil-works/pi-tui";
import type { Component } from "@earendil-works/pi-tui";

// Pi ships Photon. Resolve from Pi (including the ZIP launcher's managed
// installation), not from the user's project. Load WASM only on first use.
type Photon = {
  PhotonImage: typeof PhotonImage;
  Rgba: typeof Rgba;
  SamplingFilter: typeof SamplingFilter;
  resize: typeof resize;
  padding_bottom: typeof padding_bottom;
};
function photon(): Photon {
  const lib: unknown = createRequire(
    import.meta.resolve("@earendil-works/pi-coding-agent"),
  )("@silvia-odwyer/photon-node");
  if (!isPhoton(lib)) {
    throw Error("Invalid Photon module");
  }
  return lib;
}
function isPhoton(lib: unknown): lib is Photon {
  if (
    !isRecord(lib) ||
    !("PhotonImage" in lib) ||
    typeof lib.PhotonImage !== "function" ||
    !("new_from_byteslice" in lib.PhotonImage) ||
    typeof lib.PhotonImage.new_from_byteslice !== "function"
  ) {
    return false;
  }
  return (
    typeof field(field(lib, "SamplingFilter"), "Triangle") === "number" &&
    hasFactory(lib, "Rgba") &&
    hasFactory(lib, "resize") &&
    hasFactory(lib, "padding_bottom")
  );
}
function hasFactory(lib: object, key: string) {
  const member: unknown = Object.getOwnPropertyDescriptor(lib, key)?.value;
  return typeof member === "function";
}

// Pi's Windows clipboard helper returns a BMP with a BITMAPV5HEADER.
// Accept only the exact packed, 32-bit BGR layout before invoking the decoder.
export function clipboardPng(bytes: Uint8Array, limit: number) {
  if (bytes.length > limit || bytes.length < 138) {
    throw Error("Invalid bitmap length");
  }
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = b.readInt32LE(18),
    height = Math.abs(b.readInt32LE(22));
  // Pi's win32 helper may repeat the RGB masks after the V5 header
  // without advancing bfOffBits. Correct only that exact representation.
  const repeated =
    b.length === 150 + width * height * 4 &&
    b.subarray(138, 150).equals(b.subarray(54, 66));
  if (
    !validHeader(b) ||
    !validSize(width, height) ||
    (!repeated && width * height * 4 !== b.length - 138) ||
    !packedRGB(b)
  ) {
    throw Error("Unsupported bitmap");
  }
  const source = Buffer.from(b);
  if (repeated) {
    source.writeUInt32LE(150, 10);
  }
  const image = photon().PhotonImage.new_from_byteslice(source);
  try {
    return image.get_bytes();
  } finally {
    image.free();
  }
}

// Kitty accepts PNG only. Decode just the selected display copy, within
// the same bounds used by the thumbnail renderer. Keep the attachment intact.
export function previewPng(data: string, width: number, height: number) {
  if (
    data.length > 14_000_000 ||
    !validSize(width, height) ||
    width * height > 4_194_304
  ) {
    return;
  }
  try {
    const source = photon().PhotonImage.new_from_byteslice(
      Buffer.from(data, "base64"),
    );
    try {
      if (source.get_width() !== width || source.get_height() !== height) {
        return;
      }
      return Buffer.from(source.get_bytes()).toString("base64");
    } finally {
      source.free();
    }
  } catch {
    return;
  }
}

// Pi crops Kitty graphics in whole rows. Complete the last display row
// with transparent pixels so even a one-row crop is an in-bounds 1:1 slice.
export function padPreview(
  data: string,
  width: number,
  height: number,
  bottom: number,
) {
  if (data.length > 14_000_000 || width * (height + bottom) > 4_194_304) {
    return;
  }
  try {
    const lib = photon();
    const source = lib.PhotonImage.new_from_byteslice(
      Buffer.from(data, "base64"),
    );
    try {
      if (source.get_width() !== width || source.get_height() !== height) {
        return;
      }
      const padded = lib.padding_bottom(
        source,
        bottom,
        new lib.Rgba(0, 0, 0, 0),
      );
      try {
        return Buffer.from(padded.get_bytes()).toString("base64");
      } finally {
        padded.free();
      }
    } finally {
      source.free();
    }
  } catch {
    return;
  }
}

// Two RGB samples per terminal cell. No cursor movement, graphics escapes or
// changes to the original attachment. Composite transparency over dark gray.
function thumbnail(data: string, width: number, rows: number) {
  if (
    width < 6 ||
    data.length > 14_000_000 ||
    !data.startsWith("iVBORw0KGgo")
  ) {
    return;
  }
  return pngCells(Buffer.from(data, "base64"), width, rows);
}
function pngCells(bytes: Buffer, width: number, rows: number) {
  if (
    bytes.length < 45 ||
    bytes.readUInt32BE(8) !== 13 ||
    bytes.toString("latin1", 12, 16) !== "IHDR"
  ) {
    return;
  }
  const w = bytes.readUInt32BE(16),
    h = bytes.readUInt32BE(20);
  if (
    !w ||
    !h ||
    w > 16_384 ||
    h > 16_384 ||
    w * h > 4_194_304 ||
    bytes[24] !== 8
  ) {
    return;
  }
  // A half-block sample is much larger than one physical pixel. Clamp the
  // displayed cell footprint, not just the decoded sample count.
  const cell = getCellDimensions();
  const cols = Math.min(width, Math.floor(w / cell.widthPx));
  const lines = Math.min(rows, Math.floor(h / cell.heightPx));
  if (!cols || !lines) {
    return;
  }
  const scale = Math.min(
    (cols * cell.widthPx) / w,
    (lines * cell.heightPx) / h,
  );
  const x = Math.max(1, Math.round((w * scale) / cell.widthPx));
  const y = 2 * Math.max(1, Math.round((h * scale) / cell.heightPx));
  return pixelRows(samplePixels(bytes, x, y), x, y);
}
function pixelRows(pixels: Uint8Array, x: number, y: number) {
  function color(offset: number) {
    const alpha = present(pixels[offset + 3]) / 255;
    return [0, 1, 2]
      .map((k) =>
        Math.round(present(pixels[offset + k]) * alpha + 24 * (1 - alpha)),
      )
      .join(";");
  }
  return Array.from({ length: y / 2 }, (_, row) => {
    let line = "",
      previous = "";
    for (let col = 0; col < x; col++) {
      const i = 4 * (row * 2 * x + col);
      const style = `\u001b[38;2;${color(i)};48;2;${color(i + 4 * x)}m`;
      if (style !== previous) {
        line += style;
      }
      previous = style;
      line += "▀";
    }
    return line + "\u001b[0m";
  });
}

export function pngPreview(
  data: string,
  height: number,
  fallback: Component,
  maxWidth = 64,
): Component {
  let last = "",
    cache: ReadonlyArray<string> | undefined;
  return {
    invalidate() {
      last = "";
      fallback.invalidate();
    },
    render(width) {
      const cell = getCellDimensions();
      const key = `${width}:${cell.widthPx}:${cell.heightPx}`;
      if (last !== key) {
        last = key;
        try {
          cache = thumbnail(data, Math.min(width, maxWidth), height);
        } catch {
          cache = undefined;
        }
      }
      return cache ?? fallback.render(width);
    },
  };
}

function samplePixels(bytes: Buffer, x: number, y: number) {
  const lib = photon();
  const source = lib.PhotonImage.new_from_byteslice(bytes);
  let pixels: Uint8Array;
  try {
    const small = lib.resize(source, x, y, lib.SamplingFilter.Triangle);
    try {
      pixels = small.get_raw_pixels();
    } finally {
      small.free();
    }
  } finally {
    source.free();
  }
  return pixels;
}

function packedRGB(b: Buffer) {
  return !(
    b.readUInt16LE(26) !== 1 ||
    b.readUInt16LE(28) !== 32 ||
    b.readUInt32LE(30) !== 3 ||
    b.readUInt32LE(54) !== 0xff_00_00 ||
    b.readUInt32LE(58) !== 0xff_00 ||
    b.readUInt32LE(62) !== 0xff ||
    ![0, 0xff_00_00_00].includes(b.readUInt32LE(66))
  );
}

function validHeader(b: Buffer) {
  return !(
    b.readUInt16LE() !== 0x4d_42 ||
    b.readUInt32LE(2) !== b.length ||
    b.readUInt32LE(10) !== 138 ||
    b.readUInt32LE(14) !== 124
  );
}

function validSize(width: number, height: number) {
  return !(width < 1 || !height || width > 16_384 || height > 16_384);
}
