import { expect, test } from "bun:test";
import {
  stripTerminalSequences as plain,
  visibleWidth,
} from "@earendil-works/pi-tui";
import { readSnapshot } from "../src/context/inspector.ts";
import type { Entry, Snapshot } from "../src/context/inspector.ts";
import { Inspector, inspectorHost } from "../tui/inspector.ts";
import { InspectorModel, bookmark } from "../tui/inspector-model.ts";
import { fixture } from "./session-fixture.ts";
import { required } from "./required.ts";

const note: Entry = {
  id: "A",
  role: "user",
  title: "Gauge note",
  body: "Gauge A",
  time: 0,
  bytes: 7,
  summary: "",
  command: "",
  actions: "",
  omitted: false,
};
const shell: Entry = {
  ...note,
  id: "X",
  role: "Bash",
  title: "Gauge echo",
  command: "true",
  body: "Zinc",
  actions: "d",
};
const long: Entry = {
  ...note,
  id: "B",
  title: "Gauge log",
  body: Array.from(
    { length: 60 },
    (_, i) => `Station ${i}: ${"shore ".repeat(11)}`,
  ).join("\n"),
};
const data: Snapshot = {
  entries: [note, shell, long],
  token: "t",
  proposal: "",
  usage: "",
  percent: null,
  undo: true,
};
function open(snapshot = data, state = bookmark("t")) {
  const model = new InspectorModel(snapshot, state);
  const answers: Array<string> = [];
  const ui = new Inspector(fixture().client.ui, model, (v) => answers.push(v));
  const draw = (width = 108) => ui.render(width).map(plain).join("\n");
  function key(k: string, width = 108) {
    if (k === "esc") {
      ui.escape();
    } else {
      ui.handleInput(k);
    }
    return draw(width);
  }
  function click(label: string) {
    const lines = draw().split("\n");
    const y = lines.findIndex((l) => l.includes(label));
    const line = required(lines[y]);
    const x = visibleWidth(line.slice(0, line.indexOf(label))) + 1;
    ui.handleMouse({
      type: "click",
      button: "left",
      x,
      y,
      width: 108,
      height: lines.length,
      screenX: x,
      screenY: y,
      ctrl: false,
      shift: false,
      alt: false,
    });
    return draw();
  }
  draw();
  return { model, draw, key, click, answers };
}
for (const mouse of [false, true]) {
  test(`Back starts fresh after reaching All on another row (${mouse ? "mouse" : "keys"})`, () => {
    const { model, key, click, draw } = open();
    const commands = () => (mouse ? click("Commands") : key("\t"));
    commands();
    if (mouse) {
      click("Gauge echo");
      click("All");
    } else {
      key("j");
      key("\u001b[Z");
    }
    expect(model.entry?.id).toBe("X");
    expect(model.canBack).toBe(false);
    if (mouse) {
      click("Gauge log");
    } else {
      key("j");
    }
    key("\u001b[6~");
    const before = draw();
    expect(model.state.offset).toBeGreaterThan(0);
    commands();
    if (mouse) {
      click("Backspace Back");
    } else {
      key("\u007f");
    }
    expect(model.entry?.id).toBe("B");
    expect(draw()).toBe(before);
  });
  test(`search requires choosing the new target (${mouse ? "mouse" : "keys"})`, () => {
    const { model, key, click, answers } = open();
    key("/");
    key("z");
    expect(model.hidden).toBe(true);
    key("\r");
    for (const k of "sedru") {
      key(k);
    }
    expect(answers).toEqual([]);
    key("/");
    if (mouse) {
      click("Gauge echo");
    } else {
      key("\u001b[B");
    }
    expect(model.editing).toBe(false);
    expect(model.entry?.id).toBe("X");
    key("d");
    expect(answers).toEqual(["d:1"]);
  });
}
test("search keeps the selected shared match and never substitutes a newer editable hit", () => {
  const { model, key, answers } = open({
    ...data,
    entries: [shell, { ...shell, id: "Y" }],
  });
  key("G");
  for (const ch of "/gauge\r") {
    key(ch);
    expect(model.entry?.id).toBe("Y");
  }
  key("d");
  expect(answers).toEqual(["d:1"]);
});
test("cancel a no-match search after matching prefixes without losing the reading position", () => {
  const { model, key, draw } = open();
  key("G");
  key("\u001b[6~");
  const before = draw();
  for (const ch of "/zebra") {
    key(ch);
  }
  expect(model.rows).toHaveLength(0);
  key("esc");
  expect(model.canBack).toBe(false);
  expect(draw()).toBe(before);
});
test("Back after reading another entry at a new width reflows the saved passage", () => {
  const { model, key, draw } = open();
  key("G");
  key("v");
  key("\u001b[6~");
  key("\u001b[6~");
  const before = draw();
  const station = required(before.match(/Station \d+:/)?.[0]);
  key("\t");
  key("j");
  expect(model.entry?.id).toBe("X");
  draw(56);
  expect(key("\u007f", 56)).toContain(station);
  expect(model.entry?.id).toBe("B");
  expect(draw()).toBe(before);
});
test("post-edit hidden target offers Show selection, not an implicit undo or neighbor", () => {
  const state = bookmark("t");
  state.id = "X";
  state.filter = 5;
  const { model, key, draw, answers } = open(
    {
      ...data,
      entries: [shell, { ...shell, id: "Y", omitted: true, actions: "r" }],
    },
    state,
  );
  expect(draw(56)).toContain("Backspace Show selection");
  key("u");
  key("r");
  expect(answers).toEqual([]);
  key("\u007f");
  expect(model.entry?.id).toBe("X");
  expect(draw()).toContain("u Undo");
  key("u");
  expect(answers).toEqual(["undo"]);
});
test("old snapshots distinguish checkpoint and branch summaries, with protection explained on expansion", () => {
  const { entries, ...meta } = data;
  for (const role of [
    "compactionSummary",
    "branchSummary",
    "user",
    "assistant",
    "custom",
  ]) {
    const snapshot = required(
      readSnapshot([
        JSON.stringify(meta),
        JSON.stringify({ ...entries[0], role }),
      ]),
    );
    const { draw, key } = open(snapshot);
    expect(draw()).toContain(
      role.endsWith("Summary") ? "Working: Summary" : "Working: Included",
    );
    expect(draw()).not.toContain("~0 tokens");
    expect(key("\r")).toContain("│ Protected  u Undo last edit");
  }
});
test("a matching prefix followed by no results and a resize restores the old reading anchor", () => {
  const { key, draw } = open();
  key("G");
  key("v");
  key("\u001b[6~");
  key("\u001b[6~");
  const before = draw();
  const station = required(before.match(/Station \d+:/)?.[0]);
  for (const ch of "/sho") {
    key(ch);
  }
  draw(56);
  key("x", 56);
  expect(key("esc", 56)).toContain(station);
  expect(draw()).toBe(before);
});
test("Hive search hides editable neighbors until an arrow explicitly selects a cell", () => {
  const { model, key, answers } = open();
  key("b");
  key("/");
  key("z");
  key("\r");
  expect(model.hidden).toBe(true);
  key("d");
  expect(answers).toEqual([]);
  key("\u001b[C");
  expect(model.entry?.id).toBe("X");
  key("d");
  expect(answers).toEqual(["d:1"]);
});

test("ignored Tab in search does not capture a stale Back destination", () => {
  const { model, key, draw } = open();
  key("/");
  key("\t");
  key("\r");
  expect(model.canBack).toBe(false);
  key("G");
  key("\u001b[6~");
  const before = draw();
  expect(model.state.offset).toBeGreaterThan(0);
  key("\t");
  expect(model.hidden).toBe(true);
  expect(key("\u007f")).toBe(before);
});

test("Esc restores the reading anchor after resize when only a neighbor matches", () => {
  const { model, key, draw } = open({
    ...data,
    entries: [note, { ...shell, body: "shore zinc" }, long],
  });
  key("G");
  key("v");
  key("\u001b[6~");
  key("\u001b[6~");
  const before = draw();
  const station = required(before.match(/Station \d+:/)?.[0]);
  for (const ch of "/sho") {
    key(ch);
  }
  expect(model.entry?.id).toBe("B");
  key("z");
  expect(model.hidden).toBe(true);
  expect(model.rows).toEqual([1]);
  draw(160);
  expect(key("esc", 160).match(/Station \d+:/)?.[0]).toBe(station);
  expect(draw()).toBe(before);
});

function trip(hive: boolean) {
  const { client } = fixture();
  const host = inspectorHost(client.ui, () => {});
  const sent: Array<string> = [];
  function select(...options: Array<object>) {
    return host.select(
      options.map((o) => JSON.stringify(o)),
      (reply) => sent.push(reply),
    );
  }
  const { entries, ...meta } = data;
  const first = required(select({ ...meta, history: true }, ...entries));
  if (!("model" in first)) {
    throw Error("Expected inspector");
  }
  const draw = (width = 108) => first.render(width).map(plain).join("\n");
  const key = (s: string) => {
    first.handleInput(s);
    return draw();
  };
  draw();
  key("G");
  key("v");
  key("\u001b[6~");
  const initial = key("\u001b[6~");
  if (hive) {
    key("b");
    key(" ");
    key("z");
  }
  for (const k of "/gauge\r") {
    key(k);
  }
  if (hive) {
    key("m");
  } else {
    key("\t");
    key("j");
  }
  const before = draw();
  key("H");
  host.clear();
  const packet = {
    page: "history",
    parent: "t",
    token: "chart",
    series: {
      samples: [
        { input: 42, change: null, edit: false, checkpoint: false, link: null },
      ],
      pending: { edit: false, checkpoint: false },
    },
  };
  return { sent, host, select, first, initial, before, packet };
}
for (const hive of [true, false]) {
  test(`History restores ${hive ? "Hive marks and query" : "List detour and reading"} through resize with fresh action callback`, () => {
    const { sent, host, select, first, initial, before, packet } = trip(hive);
    expect(sent).toEqual([`history:t:${JSON.stringify(first.model.rows)}`]);
    expect(first.model.rows).toHaveLength(1);
    const page = required(select(packet));
    const text = page.render(56).join("\n");
    expect(text).toContain("search");
    expect(text).not.toContain("gauge");
    for (const key of ["y", "d", "s", "e", "u", "r", "v", "\r"]) {
      page.handleInput(key);
      page.render(56);
    }
    expect(sent).toHaveLength(1);
    expect(host.escape()).toBe(true);
    expect(sent[1]).toBe("back:chart");
    host.clear();
    const resumed = required(select({ page: "resume", token: "t" }));
    if (!("model" in resumed)) {
      throw Error("Expected resume");
    }
    expect(resumed.model).toBe(first.model);
    resumed.render(56);
    expect(resumed.render(108).map(plain).join("\n")).toBe(before);
    if (hive) {
      expect(resumed.model.state.hive.marks.size).toBe(1);
      expect(resumed.model.tab).toBe("Marked");
    } else {
      resumed.handleInput("\u007f");
      const station = required(initial.match(/Station \d+:/)?.[0]);
      expect(resumed.render(56).join("\n")).toContain(station);
      expect(resumed.render(108).map(plain).join("\n")).toBe(initial);
    }
  });
}
test("wrong resume identity and reordered pages discard the suspended selection", () => {
  const a = trip(false);
  expect(a.select({ page: "resume", token: "t" })).toBeUndefined();
  expect(a.select(a.packet)).toBeUndefined();
  const b = trip(false);
  required(b.select(b.packet)).render(108);
  b.host.escape();
  b.host.clear();
  expect(b.select({ page: "resume", token: "bad" })).toBeUndefined();
  expect(b.select({ page: "resume", token: "t" })).toBeUndefined();
});
for (const hive of [false, true]) {
  test(`History is a gated view control in ${hive ? "Hive" : "List"}`, () => {
    for (const history of [false, true]) {
      const { key, draw, click, answers, model } = open({ ...data, history });
      if (hive) {
        key("b");
      }
      for (const w of [34, 56, 64, 108, 115]) {
        const rows = draw(w).split("\n");
        const line = required(rows.at(-2));
        expect(line.includes("H History")).toBe(history);
        expect(line).toContain(hive ? "b List" : "b Hive");
        expect(required(rows.at(-1))).not.toContain("H History");
      }
      if (history) {
        click("H History");
        expect(answers).toEqual([`history:t:${JSON.stringify(model.rows)}`]);
      } else {
        key("H");
        expect(answers).toEqual([]);
      }
    }
  });
}
test("view shortcuts stay exposed around 80 columns", () => {
  for (const w of [79, 80, 81]) {
    const { draw, key } = open({ ...data, history: true });
    const nav = () => required(draw(w).split("\n").at(-2));
    expect(nav()).toMatch(
      /b Hive.*H History.*Tab Filter.*Search.*Enter Expand.*Esc Close/,
    );
    key("b", w);
    expect(nav()).toMatch(/b List.*H History.*t Original.*Search.*Esc List/);
    key(" ", w);
    expect(nav()).toMatch(/t Original.*Search.*Esc Unmark/);
  }
});
