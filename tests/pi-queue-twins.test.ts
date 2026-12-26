import { describe, expect, test } from "bun:test";
import { PiQueue } from "../tui/pi-queue.ts";
import type { Queued } from "../tui/pi-queue.ts";
import type { Event } from "../tui/rpc.ts";
import type { Lane } from "../tui/waiting.ts";

const image = (data: string) =>
  ({ type: "image", mimeType: "image/png", data }) as const;
const prompt = (lane: Lane, id: number, data?: string): Queued => ({
  text: "SAME",
  id,
  lane,
  pictures: data ? [{ id, name: `${id}.png`, picture: image(data) }] : [],
});
const update = (steering: Array<string>, followUp: Array<string>): Event => ({
  type: "queue_update",
  steering,
  followUp,
});
const announce = (text: string, ...data: Array<string>): Event => ({
  type: "message_start",
  message: {
    role: "user",
    content: [{ type: "text", text }, ...data.map(image)],
    timestamp: 0,
  },
});
const signal: Event = {
  type: "extension_ui_request",
  id: "signal",
  method: "setStatus",
  statusKey: "pi-hand:announced",
  statusText: "1",
};
const noted = "SAME\n\n[Image: resized]";
// Pi has taken the follow-up. Then an equal prompt steers.
function twins(late: Queued, taken: Queued) {
  const pi = new PiQueue();
  const receive = (...events: Array<Event>) => {
    for (const event of events) {
      pi.receive(event);
    }
  };
  const queue = (input: Queued, listed: Event) => {
    pi.sent(String(input.id), input);
    receive(listed, {
      type: "response",
      command: "prompt",
      id: String(input.id),
      success: true,
      data: { disposition: "queued" },
    });
  };
  receive({ type: "agent_start" }, signal);
  queue(taken, update([], ["SAME"]));
  queue(
    { text: "TAIL", id: 3, lane: "followUp", pictures: [] },
    update([], ["SAME", "TAIL"]),
  );
  receive({ type: "agent_end", messages: [], willRetry: false });
  queue(late, update(["SAME"], ["SAME", "TAIL"]));
  return {
    pi,
    receive,
    ids: () => pi.entries.map(({ input }) => input?.id ?? "new"),
    take() {
      pi.ask("ask");
      receive(update([], []), {
        type: "response",
        command: "clear_queue",
        id: "ask",
        success: true,
        data: { steering: [], followUp: [] },
      });
      return pi.collect()?.rows.map(({ id, uncertain }) => [id, !!uncertain]);
    },
  };
}
// Pi drops the first equal text from its list, steering first.
const dropped = update([], ["SAME", "TAIL"]);

describe("an equal prompt in the other lane", () => {
  const cases = [
    ["both with a picture", "B", "A"],
    ["only the one that was taken", undefined, "A"],
    ["only the one that steers", "B", undefined],
  ] as const;
  for (const [name, late, taken] of cases) {
    test(`its picture tells which one went: ${name}`, () => {
      const h = twins(prompt("steer", 2, late), prompt("followUp", 1, taken));
      h.receive(dropped, announce("SAME", ...(taken ? [taken] : [])), signal);
      expect([h.ids(), h.pi.count]).toEqual([[2, 3], 2]);
      expect(h.take()).toEqual([
        [2, false],
        [3, false],
      ]);
    });
  }
  test("the list that Pi still shows does not make up a prompt", () => {
    const h = twins(prompt("steer", 2, "B"), prompt("followUp", 1, "A"));
    h.receive(dropped, announce("SAME", "A"), signal);
    // An update that repeats the list, then one more prompt.
    h.receive(dropped, update([], ["SAME", "TAIL", "MORE"]));
    expect(h.ids()).toEqual([2, 3, "new"]);
    // B goes too, and Pi drops the text it still had.
    h.receive(update([], ["TAIL", "MORE"]), announce("SAME", "B"), signal);
    expect(h.ids()).toEqual([3, "new"]);
  });
  test("a resized picture still rules out the plain prompt", () => {
    const h = twins(prompt("steer", 2), prompt("followUp", 1, "A"));
    h.receive(dropped, announce(noted, "small"), signal);
    expect(h.take()).toEqual([
      [2, false],
      [3, false],
    ]);
  });
});
function unclear() {
  const h = twins(prompt("steer", 2, "B"), prompt("followUp", 1, "A"));
  h.receive(dropped, announce(noted, "small"), signal);
  return h;
}
describe("two resized pictures cannot be told apart", () => {
  test("one is still counted, and Pi goes on by itself", () => {
    const h = unclear();
    expect(h.pi.count).toBe(2);
    h.receive(update([], ["TAIL"]), announce(noted, "small"), signal);
    expect(h.ids()).toEqual([3]);
  });
  test("taken back, both are uncertain and the rest is not", () => {
    expect(unclear().take()?.toSorted()).toEqual([
      [1, true],
      [2, true],
      [3, false],
    ]);
  });
  test("so they are if the session changes", () => {
    const left = unclear().pi.leave();
    expect(new Set(left.map(({ id }) => id))).toEqual(new Set([1, 2, 3]));
    expect(left.every(({ uncertain }) => uncertain)).toBe(true);
  });
});
