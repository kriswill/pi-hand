import { describe, expect, test } from "bun:test";
import { altEnter, del, down, enter, esc } from "./queue-fixture.ts";
import { pixel } from "./queue-panel-fixture.ts";
import { testModel } from "./pi-fixture.ts";
import { connected } from "./queue-pi.ts";
import { state } from "./session-fixture.ts";

const stop = "\u0003";
const up = "\u001b[A";
type Host = ReturnType<typeof connected>;
function open() {
  const h = connected();
  h.session.state = {
    ...state.data,
    model: testModel({ input: ["text", "image"] }),
  };
  return h;
}
function halt(h: Host) {
  h.type(stop);
  h.pi.settle(true);
}
// Pi's list drops the first equal text for every user message, also for one
// that was never queued.
describe("a prompt with the text of a waiting one", () => {
  for (const [lane, key] of [
    ["steering", enter],
    ["followUp", altEnter],
  ] as const) {
    test(`keeps it, in its place and with its picture: ${lane}`, () => {
      using h = open();
      h.type("A", key);
      h.drafts.pictures.add(pixel, "one");
      h.type("same", key, "B", key);
      halt(h);
      h.type("same", enter);
      expect(h.screen()).toContain("[3 queued] ↑ review");
      h.type(up);
      expect(h.screen()).toMatch(/#1 [^]*A[^]*#2 [^]*\+1 img[^]*#3 [^]*B/u);
      h.type(esc);
      expect(h.pi.commands.slice(-3)).toEqual([
        ["A", lane, 0],
        ["same", lane, 1],
        ["B", lane, 0],
      ]);
      h.pi.finish();
      expect(h.pi.delivered).toEqual(["same", "A", "same", "B"]);
      expect(h.screen()).not.toContain("queued");
    });
  }
  test("can be cancelled when it is the only one", () => {
    using h = open();
    h.type("same", altEnter);
    halt(h);
    h.type("same", enter);
    expect(h.screen()).toContain("[1 queued] ↑ review");
    h.type(up);
    expect([h.editor.getText(), h.pi.waiting]).toEqual(["same", []]);
    h.pi.finish();
    expect(h.pi.delivered).toEqual(["same"]);
  });
});
describe("of prompts with equal texts", () => {
  test("one leaves the count once Pi announces it, list never opened", () => {
    using h = open();
    h.type("same", altEnter, "B", altEnter);
    halt(h);
    h.type("same", enter);
    h.pi.reply();
    h.pi.take();
    h.pi.announce();
    h.pi.signal();
    expect(h.screen()).toContain("[1 queued]");
    h.type(up);
    expect(h.editor.getText()).toBe("B");
    expect(h.pi.delivered).toEqual(["same", "same"]);
  });
  test("only the one cancelled is gone", () => {
    using h = open();
    h.type("same", altEnter);
    h.drafts.pictures.add(pixel, "one");
    h.type("same", altEnter, "same", altEnter);
    halt(h);
    h.type("same", enter);
    expect(h.screen()).toContain("[3 queued]");
    h.type(up, down, del, esc);
    expect(h.pi.commands.slice(-2)).toEqual([
      ["same", "followUp", 0],
      ["same", "followUp", 0],
    ]);
    h.pi.finish();
    expect(h.pi.delivered).toEqual(["same", "same", "same"]);
  });
});
describe("the same with prompts of an extension", () => {
  test("a waiting one of its own", () => {
    using h = open();
    h.pi.push("same");
    h.type("B", altEnter);
    halt(h);
    h.type("same", enter);
    expect(h.screen()).toContain("[2 queued]");
    h.type(up);
    expect(h.screen()).toContain("(extension)  same");
    h.type(esc);
    h.pi.finish();
    expect(h.pi.delivered).toEqual(["same", "same", "B"]);
  });
  test("a run it starts with the text of the user's prompt", () => {
    using h = open();
    h.drafts.pictures.add(pixel, "one");
    h.type("same", altEnter);
    halt(h);
    h.pi.begin("same");
    expect(h.screen()).toContain("[1 queued]");
    h.type(up);
    expect(h.editor.getText()).toBe("same");
    expect(h.drafts.pictures.count).toBe(1);
  });
});
