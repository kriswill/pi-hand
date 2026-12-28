import { imageTarget } from "../src/context/image-edit.ts";
import { expect, test } from "bun:test";
import { estimateTokens } from "@earendil-works/pi-coding-agent";
import {
  visibleWidth,
  stripTerminalSequences as plain,
} from "@earendil-works/pi-tui";
import { snapshot } from "../src/context/picker.ts";
import { kind, readView, projectedRows } from "../src/context/projection.ts";
import { readSnapshot } from "../src/context/inspector.ts";
import { state, pair, user, stop } from "./context-fixture.ts";
import { context } from "./pi-fixture.ts";
import { required } from "./required.ts";
import { fixture } from "./session-fixture.ts";
import { Inspector } from "../tui/inspector.ts";
import { bookmark, InspectorModel } from "../tui/inspector-model.ts";
import { hiveGrid, density } from "../tui/hive.ts";
import { layout } from "../tui/inspector-view.ts";
import { setPalette } from "../tui/view-style.ts";
import { tangerine } from "../tui/highlight.ts";
import { monochrome } from "../tui/activity.ts";

const picture = {
  type: "image" as const,
  mimeType: "image/png",
  data: "AAAA",
};

function sample() {
  const manager = state([
    user,
    ...pair("a", "Verify build"),
    ...pair("b", "Run tests"),
    stop,
    user,
    stop,
  ]);
  const v = readView(manager);
  for (const [id, action] of [
    ["id-1", "summary"],
    ["id-3", "exclude"],
  ] as const) {
    manager.append({
      type: "custom",
      customType: kind,
      data: {
        v: 1,
        id,
        action,
        digest: required(v.pairs.get(id)).digest,
        text: "ok",
      },
    });
  }
  const view = readView(manager);
  const { entries, ...meta } = snapshot(context(), view, "hive");
  const data = required(
    readSnapshot([
      JSON.stringify(meta),
      ...entries.map((e) => JSON.stringify(e)),
    ]),
  );
  return { data, view };
}
function demo(n = 167) {
  const { data } = sample();
  const entries = data.entries;
  data.entries = Array.from({ length: n }, (_, i) => ({
    ...required(entries[i % entries.length]),
    id: `c${i}`,
  }));
  const m = new InspectorModel(data, bookmark("hive"));
  const { client } = fixture();
  const replies: Array<string> = [];
  const ui = new Inspector(client.ui, m, (v) => replies.push(v));
  const draw = () => ui.render(136).map(plain).join("\n");
  function key(k: string) {
    ui.handleInput(k);
    return draw();
  }
  draw();
  key("b");
  return { m, ui, replies, draw, key };
}
test("cell totals match Pi's original and working projections, including summary label and omitted pair", () => {
  const { view, data } = sample();
  const rows = view.rows.map((r) => r.message);
  expect(data.entries.reduce((n, e) => n + required(e.originalTokens), 0)).toBe(
    rows.reduce((n, m) => n + estimateTokens(m), 0),
  );
  expect(data.entries.reduce((n, e) => n + required(e.tokens), 0)).toBe(
    projectedRows(view, rows).reduce(
      (n, r) => n + estimateTokens(r.message),
      0,
    ),
  );
  expect(data.entries.find((e) => e.omitted)).toMatchObject({
    lock: "manual",
    tokens: 0,
  });
  expect(data.entries.filter((e) => e.latest)).toHaveLength(2);
  expect(data.entries.find((e) => e.summary)?.origin).toBe("manual");
  expect([0, 1, 127, 128, 512, 2048, 8192, 100_000].map(density)).toEqual([
    0, 1, 1, 2, 3, 4, 5, 5,
  ]);
});
test("hive preserves stable slots during search and skips holes; marks block edits even while expanded", () => {
  const { m, key, ui, replies } = demo(62);
  const first = m.entry?.id;
  key("g");
  key("\u001b[C");
  expect(m.position).toBe(1);
  const g = layout(136, ui.render(136).length, false, true);
  const cols = hiveGrid(g.list, g.count, 62).columns;
  key("\u001b[B");
  expect(m.position).toBe(cols + 1);
  key("\u001b[A");
  expect(m.position).toBe(1);
  const slots = m.state.hive.slots.slice();
  key("/");
  for (const ch of "Verify") {
    key(ch);
  }
  expect(m.state.hive.slots).toEqual(slots);
  expect(m.rows.length).toBeGreaterThan(1);
  expect(ui.view.cells.length).toBe(m.rows.length);
  key("\r");
  key("g");
  key(" ");
  key("\u001b[C");
  expect(key(" ")).toContain("2 marked");
  expect(key("m")).toContain("[Marked]");
  expect(m.rows.length).toBe(2);
  key("\r");
  for (const k of "sedru") {
    key(k);
  }
  expect(replies).toEqual([]);
  expect(ui.escape()).toBe(true);
  expect(m.state.expanded).toBe(false);
  expect(ui.escape()).toBe(true);
  expect(m.state.query).toBe("");
  expect(m.state.hive.marks.size).toBe(2);
  ui.escape();
  expect(m.state.hive.marks.size).toBe(0);
  expect(m.mapping).toBe(true);
  ui.escape();
  expect(m.mapping).toBe(false);
  expect(first).toBe("c0");
});
test("hive cells map to exact snapshot indices; stale clicks and keys cannot edit", () => {
  const { ui, m, draw, key, replies } = demo(24);
  const height = ui.render(136).length;
  const hit = required(
    ui.view.cells.find(
      (c) => m.snapshot.entries[required(m.rows[c.position])]?.summary,
    ),
  );
  const event = {
    type: "click" as const,
    button: "left" as const,
    x: hit.x,
    y: hit.y,
    screenX: hit.x,
    screenY: hit.y,
    width: 136,
    height,
    alt: false,
    shift: false,
    ctrl: false,
  };
  ui.handleMouse({ ...event, width: 135 });
  expect(m.position).not.toBe(hit.position);
  ui.handleMouse(event);
  expect(m.position).toBe(hit.position);
  ui.handleInput("r");
  expect(replies).toEqual([]);
  draw();
  ui.handleMouse(event);
  expect(m.state.hive.marks.size).toBe(1);
  key("c");
  const index = m.rows[m.position];
  key("r");
  expect(replies).toEqual([`r:${index}`]);
});
test("hive fits deep, narrow, empty, light and dark layouts without clipping controls", () => {
  const { m, ui } = demo(171);
  try {
    for (const light of [false, true]) {
      setPalette(light, [0, 222, 202]);
      for (const [width, height] of [
        [34, 14],
        [42, 22],
        [84, 42],
        [85, 14],
        [106, 28],
        [136, 42],
        [208, 62],
      ] as const) {
        checkScreen(m, ui, width, height);
      }
    }
  } finally {
    setPalette(false, tangerine);
  }
});

function checkScreen(
  m: InspectorModel,
  ui: Inspector,
  width: number,
  height: number,
) {
  for (const query of ["", "not present"]) {
    m.state.query = query;
    m.refresh();
    const rows = ui.view.render(m, width, height);
    expect(rows).toHaveLength(height);
    expect(rows.every((r) => visibleWidth(r) === width)).toBe(true);
    expect(plain(required(rows.at(-2)))).toContain("b List");
    if (query) {
      expect(ui.view.cells).toHaveLength(0);
      expect(rows.map(plain).join("\n")).toContain("No matches");
    } else {
      expect(ui.view.cells.length).toBeGreaterThan(0);
    }
    if (monochrome) {
      expect(rows.join("")).toBe(rows.map(plain).join(""));
    }
  }
}

test("image tokens belong to the attachment, not the parent; private shells contribute zero", () => {
  const text = { type: "text" as const, text: "test" };
  const manager = state([
    { ...user, content: [text, picture] },
    stop,
    user,
    {
      role: "bashExecution",
      command: "pwd",
      output: "local",
      timestamp: 1,
      exitCode: 0,
      cancelled: false,
      truncated: false,
      excludeFromContext: true,
    },
  ]);
  const data = snapshot(context(), readView(manager), "test");
  expect(data.entries.find((e) => e.picture)?.tokens).toBe(1200);
  expect(data.entries.find((e) => e.role === "user" && !e.latest)?.tokens).toBe(
    1,
  );
  expect(data.entries[0]).toMatchObject({ role: "Private !!", tokens: 0 });
});
test("wheel moves whole rows, search arrows exit typing, and marking all cannot write", () => {
  const { ui, m, key, replies, draw } = demo(125);
  const height = ui.render(136).length;
  key("g");
  ui.handleMouse({
    type: "wheel",
    button: "none",
    x: 5,
    y: 7,
    width: 136,
    height,
    screenX: 5,
    screenY: 7,
    ctrl: false,
    alt: false,
    shift: false,
    wheelDelta: 2,
  });
  const g = layout(136, height, false, true);
  expect(m.position).toBe(2 * hiveGrid(g.list, g.count, 125).columns);
  key("/");
  for (const ch of "Verify") {
    key(ch);
  }
  const previous = m.position;
  key("\u001b[C");
  expect(m.editing).toBe(false);
  expect(m.position).toBe(previous + 1);
  key("a");
  expect(m.state.hive.marks.size).toBe(m.rows.length);
  expect(draw()).toContain(`${m.rows.length} marked`);
  key("u");
  expect(replies).toEqual([]);
  expect(key("b")).toContain("marks cleared");
});

test("Hive reserves the wider pane for content without shrinking stacked or expanded previews", () => {
  expect(layout(84, 44, false, true)).toMatchObject({
    stacked: true,
    detailWidth: 82,
  });
  expect(layout(136, 42, false, true)).toMatchObject({
    list: 44,
    detailWidth: 89,
  });
  expect(layout(208, 42, false, true)).toMatchObject({
    list: 44,
    detailWidth: 161,
  });
  expect(layout(108, 44, true, true)).toMatchObject({
    list: 0,
    detailWidth: 106,
  });
  const { ui, m } = demo(394);
  const entry = required(m.entry);
  entry.body =
    "A long line of preview text fits without wrapping at 108 columns";
  entry.role = "user";
  entry.command = "";
  entry.latest = true;
  const rows = ui.view.render(m, 108, 44).map(plain);
  expect(rows[5]).toContain("Latest turn");
  expect(rows.join("\n")).toContain(entry.body);
});

test("the 108×44 spectrum fits 394 entries with independent click targets and space above and below", () => {
  const { ui, m } = demo(394);
  m.select(91);
  const rows = ui.view.render(m, 108, 44).map(plain);
  const { list, detailWidth } = layout(108, 44, false, true);
  expect(list).toBe(36);
  expect(detailWidth).toBe(69);
  expect(required(rows[3]).indexOf("┬")).toBe(list + 1);
  expect(ui.view.cells).toHaveLength(394);
  expect(rows.every((row) => visibleWidth(row) === 108)).toBe(true);
  expect(
    required(rows[6])
      .slice(1, list + 1)
      .trim(),
  ).toBe("");
  expect(
    required(rows[36])
      .slice(1, list + 1)
      .trim(),
  ).toBe("");
  const hits = ui.view.cells;
  const first = required(hits[0]);
  expect(required(hits[1]).x).toBe(first.x + 1);
  expect(required(hits.find((hit) => hit.y !== first.y)).y).toBe(first.y + 1);
  if (!monochrome) {
    expect(
      required(rows[first.y])
        .slice(1, list + 1)
        .trim(),
    ).toBe("");
  }
  expect(
    hits.every(({ x, y, position }) => ui.view.cellAt(x, y) === position),
  ).toBe(true);
  expect(new Set(hits.map(({ x, y }) => `${x}:${y}`)).size).toBe(394);
  expect(rows.join("\n")).toContain("394 cells");
  expect(rows[39]).toContain("Shell ");
  expect(rows[39]).toContain("Chat ");
});

test("strip and percentages share category filters, preserve stable slots and never submit edits", () => {
  const { ui, m, draw, replies, key } = demo(45);
  const height = ui.render(136).length;
  const slots = m.state.hive.slots.slice();
  function click(x: number, y: number) {
    ui.handleMouse({
      type: "click",
      button: "left",
      x,
      y,
      screenX: x,
      screenY: y,
      width: 136,
      height,
      ctrl: false,
      shift: false,
      alt: false,
    });
    return draw();
  }
  const bar = height - 6;
  expect(ui.view.hit(1, bar)).toBeUndefined();
  expect(click(2, bar)).toContain("[Shell]");
  expect(m.rows.every((i) => m.snapshot.entries[i]?.role === "Bash")).toBe(
    true,
  );
  expect(click(2, bar + 1)).toContain("[All]");
  const label = required(draw().split("\n")[bar + 1]);
  expect(click(label.indexOf("Chat"), bar + 1)).toContain("[Chat]");
  expect(draw()).toContain("Chat 100%");
  expect(m.state.hive.slots).toEqual(slots);
  key("a");
  expect(click(2, bar)).toContain("[All]");
  expect(draw()).toContain("Chat 100%");
  key("c");
  expect(draw()).toContain("Shell ");
  expect(replies).toEqual([]);
});

test("dimensions fade nonmatches without moving matches or changing capacity", () => {
  const { ui, m } = demo(394);
  m.snapshot.percent = 93;
  const draw = () => ui.view.render(m, 108, 44);
  const initial = draw();
  expect(plain(required(initial[1]))).toMatch(/█ 93% │$|░ 93% │$/u);
  const hits = ui.view.cells.slice();
  const shell = required(
    hits.find(
      (hit) =>
        m.snapshot.entries[required(m.rows[hit.position])]?.role === "Bash",
    ),
  );
  const others = required(
    hits.find(
      (hit) =>
        m.snapshot.entries[required(m.rows[hit.position])]?.role !== "Bash",
    ),
  );
  m.filter(m.tabs.indexOf("Shell"));
  const filtered = draw();
  expect(ui.view.cellAt(shell.x, shell.y)).toBeDefined();
  expect(ui.view.cellAt(others.x, others.y)).toBeUndefined();
  expect(filtered[others.y]).not.toEqual(initial[others.y]);
  expect(plain(required(filtered[1]))).toMatch(/█ 93% │$|░ 93% │$/u);
  m.snapshot.percent = null;
  expect(plain(required(draw()[1]))).not.toContain("%");
});

test("each cell has an exact hit, hjkl mirrors arrows and b returns to the list", () => {
  const { ui, m, key } = demo(80);
  key("g");
  const hit = required(ui.view.cells[0]);
  expect(ui.view.cellAt(hit.x, hit.y)).toBe(0);
  expect(ui.view.cellAt(hit.x + 1, hit.y)).toBe(1);
  expect(ui.view.cellAt(hit.x - 1, hit.y)).toBeUndefined();
  key("l");
  expect(m.position).toBe(1);
  key("h");
  expect(m.position).toBe(0);
  key("j");
  expect(m.position).toBe(required(ui.view.cellAt(hit.x, hit.y + 1)));
  key("k");
  expect(m.position).toBe(0);
  expect(m.mapping).toBe(true);
  key("b");
  expect(m.mapping).toBe(false);
  key("h");
  expect(m.mapping).toBe(false);
});
test("Editable isolates actionable entries and marking only compares them", () => {
  const { m, key, replies } = demo(60);
  key("f");
  expect(m.tab).toBe("Editable");
  expect(m.rows.length).toBeGreaterThan(0);
  expect(
    m.rows.every((i) => m.snapshot.entries[i]?.actions.includes("d")),
  ).toBe(true);
  expect(m.entry).toBeUndefined();
  key("g");
  expect(key(" ")).toContain("Compare only");
  key("d");
  expect(replies).toEqual([]);
  key("c");
  const index = m.rows[m.position];
  key("d");
  expect(replies).toEqual([`d:${index}`]);
});

test("marker estimates sum to Pi's rounded total without taking tokens from surviving text", () => {
  for (const value of ["", "x", "abcde"]) {
    const text = { type: "text" as const, text: value };
    const manager = state([
      { ...user, content: [text, picture, picture, picture, picture] },
      stop,
      user,
      stop,
    ]);
    const row = required(readView(manager).rows[0]);
    for (const i of [1, 2, 3, 4]) {
      manager.append({
        type: "custom",
        customType: kind,
        data: required(imageTarget(row, i, true)),
      });
    }
    const view = readView(manager);
    const { entries } = snapshot(context(), view, "hive");
    expect(entries.find((e) => e.role === "user" && !e.latest)?.tokens).toBe(
      estimateTokens({ ...user, content: [text] }),
    );
    expect(entries.filter((e) => e.picture && e.omitted)).toHaveLength(4);
    expect(entries.reduce((n, e) => n + required(e.tokens), 0)).toBe(
      projectedRows(
        view,
        view.rows.map((r) => r.message),
      ).reduce((n, r) => n + estimateTokens(r.message), 0),
    );
  }
});
test("a short stacked Hive shows the focused cost and active heat", () => {
  const { m, ui, key } = demo(1);
  const entry = required(m.entry);
  entry.tokens = 5;
  entry.originalTokens = 200;
  const screen = () => ui.view.render(m, 72, 14).map(plain).join("\n");
  expect(screen()).toContain("Working ~5");
  key("t");
  expect(screen()).toContain("Original ~200");
});
