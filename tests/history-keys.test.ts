import { expect, test } from "bun:test";
import { fixture } from "./session-fixture.ts";
import { HistoryTrip } from "../tui/history-dialog.ts";
import { History } from "../tui/history.ts";
import { InspectorModel, bookmark } from "../tui/inspector-model.ts";
import { helpRows } from "../tui/inspector-hints.ts";
import { required } from "./required.ts";
const flags = { checkpoint: false, edit: false };
function series(n = 6) {
  return {
    pending: flags,
    samples: Array.from({ length: n }, (_, i) => ({
      ...flags,
      input: 10 + i,
      change: i ? 1 : null,
      link: i === 3 ? 4 : null,
    })),
  };
}
function model(history: boolean) {
  const m = new InspectorModel(
    {
      history,
      entries: [],
      usage: "",
      percent: null,
      proposal: "",
      undo: false,
      token: "parent",
    },
    bookmark("parent"),
  );
  m.state.query = "SECRET_SEARCH";
  m.state.filter = 2;
  return m;
}
function open() {
  const { client } = fixture();
  const ui = client.ui;
  const trip = new HistoryTrip(model(true));
  const sent: Array<string> = [];
  function next(page: string, data: object) {
    const panel = required(
      trip.open(ui, JSON.stringify({ page, token: "t", ...data }), (v) =>
        sent.push(v),
      ),
    );
    if (!("render" in panel)) {
      throw Error("Expected page");
    }
    return panel;
  }
  const chart = next("history", { series: series(), parent: "parent" });
  const width = ui.terminal.columns,
    height = ui.terminal.rows;
  const draw = () => chart.render(width).join("\n");
  draw();
  return { chart, sent, next, draw, width, height, ui };
}
const left = "\u001b[D",
  end = "\u001b[F",
  home = "\u001b[H";
test("burst moves preserve order; Enter and clicks require fresh paint; sent pages stay inert", () => {
  const { chart, sent, draw, width, height, ui } = open();
  chart.handleInput(home);
  chart.handleInput(end);
  chart.handleInput(left);
  chart.handleInput(left);
  chart.handleInput("\r");
  chart.handleMouse({
    type: "click",
    button: "left",
    x: 1,
    y: height - 1,
    width,
    height,
    screenX: 1,
    screenY: height - 1,
    ctrl: false,
    shift: false,
    alt: false,
  });
  expect(sent).toEqual([]);
  expect(draw()).toContain("#4   13 input");
  Object.defineProperty(ui.terminal, "columns", {
    configurable: true,
    value: width + 1,
  });
  chart.handleInput(left);
  chart.handleInput("\r");
  expect(sent).toEqual([]);
  expect(draw()).toContain("#4   13 input");
  chart.invalidate();
  chart.handleInput(left);
  chart.handleInput("\r");
  expect(sent).toEqual([]);
  expect(chart.render(width + 1).join("\n")).toContain("#4   13 input");
  chart.handleInput("\r");
  draw();
  chart.handleInput("\r");
  chart.escape();
  expect(sent).toEqual(["preview:t:4"]);
});
test("long working preview pages and clamps even between redraws; Back is single use", () => {
  const { chart, next, sent, draw, height } = open();
  chart.handleInput(left);
  chart.handleInput(left);
  draw();
  chart.handleInput("\r");
  const working = Array.from({ length: 180 }, (_, i) => `line ${i + 1}`).join(
    "\n",
  );
  const page = next("working", {
    preview: {
      title: "Example",
      working,
      original: 800,
      tokens: 800,
      protected: true,
      summary: false,
    },
  });
  const read = () => page.render(56);
  const first = read();
  page.handleInput("\u001b[6~");
  expect(read()[0]).toBe("line " + (height - 5));
  page.handleInput("\u001b[5~");
  expect(read()).toEqual(first);
  page.handleInput("\u0004");
  expect(read()[0]).toBe("line " + (Math.floor((height - 1) / 2) - 4));
  page.handleInput("\u0015");
  expect(read()).toEqual(first);
  page.handleInput(end);
  expect(read().at(-2)).toBe("line 180");
  page.handleInput(home);
  page.handleInput("j");
  page.handleInput("j");
  expect(read()[0]).toContain("Original");
  page.handleInput("k");
  page.handleInput("k");
  expect(read()).toEqual(first);
  page.escape();
  page.escape();
  expect(sent).toEqual(["preview:t:4", "back:t"]);
});
test("filter, search and actions are legible at minimum size, without query text", () => {
  const { chart } = open();
  chart.handleInput(left);
  chart.handleInput(left);
  for (const w of [34, 40, 48, 56, 108]) {
    const rows = chart.render(w);
    expect(rows[1]).toContain("Conversation · search");
    expect(rows.at(-1)).toContain("Enter Preview");
    expect(rows.at(-1)).toContain("Home");
    expect(rows.at(-1)).toContain("End");
    expect(rows.join("")).not.toContain("SECRET_SEARCH");
  }
  const grouped = new History(series(3000), "Conversation · search").render(
    34,
    14,
  );
  expect(grouped[1]).toContain("Conversation · search");
  expect(grouped.join("")).toContain("0 missing");
  expect(grouped.at(-1)).toContain("End");
  for (const enabled of [true, false]) {
    expect(
      helpRows(model(enabled), 56, 10)
        .join(" ")
        .includes("H   Retained input history"),
    ).toBe(enabled);
  }
});
