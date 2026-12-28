import { expect, test } from "bun:test";
import {
  stripTerminalSequences as plain,
  visibleWidth,
} from "@earendil-works/pi-tui";
import type { TuiMouseEvent } from "@earendil-works/pi-tui";
import { snapshot } from "../src/context/picker.ts";
import { readView } from "../src/context/projection.ts";
import { Inspector } from "../tui/inspector.ts";
import {
  drawRow,
  fitRow,
  moveCell,
  note,
  press,
  relabel,
  rowHits,
  scrollPreview,
} from "../tui/inspector-controls.ts";
import { bookmark, InspectorModel } from "../tui/inspector-model.ts";
import { assistant, result, state, stop, user } from "./context-fixture.ts";
import { context } from "./pi-fixture.ts";
import { required } from "./required.ts";
import { fixture } from "./session-fixture.ts";

const wide = 160;
const narrow = 34;
function model() {
  const body = "line\n".repeat(160);
  const manager = state([
    user,
    assistant,
    { ...result, content: [{ type: "text", text: body }] },
    stop,
    user,
    stop,
  ]);
  const data = snapshot(context(), readView(manager), "test");
  const m = new InspectorModel(data, bookmark("test"));
  m.select(3);
  return { m, entry: required(m.entry) };
}
function leftClick(
  x: number,
  y: number,
  width: number,
  height: number,
): TuiMouseEvent {
  return {
    type: "click",
    button: "left",
    x,
    y,
    width,
    height,
    screenX: x,
    screenY: y,
    ctrl: false,
    shift: false,
    alt: false,
  };
}
function sample() {
  const { m, entry } = model();
  const { client } = fixture();
  const answers: Array<string> = [];
  const ui = new Inspector(
    client.ui,
    m,
    (value) => answers.push(value),
    () => answers.push("closed"),
  );
  const height = client.ui.terminal.rows;
  const primary = height - 3;
  const secondary = height - 2;
  const row = (width: number, y: number) => plain(ui.render(width)[y] ?? "");
  function clickAt(x: number, y: number, width: number) {
    ui.handleMouse(leftClick(x, y, width, height));
    ui.render(width);
  }
  // Click the last cell of the displayed text.
  function click(text: string, width: number, y: number) {
    const shown = row(width, y);
    const at = shown.indexOf(text);
    expect(at).toBeGreaterThanOrEqual(0);
    clickAt(visibleWidth(shown.slice(0, at + text.length)) - 1, y, width);
  }
  function reachable(width: number, y: number) {
    ui.render(width);
    const found = new Set<number | string>();
    for (let x = 0; x < width; x++) {
      const action = ui.view.hit(x, y);
      if (action !== undefined) {
        found.add(action);
      }
    }
    return [...found];
  }
  return {
    m,
    ui,
    entry,
    answers,
    primary,
    secondary,
    row,
    clickAt,
    click,
    reachable,
  };
}

test("clicking each List control does what its key does", () => {
  const { m, click, answers, primary, secondary } = sample();
  click("Write summary", wide, primary);
  click("Omit", wide, primary);
  expect(answers).toEqual(["e:3", "d:3"]);
  click("^N", wide, secondary);
  expect(m.state.offset).toBe(1);
  click("^P", wide, secondary);
  expect(m.state.offset).toBe(0);
  click("↑", wide, secondary);
  expect(m.position).toBe(2);
  click("↓ Select", wide, secondary);
  expect(m.position).toBe(3);
  click("z Sort", wide, secondary);
  expect(m.state.largest).toBe(true);
  click("z Sort", wide, secondary);
  expect(m.position).toBe(3);
  click("Search", wide, secondary);
  expect(m.editing).toBe(true);
  click("Clear", wide, primary);
  expect(m.editing).toBe(false);
  click("Help", wide, secondary);
  expect(m.help).toBe(true);
  click("Esc Back", wide, secondary);
  click("Expand", wide, secondary);
  expect(m.state.expanded).toBe(true);
  click("[ ", wide, secondary);
  expect(m.position).toBe(2);
  click("Previous / next", wide, secondary);
  expect(m.position).toBe(3);
  click("formatted", wide, secondary);
  expect(m.state.raw).toBe(true);
  click("Esc List", wide, secondary);
  expect(answers).toEqual(["e:3", "d:3"]);
  click("Close", wide, secondary);
  expect(answers.pop()).toBe("closed");
});

test("Hive heat keeps its neighbors in place and hjkl letters move separately", () => {
  const { m, click, clickAt, row, reachable, secondary } = sample();
  click("b Hive", wide, secondary);
  expect(m.mapping).toBe(true);
  const original = row(wide, secondary);
  click("t Original", wide, secondary);
  expect(m.state.hive.original).toBe(true);
  const working = row(wide, secondary);
  expect(working.indexOf("z Sort")).toBe(original.indexOf("z Sort"));
  expect(working).toContain("t Working   z Sort");
  expect(reachable(wide, secondary)).toContain("z");
  click("z Sort", wide, secondary);
  expect(m.state.largest).toBe(true);
  click("z Sort", wide, secondary);
  const x = working.indexOf("hjkl");
  const at = m.position;
  clickAt(x, secondary, wide);
  expect(m.position).toBe(at - 1);
  clickAt(x + 3, secondary, wide);
  expect(m.position).toBe(at);
  clickAt(x + "hjkl Move".length - 1, secondary, wide);
  expect(m.position).toBe(at);
});

test("an action dropped at narrow width has no hit area, and a shorter label keeps its action", () => {
  const { m, entry, click, row, reachable, answers, primary } = sample();
  entry.actions = "sed";
  m.snapshot.undo = true;
  expect(reachable(wide, primary)).toEqual(["s", "e", "d", "u"]);
  expect(row(narrow, primary)).toContain("s Summarize  e Write  d Omit");
  expect(reachable(narrow, primary)).toEqual(["s", "e", "d"]);
  click("Write", narrow, primary);
  expect(answers).toEqual(["e:3"]);
  m.state.hive.marks.add(entry.id);
  expect(row(wide, primary)).toContain("Clear marks to edit");
  expect(reachable(wide, primary)).toEqual([]);
  expect(answers).toEqual(["e:3"]);
});

test("protected, hidden and draft states offer only their own controls", () => {
  const { m, entry, click, reachable, answers, primary, secondary } = sample();
  entry.actions = "";
  m.state.expanded = true;
  for (const width of [narrow, wide]) {
    expect(reachable(width, primary)).toEqual(width === wide ? ["y"] : []);
  }
  m.state.expanded = false;
  m.select(0);
  m.filter(1);
  expect(m.hidden).toBe(true);
  expect(reachable(wide, primary)).toEqual(["up", "down", "backspace"]);
  click("Backspace Back", wide, primary);
  expect(m.position).toBe(0);
  m.snapshot.proposal = "Draft";
  for (const width of [narrow, wide]) {
    expect(reachable(width, primary)).toEqual(["a", "e", "g"]);
    expect(reachable(width, secondary)).toEqual(["up", "down", "escape"]);
  }
  click("confirmation", wide, primary);
  expect(answers).toEqual(["a"]);
});

test("notices, search and preview text never become footer controls", () => {
  const { m, entry, row, clickAt, reachable, answers, secondary } = sample();
  const lure = "d Omit  Esc Close  a Continue";
  entry.body = lure;
  m.notice = lure;
  expect(row(wide, secondary)).toContain(lure);
  expect(reachable(wide, secondary)).toEqual([]);
  clickAt(4, secondary, wide);
  expect(answers).toEqual([]);
  m.notice = "";
  m.state.query = lure;
  m.editing = true;
  expect(reachable(wide, secondary)).toEqual([]);
});

test("actions are independent of wording, spacing and position", () => {
  const omit = press("d", "d", "Omit");
  const renamed = { ...relabel(omit, "Esc  Close   now "), key: "Delete" };
  const row = [note("Enter  a  Esc Close"), renamed, scrollPreview, moveCell];
  const text = plain(drawRow(row));
  const at = (label: string) => 2 + visibleWidth(text.split(label)[0] ?? "");
  expect(rowHits(row, 2)).toEqual([
    { x: at("Delete"), end: at("  ^N"), action: "d" },
    { x: at("^N"), end: at("^P"), action: "ctrl+n" },
    { x: at("^P"), end: at("  hjkl"), action: "ctrl+p" },
    { x: at("hjkl"), end: at("jkl"), action: "left" },
    { x: at("jkl"), end: at("kl"), action: "down" },
    { x: at("kl"), end: at("l Move"), action: "up" },
    { x: at("l Move"), end: at(" Move"), action: "right" },
  ]);
  expect(rowHits(fitRow(6, row, [omit]), 2)).toEqual([
    { x: 2, end: 8, action: "d" },
  ]);
  expect(fitRow(5, row, [omit])).toEqual([]);
});
