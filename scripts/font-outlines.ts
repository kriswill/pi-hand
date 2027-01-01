// Reads an OpenType font: its glyphs as SVG paths, and what it says about setting maths.
// Only for scripts/blood-mathfont.ts, and only what STIX Two Math uses.
const operand = 255;

class Bytes {
  constructor(
    readonly view: DataView,
    public at = 0,
  ) {}
  from(at: number) {
    return new Bytes(this.view, at);
  }
  u8() {
    return this.view.getUint8(this.at++);
  }
  u16() {
    this.at += 2;
    return this.view.getUint16(this.at - 2);
  }
  i16() {
    this.at += 2;
    return this.view.getInt16(this.at - 2);
  }
  u32() {
    this.at += 4;
    return this.view.getUint32(this.at - 4);
  }
  many(count: number) {
    return Array.from({ length: count }, () => this.u16());
  }
}
type Range = { start: number; end: number };
/** Where each item of a CFF index is. */
function index(bytes: Bytes) {
  const count = bytes.u16();
  if (!count) {
    return [];
  }
  const size = bytes.u8();
  const offsets = Array.from({ length: count + 1 }, () => {
    let value = 0;
    for (let i = 0; i < size; i++) {
      value = value * 256 + bytes.u8();
    }
    return value;
  });
  const base = bytes.at - 1;
  bytes.at = base + (offsets.at(-1) ?? 1);
  return offsets.slice(0, -1).map((start, i): Range => ({
    start: base + start,
    end: base + (offsets[i + 1] ?? start),
  }));
}
function small(bytes: Bytes, first: number) {
  if (first <= 246) {
    return first - 139;
  }
  return first <= 250
    ? (first - 247) * 256 + bytes.u8() + 108
    : -(first - 251) * 256 - bytes.u8() - 108;
}
/** The numbers of a CFF dictionary, by operator. */
function dictionary(bytes: Bytes, { start, end }: Range) {
  const at = bytes.from(start);
  const found = new Map<number, Array<number>>();
  let stack: Array<number> = [];
  while (at.at < end) {
    const first = at.u8();
    if (first <= 21) {
      found.set(first === 12 ? 1200 + at.u8() : first, stack);
      stack = [];
    } else if (first === 28) {
      stack.push(at.i16());
    } else if (first === 29) {
      stack.push(Math.trunc(at.u32()));
    } else if (first === 30) {
      while ((at.u8() & 15) !== 15) {
        // A real number. None of those is needed here.
      }
      stack.push(Number.NaN);
    } else if (first >= 32 && first < operand) {
      stack.push(small(at, first));
    }
  }
  return found;
}

type Subroutines = { local: Array<Range>; global: Array<Range> };
export type Outline = {
  path: string;
  bounds: [number, number, number, number];
};
/** Follows the drawing commands of one glyph. */
class Pen {
  path = "";
  private x = 0;
  private y = 0;
  private open = false;
  private readonly xs: Array<number> = [];
  private readonly ys: Array<number> = [];
  private see(x: number, y: number) {
    this.xs.push(x);
    this.ys.push(y);
  }
  move(dx: number, dy: number) {
    this.close();
    this.x += dx;
    this.y += dy;
    this.path += `M${this.x} ${this.y}`;
    this.see(this.x, this.y);
    this.open = true;
  }
  line(dx: number, dy: number) {
    this.x += dx;
    this.y += dy;
    this.path += dy ? (dx ? `l${pair(dx, dy)}` : `v${dy}`) : `h${dx}`;
    this.see(this.x, this.y);
  }
  curve([ax, ay, bx, by, cx, cy]: readonly [
    number,
    number,
    number,
    number,
    number,
    number,
  ]) {
    const [x, y] = [this.x, this.y];
    const points = [
      [x + ax, y + ay],
      [x + ax + bx, y + ay + by],
      [x + ax + bx + cx, y + ay + by + cy],
    ] as const;
    for (const t of [0.25, 0.5, 0.75]) {
      const at = (i: 0 | 1, from: number) =>
        (1 - t) ** 3 * from +
        3 * (1 - t) ** 2 * t * points[0][i] +
        3 * (1 - t) * t ** 2 * points[1][i] +
        t ** 3 * points[2][i];
      this.see(at(0, x), at(1, y));
    }
    [this.x, this.y] = points[2];
    this.see(this.x, this.y);
    this.path += `c${[ax, ay, ax + bx, ay + by, ax + bx + cx, ay + by + cy]
      .map((n, i) => (i && n >= 0 ? ` ${n}` : String(n)))
      .join("")}`;
  }
  close() {
    if (this.open) {
      this.path += "z";
    }
    this.open = false;
  }
  outline(): Outline {
    this.close();
    return {
      path: this.path,
      bounds: [
        edge(Math.min, this.xs),
        edge(Math.min, this.ys),
        edge(Math.max, this.xs),
        edge(Math.max, this.ys),
      ],
    };
  }
}
function edge(of: (...all: Array<number>) => number, all: Array<number>) {
  return all.length ? Math.round(of(...all)) : 0;
}
const pair = (a: number, b: number) => `${a}${b < 0 ? "" : " "}${b}`;

/** Runs a Type 2 charstring. */
class Glyph {
  readonly pen = new Pen();
  private stack: Array<number> = [];
  private hints = 0;
  private widthSeen = false;
  private done = false;
  constructor(
    private readonly bytes: Bytes,
    private readonly subroutines: Subroutines,
  ) {}
  /** The width may come before the first command. */
  private take(even: boolean | number) {
    const spare =
      typeof even === "number"
        ? this.stack.length > even
        : this.stack.length % 2 === 1;
    if (!this.widthSeen && spare) {
      this.stack.shift();
    }
    this.widthSeen = true;
    return this.stack.splice(0);
  }
  private call(all: Array<Range>) {
    const bias = all.length < 1240 ? 107 : all.length < 33_900 ? 1131 : 32_768;
    const range = all[(this.stack.pop() ?? 0) + bias];
    if (!range) {
      throw Error("The font calls a subroutine that it does not have");
    }
    this.run(range);
  }
  run({ start, end }: Range) {
    const at = this.bytes.from(start);
    while (at.at < end && !this.done) {
      const first = at.u8();
      if (first === 28) {
        this.stack.push(at.i16());
      } else if (first === operand) {
        this.stack.push(Math.round((at.u32() | 0) / 65_536));
      } else if (first >= 32) {
        this.stack.push(small(at, first));
      } else if (first === 11) {
        return;
      } else if (first === 19 || first === 20) {
        this.hints += this.take(true).length >> 1;
        at.at += (this.hints + 7) >> 3;
      } else if (first === 12) {
        this.flex(at.u8());
      } else {
        this.command(first);
      }
    }
  }
  private command(op: number) {
    switch (op) {
      case 1:
      case 3:
      case 18:
      case 23:
        this.hints += this.take(true).length >> 1;
        return;
      case 10:
        return this.call(this.subroutines.local);
      case 29:
        return this.call(this.subroutines.global);
      case 14:
        this.take(0);
        this.done = true;
        return;
      default:
        return this.draw(op);
    }
  }
  private draw(op: number) {
    switch (op) {
      case 21: {
        const [dx = 0, dy = 0] = this.take(2);
        return this.pen.move(dx, dy);
      }
      case 22:
        return this.pen.move(this.take(1)[0] ?? 0, 0);
      case 4:
        return this.pen.move(0, this.take(1)[0] ?? 0);
      default:
        return this.trace(op, this.stack.splice(0));
    }
  }
  private trace(op: number, all: Array<number>) {
    switch (op) {
      case 5:
        return this.lines(all);
      case 25:
        this.lines(all.slice(0, -6));
        return this.curves(all.slice(-6));
      case 8:
      case 24: {
        const curves = all.length - (all.length % 6);
        this.curves(all.slice(0, curves));
        return this.lines(all.slice(curves));
      }
      case 6:
      case 7:
        return this.corners(all, op === 6);
      case 26:
      case 27:
        return this.straight(all, op === 27);
      default:
        return this.turning(all, op === 31);
    }
  }
  /** hlineto and vlineto. */
  private corners(all: Array<number>, startsFlat: boolean) {
    for (const [i, d] of all.entries()) {
      if (startsFlat === (i % 2 === 0)) {
        this.pen.line(d, 0);
      } else {
        this.pen.line(0, d);
      }
    }
  }
  private lines(all: Array<number>) {
    for (let i = 0; i + 1 < all.length; i += 2) {
      this.pen.line(all[i] ?? 0, all[i + 1] ?? 0);
    }
  }
  private curves(all: Array<number>) {
    for (let i = 0; i + 5 < all.length; i += 6) {
      const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0] = all.slice(i, i + 6);
      this.pen.curve([a, b, c, d, e, f]);
    }
  }
  /** vvcurveto and hhcurveto. */
  private straight(all: Array<number>, flat: boolean) {
    let first = all.length % 4 ? (all.shift() ?? 0) : 0;
    for (let i = 0; i + 3 < all.length; i += 4) {
      const [a = 0, b = 0, c = 0, d = 0] = all.slice(i, i + 4);
      this.pen.curve(flat ? [a, first, b, c, d, 0] : [first, a, b, c, 0, d]);
      first = 0;
    }
  }
  /** hvcurveto and vhcurveto. */
  private turning(all: Array<number>, startsFlat: boolean) {
    let flat = startsFlat;
    for (let i = 0; i + 3 < all.length; i += 4) {
      const [a = 0, b = 0, c = 0, d = 0] = all.slice(i, i + 4);
      const last = all.length - i === 5 ? (all[i + 4] ?? 0) : 0;
      this.pen.curve(flat ? [a, 0, b, c, last, d] : [0, a, b, c, d, last]);
      flat = !flat;
    }
  }
  private flex(op: number) {
    const all = this.stack.splice(0);
    const n = (i: number) => all[i] ?? 0;
    if (op === 34) {
      this.pen.curve([n(0), 0, n(1), n(2), n(3), 0]);
      this.pen.curve([n(4), 0, n(5), -n(2), n(6), 0]);
    } else if (op === 35) {
      this.curves(all.slice(0, 12));
    } else if (op === 36) {
      this.pen.curve([n(0), n(1), n(2), n(3), n(4), 0]);
      this.pen.curve([n(5), 0, n(6), n(7), n(8), -(n(1) + n(3) + n(7))]);
    } else {
      const x = n(0) + n(2) + n(4) + n(6) + n(8);
      const y = n(1) + n(3) + n(5) + n(7) + n(9);
      const last: [number, number] =
        Math.abs(x) > Math.abs(y) ? [n(10), -y] : [-x, n(10)];
      this.curves(all.slice(0, 6));
      this.pen.curve([n(6), n(7), n(8), n(9), ...last]);
    }
  }
}

function characters(cmap: Bytes) {
  const found = new Map<number, number>();
  const start = cmap.at;
  cmap.u16();
  const tables = Array.from({ length: cmap.u16() }, () => {
    cmap.u32();
    return start + cmap.u32();
  });
  for (const table of tables) {
    const at = cmap.from(table);
    if (at.u16() !== 12) {
      continue;
    }
    at.u16();
    at.u32();
    at.u32();
    for (let n = at.u32(); n > 0; n--) {
      const [first, last, glyph] = [at.u32(), at.u32(), at.u32()];
      for (let c = first; c <= last; c++) {
        found.set(c, glyph + c - first);
      }
    }
  }
  if (!found.size) {
    throw Error("The font has no table of all characters");
  }
  return found;
}

export type Part = { glyph: number; numbers: [number, number, number, number] };
export type Stretch = {
  variants: Array<{ glyph: number; size: number }>;
  correction: number;
  parts: Array<Part>;
};
function covered(at: Bytes) {
  if (at.u16() === 1) {
    return at.many(at.u16());
  }
  return Array.from({ length: at.u16() }, () => at.many(3)).flatMap(
    ([first = 0, last = 0]) =>
      Array.from({ length: last - first + 1 }, (_, i) => first + i),
  );
}
/** A number for some glyphs, each with an offset that is not needed. */
function values(at: Bytes) {
  const start = at.at;
  const glyphs = covered(at.from(start + at.u16()));
  const count = at.u16();
  const all = Array.from({ length: count }, () => {
    const value = at.i16();
    at.u16();
    return value;
  });
  return new Map(glyphs.map((glyph, i) => [glyph, all[i] ?? 0]));
}
function construction(at: Bytes): Stretch {
  const start = at.at;
  const assembly = at.u16();
  const variants = Array.from({ length: at.u16() }, () => ({
    glyph: at.u16(),
    size: at.u16(),
  }));
  if (!assembly) {
    return { variants, correction: 0, parts: [] };
  }
  const from = at.from(start + assembly);
  const correction = from.i16();
  from.u16();
  const parts = Array.from({ length: from.u16() }, (): Part => {
    const glyph = from.u16();
    return { glyph, numbers: [from.u16(), from.u16(), from.u16(), from.u16()] };
  });
  return { variants, correction, parts };
}
function maths(math: Bytes) {
  const start = math.at;
  math.u32();
  const [constants = 0, info = 0, variants = 0] = math.many(3);
  const at = math.from(start + constants);
  const head = [at.i16(), at.i16(), at.u16(), at.u16()];
  const values51 = Array.from({ length: 51 }, () => {
    const value = at.i16();
    at.u16();
    return value;
  });
  const glyphs = math.from(start + info);
  const [corrections = 0, accents = 0] = glyphs.many(2);
  const stretch = math.from(start + variants);
  const overlap = stretch.u16();
  const [vertical = 0, horizontal = 0, down = 0, across = 0] = stretch.many(4);
  const table = (coverage: number, count: number) => {
    const offsets = stretch.many(count);
    const all = covered(math.from(start + variants + coverage));
    return new Map(
      all.map((glyph, i) => [
        glyph,
        construction(math.from(start + variants + (offsets[i] ?? 0))),
      ]),
    );
  };
  return {
    constants: [...head, ...values51, at.i16()],
    corrections: values(math.from(start + info + corrections)),
    accents: values(math.from(start + info + accents)),
    overlap,
    vertical: table(vertical, down),
    horizontal: table(horizontal, across),
  };
}

/** Finds the tables of a font by their names. */
function directory(bytes: Bytes) {
  const tables = new Map<string, number>();
  const count = bytes.u16();
  bytes.at += 6;
  for (let i = 0; i < count; i++) {
    const tag = String.fromCodePoint(...[1, 2, 3, 4].map(() => bytes.u8()));
    bytes.u32();
    tables.set(tag, bytes.u32());
    bytes.u32();
  }
  return (tag: string) => {
    const at = tables.get(tag);
    if (at === undefined) {
      throw Error(`The font has no ${tag} table`);
    }
    return bytes.from(at);
  };
}

export function readFont(file: Uint8Array) {
  const bytes = new Bytes(
    new DataView(file.buffer, file.byteOffset, file.byteLength),
    4,
  );
  const table = directory(bytes);
  const cff = table("CFF ");
  const base = cff.at;
  cff.at = base + bytes.from(base + 2).u8();
  index(cff);
  const [top] = index(cff);
  index(cff);
  const global = index(cff);
  if (!top) {
    throw Error("The font is empty");
  }
  const settings = dictionary(cff, top);
  const [size = 0, offset = 0] = settings.get(18) ?? [];
  const own = dictionary(cff, {
    start: base + offset,
    end: base + offset + size,
  });
  const [subroutines] = own.get(19) ?? [];
  const local = subroutines ? index(cff.from(base + offset + subroutines)) : [];
  const drawings = index(cff.from(base + (settings.get(17)?.[0] ?? 0)));
  const measured = bytes.from(table("hhea").at + 34).u16();
  const widths = table("hmtx").at;
  return {
    size: bytes.from(table("head").at + 18).u16(),
    characters: characters(table("cmap")),
    maths: maths(table("MATH")),
    width: (glyph: number) =>
      bytes.from(widths + 4 * Math.min(glyph, measured - 1)).u16(),
    outline(glyph: number) {
      const range = drawings[glyph];
      if (!range) {
        throw Error(`The font has no glyph ${glyph}`);
      }
      const drawn = new Glyph(cff, { local, global });
      drawn.run(range);
      return drawn.pen.outline();
    },
  };
}
