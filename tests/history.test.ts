import { test, expect } from "bun:test";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import type { TuiMouseEvent } from "@earendil-works/pi-tui";
import { History } from "../tui/history.ts";
import type { Series } from "../tui/history.ts";
import { required } from "./required.ts";
function series(n: number): Series {
  return {
    samples: Array.from({ length: n }, (_, i) => ({
      input: i + 1,
      edit: false,
      checkpoint: false,
      change: i ? 1 : null,
      link: null,
    })),
    pending: { edit: false, checkpoint: false },
  };
}
function click(x: number, y: number, width = 56): TuiMouseEvent {
  return {
    type: "click",
    button: "left",
    x,
    y,
    width,
    height: 20,
    screenX: x,
    screenY: y,
    ctrl: false,
    shift: false,
    alt: false,
  };
}
function draw(h: History, w = 56, height = 20) {
  const rows = h.render(w, height);
  expect(rows.length).toBeLessThanOrEqual(height);
  expect(rows.every((row) => visibleWidth(row) <= w)).toBe(true);
  return rows.map(stripTerminalSequences).join("\n");
}
function study() {
  const data = series(3000);
  Object.assign(required(data.samples[1555]), {
    input: null,
    checkpoint: true,
    edit: true,
    change: null,
  });
  required(data.samples[1561]).input = 97_000;
  required(data.samples[2999]).input = 101_000;
  return new History(data, "All");
}
test("full 3000, disjoint ranges, extrema at the final slot and three independent event lanes", () => {
  const h = study();
  draw(h);
  for (let i = 0; i < 48; i++) {
    h.mouse(click(7 + i, 4));
    const span = `#${Math.floor((i * 3000) / 48) + 1}..${Math.floor(((i + 1) * 3000) / 48)}`;
    expect(draw(h)).toContain(span + "   ");
  }
  h.mouse(click(31, 4));
  const screen = draw(h);
  expect(screen).toContain("#1501..1562   1,501..97,000   1 missing");
  expect(screen).toContain("Peak #1562");
  expect(
    screen
      .split("\n")
      .slice(11, 15)
      .map((s) => s[31]),
  ).toEqual(["C", "E", "?", "▲"]);
  h.key("enter");
  expect(draw(h)).toContain("Retained #1501..1562");
  expect(draw(h)).toContain("#1561..1562");
  h.key("enter");
  expect(draw(h)).toContain("#1562   97,000");
  h.key("left");
  expect(draw(h)).toContain("#1561   1,561");
  h.key("escape");
  expect(draw(h, 108)).toContain("#1561   1,561");
  expect(draw(h)).toContain("Zoom to #1561");
  h.key("escape");
  expect(draw(h)).toContain("Zoom to #1561");
  h.key("enter");
  draw(h);
  h.key("enter");
  expect(draw(h)).toContain("#1561   1,561");
});
for (const width of [56, 108]) {
  test(`end and home pin exact records across zoom; ${width} columns`, () => {
    const h = study();
    let screen = draw(h, width);
    for (const k of ["home", "end"]) {
      h.key(k);
      for (let depth = 0; depth < 3; depth++) {
        screen = draw(h, width);
        if (!screen.includes("Enter Zoom")) {
          break;
        }
        h.key("enter");
      }
      expect(screen).toContain(
        k === "home" ? "#1   1 input" : "#3000   101,000 input",
      );
      while (h.key("escape") !== "back") {
        draw(h, width);
      }
      draw(h, width);
    }
  });
  test(`direct, pending, stale mouse, wheel and no fabricated reading at ${width}`, () => {
    const data = series(3);
    data.pending = { checkpoint: true, edit: true };
    Object.assign(required(data.samples[1]), { input: null, change: null });
    Object.assign(required(data.samples[2]), { change: null, link: null });
    const h = new History(data, "Logs · search");
    expect(draw(h, width)).toContain("After last reading: CE");
    h.mouse(click(7, 4, width === 56 ? 108 : 56));
    expect(draw(h, width)).toContain("#3   3 input");
    h.mouse({ ...click(7, 5, width), type: "wheel", wheelDelta: -1 });
    const screen = draw(h, width);
    expect(screen).toContain("#2   Unknown");
    expect(screen).not.toContain("Enter");
    expect(h.key("enter")).toBeUndefined();
    expect(screen).toContain("No single result");
    expect(screen).toContain("Logs · search");
  });
}
test("empty, unknown, tiny and late clicks do not grant controls", () => {
  const h = new History(series(0), "All");
  expect(draw(h)).toContain("No retained readings");
  const data = series(64);
  for (const row of data.samples) {
    row.input = null;
    row.change = null;
  }
  const g = new History(data, "All");
  expect(draw(g)).not.toContain("Peak");
  expect(draw(g, 12, 3)).toContain("Resize");
  expect(g.mouse(click(1, 19))).toBeUndefined();
  expect(g.key("enter")).toBeUndefined();
  expect(draw(g)).toContain("#1..64");
  expect(g.key("escape")).toBe("back");
});
test("events on the selected reading coexist without changing its signed difference", () => {
  const data = series(2);
  const s = required(data.samples[1]);
  s.edit = true;
  const h = new History(data, "All");
  expect(draw(h)).toContain("Edit recorded before #2");
  expect(draw(h)).toContain("+1 vs #1");
  s.checkpoint = true;
  s.change = null;
  const next = new History(data, "All");
  expect(draw(next)).toContain("Checkpoint · Edit recorded before #2");
  expect(draw(next)).toContain("not compared");
});
test("one or zero usable plot columns: step in text, never zoom or preview", () => {
  const h = study();
  draw(h);
  expect(draw(h, 8, 4)).toContain("#3000");
  h.key("left");
  h.key("enter");
  expect(draw(h, 9, 7)).toContain("#2999");
  expect(draw(h)).toContain("Zoom to #2999");
  expect(h.key("escape")).toBe("back");
});

for (const n of [1, 2, 6]) {
  test(`${n} sparse readings have centered, exhaustive click targets and no inferred samples`, () => {
    const data = series(n);
    for (const [i, s] of data.samples.entries()) {
      s.link = i + 1;
    }
    const h = new History(data, "All");
    const width = 65;
    const cells = width - 8;
    const lines = draw(h, width).split("\n");
    expect(lines.join("").match(/[●◉]/gu)).toHaveLength(n);
    for (let i = 0; i < n; i++) {
      const left = 7 + Math.floor((i * cells) / n),
        right = 7 + Math.floor(((i + 1) * cells) / n);
      const x = Math.floor((left + right - 1) / 2);
      expect(lines.some((row) => /[●◉]/u.test(row[x] ?? ""))).toBe(true);
      for (const column of [left, x, right - 1]) {
        expect(h.mouse(click(column, 6, width))).toBeUndefined();
        expect(draw(h, width)).toContain(`#${i + 1}   ${i + 1} input`);
        expect(h.key("enter")).toBe(`preview:${i + 1}`);
      }
    }
    h.mouse(click(6, 6, width));
    expect(draw(h, width)).toContain(`#${n}   ${n} input`);
    h.mouse({ ...click(7, 6, width), type: "move" });
    expect(draw(h, width)).toContain(`#${n}   ${n} input`);
    h.key("home");
    h.mouse(click(width - 1, 6, width));
    expect(draw(h, width)).toContain("#1   1 input");
  });
}
test("gap leaves a blank column, no inferred delta; flat, zero and all unknown stay distinct", () => {
  const data = series(6);
  for (const s of data.samples) {
    s.input = 50;
    s.change = 0;
  }
  Object.assign(required(data.samples[2]), { input: null, change: null });
  const h = new History(data, "All");
  const lines = draw(h).split("\n");
  expect(lines[4]?.match(/[◉●]/gu)).toHaveLength(5);
  expect(
    lines.slice(4, 11).every((row) => !/[●◉│┃]/u.test(row[26] ?? "")),
  ).toBe(true);
  h.mouse(click(26, 6));
  expect(draw(h)).toContain("#3   Unknown input   not compared");
  for (const s of data.samples) {
    s.input = null;
    s.change = null;
  }
  const missing = draw(new History(data, "All"));
  expect(missing).not.toMatch(/[●◉◆▀▄]/u);
  expect(missing).toContain("Unknown");
  required(data.samples[5]).input = 0;
  const zero = new History(data, "All");
  expect(draw(zero)).toContain("#6   0 input");
  expect(draw(zero, 17, 6)).toContain("\n0\n");
});
test("final peak survives both zoom levels, with fixed top, distinct extrema and minimal geometry", () => {
  const h = study();
  const overview = draw(h);
  expect(overview).toContain("Peak #3000");
  expect(overview.split("\n").some((row) => row[54] === "◆")).toBe(true);
  for (let i = 0; i < 2; i++) {
    h.key("enter");
    expect(draw(h)).toContain("200k");
  }
  expect(draw(h)).toContain("#3000   101,000");
  expect(draw(h, 34, 14)).toContain("200k");
  expect(draw(h, 34, 14)).toContain("0 ┤");
});

test("dense readings never draw a link across a gap, and missing bins have no extrema", () => {
  const data = series(48);
  Object.assign(required(data.samples[22]), { input: null, change: null });
  const h = new History(data, "All");
  const rows = draw(h).split("\n");
  const plot = rows.slice(4, 11).join("");
  expect(plot.match(/[▀▄]/gu)).toHaveLength(47);
  expect(plot).not.toMatch(/[◆┃]/u);
  h.mouse(click(29, 5));
  expect(draw(h)).toContain("#23   Unknown");
  const empty = series(96);
  for (const s of empty.samples) {
    s.input = null;
    s.change = null;
  }
  const missing = draw(new History(empty, "All"));
  expect(missing).not.toContain("Peak");
  expect(missing.split("\n").slice(4, 11).join("")).not.toMatch(/[◆┃▀▄]/u);
  expect(missing).toContain("2 missing");
});
for (const [n, w] of [
  [6, 64],
  [48, 56],
  [150, 115],
  [3000, 56],
  [3000, 34],
] as const) {
  test(`all tick characters choose the labeled bin ${n}/${w}`, () => {
    const h = new History(series(n), "All");
    for (const width of [w, w + 1]) {
      const tick = required(draw(h, width).split("\n")[15]);
      for (const m of tick.matchAll(/#\d+/g)) {
        for (let x = m.index; x < m.index + m[0].length; x++) {
          h.key("end");
          expect(h.mouse(click(x, 15, width))).toBeUndefined();
          expect(required(draw(h, width).split("\n")[2]).split(/[ .]/)[0]).toBe(
            m[0],
          );
        }
      }
    }
  });
}
for (const height of [24, 25]) {
  test(`midpoint at ${height}`, () => {
    const s = series(2);
    required(s.samples[0]).input = 50;
    required(s.samples[1]).input = 100;
    const h = new History(s, "All");
    h.key("home");
    draw(h, 64, height);
    h.key("home");
    const rows = draw(h, 64, height).split("\n");
    expect(rows.find((r) => r.includes("50 ┤"))).toContain("◉");
    expect(rows[4]).toContain("●");
  });
}
test("zoom tick letters override only the printed row, including after resize", () => {
  const h = study();
  draw(h);
  h.mouse(click(31, 5));
  h.key("enter");
  const ticks = required(draw(h).split("\n")[15]);
  for (const m of ticks.matchAll(/#\d+/g)) {
    for (let x = m.index; x < m.index + m[0].length; x++) {
      h.mouse(click(x, 15));
      expect(required(draw(h).split("\n")[2]).startsWith(m[0])).toBe(true);
    }
  }
  const narrow = draw(h, 34, 14);
  h.mouse(click(7, 15));
  expect(draw(h, 34, 14)).toBe(narrow);
  h.mouse({ ...click(7, 9, 34), height: 14 });
  expect(draw(h, 34, 14)).toContain("#1501..");
});
test("spaces on tick row use the plot slot, not the nearest label", () => {
  const h = new History(series(48), "All");
  const line = required(draw(h).split("\n")[15]);
  for (let x = 7; x < 55; x++) {
    if (line[x] === " ") {
      h.mouse(click(x, 15));
      expect(draw(h)).toContain(`#${x - 6}   ${x - 6} input`);
    }
  }
});
