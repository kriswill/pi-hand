import { describe, expect, test } from "bun:test";
import { altEnter, del, enter, esc, up } from "./queue-fixture.ts";
import { notes } from "./keyboard-fixture.ts";
import { connected } from "./queue-pi.ts";

const stop = "\u0003";
const list = "Queue paused";
function queued(...texts: Array<string>) {
  const h = connected();
  for (const text of texts) {
    h.type(text, altEnter);
  }
  h.pi.commands.length = 0;
  return h;
}
// Prompts written since, in order.
const written = (h: ReturnType<typeof connected>, from: number) =>
  h.sent
    .slice(from)
    .map((x) => JSON.stringify(x).match(/message":"([^"]*)/u)?.[1])
    .filter((text) => text !== undefined);

describe("order", () => {
  test("prompts from Pi go ahead of one typed while Pi was asked", () => {
    using h = queued("A", "B");
    h.key(up);
    h.key("D", altEnter);
    h.pi.read();
    h.type(esc);
    h.pi.finish();
    expect(h.pi.delivered).toEqual(["A", "B", "D"]);
  });
  test("Pi is not asked while a returned prompt has no reply", () => {
    using h = queued("A", "B");
    h.type(up);
    h.key(esc);
    // A is on its way. A list opened now would show B alone.
    h.key(up);
    expect(h.screen()).not.toContain(list);
    expect(h.sent.at(-1)).toMatchObject({ message: "A" });
    h.pi.read();
    expect(h.screen()).toContain(list);
    h.type(esc);
    h.pi.finish();
    expect(h.pi.delivered).toEqual(["A", "B"]);
  });
});
describe("what ends a Stop", () => {
  test("not a prompt that Pi queued while it was stopping", () => {
    using h = queued("A");
    // Sent just before the Stop. Pi queues it just after.
    h.key("late", altEnter);
    h.key(stop);
    h.pi.read();
    h.type(up);
    expect(h.screen()).toContain("Esc done, waits for your next prompt");
    h.type(esc);
    expect([h.owner.count, h.pi.waiting]).toEqual([2, []]);
    h.pi.settle(true);
    h.pi.read();
    expect([h.owner.count, h.pi.delivered]).toEqual([2, []]);
  });
  test("not a run of an extension after a prompt that started none", () => {
    using h = queued("A", "B");
    h.type(up, stop);
    h.pi.settle(true);
    h.type(esc);
    h.pi.handles.add("only handled");
    h.type("only handled", enter);
    expect(h.pi.commands.at(-1)).toEqual(["only handled", "steering", 0]);
    h.pi.begin();
    h.pi.read();
    expect(h.screen()).toContain("[2 queued here] · wait for your next prompt");
    expect([h.owner.count, h.pi.waiting]).toEqual([2, []]);
  });
  test("a run that ended by itself just before it takes a prompt again", () => {
    using h = queued("A", "B");
    h.type(up, esc, stop);
    // Too late: Pi had finished, so it reports no abort.
    h.pi.settle(false);
    h.type("next", enter);
    expect(h.screen()).not.toContain("Pi is stopping");
    h.pi.finish();
    expect(h.pi.delivered).toEqual(["next", "A", "B"]);
  });
});
describe("giving back", () => {
  test("a refusal caused by compaction is tried again", () => {
    using h = queued("A", "B");
    h.type(up);
    h.pi.refusal = "Cannot prompt during compaction";
    h.pi.once = true;
    h.type(esc);
    expect(h.screen()).not.toContain("held");
    expect(h.pi.waiting).toEqual(["A", "B"]);
  });
  test("but only once", () => {
    using h = queued("A", "B");
    h.type(up);
    h.pi.refusal = "Cannot prompt during compaction";
    h.type(esc);
    expect(h.pi.commands).toHaveLength(3);
    expect(h.screen()).toContain("held · Cannot prompt during compaction");
  });
  test("nothing goes out while a shell command runs", () => {
    using h = queued("A", "B");
    h.type(up);
    let running = true;
    Object.defineProperty(h.session.shell, "running", { get: () => running });
    const { length } = h.sent;
    h.type(esc);
    h.pi.signal();
    expect(written(h, length)).toEqual([]);
    running = false;
    h.pi.signal();
    h.pi.read();
    expect(h.pi.waiting).toEqual(["A", "B"]);
  });
  test("a prompt on its way counts as unsent work", () => {
    using h = queued("A", "B");
    h.type(up, del);
    h.key(esc);
    // B alone is left, written but not answered.
    expect(h.owner.count).toBe(0);
    h.key("/quit", enter);
    expect(h.session.closing).toBe(false);
    expect(notes(h)).toContain("queued here");
    h.pi.read();
    h.type("/quit", enter);
    expect(h.session.closing).toBe(true);
  });
  test("a Stop meanwhile counts those already back in Pi", () => {
    using h = queued("A", "B", "C");
    h.type(up);
    h.key(esc);
    h.key(stop);
    // Pi takes A back, then stops.
    h.pi.read();
    h.pi.settle(true);
    expect([h.pi.waiting, h.owner.count]).toEqual([["A"], 2]);
    expect(h.screen()).toContain("[3 queued] · wait for your next prompt");
  });
});
