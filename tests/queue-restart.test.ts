import { describe, expect, test } from "bun:test";
import { catalog } from "../tui/commands.ts";
import { altEnter, del, down, enter, esc, host, up } from "./queue-fixture.ts";
import { connected } from "./queue-pi.ts";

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

describe("nothing leaves until the new instance has a hold", () => {
  test("list open", () => {
    using h = queued();
    h.type(up);
    h.pi.commands.length = 0;
    h.pi.end();
    expect(h.screen()).toContain(list);
    h.type(esc);
    expect(h.screen()).toContain(why);
    expect(h.pi.commands).toEqual([]);
    h.pi.restart();
    expect(h.pi.holds.size).toBe(1);
    h.pi.read();
    expect(h.pi.commands).toEqual([later("A"), later("B")]);
    // Both are in Pi again, so the hold is over.
    expect(h.pi.holds.size).toBe(0);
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
  test("a hold confirmed, but Pi's queue not asked for yet", () => {
    using h = queued();
    h.pi.take();
    h.type(up);
    h.pi.end();
    h.pi.announce();
    h.pi.signal();
    h.pi.read();
    expect(h.pi.commands).toEqual([]);
    start(h);
    expect(h.pi.commands).toEqual(["clear_queue"]);
    expect(h.pi.holds.size).toBe(0);
    expect(h.editor.getText()).toBe("B");
  });
});
describe("a hold that is not confirmed as Pi replaces the extension", () => {
  test("the command reaches the new instance: only its own hold stays", () => {
    using h = queued();
    h.key(up);
    h.pi.end();
    h.pi.restart();
    h.pi.read();
    expect(h.screen()).toContain(list);
    expect(h.pi.holds.size).toBe(1);
    h.type(esc);
    expect(h.pi.holds.size).toBe(0);
  });
  test("the old one no longer answers: the list stays closed", () => {
    using h = queued();
    h.key(up);
    h.pi.end();
    h.pi.answersHolds = false;
    h.pi.read();
    expect(h.screen()).toContain("could not pause context changes");
    start(h);
    expect([h.pi.commands, h.pi.holds.size]).toEqual([[], 0]);
  });
  test("a confirmation just before the end is not taken for a refusal", () => {
    using h = queued();
    h.key(up);
    const id = String(h.sent.length);
    const token = JSON.stringify(h.sent.at(-1)).match(/hold ([\da-f-]+)/u)?.[1];
    h.pi.emit({
      type: "extension_ui_request",
      id: "held",
      method: "setStatus",
      statusKey: "pi-hand:held",
      statusText: token,
    });
    h.pi.end();
    const data = { disposition: "handled" } as const;
    const reply = { type: "response", command: "prompt", id } as const;
    h.pi.emit({ ...reply, success: true, data });
    // Pi's queue is on its way here, so the new hold is needed.
    h.pi.restart();
    expect(h.pi.holds.size).toBe(1);
    expect(JSON.stringify(h.sent.at(-1))).toContain(`release ${token}`);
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
  expect([h.pi.commands, h.pi.holds.size]).toEqual([[], 0]);
});
test("so does a client without a waiting list, and nothing else happens", () => {
  using h = host(92, false);
  h.client.menu.items = catalog([{ name: "hand", source: "extension" }]);
  h.sent.length = 0;
  const token = crypto.randomUUID();
  h.events.receive({
    type: "extension_ui_request",
    id: "held",
    method: "setStatus",
    statusKey: "pi-hand:held",
    statusText: `start ${token}`,
  });
  const message = `/hand release ${token}`;
  expect(h.sent).toEqual([{ type: "prompt", message }]);
  h.events.receive({
    type: "response",
    command: "prompt",
    id: "1",
    success: true,
    data: { disposition: "handled" },
  });
  // No refresh, which would disturb the demo.
  expect(h.sent).toHaveLength(1);
});
