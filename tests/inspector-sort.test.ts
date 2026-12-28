// z puts the largest entry first and selects it, then goes back.
import { stripTerminalSequences as plain } from "@earendil-works/pi-tui";
import { expect, test } from "bun:test";
import { snapshot } from "../src/context/picker.ts";
import { readView } from "../src/context/projection.ts";
import { bookmark, InspectorModel } from "../tui/inspector-model.ts";
import { Inspector } from "../tui/inspector.ts";
import { assistant, result, state, stop, user } from "./context-fixture.ts";
import { context } from "./pi-fixture.ts";
import { required } from "./required.ts";
import { fixture } from "./session-fixture.ts";

const long = { type: "text" as const, text: "word ".repeat(900) };
const session = state([
  user,
  assistant,
  { ...result, content: [long] },
  stop,
  user,
  stop,
  user,
  stop,
]);
const data = { ...snapshot(context(), readView(session), "t"), history: true };
function open() {
  const m = new InspectorModel(data, bookmark("t"));
  const ui = new Inspector(fixture().client.ui, m, () => {});
  const draw = (width = 108) => ui.render(width).map(plain).join("\n");
  const key = (k: string) => {
    ui.handleInput(k);
    return draw();
  };
  draw();
  return { m, key, draw };
}
test("z selects the largest, and again the entry you came from", () => {
  const { m, key } = open();
  key("j");
  const from = m.entry?.id;
  expect(m.entry?.role).not.toBe("Bash");
  key("z");
  expect([m.position, m.entry?.role]).toEqual([0, "Bash"]);
  key("j");
  key("z");
  expect(m.entry?.id).toBe(from);
  expect(m.position).toBe(1);
});
test("an entry that a filter hides is not selected by going back", () => {
  const { m, key } = open();
  key("z");
  key("\t");
  expect(m.rows).toHaveLength(1);
  key("z");
  expect(m.entry?.role).toBe("Bash");
});
test("a click on the sort label sorts, and the rest of the border does not", () => {
  const m = new InspectorModel(data, bookmark("t"));
  const ui = new Inspector(fixture().client.ui, m, () => {});
  for (const width of [108, 80, 56, 34]) {
    const rows = ui.render(width).map(plain);
    const click = (label: string) => {
      const x = required(rows[0]).indexOf(label);
      const at = { x, y: 0, screenX: x, screenY: 0, width };
      const keys = { ctrl: false, shift: false, alt: false };
      ui.handleMouse({
        type: "click",
        button: "left",
        height: rows.length,
        ...at,
        ...keys,
      });
      ui.render(width);
    };
    click("Working");
    expect(m.state.largest).toBe(true);
    click("╮");
    click("╭");
    expect(m.state.largest).toBe(true);
    m.sort();
  }
});
test("the footer shows z before H wherever it shows H", () => {
  for (const hive of [false, true]) {
    for (const hidden of [false, true]) {
      const { key, draw } = open();
      if (hive) {
        key("b");
      }
      if (hidden) {
        key("\t");
        key("\t");
        key("\t");
      }
      for (let width = 34; width < 140; width++) {
        expect(required(draw(width).split("\n").at(-2))).toMatch(
          / z (?:Sort )? *H History/u,
        );
      }
    }
  }
});
