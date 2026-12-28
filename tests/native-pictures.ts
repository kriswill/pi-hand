// Pictures for a terminal that takes them, for native-reading.ts: which terminals do,
// and that no pixel changes on the way.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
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
        "Apple_Terminal",
      ]);
    case "PI_IMAGE_PROTOCOL":
      return pick(["kitty", "none", "0", "iterm2", "other"]);
    default:
      return pick(["kitty", "1"]);
  }
}
function detected(env: Record<string, string>) {
  const before = new Map(names.map((name) => [name, process.env[name]]));
  for (const name of names) {
    delete process.env[name];
  }
  Object.assign(process.env, env);
  try {
    return detectCapabilities(() => false).images === "kitty";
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
    add({ ask: "kitty", ...env }, [detected(env) ? "yes" : "no"]);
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
  { file, cells }: ReturnType<typeof files>[number],
  [size, shown, sent = ""]: Array<string>,
) {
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
