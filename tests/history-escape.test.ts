import { expect, test } from "bun:test";
import type { Component } from "@earendil-works/pi-tui";
import { historyFailed, inspectorTitle } from "../src/context/inspector.ts";
import { dialogs } from "../tui/dialog.ts";
import { fixture } from "./session-fixture.ts";
import { required } from "./required.ts";

function session() {
  const {
    client: { ui },
  } = fixture();
  let width = 108,
    focus: Component | null = null;
  Object.defineProperty(ui.terminal, "columns", { get: () => width });
  ui.setFocus = (c) => {
    focus = c;
  };
  const replies: Array<string> = [];
  const told: Array<string> = [];
  const dialog = dialogs(
    ui,
    (r) => replies.push(`${r.id}:${"value" in r ? r.value : "cancelled"}`),
    () => {},
    { tell: (text) => told.push(text) },
  );
  function ask(id: string, ...options: Array<object>) {
    dialog.ask({
      type: "extension_ui_request",
      method: "select",
      title: inspectorTitle,
      id,
      options: options.map((o) => JSON.stringify(o)),
    });
  }
  function resize(n: number) {
    width = n;
  }
  function draw() {
    return dialog.panel.render(width).join("\n");
  }
  function key(k: string) {
    required(focus).handleInput?.(k);
  }
  return { dialog, ask, resize, draw, key, replies, told };
}
const flags = { edit: false, checkpoint: false };
const history = {
  page: "history",
  parent: "t",
  token: "f",
  series: {
    pending: flags,
    samples: [100, 140, 160].map((input, i) => ({
      ...flags,
      input,
      link: i === 1 ? 2 : null,
      change: [null, 40, 20][i],
    })),
  },
};
function start(preview: boolean) {
  const s = session();
  const { ask, draw, key, replies } = s;
  const note = {
    id: "A",
    role: "user",
    title: "First",
    body: "Note",
    time: 0,
    bytes: 4,
    summary: "",
    command: "",
    actions: "",
    omitted: false,
  };
  ask(
    "list",
    {
      token: "t",
      history: true,
      proposal: "",
      usage: "",
      percent: null,
      undo: false,
    },
    note,
    { ...note, id: "B", title: "Second" },
  );
  draw();
  key("j");
  const before = draw();
  key("H");
  expect(replies.pop()).toBe("list:history:t:[0,1]");
  ask("chart", history);
  draw();
  key("\u001b[D");
  expect(draw()).toContain("#2   140 input");
  if (preview) {
    key("\r");
    expect(replies.pop()).toBe("chart:preview:f:2");
    ask("preview", {
      page: "working",
      token: "f",
      preview: {
        title: "Example",
        working: "test",
        original: 30,
        tokens: 30,
        protected: true,
        summary: false,
      },
    });
    expect(draw()).toContain("Working now");
  }
  return { ...s, before };
}
for (const preview of [false, true]) {
  for (const variant of [
    "normal",
    "invalidate",
    "resize",
    "unreadable",
    "small",
  ]) {
    test(`real dialog ${preview ? "preview" : "chart"} Back: ${variant}`, () => {
      const { dialog, resize, ask, draw, key, replies, before } =
        start(preview);
      switch (variant) {
        case "invalidate":
          dialog.panel.invalidate();
          break;
        case "resize":
          resize(90);
          break;
        case "unreadable":
          resize(6);
          draw();
          break;
        case "small":
          resize(28);
          draw();
          break;
      }
      const refused = !["normal", "small"].includes(variant);
      expect(dialog.readable()).toBe(!refused);
      if (refused) {
        expect(dialog.escape()).toBe(true);
        expect(dialog.active).toBe(true);
        expect(replies).toEqual([]);
        resize(108);
        expect(draw()).toContain(preview ? "Working now" : "#2   140 input");
      }
      expect(dialog.escape()).toBe(true);
      expect(dialog.active).toBe(false);
      expect(dialog.escape()).toBe(false);
      expect(replies).toEqual([`${preview ? "preview" : "chart"}:back:f`]);
      resize(108);
      if (preview) {
        ask("chart-again", { page: "chart", token: "f" });
        expect(draw()).toContain("#2   140 input");
        expect(dialog.escape()).toBe(true);
        expect(replies.at(-1)).toBe("chart-again:back:f");
      }
      ask("resume", { page: "resume", token: "t" });
      expect(draw()).toBe(before);
      key("H");
      expect(replies.at(-1)).toBe("resume:history:t:[0,1]");
    });
  }
}

test("unreadable Esc neither answers an unpainted chart nor pops a zoom", () => {
  const { dialog, ask, draw, key, replies, before } = start(false);
  dialog.escape();
  ask("resume", { page: "resume", token: "t" });
  expect(draw()).toBe(before);
  key("H");
  replies.length = 0;
  const samples = Array.from({ length: 200 }, (_, i) => ({
    ...flags,
    input: i + 1,
    link: null,
    change: i ? 1 : null,
  }));
  ask("long", { ...history, series: { samples, pending: flags } });
  expect(dialog.escape()).toBe(true);
  expect(replies).toEqual([]);
  const full = draw();
  expect(full).toContain("Enter Zoom");
  key("\r");
  const zoomed = draw();
  expect(zoomed).toContain("#199..200");
  dialog.panel.invalidate();
  expect(dialog.escape()).toBe(true);
  expect(draw()).toBe(zoomed);
  expect(dialog.escape()).toBe(true);
  expect(draw()).toBe(full);
  expect(replies).toEqual([]);
  expect(dialog.escape()).toBe(true);
  expect(replies).toEqual(["long:back:f"]);
  ask("again", { page: "resume", token: "t" });
  expect(draw()).toBe(before);
});

for (const preview of [false, true]) {
  test(`blocked ${preview ? "preview" : "chart"} has no false Esc hint at seven columns`, () => {
    const { dialog, resize, draw, replies } = start(preview);
    resize(7);
    const blocked = draw();
    expect(blocked).toContain("Resize");
    expect(blocked).not.toContain("Esc");
    expect(dialog.readable()).toBe(false);
    expect(dialog.escape()).toBe(true);
    expect(replies).toEqual([]);
    resize(8);
    draw();
    expect(dialog.readable()).toBe(true);
    expect(dialog.escape()).toBe(true);
    expect(replies).toEqual([`${preview ? "preview" : "chart"}:back:f`]);
  });
}

test("a refused step returns to the list and says why until the next key", () => {
  for (const preview of [false, true]) {
    const { dialog, ask, draw, key, replies, told, before } = start(preview);
    expect(dialog.escape()).toBe(true);
    const reason = "That reading can't be opened.";
    ask("resume", { page: "resume", token: "t", reason });
    expect(draw()).toContain(reason);
    key("k");
    key("j");
    expect(draw()).toBe(before);
    // The list works as before, and so does History.
    key("H");
    expect(replies.at(-1)).toBe("resume:history:t:[0,1]");
    expect(told).toEqual([]);
  }
});
test("a reason with another list's token opens nothing", () => {
  const { dialog, ask, told } = start(false);
  dialog.escape();
  ask("resume", { page: "resume", token: "other", reason: "No" });
  expect(dialog.active).toBe(false);
  expect(told).toEqual([historyFailed]);
});
test("a page that comes after History was dropped closes with one sentence", () => {
  const { dialog, ask, replies, told } = start(true);
  dialog.escape();
  expect(dialog.discardHistory()).toBe(true);
  expect(dialog.discardHistory()).toBe(false);
  ask("late", { page: "chart", token: "f" });
  expect(dialog.active).toBe(false);
  expect(replies.at(-1)).toBe("late:cancelled");
  expect(told).toEqual([historyFailed]);
});
test("blocked List keeps Esc available to clear an active search", () => {
  const { dialog, resize, draw, ask, key, replies, before } = start(false);
  dialog.escape();
  expect(replies.pop()).toBe("chart:back:f");
  ask("resume", { page: "resume", token: "t" });
  expect(draw()).toBe(before);
  key("/");
  key("S");
  key("e");
  key("c");
  key("\r");
  expect(draw()).toContain("/ Sec");
  resize(8);
  draw();
  expect(dialog.readable()).toBe(true);
  resize(7);
  const blocked = draw();
  expect(blocked).toContain("Resize");
  expect(blocked).not.toContain("Esc");
  expect(dialog.readable()).toBe(false);
  expect(dialog.escape()).toBe(true);
  expect(replies).toEqual([]);
  resize(108);
  expect(draw()).not.toContain("/ Sec");
  expect(dialog.escape()).toBe(false);
});
