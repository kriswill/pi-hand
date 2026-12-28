import { required } from "./required.ts";
import { expect, test } from "bun:test";
import {
  getCellDimensions,
  setCellDimensions,
  stripTerminalSequences,
} from "@earendil-works/pi-tui";
import { PhotonImage } from "@silvia-odwyer/photon-node";
import { clipboardPng, pngPreview, previewPng } from "../tui/bitmap.ts";
import { imageBytes, maxImageBytes } from "../tui/input.ts";
import { readFileSync } from "node:fs";

function bmp(extra: boolean) {
  const b = Buffer.alloc(138 + (extra ? 12 : 0) + 16);
  b.write("BM");
  for (const [offset, value] of [
    [2, b.length],
    [10, 138],
    [14, 124],
    [18, 2],
    [22, 2],
    [30, 3],
    [34, 16],
    [54, 0xff_00_00],
    [58, 0xff_00],
    [62, 0xff],
  ] as const) {
    b.writeUInt32LE(value, offset);
  }
  b.writeUInt16LE(1, 26);
  b.writeUInt16LE(32, 28);
  if (extra) {
    b.copy(b, 138, 54, 66);
  }
  b.set(
    [255, 0, 0, 255, 255, 255, 255, 255, 0, 0, 255, 255, 0, 255, 0, 255],
    b.length - 16,
  );
  return b;
}

test("Windows V5 clipboard bitmap becomes a correctly oriented PNG without altering the source", () => {
  for (const extra of [false, true]) {
    const bytes = bmp(extra),
      original = Buffer.from(bytes);
    const png = clipboardPng(bytes, maxImageBytes);
    expect(bytes).toEqual(original);
    expect(imageBytes(png).mimeType).toBe("image/png");
    const decoded = PhotonImage.new_from_byteslice(png);
    try {
      expect([...decoded.get_raw_pixels()]).toEqual([
        255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255,
      ]);
    } finally {
      decoded.free();
    }
  }
});

test("reject malformed headers, invalid dimensions, unrecognized trailing data and oversized input", () => {
  for (const offset of [
    0, 2, 10, 14, 18, 22, 26, 28, 30, 54, 58, 62, 66, 138,
  ]) {
    const b = bmp(true);
    b[offset] = required(b[offset]) ^ 1;
    expect(() => clipboardPng(b, maxImageBytes)).toThrow();
  }
  expect(() => clipboardPng(bmp(false), 140)).toThrow();
  expect(() =>
    clipboardPng(bmp(false).subarray(0, 60), maxImageBytes),
  ).toThrow();
});

test("Windows thumbnail respects width, height and invalid input fallback on resize", () => {
  const data = readFileSync(
    new URL("./assets/checks.png", import.meta.url),
  ).toString("base64");
  const fallback = { render: () => ["label"], invalidate() {} };
  const original = getCellDimensions();
  // Pi shares terminal-reported cell dimensions across TUI instances.
  setCellDimensions({ widthPx: 9, heightPx: 18 });
  try {
    const full = pngPreview(data, 40, fallback, Infinity).render(160);
    expect(full).toHaveLength(6);
    expect(stripTerminalSequences(required(full[0]))).toBe("▀".repeat(42));
    expect(
      stripTerminalSequences(
        required(pngPreview(data, 40, fallback).render(160)[0]),
      ),
    ).toBe("▀".repeat(42));
    const preview = pngPreview(data, 6, fallback);
    const frame = preview.render(80);
    expect(frame.length).toBe(6);
    expect(frame[0]).toContain("\u001b[38;2;");
    expect(preview.render(80)).toBe(frame);
    for (const row of preview.render(12)) {
      expect(stripTerminalSequences(row)).toBe("▀".repeat(12));
    }
    expect(preview.render(4)).toEqual(["label"]);
    expect(preview.render(80)).toEqual(frame);
    expect(pngPreview("invalid", 6, fallback).render(80)).toEqual(["label"]);
  } finally {
    setCellDimensions(original);
  }
});

test("a PNG with bytes after its last chunk still previews", () => {
  const png = readFileSync(new URL("./assets/checks.png", import.meta.url));
  const trailed = Buffer.concat([png, Buffer.from("appended")]);
  const width = png.readUInt32BE(16),
    height = png.readUInt32BE(20);
  expect(previewPng(trailed.toString("base64"), width, height)).toBe(
    required(previewPng(png.toString("base64"), width, height)),
  );
});
