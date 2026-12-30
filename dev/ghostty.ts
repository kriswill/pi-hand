// What Ghostty makes of a program's output, without a window. libghostty-vt keeps the cells
// and places the pictures, but its npm package leaves out pictures and the background of
// cells without text. These functions ask the library itself. The numbers are those of its
// C header; the package lists them in src/internal/generated.ts.
import { dlopen, JSCallback, suffix, toArrayBuffer } from "bun:ffi";
import { dirname, join } from "node:path";
import { PhotonImage } from "@silvia-odwyer/photon-node";
import { Terminal } from "libghostty-vt";
import type { RGB } from "libghostty-vt";

const libc = process.platform === "linux" ? "-glibc" : "";
const make = { args: ["ptr", "ptr"], returns: "i32" } as const;
const get = { args: ["u64", "u32", "ptr"], returns: "i32" } as const;
const free = { args: ["u64"], returns: "void" } as const;
const next = { args: ["u64"], returns: "bool" } as const;
const { symbols: c } = dlopen(
  join(
    dirname(Bun.resolveSync("libghostty-vt", import.meta.dir)),
    `../prebuilds/${process.platform}-${process.arch}${libc}/libghostty-vt.${suffix}`,
  ),
  {
    ghostty_sys_set: { args: ["u32", "ptr"], returns: "i32" },
    ghostty_alloc: { args: ["ptr", "u64"], returns: "ptr" },
    ghostty_terminal_set: get,
    ghostty_terminal_get: get,
    ghostty_render_state_new: make,
    ghostty_render_state_free: free,
    ghostty_render_state_update: { args: ["u64", "u64"], returns: "i32" },
    ghostty_render_state_get: get,
    ghostty_render_state_row_iterator_new: make,
    ghostty_render_state_row_iterator_free: free,
    ghostty_render_state_row_iterator_next: next,
    ghostty_render_state_row_get: get,
    ghostty_render_state_row_cells_new: make,
    ghostty_render_state_row_cells_free: free,
    ghostty_render_state_row_cells_next: next,
    ghostty_render_state_row_cells_get: get,
    ghostty_kitty_graphics_get: get,
    ghostty_kitty_graphics_image: { args: ["u64", "u32"], returns: "u64" },
    ghostty_kitty_graphics_image_get: get,
    ghostty_kitty_graphics_placement_iterator_new: make,
    ghostty_kitty_graphics_placement_iterator_free: free,
    ghostty_kitty_graphics_placement_next: next,
    ghostty_kitty_graphics_placement_get: get,
    ghostty_kitty_graphics_placement_pixel_size: {
      args: ["u64", "u64", "u64", "ptr", "ptr"],
      returns: "i32",
    },
    ghostty_kitty_graphics_placement_viewport_pos: {
      args: ["u64", "u64", "u64", "ptr", "ptr"],
      returns: "i32",
    },
    ghostty_kitty_graphics_placement_source_rect: {
      args: ["u64", "u64", "ptr", "ptr", "ptr", "ptr"],
      returns: "i32",
    },
  },
);

function check(code: number) {
  if (code) {
    throw Error(`Ghostty answered ${code}`);
  }
}
/** The handle or address that `fill` writes. */
function handle(fill: (out: BigUint64Array) => number) {
  const out = new BigUint64Array(1);
  check(fill(out));
  return out[0] ?? 0n;
}
function numbers(count: number, fill: (...out: Array<Uint32Array>) => number) {
  const out = Array.from({ length: count }, () => new Uint32Array(1));
  check(fill(...out));
  return out.map(([value = 0]) => value);
}
function using<T>(
  create: (allocator: null, out: BigUint64Array) => number,
  drop: (it: bigint) => void,
  work: (it: bigint) => T,
) {
  const it = handle((out) => create(null, out));
  try {
    return work(it);
  } finally {
    drop(it);
  }
}

// The library reads a PNG only with the help of its user.
const decodePng = new JSCallback(
  (_: bigint, allocator: number, data: bigint, size: bigint, out: bigint) => {
    try {
      const file = new Uint8Array(toArrayBuffer(data, 0, Number(size)));
      const image = PhotonImage.new_from_byteslice(file.slice());
      const pixels = image.get_raw_pixels();
      const memory = c.ghostty_alloc(allocator, pixels.length);
      if (!memory) {
        return false;
      }
      new Uint8Array(toArrayBuffer(memory, 0, pixels.length)).set(pixels);
      const answer = new DataView(toArrayBuffer(out, 0, 24));
      answer.setUint32(0, image.get_width(), true);
      answer.setUint32(4, image.get_height(), true);
      answer.setBigUint64(8, BigInt(memory), true);
      answer.setBigUint64(16, BigInt(pixels.length), true);
      image.free();
      return true;
    } catch {
      return false;
    }
  },
  { args: ["u64", "ptr", "u64", "u64", "u64"], returns: "bool" },
);

export type Size = { cols: number; rows: number };
export type Cell = { width: number; height: number };
const STORAGE = 256 * 1024 * 1024;

/** A terminal that takes pictures. `answer` gets what it says to the program. */
export function pictureTerminal(
  size: Size,
  cell: Cell,
  answer: (bytes: Uint8Array) => void,
) {
  check(c.ghostty_sys_set(1, decodePng.ptr));
  const terminal = new Terminal({
    ...size,
    maxScrollback: 0,
    apcMaxBytes: STORAGE,
    apcMaxBytesKitty: STORAGE,
    onWritePty: answer,
  });
  const storage = new BigUint64Array([BigInt(STORAGE)]);
  check(c.ghostty_terminal_set(terminal.unsafeHandle(), 15, storage));
  terminal.resize(size.cols, size.rows, cell);
  return terminal;
}

/** The background of each cell, row by row, where it has one. */
export function backgrounds(terminal: Terminal) {
  const all: Array<Array<RGB | undefined>> = [];
  using(c.ghostty_render_state_new, c.ghostty_render_state_free, (state) => {
    check(c.ghostty_render_state_update(state, terminal.unsafeHandle()));
    using(
      c.ghostty_render_state_row_iterator_new,
      c.ghostty_render_state_row_iterator_free,
      (rows) => {
        check(c.ghostty_render_state_get(state, 4, new BigUint64Array([rows])));
        while (c.ghostty_render_state_row_iterator_next(rows)) {
          all.push(rowBackgrounds(rows));
        }
      },
    );
  });
  return all;
}
function rowBackgrounds(row: bigint) {
  return using(
    c.ghostty_render_state_row_cells_new,
    c.ghostty_render_state_row_cells_free,
    (cells) => {
      check(
        c.ghostty_render_state_row_get(row, 3, new BigUint64Array([cells])),
      );
      const colors: Array<RGB | undefined> = [];
      while (c.ghostty_render_state_row_cells_next(cells)) {
        const rgb = new Uint8Array(3);
        const none = c.ghostty_render_state_row_cells_get(cells, 5, rgb);
        const [red = 0, green = 0, blue = 0] = rgb;
        colors.push(none ? undefined : [red, green, blue]);
      }
      return colors;
    },
  );
}

/** A picture on the screen: where, how large, and which part of it, in pixels. */
export type Placed = {
  id: number;
  column: number;
  row: number;
  width: number;
  height: number;
  source: { x: number; y: number; width: number; height: number };
  file: { width: number; height: number; png: Uint8Array };
};

function rgba(pixels: Uint8Array, count: number) {
  const channels = pixels.length / count;
  if (channels === 4) {
    return pixels.slice();
  }
  const out = new Uint8Array(count * 4).fill(255);
  for (let i = 0; i < count; i++) {
    for (let k = 0; k < 3; k++) {
      out[i * 4 + k] = pixels[i * channels + (channels === 3 ? k : 0)] ?? 0;
    }
    if (channels === 2) {
      out[i * 4 + 3] = pixels[i * 2 + 1] ?? 255;
    }
  }
  return out;
}
function file(image: bigint) {
  const value = (what: number) =>
    numbers(1, (out) => c.ghostty_kitty_graphics_image_get(image, what, out));
  const [width = 0] = value(3);
  const [height = 0] = value(4);
  const long = (what: number) =>
    handle((out) => c.ghostty_kitty_graphics_image_get(image, what, out));
  const pixels = new Uint8Array(toArrayBuffer(long(7), 0, Number(long(8))));
  const photo = new PhotonImage(rgba(pixels, width * height), width, height);
  try {
    return { width, height, png: photo.get_bytes() };
  } finally {
    photo.free();
  }
}
export function pictures(terminal: Terminal) {
  const from = terminal.unsafeHandle();
  const graphics = handle((out) => c.ghostty_terminal_get(from, 30, out));
  const all: Array<Placed> = [];
  using(
    c.ghostty_kitty_graphics_placement_iterator_new,
    c.ghostty_kitty_graphics_placement_iterator_free,
    (it) => {
      check(
        c.ghostty_kitty_graphics_get(graphics, 1, new BigUint64Array([it])),
      );
      while (c.ghostty_kitty_graphics_placement_next(it)) {
        const placed = placement(it, graphics, from);
        if (placed) {
          all.push(placed);
        }
      }
    },
  );
  return all;
}
function placement(it: bigint, graphics: bigint, terminal: number) {
  const [id = 0] = numbers(1, (out) =>
    c.ghostty_kitty_graphics_placement_get(it, 1, out),
  );
  const image = BigInt(c.ghostty_kitty_graphics_image(graphics, id));
  const [column, row] = [new Int32Array(1), new Int32Array(1)];
  // Not on the screen, or already deleted.
  if (
    !image ||
    c.ghostty_kitty_graphics_placement_viewport_pos(
      it,
      image,
      terminal,
      column,
      row,
    )
  ) {
    return undefined;
  }
  const [width = 0, height = 0] = numbers(2, (w, h) =>
    c.ghostty_kitty_graphics_placement_pixel_size(it, image, terminal, w, h),
  );
  const [x = 0, y = 0, across = 0, down = 0] = numbers(4, (a, b, w, h) =>
    c.ghostty_kitty_graphics_placement_source_rect(it, image, a, b, w, h),
  );
  return {
    id,
    column: column[0] ?? 0,
    row: row[0] ?? 0,
    width,
    height,
    source: { x, y, width: across, height: down },
    file: file(image),
  };
}
