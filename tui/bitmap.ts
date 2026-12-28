import { getCellDimensions } from "@earendil-works/pi-tui";
import type { Component } from "@earendil-works/pi-tui";
import { hand } from "./blood.ts";

// Blood decodes, scales and encodes. See blood/picture.blood for these layouts.
function request(numbers: Array<number>, data: Uint8Array) {
  const file = withoutTrailer(data);
  const input = new Uint8Array(numbers.length * 4 + file.length);
  const view = new DataView(input.buffer);
  for (const [i, value] of numbers.entries()) {
    view.setUint32(i * 4, value, true);
  }
  input.set(file, numbers.length * 4);
  return input;
}
// Blood refuses bytes after a PNG's last chunk; other tools append them.
function withoutTrailer(file: Uint8Array) {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  if (file.length < 8 || view.getUint32(0) !== 0x89_50_4e_47) {
    return file;
  }
  let at = 8;
  while (at + 12 <= file.length) {
    const end = at + 12 + view.getUint32(at);
    if (view.getUint32(at + 4) === 0x49_45_4e_44) {
      return file.subarray(0, end);
    }
    at = end;
  }
  return file;
}
function png(file: Uint8Array, width: number, height: number, bottom = 0) {
  const input = request([width, height, bottom], file);
  const result = hand("hand_png", input, file.length + 4096);
  return result.length ? result : undefined;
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
  const image = png(source, width, height);
  if (!image) {
    throw Error("Unsupported bitmap");
  }
  return image;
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
  return encoded(data, width, height);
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
  return encoded(data, width, height, bottom);
}
function encoded(data: string, width: number, height: number, bottom = 0) {
  try {
    const result = png(Buffer.from(data, "base64"), width, height, bottom);
    return result && Buffer.from(result).toString("base64");
  } catch {
    return undefined;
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
  return cells(bytes, w, h, width, rows);
}
function cells(
  bytes: Buffer,
  w: number,
  h: number,
  width: number,
  rows: number,
) {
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
  const text = hand("hand_thumbnail", request([x, y], bytes), x * y * 24);
  return text.length ? new TextDecoder().decode(text).split("\n") : undefined;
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
