import { initTheme } from "@earendil-works/pi-coding-agent";
import { monochrome } from "../tui/activity.ts";
import { required } from "./required.ts";
import { Preview } from "../tui/inspector-preview.ts";
import { expect, test } from "bun:test";
import {
  stripTerminalSequences as plain,
  visibleWidth,
} from "@earendil-works/pi-tui";
import type { TuiMouseEvent } from "@earendil-works/pi-tui";
import { Inspector } from "../tui/inspector.ts";
import { bookmark, findText, InspectorModel } from "../tui/inspector-model.ts";
import { InspectorView } from "../tui/inspector-view.ts";
import { readSnapshot } from "../src/context/inspector.ts";
import { snapshot } from "../src/context/picker.ts";
import { readView } from "../src/context/projection.ts";
import { fixture } from "./session-fixture.ts";
import { context } from "./pi-fixture.ts";
import {
  user,
  assistant,
  call,
  result,
  stop,
  state,
} from "./context-fixture.ts";
function sample() {
  const body = `HELLO\n${"line\n".repeat(160)}FIND_THIS_MARK\nLAST`;
  const manager = state([
    user,
    assistant,
    { ...result, content: [{ type: "text", text: body }] },
    stop,
    user,
    stop,
  ]);
  const snapshotData = snapshot(
    context({
      getContextUsage: () => ({
        tokens: 12_000,
        contextWindow: 24_000,
        percent: 50,
      }),
    }),
    readView(manager),
    "test",
  );
  const m = new InspectorModel(snapshotData, bookmark("test"));
  const { client } = fixture();
  const answers: Array<string> = [];
  const ui = new Inspector(client.ui, m, (a) => answers.push(a));
  const screen = () => ui.render(105).map(plain).join("\n");
  screen();
  return { m, ui, answers, screen, height: client.ui.terminal.rows };
}
test("boxed layouts fit the terminal exactly, including stacked and expanded panes", () => {
  const { m } = sample();
  const view = new InspectorView();
  for (const width of [34, 46, 62, 84, 85, 99, 105, 136, 161]) {
    for (const height of [14, 18, 35, 42]) {
      for (const expanded of [true, false]) {
        m.state.expanded = expanded;
        const rows = view.render(m, width, height);
        expect(rows).toHaveLength(height);
        expect(rows.every((row) => visibleWidth(row) === width)).toBe(true);
      }
    }
  }
});
test("local full-text search jumps into output and keeps drafts and new snapshots separate", () => {
  const { ui, m, answers, screen } = sample();
  for (const char of "/FIND_THIS_MARK\rj") {
    ui.handleInput(char);
  }
  expect(screen()).toContain("FIND_THIS_MARK");
  expect(m.rows).toHaveLength(1);
  expect(m.state.offset).toBeGreaterThan(0);
  expect(answers).toEqual([]);
  const again = new InspectorModel(m.snapshot, m.state);
  expect(again.entry?.id).toBe(m.entry?.id);
  expect(again.state.offset).toBe(m.state.offset);
  ui.handleInput("d");
  expect(answers).toEqual(["d:3"]);
  expect(findText("detect background", "bkgnd")).toBeDefined();
  expect(findText("detect background", '"bkgnd"')).toBeUndefined();
  expect(findText("x".repeat(200) + "needle", "need")).toEqual({
    rank: 0,
    start: 200,
    length: 4,
  });
});
test("selection must be drawn before actions and protected entries stay inert", () => {
  const { ui, m, answers, screen } = sample();
  ui.handleInput("d");
  ui.handleInput("z");
  ui.handleInput("d");
  expect(answers).toHaveLength(0);
  expect(screen()).toContain("Working ↓");
  expect(m.entry?.role).toBe("assistant");
  ui.handleInput("g");
  screen();
  expect(m.entry?.role).toBe("Bash");
  ui.handleInput("d");
  expect(answers).toEqual(["d:3"]);
});
test("independent wheel, scrollbar drag, Ctrl+N/P and navigation", () => {
  const { ui, m, screen, height } = sample();
  const mouse = (type: TuiMouseEvent["type"], x: number, y: number) => {
    ui.handleMouse({
      type,
      x,
      y,
      width: 105,
      height,
      button: "left",
      screenX: x,
      screenY: y,
      alt: false,
      ctrl: false,
      shift: false,
      wheelDelta: type === "wheel" ? 1 : 0,
    });
    return screen();
  };
  mouse("wheel", 4, 5);
  expect(m.position).toBe(1);
  mouse("click", 5, 7);
  expect(m.position).toBe(3);
  mouse("wheel", 80, 7);
  expect(m.state.offset).toBe(1);
  ui.handleInput("\u000e");
  screen();
  expect(m.state.offset).toBe(2);
  ui.handleInput("\u0010");
  screen();
  expect(m.state.offset).toBe(1);
  mouse("press", 103, 7);
  expect(mouse("drag", 103, height - 5)).toContain("LAST");
  mouse("release", 103, height - 5);
  expect(m.position).toBe(3);
});
test("invalid snapshot data fails closed and latest Bash is grouped without actions", () => {
  expect(readSnapshot(["{}", "bad"])).toBeUndefined();
  const data = snapshot(
    context(),
    readView(state([user, assistant, result, stop])),
    "test",
  );
  expect(data.entries).toHaveLength(3);
  expect(data.entries[1]).toMatchObject({
    role: "Bash",
    actions: "",
    body: "ONE",
    command: "echo 1",
  });
});

test("visibility and editing permission stay pinned when the original scrolls", () => {
  const { m, screen, ui } = sample();
  expect(screen()).toContain("Working: Included");
  expect(screen()).toContain("Protected");
  m.select(3);
  const entry = m.entry;
  if (!entry) {
    throw Error("missing fixture");
  }
  expect(screen()).toContain("Editable");
  Object.assign(entry, { omitted: true, actions: "r" });
  ui.handleInput("\u001b[F");
  const end = screen();
  expect(end).toContain("LAST");
  expect(end).toContain("Working: Omitted");
  expect(end).toContain("Restorable");
  Object.assign(entry, { omitted: false, actions: "", role: "Private !!" });
  expect(screen()).toContain("Local only");
  expect(screen()).toContain("Protected");
});

test("expanded arrows scroll the selected entry; Esc restores the filtered list before clearing search", () => {
  const { m, ui, screen } = sample();
  for (const key of "/HELLO\rj\r") {
    ui.handleInput(key);
  }
  const id = m.entry?.id;
  screen();
  const initial = m.state.offset;
  ui.handleInput("\u001b[B");
  screen();
  expect(m.state.offset).toBe(initial + 1);
  expect(m.entry?.id).toBe(id);
  expect(ui.escape()).toBe(true);
  expect(m.state.expanded).toBe(false);
  expect(m.state.query).toBe("HELLO");
  expect(ui.escape()).toBe(true);
  expect(m.state.query).toBe("");
  expect(m.entry?.id).toBe(id);
  ui.handleInput("\r");
  ui.handleInput("[");
  expect(m.position).toBe(2);
});

test("compact help scrolls and search shows only relevant hints and one recovery action", () => {
  const { m, ui } = sample();
  const view = new InspectorView();
  const narrow = () => view.render(m, 34, 14).map(plain).join("\n");
  ui.handleInput("?");
  expect(narrow()).toContain("Browse entries");
  ui.handleInput("\u001b[F");
  expect(narrow()).toContain("erase history");
  ui.escape();
  for (const key of "/zzz") {
    ui.handleInput(key);
  }
  const empty = narrow();
  expect(empty).toContain("No matches in All");
  expect(empty).toContain("Esc to clear search");
  expect(empty).not.toMatch(/No entries|0\/0|Expand|Sort|Tab Filter/);
  ui.handleInput("\r");
  expect(narrow()).toContain("Esc Clear");
  ui.escape();
  expect(m.rows.length).toBe(5);
});

test("draft and summary show the actual text at minimum size; draft scroll cannot change target", () => {
  const { m, ui, answers } = sample();
  m.select(3);
  const e = m.entry;
  if (!e) {
    throw Error("missing fixture");
  }
  e.summary = "Lint passed";
  e.actions = "edr";
  const view = new InspectorView();
  const render = () => view.render(m, 34, 14).map(plain).join("\n");
  const saved = render();
  expect(saved).toContain("Command + summary");
  expect(saved).toContain("Lint passed");
  e.summary = "";
  m.snapshot.proposal = "Draft result. ".repeat(20);
  const draft = render();
  expect(draft).toContain("Draft result");
  expect(draft).toContain("Esc Cancel");
  expect(draft).toContain("g Regenerate");
  expect(draft).not.toContain("...");
  ui.handleInput("j");
  render();
  expect(m.state.offset).toBe(1);
  expect(m.entry).toBe(e);
  ui.handleInput("d");
  expect(answers).toEqual([]);
});

test("search reveals wrapped hits, single-line hits and the typing caret at 34×14", () => {
  for (const prefix of ["", "x".repeat(25)]) {
    const { ui, m } = sample();
    const data = m.snapshot;
    const target = data.entries[3];
    if (!target) {
      throw Error("Missing entry");
    }
    target.body = `${"before\n".repeat(100)}${prefix}FIND_THIS_MARK\n${"after\n".repeat(100)}`;
    const model = new InspectorModel(data, bookmark("test"));
    model.state.query = "FIND_THIS_MARK";
    model.refresh();
    const view = new InspectorView();
    const rows = view.render(model, 34, 14).map(plain);
    expect(rows.slice(8, 10).join("").replaceAll(/[┃│ ]/g, "")).toContain(
      "FIND_THIS_MARK",
    );
    for (const ch of "/" + "猫".repeat(50) + "tail") {
      ui.handleInput(ch);
    }
    expect(view.render(m, 34, 14).map(plain).join("\n")).toContain("tail▏");
  }
});

test("tab and search hit areas follow the rendered labels, including narrow layouts", () => {
  const { m, ui, height } = sample();
  const click = (label: string, width: number, y = 2) => {
    const row = plain(ui.render(width)[y] ?? "");
    const at = row.indexOf(label);
    expect(at).toBeGreaterThanOrEqual(0);
    const x = visibleWidth(row.slice(0, at + label.length)) - 1;
    ui.handleMouse({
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
    });
  };
  click("Conversation", 136);
  expect(m.state.filter).toBe(2);
  const oldID = m.state.id;
  click("Commands", 136);
  click("Backspace Back", 136, height - 3);
  expect(m.entry?.id).toBe(oldID);
  click("Omitted", 136);
  expect(m.state.filter).toBe(5);
  expect(m.entry).toBeUndefined();
  click("All", 136);
  expect(m.state.filter).toBe(0);
  click("Search", 136);
  expect(m.editing).toBe(true);
  for (const ch of "HELLO") {
    ui.handleInput(ch);
  }
  click("Commands", 136);
  expect(m.editing).toBe(false);
  expect(m.state.query).toBe("HELLO");
  expect(m.hidden).toBe(true);
  ui.handleInput("j");
  expect(m.entry?.role).toBe("Bash");
  click("›", 34);
  expect(m.state.filter).toBe(2);
  click("HELLO", 34);
  expect(m.editing).toBe(true);
});

test("only current left-clicked footer controls can request an action", () => {
  const { m, ui, height, answers } = sample();
  m.select(3);
  const width = 136;
  const y = height - 3;
  const row = plain(ui.render(width)[y] ?? "");
  const x = row.indexOf("Omit");
  expect(x).toBeGreaterThan(0);
  const event: TuiMouseEvent = {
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
  ui.handleMouse({ ...event, button: "right" });
  ui.handleMouse({ ...event, width: 34 });
  ui.handleMouse({ ...event, x: x - 3 });
  ui.handleInput("k");
  ui.handleMouse(event);
  expect(answers).toEqual([]);
  ui.render(width);
  ui.handleMouse(event);
  expect(answers).toEqual([]);
  m.select(3);
  ui.render(width);
  ui.handleMouse(event);
  expect(answers).toEqual(["d:3"]);
});

test("mixed assistant tool calls render scripts as code, not escaped JSON", () => {
  initTheme("dark");
  const command = `python3 - <<'PY'\nfor i in range(3):\n    print("\\n", i)\nPY`;
  const description = "Inspect shortcuts";
  const manager = state([
    {
      ...assistant,
      content: [
        { type: "thinking", thinking: "PRIVATE_REASONING" },
        { ...call, arguments: { command, description, timeout: 10 } },
      ],
    },
  ]);
  const { entries, ...meta } = snapshot(context(), readView(manager), "test");
  const options = [
    JSON.stringify(meta),
    ...entries.map((e) => JSON.stringify(e)),
  ];
  expect(options.join("")).not.toContain("PRIVATE_REASONING");
  const model = new InspectorModel(
    required(readSnapshot(options)),
    bookmark("test"),
  );
  expect(model.entry?.title).toBe(description);
  expect(model.entry?.actions).toBe("");
  const preview = new Preview();
  const render = () => preview.render(model, 100, 40).rows;
  const rows = render();
  const formatted = rows.map(plain).join("\n");
  expect(formatted).toContain(command);
  expect(formatted).toContain('"timeout": 10');
  expect(formatted).not.toContain('"command":');
  const python = required(rows.find((row) => plain(row).startsWith("for i")));
  expect(python !== plain(python)).toBe(!monochrome);
  model.state.query = String.raw`print("\n"`;
  model.refresh();
  expect(model.rows).toHaveLength(1);
  expect(render().map(plain).join("\n")).toContain(command);
  model.state.query = "";
  model.refresh();
  model.state.raw = true;
  expect(render().map(plain).join("\n")).toContain(JSON.stringify(command));
});

test("37 cm survives an empty filter, no-color layout, sort and Hive reflow", () => {
  const { m, answers } = sample();
  const note = required(m.snapshot.entries[1]);
  note.body = Array.from(
    { length: 70 },
    (_, i) => `Point ${i}: 37 cm ${"shore ".repeat(14)}`,
  ).join("\n\n");
  note.title = "Calibration";
  m.snapshot.entries.splice(3, 1);
  const model = new InspectorModel(m.snapshot, bookmark("test"));
  const terminal = new Inspector(fixture().client.ui, model, (value) =>
    answers.push(value),
  );
  const draw = (cols = 108) => terminal.render(cols).map(plain).join("\n");
  draw();
  terminal.handleInput("j");
  draw();
  terminal.handleInput("\u001b[6~");
  const before = draw();
  const offset = model.state.offset;
  expect(offset).toBeGreaterThan(0);
  expect(before).toContain("37 cm");
  terminal.handleInput("\t");
  expect(draw()).toContain("No commands yet");
  terminal.handleInput("\u001b[Z");
  expect(draw()).toBe(before);
  terminal.handleInput("b");
  draw();
  draw(56);
  terminal.handleInput("\r");
  draw(56);
  terminal.escape();
  draw(56);
  terminal.escape();
  expect(draw()).toBe(before);
  expect(model.state.offset).toBe(offset);
  terminal.handleInput("z");
  draw();
  expect(model.entry?.id).toBe(note.id);
  expect(answers).toEqual([]);
});
test("a hidden selection is inert until explicitly selecting a visible row; Back restores the old place", () => {
  const { m, ui, screen, answers } = sample();
  m.snapshot.undo = true;
  ui.handleInput("j");
  screen();
  const id = m.entry?.id;
  ui.handleInput("\t");
  expect(screen()).toContain("Selection hidden");
  expect(m.entry).toBeUndefined();
  expect(m.rows).toHaveLength(1);
  for (const key of "sedru") {
    ui.handleInput(key);
    screen();
  }
  expect(answers).toEqual([]);
  ui.handleInput("j");
  screen();
  expect(m.entry?.role).toBe("Bash");
  ui.handleInput("\u007f");
  screen();
  expect(m.entry?.id).toBe(id);
  expect(m.tab).toBe("All");
  ui.handleInput("d");
  expect(answers).toEqual([]);
});
test("stale IDs cannot transfer actions or marks, and old snapshots need no estimates", () => {
  const { m } = sample();
  m.select(3);
  m.state.hive.marks.add(m.state.id);
  const entries = m.snapshot.entries
    .filter((e) => e.id !== m.state.id)
    .map((e) => ({ ...e, tokens: undefined, originalTokens: undefined }));
  const stale = new InspectorModel({ ...m.snapshot, entries }, m.state);
  expect(stale.entry).toBeUndefined();
  expect(stale.state.hive.marks.size).toBe(0);
  stale.state.hive.marks.add("old");
  stale.state.offset = 20;
  const changed = new InspectorModel(
    { ...m.snapshot, entries, token: "new" },
    stale.state,
  );
  expect(changed.state.hive.marks.size).toBe(0);
  expect(changed.state.offset).toBe(0);
  const screen = new InspectorView()
    .render(changed, 56, 20)
    .map(plain)
    .join("\n");
  expect(screen).toContain("Protected");
  expect(screen).not.toContain("~0 tokens");
});
