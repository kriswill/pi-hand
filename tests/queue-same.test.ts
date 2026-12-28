// What the client still lists after Pi started a new queue, and what an open
// panel keeps when its session is left.
import { describe, expect, test } from "bun:test";
import { altEnter, del, down, enter, esc, up } from "./queue-fixture.ts";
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
});
