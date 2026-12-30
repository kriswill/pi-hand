// Pictures for a terminal that takes them, for native-reading.ts: which terminals do,
// and that no pixel changes on the way.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { PhotonImage } from "@silvia-odwyer/photon-node";
import { detectCapabilities } from "@earendil-works/pi-tui";
import type { JsonObject } from "../src/values.ts";
import { pick, random } from "./native-random.ts";

const names = [
  "TERM",
  "TERM_PROGRAM",
  "TMUX",
  "KITTY_WINDOW_ID",
  "GHOSTTY_RESOURCES_DIR",
  "WEZTERM_PANE",
  "WARP_SESSION_ID",
  "WARP_TERMINAL_SESSION_UUID",
  "ORCA_IMAGE_PROTOCOL",
  "PI_IMAGE_PROTOCOL",
  "PI_HYPERLINKS",
  "ITERM_SESSION_ID",
  "WT_SESSION",
  "ALACRITTY_WINDOW_ID",
];
function variable(name: string) {
  switch (name) {
    case "TERM":
      return pick([
        "xterm-256color",
        "xterm-ghostty",
        "xterm-kitty",
        "tmux-256color",
        "screen.xterm",
      ]);
    case "TERM_PROGRAM":
      return pick([
        "ghostty",
        "Herdr",
        "kitty",
        "WezTerm",
        "WarpTerminal",
        "rex",
        "orca",
        "vscode",
        "zed",
        "alacritty",
        "iTerm.app",
        "Apple_Terminal",
      ]);
    case "PI_HYPERLINKS":
      return pick(["0", "1", "x"]);
    case "PI_IMAGE_PROTOCOL":
      return pick(["kitty", "none", "0", "iterm2", "other"]);
    default:
      return pick(["kitty", "1"]);
  }
}
function detected(env: Record<string, string>, forwards: boolean) {
  const before = new Map(names.map((name) => [name, process.env[name]]));
  for (const name of names) {
    delete process.env[name];
  }
  Object.assign(process.env, env);
  try {
    const { images, hyperlinks } = detectCapabilities(() => forwards);
    return { kitty: images === "kitty", links: hyperlinks };
  } finally {
    for (const [name, value] of before) {
      delete process.env[name];
      if (value !== undefined) {
        process.env[name] = value;
      }
    }
  }
}
export function terminalCases(
  add: (ask: JsonObject, expected: Array<string>) => void,
) {
  for (let i = 0; i < 1500; i++) {
    const env = Object.fromEntries(
      names.flatMap((name) =>
        random(4) ? [] : [[name, variable(name)] as const],
      ),
    );
    const forwards = random(2) > 0;
    const { kitty, links } = detected(env, forwards);
    add({ ask: "kitty", ...env }, [kitty ? "yes" : "no"]);
    add({ ask: "opens_links", forwards, ...env }, [links ? "yes" : "no"]);
  }
}

const png = readFileSync(join(import.meta.dir, "assets/checks.png"));
function pixels(file: Uint8Array) {
  const image = PhotonImage.new_from_byteslice(file);
  try {
    return {
      size: `${image.get_width()} ${image.get_height()}`,
      raw: image.get_raw_pixels(),
    };
  } finally {
    image.free();
  }
}
function chunk(type: string, body: Uint8Array) {
  const out = Buffer.alloc(12 + body.length);
  out.writeUInt32BE(body.length, 0);
  out.write(type, 4, "latin1");
  out.set(body, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + body.length)), 8 + body.length);
  return out;
}
/** A gray PNG with its data in pieces of that many bytes. */
function gray(width: number, height: number, piece: number, data?: Buffer) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  const packed = data ?? deflateSync(Buffer.alloc((width + 1) * height));
  const parts: Array<Buffer> = [];
  for (let at = 0; at < packed.length; at += piece) {
    parts.push(chunk("IDAT", packed.subarray(at, at + piece)));
  }
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", header),
    ...parts,
    chunk("IEND", new Uint8Array()),
  ]);
}
/** A photo wider than any screen. */
function wide() {
  const image = new PhotonImage(new Uint8Array(5000 * 100 * 4), 5000, 100);
  try {
    return image.get_bytes_jpeg(90);
  } finally {
    image.free();
  }
}
/** Files, the room for them, and their size in cells of 10 by 20 pixels. */
export function files() {
  const image = PhotonImage.new_from_byteslice(png);
  try {
    return [
      { file: png, width: 60, rows: 20, cells: "41 6" },
      // Some programs leave something behind the end.
      {
        file: Buffer.concat([png, Buffer.from([0])]),
        width: 60,
        rows: 20,
        cells: "41 6",
      },
      { file: wide(), width: 60, rows: 20, cells: "60 1", size: "3840 76" },
      // Large, in many pieces, and not a picture at all inside.
      { file: gray(4200, 4000, 65_536), width: 60, rows: 20, cells: "42 20" },
      { file: gray(2400, 2000, 1), width: 60, rows: 20, cells: "48 20" },
      {
        file: gray(100, 100, 99, Buffer.from("no picture")),
        width: 60,
        rows: 20,
        cells: "",
      },
      { file: png, width: 20, rows: 20, cells: "20 3" },
      { file: png, width: 60, rows: 2, cells: "15 2" },
      { file: image.get_bytes_webp(), width: 60, rows: 20, cells: "41 6" },
      { file: image.get_bytes_jpeg(100), width: 60, rows: 20, cells: "41 6" },
    ];
  } finally {
    image.free();
  }
}
export function checkFile(
  { file, cells, size: smaller }: ReturnType<typeof files>[number],
  [size, shown, sent = ""]: Array<string>,
) {
  if (!cells) {
    assert.deepEqual([shown, sent], ["0 0", ""]);
    return;
  }
  if (smaller) {
    const { size: got } = pixels(Buffer.from(sent, "base64"));
    assert.deepEqual([size, shown, got], [smaller, cells, smaller]);
    return;
  }
  const before = pixels(file);
  assert.equal(size, before.size);
  assert.equal(shown, cells);
  if (file[0] === 0x89) {
    assert.equal(sent, Buffer.from(file).toString("base64"));
    return;
  }
  // Another format becomes a PNG of the same pixels. Decoders of JPEG round differently.
  const after = pixels(Buffer.from(sent, "base64"));
  assert.equal(after.size, before.size);
  const most = before.raw.reduce(
    (max, value, i) => Math.max(max, Math.abs(value - (after.raw[i] ?? 999))),
    0,
  );
  assert.ok(most <= 4, `A colour is off by ${most}`);
}
