// What the client still lists after Pi started a new queue, and what an open
// panel keeps when its session is left.
import { describe, expect, test } from "bun:test";
import { altEnter, del, down, enter, esc, up } from "./queue-fixture.ts";
import { interrupt, pixel } from "./queue-panel-fixture.ts";
import { state } from "./session-fixture.ts";
import { testModel } from "./pi-fixture.ts";
import { opens, queued, recovered, verify } from "./switch-fixture.ts";

test("a prompt queued after the same session opened again is listed too", () => {
  using h = queued("OLD");
  h.pi.end();
  h.pi.reopen();
  h.pi.begin("NEW");
  h.type("SECOND", altEnter);
  expect(h.pi.waiting).toEqual(["SECOND"]);
  // Pi has dropped OLD, and only the client still has it.
  expect(h.screen()).toContain("[2 queued]");
  h.type(up);
  expect(h.screen()).toMatch(/OLD[^]*SECOND/u);
});
test("a prompt that Pi takes before the clear is not returned as well", () => {
  using h = queued("OLD");
  h.pi.end();
  h.pi.reopen();
  h.pi.begin("NEW");
  h.type("SECOND", altEnter);
  h.key(up);
  // Pi holds back its next step, and the client asks for the queue.
  h.pi.read(1);
  // Pi takes one, reads clear_queue, and only then announces it.
  h.pi.take();
  h.pi.read();
  h.pi.announce();
  h.pi.signal();
  expect(h.pi.delivered).toEqual(["NEW", "SECOND"]);
  expect(h.editor.getText()).toBe("OLD");
  expect(h.queue?.handoff.total).toBe(0);
});
test("an equal prompt queued after the same session opened again keeps its picture", () => {
  using h = queued();
  h.session.state = {
    ...state.data,
    model: testModel({ input: ["text", "image"] }),
  };
  const look = (id: number) => {
    h.drafts.pictures.add(pixel, `${id}.png`);
    h.type("look", altEnter);
  };
  look(1);
  h.pi.end();
  h.pi.reopen();
  h.pi.begin("NEW");
  look(2);
  expect(h.screen()).toContain("[2 queued]");
  h.type(up);
  const names = h.queue?.owner
    .leave("done")
    .map(({ pictures }) => pictures.map(({ name }) => name));
  expect(names).toEqual([["1.png"], ["2.png"]]);
});
function edited() {
  const h = queued("WAIT", "LATER");
  h.type(up);
  h.type(enter, " do not publish", enter);
  expect(h.screen()).toContain("1 edit");
  return h;
}
describe("an edit saved in the open list goes with its session", () => {
  test("while the list is open", () => {
    using h = edited();
    h.key(down);
    opens(h, "next");
    verify(h, "next");
    expect(recovered(h, 2)).toEqual(["WAIT do not publish", "LATER"]);
  });
  test("and the open editor wins for its row", () => {
    using h = edited();
    h.key(down, up, enter, " yet");
    opens(h, "next");
    verify(h, "next");
    expect(recovered(h, 2)).toEqual(["WAIT do not publish yet", "LATER"]);
  });
  test("a removed prompt is a draft again, not gone", () => {
    using h = edited();
    h.key(down, del);
    opens(h, "next");
    verify(h, "next");
    expect(recovered(h, 2)).toEqual(["WAIT do not publish", "LATER"]);
  });
  test("a list closed with its edits kept", () => {
    using h = edited();
    Object.defineProperty(h.client.terminal, "rows", { value: 8 });
    h.frame();
    h.key(esc);
    expect(h.queue?.open).toBe(false);
    opens(h, "next");
    verify(h, "next");
    expect(recovered(h, 2)).toEqual(["WAIT do not publish", "LATER"]);
  });
  test("a list that a question closed, though it says that edits are lost", () => {
    using h = edited();
    interrupt(h);
    expect(h.queue?.open).toBe(false);
    expect(h.screen()).toContain("Queue held · staged edits discarded");
    opens(h, "next");
    verify(h, "next");
    expect(recovered(h, 2)).toEqual(["WAIT do not publish", "LATER"]);
  });
  test("but not once the originals were opened again", () => {
    using h = edited();
    interrupt(h);
    h.type(up);
    expect(h.screen()).not.toContain("do not publish");
    interrupt(h);
    opens(h, "next");
    verify(h, "next");
    expect(recovered(h, 2)).toEqual(["WAIT", "LATER"]);
  });
});
