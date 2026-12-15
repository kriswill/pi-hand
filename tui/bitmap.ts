import { createRequire } from 'node:module';
import type { Component } from '@earendil-works/pi-tui';

// Pi 1.8 ships Photon. Resolve from Pi (including the ZIP launcher's managed
// installation), not from the user's project. Load WASM only on first use.
function photon(): typeof import('@silvia-odwyer/photon-node') {
  return createRequire(import.meta.resolve('@earendil-works/pi-coding-agent'))('@silvia-odwyer/photon-node');
}

// Pi's Windows clipboard helper returns a BMP with a BITMAPV5HEADER.
// Accept only the exact packed, 32-bit BGR layout before invoking the decoder.
export function clipboardPng(bytes: Uint8Array, limit: number) {
  if (bytes.length > limit || bytes.length < 138) throw Error('Invalid bitmap length');
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = b.readInt32LE(18), height = Math.abs(b.readInt32LE(22));
  // Pi's win32 helper may repeat the RGB masks after the V5 header
  // without advancing bfOffBits. Correct only that exact representation.
  const repeated = b.length === 150 + width*height*4 && b.subarray(138,150).equals(b.subarray(54,66));
  if (b.readUInt16LE() !== 0x4d42 || b.readUInt32LE(2) !== b.length || b.readUInt32LE(10) !== 138 ||
      b.readUInt32LE(14) !== 124 || width < 1 || !height || width > 16384 || height > 16384 ||
      (!repeated && width * height * 4 !== b.length - 138) || b.readUInt16LE(26) !== 1 || b.readUInt16LE(28) !== 32 ||
      b.readUInt32LE(30) !== 3 || b.readUInt32LE(54) !== 0xff0000 || b.readUInt32LE(58) !== 0xff00 ||
      b.readUInt32LE(62) !== 0xff || ![0, 0xff000000].includes(b.readUInt32LE(66))) throw Error('Unsupported bitmap');
  const source = Buffer.from(b);
  if (repeated) source.writeUInt32LE(150, 10);
  const image = photon().PhotonImage.new_from_byteslice(source);
  try { return image.get_bytes(); } finally { image.free(); }
}

// Two RGB samples per terminal cell. No cursor movement, graphics escapes or
// changes to the original attachment. Composite transparency over dark gray.
function thumbnail(data: string, width: number, rows: number) {
  if (width < 6 || data.length > 14_000_000 || !data.startsWith('iVBORw0KGgo')) return;
  const bytes = Buffer.from(data, 'base64');
  if (bytes.length < 45 || bytes.readUInt32BE(8) !== 13 || bytes.toString('latin1', 12, 16) !== 'IHDR') return;
  const w = bytes.readUInt32BE(16), h = bytes.readUInt32BE(20);
  if (!w || !h || w > 16384 || h > 16384 || w*h > 4_194_304 || bytes[24] !== 8) return;
  const scale = Math.min(1, width/w, rows*2/h);
  const x = Math.max(1, Math.round(w*scale)), y = Math.max(2, 2*Math.round(h*scale/2));
  const lib = photon();
  const source = lib.PhotonImage.new_from_byteslice(bytes);
  let pixels: Uint8Array;
  try {
    const small = lib.resize(source, x, y, lib.SamplingFilter.Triangle);
    try { pixels = small.get_raw_pixels(); } finally { small.free(); }
  } finally { source.free(); }
  function color(offset: number) {
    const alpha = pixels[offset+3]! / 255;
    return [0,1,2].map(k => Math.round(pixels[offset+k]! * alpha + 24*(1-alpha))).join(';');
  }
  return Array.from({length: y/2}, (_, row) => {
    let line = '', previous = '';
    for (let col = 0; col < x; col++) {
      const i = 4*(row*2*x + col);
      const style = `\x1b[38;2;${color(i)};48;2;${color(i+4*x)}m`;
      if (style !== previous) line += style;
      previous = style;
      line += '▀';
    }
    return line + '\x1b[0m';
  });
}

export function pngPreview(data: string, height: number, fallback: Component, maxWidth = 64): Component {
  let last = -1, cache: readonly string[] | undefined;
  return {
    invalidate() { fallback.invalidate(); },
    render(width) {
      if (last !== width) {
        last = width;
        try { cache = thumbnail(data, Math.min(width, maxWidth), height); } catch { cache = undefined; }
      }
      return cache ?? fallback.render(width);
    },
  };
}
