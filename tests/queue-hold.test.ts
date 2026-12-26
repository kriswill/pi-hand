import { describe, expect, test } from "bun:test";
import { altEnter, del, down, enter, esc, up } from "./queue-fixture.ts";
import { connected } from "./queue-pi.ts";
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
const held = (h: Host) => h.pi.holds.size;
// What the client wrote, without the tokens.
const wrote = (h: Host) =>
  h.sent.map((command) =>
    JSON.stringify(command).replace(/ [\da-f-]{36}/u, " TOKEN"),
  );
const hold = (what: string) =>
  `{"type":"prompt","message":"/hand ${what} TOKEN"}`;

describe("the extension knows while prompts wait here", () => {
  test("before Pi's queue is emptied, and until the list is empty", () => {
    using h = queued("A", "B");
    h.key(up);
    expect(wrote(h)).toEqual([hold("hold")]);
    h.pi.read(1);
    expect(wrote(h)).toEqual([hold("hold"), '{"type":"clear_queue"}']);
    h.pi.read();
    expect(h.screen()).toContain(list);
    expect(held(h)).toBe(1);
    h.type(del, del);
    expect(held(h)).toBe(1);
    h.type(esc);
    expect(held(h)).toBe(0);
  });
  test("while they return, until Pi has accepted the last", () => {
    using h = queued("A", "B");
    h.type(up);
    h.key(esc);
    for (const waiting of [["A"], ["A", "B"]]) {
      expect(held(h)).toBe(1);
      h.pi.read(1);
      expect(h.pi.waiting).toEqual(waiting);
    }
    // The release is written only after the last reply.
    expect(wrote(h).at(-1)).toBe(hold("release"));
    h.pi.read();
    expect(held(h)).toBe(0);
  });
});
describe("the extension knows as long as any is left here", () => {
  test("while Pi refuses them", () => {
    using h = queued("A", "B");
    h.type(up);
    h.pi.refusal = "No API key";
    h.type(esc);
    expect(h.screen()).toContain("held · No API key");
    expect(held(h)).toBe(1);
  });
  test("after a Stop, until the next prompt has taken them along", () => {
    using h = queued("A", "B");
    h.type(up, "\u0003");
    h.pi.settle(true);
    h.type(esc);
    expect(h.screen()).toContain("[2 queued here] · wait");
    expect(held(h)).toBe(1);
    h.type("NEXT", enter);
    expect(h.pi.waiting).toEqual(["A", "B"]);
    expect(held(h)).toBe(0);
  });
  test("one recalled into the editor no longer waits", () => {
    using h = queued("A");
    h.type(up);
    expect(h.editor.getText()).toBe("A");
    expect(held(h)).toBe(0);
  });
  test("nor does the last one left here after a Stop", () => {
    using h = queued("A", "B");
    h.type(up, "\u0003");
    h.pi.settle(true);
    h.type(del, esc);
    expect(held(h)).toBe(1);
    h.type(down, up);
    expect(h.editor.getText()).toBe("B");
    expect(held(h)).toBe(0);
  });
  test("opened again at once, with a new hold", () => {
    using h = queued("A", "B");
    h.type(up, esc);
    expect(held(h)).toBe(0);
    h.type(up);
    expect(h.screen()).toContain(list);
    expect(held(h)).toBe(1);
    const holds = JSON.stringify(h.sent).match(/hold [\da-f-]{36}/gu);
    expect(new Set(holds).size).toBe(2);
  });
});
test("a prompt that nothing can tell apart becomes a draft, not a message", () => {
  using h = queued("A", "B");
  h.type(up);
  const row = { text: "SAME", lane: "steer", pictures: [], id: 9 } as const;
  h.type(del, del, esc);
  // Pi returns nothing but one that an equal prompt may stand for.
  h.type("C", altEnter);
  h.pi.commands.length = 0;
  h.queue?.handoff.pi.entries.forEach((entry) => {
    entry.either = [row, { ...row, id: 10 }];
  });
  h.type(up);
  expect(h.editor.getText()).toBe("SAME");
  expect(h.drafts.hasRejected).toBe(true);
  expect(h.screen()).toContain("One of two equal prompts was sent");
  expect(h.screen()).not.toMatch(/Queue unchanged|Nothing left/u);
  expect(h.pi.commands).toEqual(["clear_queue"]);
  expect([h.pi.waiting, held(h)]).toEqual([[], 0]);
});
describe("without a confirmation the queue stays as it was", () => {
  test("the extension does not answer", () => {
    using h = queued("A", "B");
    h.pi.answersHolds = false;
    h.type(up);
    expect(h.screen()).toContain(refused);
    expect(h.screen()).not.toContain(list);
    expect([h.pi.commands, h.pi.waiting]).toEqual([[], ["A", "B"]]);
    // It can be tried again.
    h.pi.answersHolds = true;
    h.type(down, up);
    expect(h.screen()).toContain(list);
  });
  test("Pi refuses the command: only the note says so", () => {
    using h = queued("A", "B");
    h.key(up);
    h.pi.emit({
      type: "response",
      command: "prompt",
      id: String(h.sent.length),
      success: false,
      error: "PRIVATE",
    });
    expect(h.screen()).toContain(refused);
    expect(h.screen()).not.toContain("PRIVATE");
    expect(wrote(h)).toEqual([hold("hold"), hold("release")]);
  });
  test("without the extension its command would go to the model", () => {
    using h = queued("A", "B");
    h.client.menu.items = [];
    h.type(up);
    expect(h.screen()).toContain(refused);
    expect(h.sent).toEqual([]);
  });
  test("another token confirms nothing", () => {
    using h = queued("A", "B");
    h.key(up);
    h.pi.emit({
      type: "extension_ui_request",
      id: "held",
      method: "setStatus",
      statusKey: "pi-hand:held",
      statusText: crypto.randomUUID(),
    });
    expect(wrote(h)).toEqual([hold("hold")]);
  });
});
describe("a hold leaves no trace", () => {
  test("Escape before the answer ends it, and asks Pi for nothing", () => {
    using h = queued("A", "B");
    h.key(up, esc);
    h.pi.read();
    expect(wrote(h)).toEqual([hold("hold"), hold("release")]);
    expect([held(h), h.pi.commands]).toEqual([0, []]);
  });
  test("no session refresh, note, status or editor text", () => {
    using h = queued("A", "B");
    const before = h.client.chat.children.length;
    h.type(up);
    expect(h.screen()).toContain(list);
    h.type(esc);
    expect(JSON.stringify(h.sent)).not.toContain("get_");
    expect(h.client.chat.children).toHaveLength(before);
    expect(h.session.statuses.size).toBe(0);
    expect(h.editor.getText()).toBe("");
    expect(h.screen()).not.toContain("/hand");
  });
  test("nothing is written if the list is never opened", () => {
    using h = queued("A", "B");
    h.pi.finish();
    expect(JSON.stringify(h.sent)).not.toContain("/hand");
  });
});
function change(h: Host) {
  h.session.state = { ...state.data, sessionId: "next" };
  h.queue?.observe(undefined);
}
describe("a session change", () => {
  test("releases the hold that the new session started with", () => {
    using h = queued("A", "B");
    h.type(up);
    h.pi.end();
    h.pi.restart();
    expect(held(h)).toBe(1);
    change(h);
    h.pi.read();
    expect(held(h)).toBe(0);
    // The next list takes a new one.
    h.key("\u001b[17~");
    h.editor.setText("");
    h.type("C", altEnter, "D", altEnter, up);
    expect(h.screen()).toContain(list);
    expect(JSON.stringify(h.sent).match(/hold [\da-f-]{36}/gu)).toHaveLength(2);
  });
  test("releases one that may only arrive in the new session", () => {
    using h = queued("A", "B");
    h.key(up);
    change(h);
    h.pi.read();
    expect(held(h)).toBe(0);
  });
});
