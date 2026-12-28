// What the Studio calls things: names in its questions, one meaning for the
// percentage, and a total at every width.
import { stripTerminalSequences as plain } from "@earendil-works/pi-tui";
import { describe, expect, test } from "bun:test";
import { setupContext } from "../src/context/commands.ts";
import { readSnapshot } from "../src/context/inspector.ts";
import { snapshot } from "../src/context/picker.ts";
import { kind, readView } from "../src/context/projection.ts";
import { bookmark, InspectorModel } from "../tui/inspector-model.ts";
import { InspectorView } from "../tui/inspector-view.ts";
import {
  assistant,
  call,
  pair,
  result,
  state,
  stop,
  user,
} from "./context-fixture.ts";
import { api, context } from "./pi-fixture.ts";
import { hooks } from "./pi-hooks.ts";
import { pixel } from "./queue-panel-fixture.ts";
import { required } from "./required.ts";

// Press the keys on the entry; say yes to every question.
async function ask(
  messages: Parameters<typeof state>[0],
  role: string,
  keys: Array<string>,
) {
  const s = state(messages);
  const asked: Array<{ title: string; detail: string }> = [];
  const editors: Array<string> = [];
  const left = [...keys];
  const ctx = context({
    sessionManager: s,
    mode: "rpc",
    hasUI: true,
    isIdle: () => true,
    hasPendingMessages: () => false,
    ui: {
      notify() {},
      setStatus() {},
      select: async (_, options) => {
        const { entries } = required(readSnapshot(options));
        const key = left.shift();
        return key === "undo"
          ? key
          : key && `${key}:${entries.findIndex((e) => e.role === role)}`;
      },
      editor: async (title) => {
        editors.push(title);
        return "Short";
      },
      confirm: async (title, detail) => {
        asked.push({ title, detail });
        return true;
      },
    },
  });
  const pi = api({
    on: hooks().on,
    getFlag: (key) => key === "hand-client",
    getActiveTools: () => [],
    appendEntry: (_, data) => {
      s.append({ type: "custom", customType: kind, data });
    },
  });
  await setupContext(pi, () => true)("review", ctx);
  return { asked, editors };
}
const later = [stop, user, stop];
describe("a question names its entry and shows before → after", () => {
  test("for a command", async () => {
    const { asked, editors } = await ask(
      [user, ...pair("a", "Read the weather export"), ...later],
      "Bash",
      ["e", "d", "r", "undo"],
    );
    expect(editors).toEqual([
      "Summary of ‹Read the weather export› · up to 500 characters · Enter reviews",
    ]);
    const name = "‹Read the weather export›?";
    expect(asked.map(({ title }) => title)).toEqual([
      `Shorten ${name}`,
      `Omit ${name}`,
      `Restore ${name}`,
      `Undo: Omit ${name}`,
    ]);
    for (const { title, detail } of asked) {
      expect(detail).toMatch(/^Now: .*Call \+ result: ~\d+ → ~\d+ tokens/);
      expect(title + detail).not.toMatch(/id-\d|UTF-16/);
    }
  });
  test("for an image", async () => {
    const { asked } = await ask(
      [{ ...user, content: [pixel] }, ...later],
      "Image",
      ["d", "r"],
    );
    expect(asked[0]?.title).toMatch(/^Omit ‹PNG · .*›\?$/);
    expect(asked[1]?.title).toMatch(/^Restore ‹PNG · .*›\?$/);
    expect(asked[0]?.detail).toMatch(/^Message with image: ~1,?2\d\d → ~\d+ /);
    expect(asked[1]?.detail).toMatch(/^Message with image: ~\d+ → ~1,?2\d\d /);
  });
  test("for one of two images of the same size, with its place", async () => {
    const two = [{ ...user, content: [pixel, pixel] }, ...later];
    const { asked } = await ask(two, "Image", ["d", "r", "undo"]);
    const name = "‹PNG · 1×1 · 1 of 2›?";
    expect(asked.map(({ title }) => title)).toEqual([
      `Omit ${name}`,
      `Restore ${name}`,
      `Redo: Omit ${name}`,
    ]);
  });
  test("by its command where nothing says what it is for, cut short", async () => {
    const command = `echo ${"long ".repeat(40)}`;
    const { asked } = await ask(
      [
        user,
        { ...assistant, content: [{ ...call, arguments: { command } }] },
        result,
        ...later,
      ],
      "Bash",
      ["d"],
    );
    expect(asked[0]?.title).toMatch(/^Omit ‹echo long .{20,30}…›\?$/);
  });
});
test("the header keeps a total and the share used at every width", () => {
  const data = {
    ...snapshot(context(), readView(state([user, stop])), "t"),
    usage: "~39,178 / 200,000 tokens",
    percent: 19.6,
    uncounted: -9535,
  };
  const m = new InspectorModel(data, bookmark("t"));
  const view = new InspectorView();
  const header = (width: number) =>
    plain(required(view.render(m, width, 24)[1]));
  expect(header(108)).toContain("~39,178 −9,535 / 200,000 · 0 edits");
  expect(header(80)).toContain("~39,178 −9,535 / 200,000 · 0 edits · 20% │");
  expect(header(56)).toContain("~39k −9.5k · 20% │");
  m.state.hive.toggle(m);
  for (const width of [34, 40, 56, 66, 80, 98, 99, 108, 160]) {
    expect(header(width)).toMatch(/ 20% │$/u);
  }
});
