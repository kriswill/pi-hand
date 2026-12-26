import { describe, expect, test } from "bun:test";
import { altEnter, del, down, enter, esc, up } from "./queue-fixture.ts";
import { connected } from "./queue-pi.ts";
import { required } from "./required.ts";
import { state } from "./session-fixture.ts";

const list = "Queue paused";
const refused = "Queue unchanged · pi-hand could not pause context changes";
function queued(...texts: Array<string>) {
  const h = connected();
  for (const text of texts) {
    h.type(text, altEnter);
  }
  h.pi.commands.length = 0;
  h.sent.length = 0;
  h.pi.rewind();
  return h;
}
type Host = ReturnType<typeof connected>;
// What the client wrote, without the IDs.
const wrote = (h: Host) =>
  h.sent.map((command) =>
    JSON.stringify(command).replace(/"id":"[^"]*",/u, ""),
  );
const answer = (value: string) =>
  `{"type":"extension_ui_response","value":"${value}"}`;

describe("the extension knows while prompts wait here", () => {
  test("before Pi's queue is emptied, and until the list is empty", () => {
    using h = queued("A", "B");
    h.key(up);
    expect(wrote(h)).toEqual([answer("waiting")]);
    h.pi.read(1);
    expect(wrote(h)).toEqual([answer("waiting"), '{"type":"clear_queue"}']);
    h.pi.read();
    expect(h.screen()).toContain(list);
    expect(h.pi.waits).toBe(true);
    h.type(del, del);
    expect(h.pi.waits).toBe(true);
    h.type(esc);
    expect(h.pi.waits).toBe(false);
  });
  test("while they return, until Pi has accepted the last", () => {
    using h = queued("A", "B");
    h.type(up);
    h.key(esc);
    for (const waiting of [["A"], ["A", "B"]]) {
      expect(h.pi.waits).toBe(true);
      h.pi.read(1);
      expect(h.pi.waiting).toEqual(waiting);
    }
    // Written only after the last reply.
    expect(wrote(h).at(-1)).toBe(answer("clear"));
    h.pi.read();
    expect(h.pi.waits).toBe(false);
  });
});
describe("the extension knows as long as any is left here", () => {
  test("while Pi refuses them", () => {
    using h = queued("A", "B");
    h.type(up);
    h.pi.refusal = "No API key";
    h.type(esc);
    expect(h.screen()).toContain("held · No API key");
    expect(h.pi.waits).toBe(true);
  });
  test("after a Stop, until the next prompt has taken them along", () => {
    using h = queued("A", "B");
    h.type(up, "\u0003");
    h.pi.settle(true);
    h.type(esc);
    expect(h.screen()).toContain("[2 queued here] · wait");
    expect(h.pi.waits).toBe(true);
    h.type("NEXT", enter);
    expect(h.pi.waiting).toEqual(["A", "B"]);
    expect(h.pi.waits).toBe(false);
  });
  test("one recalled into the editor no longer waits", () => {
    using h = queued("A");
    h.type(up);
    expect(h.editor.getText()).toBe("A");
    expect(h.pi.waits).toBe(false);
  });
  test("nor does the last one left here after a Stop", () => {
    using h = queued("A", "B");
    h.type(up, "\u0003");
    h.pi.settle(true);
    h.type(del, esc);
    expect(h.pi.waits).toBe(true);
    h.type(down, up);
    expect(h.editor.getText()).toBe("B");
    expect(h.pi.waits).toBe(false);
  });
  test("opened again at once, before the extension has read a word", () => {
    using h = queued("A", "B");
    h.type(up);
    h.key(esc);
    h.pi.read(2);
    h.pi.commands.length = 0;
    // "clear" is on its way, and a "waiting" from before proves nothing.
    h.key(up);
    expect(wrote(h).at(-1)).toBe(answer("clear"));
    h.pi.read(1);
    expect([h.pi.waits, h.pi.commands]).toEqual([false, []]);
    h.pi.read();
    expect(h.screen()).toContain(list);
    expect(h.pi.waits).toBe(true);
  });
});
test("a doubt that arises after Pi was asked makes drafts, not messages", () => {
  using h = queued("A", "B");
  h.key(up);
  h.pi.read(1);
  expect(wrote(h).at(-1)).toBe('{"type":"clear_queue"}');
  h.queue?.handoff.pi.entries.forEach((entry) => {
    entry.doubt = "for this test";
  });
  h.pi.read();
  expect(h.editor.getText()).toBe("A");
  expect(h.drafts.hasRejected).toBe(true);
  expect(h.screen()).toContain("Some may have been sent");
  expect(h.screen()).not.toMatch(/Queue unchanged|Nothing left/u);
  expect(h.pi.commands).toEqual(["clear_queue"]);
  expect([h.pi.waiting, h.pi.waits]).toEqual([[], false]);
});
test("while a row is in doubt the list stays closed, and says why", () => {
  using h = queued("A", "B");
  h.queue?.handoff.pi.entries.forEach((entry) => {
    entry.doubt = "two equal prompts wait";
  });
  h.type(up);
  expect(h.screen()).toContain("Queue unchanged · two equal prompts wait");
  expect([h.pi.commands, h.pi.waiting]).toEqual([[], ["A", "B"]]);
  // They go out by themselves, each once.
  h.pi.finish();
  expect(h.pi.delivered).toEqual(["A", "B"]);
  h.type("C", altEnter, "D", altEnter);
  expect(h.queue?.handoff.pi.doubt).toBeUndefined();
});
test("after a Stop nothing is promised if nobody asks", () => {
  using h = queued("A", "B");
  h.type("\u0003");
  h.pi.settle(true);
  h.pi.end();
  h.type(up);
  expect(h.screen()).toContain(refused);
  expect(h.screen()).not.toContain("sent after");
});
test("after a Stop the note says what lets doubtful prompts out", () => {
  using h = queued("A", "B");
  h.type("\u0003");
  h.pi.settle(true);
  h.queue?.handoff.pi.entries.forEach((entry) => {
    entry.doubt = "a picture may belong to either of two prompts";
  });
  h.type(up);
  const note = h.frame().find((row) => row.includes("a picture may"));
  expect(note).toEndWith("two prompts · sent after your next prompt");
  expect(note?.length).toBeLessThanOrEqual(80);
  h.type("NEXT", enter);
  h.pi.finish();
  expect(h.pi.delivered).toEqual(["NEXT", "A", "B"]);
});
describe("without a confirmation the queue stays as it was", () => {
  test("the extension does not hear", () => {
    using h = queued("A", "B");
    h.pi.hears = false;
    h.type(up);
    expect(h.screen()).not.toContain(list);
    expect(h.screen()).toContain("Esc cancels");
    expect([h.pi.commands, h.pi.waiting]).toEqual([[], ["A", "B"]]);
    h.type(esc);
    expect(h.screen()).toContain("Queue unchanged");
  });
  test("nobody asks", () => {
    using h = queued("A", "B");
    h.pi.end();
    h.type(up);
    expect(h.screen()).toContain(refused);
    expect(h.screen()).not.toContain(list);
    expect(h.sent).toEqual([]);
    // It can be tried again.
    h.pi.restart();
    h.pi.read();
    h.type(down, up);
    expect(h.screen()).toContain(list);
  });
  const ours = "pi-hand:waiting";
  const { sessionId } = state.data;
  for (const [title, placeholder] of [
    ["pi-hand:waiting for you", `new ${sessionId}`],
    [ours, undefined],
    [ours, "waiting"],
    [ours, "Your name"],
    [ours, "new message"],
    [ours, `clear ${sessionId} x`],
  ] as const) {
    test(`another extension's question: ${title}, ${placeholder}`, () => {
      using h = queued("A", "B");
      const { hold } = required(h.queue).handoff;
      const before = [hold.session, hold.blocks, hold.ended];
      h.pi.emit({
        type: "extension_ui_request",
        id: "other",
        method: "input",
        title,
        placeholder,
      });
      expect(h.client.dialog.active).toBe(true);
      expect(h.sent).toEqual([]);
      expect([hold.session, hold.blocks, hold.ended]).toEqual(before);
    });
  }
});
test("a session file may have an ID that Pi itself would not give", () => {
  using h = queued();
  h.pi.end();
  h.pi.restart("imported:1 of 2");
  h.pi.read();
  expect(h.client.dialog.active).toBe(false);
  expect(h.queue?.handoff.hold.session).toBe("imported:1 of 2");
});
describe("a hold leaves no trace", () => {
  test("Escape before the answer ends it, and asks Pi for nothing", () => {
    using h = queued("A", "B");
    h.key(up, esc);
    h.pi.read();
    expect(wrote(h)).toEqual([answer("waiting"), answer("clear")]);
    expect([h.pi.waits, h.pi.commands]).toEqual([false, []]);
  });
  test("no session refresh, note, status or editor text", () => {
    using h = queued("A", "B");
    const before = h.client.chat.children.length;
    h.type(up);
    expect(h.screen()).toContain(list);
    h.type(esc);
    expect(JSON.stringify(h.sent)).not.toContain("get_");
    expect(h.client.dialog.active).toBe(false);
    expect(h.client.chat.children).toHaveLength(before);
    expect(h.session.statuses.size).toBe(0);
    expect(h.editor.getText()).toBe("");
    expect(h.screen()).not.toContain("/hand");
  });
  test("nothing is written if the list is never opened", () => {
    using h = queued("A", "B");
    h.pi.finish();
    expect(JSON.stringify(h.sent)).not.toContain("extension_ui_response");
  });
});
// The reply to the client's own question about the session.
function answered(h: Host, sessionId: string) {
  const id = h.session.syncing;
  h.pi.emit({
    type: "response",
    command: "get_state",
    id,
    success: true,
    data: { ...state.data, sessionId },
  });
}
describe("an extension opens another session by itself", () => {
  for (const where of ["here", "in Pi"]) {
    test(`prompts ${where} are parked before anything goes there`, () => {
      using h = queued("A", "B");
      if (where === "here") {
        h.type(up, "\u0003");
        h.pi.settle(true);
        h.type(esc);
      } else {
        h.pi.settle(true);
      }
      h.pi.end();
      h.pi.commands.length = 0;
      h.pi.restart("next");
      // Nobody told the client, so it asks.
      expect(h.session.ready).toBe(false);
      expect(JSON.stringify(h.sent)).toContain("get_state");
      h.pi.begin();
      answered(h, "next");
      h.pi.read();
      expect(h.pi.commands).toEqual([]);
      expect(h.drafts.hasParked).toBe(true);
      expect(h.queue?.handoff.total).toBe(0);
      expect(h.pi.waits).toBe(false);
    });
  }
  test("the same session needs no refresh", () => {
    using h = queued("A", "B");
    h.pi.end();
    h.pi.restart();
    expect(h.session.ready).toBe(true);
    expect(JSON.stringify(h.sent)).not.toContain("get_state");
  });
});
