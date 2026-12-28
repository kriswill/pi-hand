import { describe, expect, test } from "bun:test";
import { waitingTitle } from "../src/client-channel.ts";
import { altEnter, del, down, enter, esc, host, up } from "./queue-fixture.ts";
import { connected } from "./queue-pi.ts";
import { state } from "./session-fixture.ts";

const list = "Queue paused";
const why = "[2 queued here] · held · waiting for pi-hand's extension in Pi";
function queued() {
  const h = connected();
  h.type("A", altEnter, "B", altEnter);
  h.pi.commands.length = 0;
  return h;
}
type Host = ReturnType<typeof connected>;
const later = (text: string) => [text, "followUp", 0];
// Both held here after a Stop.
function stopped() {
  const h = queued();
  h.type(up, "\u0003");
  h.pi.settle(true);
  h.type(esc);
  h.pi.commands.length = 0;
  return h;
}
// The new instance starts and the client answers.
function start(h: Host) {
  h.pi.restart();
  h.pi.read();
}

describe("nothing leaves until the new instance knows", () => {
  test("list open", () => {
    using h = queued();
    h.type(up);
    h.pi.commands.length = 0;
    h.pi.end();
    expect(h.screen()).toContain(list);
    h.type(esc);
    expect(h.screen()).toContain(why);
    expect(h.pi.commands).toEqual([]);
    const { length } = h.sent;
    h.pi.restart();
    // Nothing but the answer is written until the extension has noted it.
    expect(h.sent.slice(length)).toMatchObject([{ value: "waiting" }]);
    h.pi.read();
    expect(h.pi.commands).toEqual([later("A"), later("B")]);
    // Both are in Pi again.
    expect(h.pi.waits).toBe(false);
  });
  test("after a Stop, even if the user sends the next prompt", () => {
    using h = stopped();
    h.pi.end();
    expect(h.screen()).toContain(why);
    h.type("NEXT", enter);
    expect(h.pi.commands).toEqual([["NEXT", "steering", 0]]);
    expect(h.screen()).toContain(why);
    start(h);
    expect(h.pi.waiting).toEqual(["A", "B"]);
  });
  test("one on its way back", () => {
    using h = queued();
    h.type(up);
    h.key(esc);
    h.pi.commands.length = 0;
    h.pi.end();
    h.pi.read();
    expect(h.pi.commands).toEqual([later("A")]);
    expect(h.screen()).toContain("waiting for pi-hand's extension in Pi");
    start(h);
    expect(h.pi.commands).toEqual([later("A"), later("B")]);
  });
});
describe("the list was asked for as Pi replaces the extension", () => {
  for (const confirmed of [true, false]) {
    test(confirmed ? "after the confirmation" : "before it", () => {
      using h = queued();
      h.pi.take();
      h.key(up);
      if (confirmed) {
        h.pi.read();
      }
      h.pi.end();
      h.pi.announce();
      h.pi.signal();
      h.pi.read();
      expect(h.screen()).toContain("could not pause context changes");
      start(h);
      expect([h.pi.commands, h.pi.waits]).toEqual([[], false]);
      expect(h.pi.waiting).toEqual(["B"]);
      h.type(down, up);
      expect(h.pi.commands).toEqual(["clear_queue"]);
      expect(h.editor.getText()).toBe("B");
    });
  }
  test("Pi was asked already: the new instance hears of it first", () => {
    using h = queued();
    h.key(up);
    h.pi.read(1);
    h.pi.end();
    h.pi.read();
    expect(h.screen()).toContain(list);
    start(h);
    expect(h.pi.waits).toBe(true);
    h.type(esc);
    expect([h.pi.waiting, h.pi.waits]).toEqual([["A", "B"], false]);
  });
});
describe("if the new instance never speaks", () => {
  test("prompts can still be removed, and then pi-hand quits", () => {
    using h = stopped();
    h.pi.end();
    h.exit();
    expect(h.session.closing).toBe(false);
    h.click("2 queued here");
    h.type(del, del, esc);
    expect(h.pi.commands).toEqual([]);
    h.exit();
    expect(h.session.closing).toBe(true);
  });
  test("the last one still returns to the editor", () => {
    using h = stopped();
    h.pi.end();
    h.click("2 queued here");
    h.type(del, esc, down, up);
    expect(h.editor.getText()).toBe("B");
    expect(h.pi.commands).toEqual([]);
  });
});
test("with nothing held here a new instance is let go at once", () => {
  using h = queued();
  h.pi.end();
  expect(h.screen()).toContain("[2 queued] ↑ review");
  start(h);
  expect([h.pi.commands, h.pi.waits]).toEqual([[], false]);
});
test("a client without a waiting list says that none waits", () => {
  using h = host(92, false);
  h.sent.length = 0;
  const { sessionId } = state.data;
  const ask = (id: string, noted: string) =>
    h.events.receive({
      type: "extension_ui_request",
      id,
      method: "input",
      title: waitingTitle,
      placeholder: `${waitingTitle} ${noted} ${sessionId}`,
    });
  ask("one", "new");
  ask("two", "clear");
  // Once, and no refresh, which would disturb the demo.
  expect(h.sent).toEqual([
    { type: "extension_ui_response", id: "one", value: "clear" },
  ]);
});
