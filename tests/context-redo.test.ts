// After an undo, the same key does the edit again, and says so.
import { stripTerminalSequences as plain } from "@earendil-works/pi-tui";
import { expect, test } from "bun:test";
import { setupContext } from "../src/context/commands.ts";
import { kind, readView } from "../src/context/projection.ts";
import { footer } from "../tui/inspector-hints.ts";
import { drawRow } from "../tui/inspector-controls.ts";
import { bookmark, InspectorModel } from "../tui/inspector-model.ts";
import { snapshot } from "../src/context/picker.ts";
import { state } from "./context-fixture.ts";
import { api, context } from "./pi-fixture.ts";
import { hooks } from "./pi-hooks.ts";
import { required } from "./required.ts";

function session() {
  const s = state();
  const messages: Array<string> = [];
  const pair = required([...readView(s).pairs.values()][0]);
  const save = (data: unknown) =>
    s.append({ type: "custom", customType: kind, data });
  const key = () => {
    const m = new InspectorModel(
      snapshot(context({ sessionManager: s }), readView(s), "t"),
      bookmark("t"),
    );
    return footer(m, 104)
      .flatMap((row) => plain(drawRow(row)))
      .join(" ");
  };
  // What the confirmation of /hand context undo asks, answered with yes.
  const undo = async () => {
    const titles: Array<string> = [];
    messages.length = 0;
    const pi = api({
      on: hooks().on,
      getFlag: () => false,
      appendEntry: (_: string, data: unknown) => save(data),
    });
    const ctx = context({
      sessionManager: s,
      mode: "tui",
      hasUI: true,
      isIdle: () => true,
      hasPendingMessages: () => false,
      ui: {
        notify() {},
        confirm: (title: string, message: string) => {
          titles.push(title);
          messages.push(message);
          return Promise.resolve(true);
        },
      },
    });
    await setupContext(pi, () => true)("undo", ctx);
    return titles.join("");
  };
  const { id, digest } = pair;
  const decide = (action: string, more = {}) =>
    save({ v: 1, id, digest, action, ...more });
  return { s, decide, undo, key, messages };
}
test("undo, redo and undo again each name what the key does next", async () => {
  const { decide, undo, key, s } = session();
  expect(key()).not.toMatch(/Undo|Redo/u);
  decide("exclude");
  expect(key()).toContain("u Undo last edit");
  expect(await undo()).toStartWith("Undo: ");
  expect(readView(s).active.size).toBe(0);
  expect(key()).toContain("u Redo");
  expect(key()).not.toContain("Undo");
  expect(await undo()).toStartWith("Redo: ");
  expect(readView(s).active.size).toBe(1);
  expect(key()).toContain("u Undo last edit");
});
test("a model summary taken back by an older version still reads as an undo", () => {
  const { decide, key } = session();
  const text = "Passed";
  decide("summary", { text, origin: "model", authorization: "confirmed" });
  decide("exclude");
  decide("summary", { text });
  expect(key()).toContain("u Redo");
});
test("undo shows the summary that comes back with the marks and the name it is saved with", async () => {
  const { decide, undo, s, messages } = session();
  const text = "Passed\u200B 👍🏽  37";
  decide("summary", { text, origin: "model", authorization: "confirmed" });
  decide("exclude");
  await undo();
  expect(messages.join("")).toContain(
    "[Model summary of Bash output] Passed⟨U+200B⟩ 👍⟨U+1F3FD⟩␠␠37",
  );
  const [saved] = readView(s).active.values();
  expect(saved).toMatchObject({ action: "summary", text, author: "model" });
  expect(saved).not.toHaveProperty("origin");
});
