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
  queue(
    late,
    late.lane === "steer"
      ? update(["SAME"], ["SAME", "TAIL"])
      : update([], ["SAME", "TAIL", "SAME"]),
  );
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
    // Pi was asked, and has emptied its queue, before it announced anything.
    early(...events: Array<Event>) {
      pi.ask("ask");
      receive(update([], []), {
        type: "response",
        command: "clear_queue",
        id: "ask",
        success: true,
        data: { steering: [], followUp: [] },
      });
      receive(...events);
      return pi.collect();
    },
  };
}
// Pi drops the first equal text from its list, steering first.
const dropped = update([], ["SAME", "TAIL"]);

const twin = "two equal prompts wait";
test("a prompt without a picture is in no doubt once the others went", () => {
  const h = twins(prompt("steer", 2, "B"), prompt("followUp", 1, "A"));
  h.pi.sent("4", prompt("steer", 4));
  h.receive(update(["SAME", "SAME"], ["SAME", "TAIL"]), {
    type: "response",
    command: "prompt",
    id: "4",
    success: true,
    data: { disposition: "queued" },
  });
  h.receive(update(["SAME"], ["SAME", "TAIL"]), announce(noted, "small"));
  expect(h.pi.doubt).toBe(twin);
  h.receive(update([], ["SAME", "TAIL"]), announce("SAME", "B"), signal);
  expect([h.pi.count, h.pi.doubt]).toEqual([2, undefined]);
});
describe("a picture that waits twice", () => {
  test("in both lanes it leaves a different one beside it in doubt", () => {
    const h = twins(prompt("steer", 2, "A"), prompt("followUp", 1, "A"));
    const answer: Event = {
      type: "response",
      command: "prompt",
      id: "4",
      success: true,
      data: { disposition: "queued" },
    };
    h.pi.sent("4", prompt("followUp", 4, "B"));
    h.receive(update(["SAME"], ["SAME", "TAIL", "SAME"]), answer);
    const rest = update([], ["SAME", "TAIL", "SAME"]);
    h.receive(rest, announce("SAME", "A"), signal);
    expect([h.pi.count, h.pi.doubt]).toEqual([3, twin]);
    // Whichever went, the different one is still among the drafts.
    const left = h.pi.leave();
    expect(new Set(left.map(({ id }) => id))).toEqual(new Set([1, 2, 3, 4]));
  });
  test("nor do two rows without a picture", () => {
    const h = twins(prompt("steer", 2), prompt("followUp", 1));
    h.pi.sent("4", prompt("followUp", 4, "B"));
    const rest = update([], ["SAME", "TAIL", "SAME"]);
    h.receive(update(["SAME"], ["SAME", "TAIL", "SAME"]), {
      type: "response",
      command: "prompt",
      id: "4",
      success: true,
      data: { disposition: "queued" },
    });
    h.receive(rest, announce("SAME"), signal);
    expect([h.pi.count, h.pi.doubt]).toEqual([3, undefined]);
  });
  test("alone it leaves none", () => {
    const h = twins(prompt("steer", 2, "A"), prompt("followUp", 1, "A"));
    h.receive(dropped, announce("SAME", "A"), signal);
    expect([h.pi.count, h.pi.doubt]).toEqual([2, undefined]);
  });
});
describe("what certainly went does not come back", () => {
  const listed = update(["SAME"], ["SAME", "TAIL", "SAME"]);
  const rest = update([], ["SAME", "TAIL", "SAME"]);
  function third(before: boolean) {
    const h = twins(prompt("steer", 2, "B"), prompt("followUp", 1, "A"));
    const queue = (now: Event) => {
      h.pi.sent("4", prompt("followUp", 4, "C"));
      h.receive(now, {
        type: "response",
        command: "prompt",
        id: "4",
        success: true,
        data: { disposition: "queued" },
      });
    };
    if (before) {
      queue(listed);
      h.receive(rest, announce(noted, "small"), signal);
    } else {
      h.receive(dropped, announce(noted, "small"), signal);
      queue(rest);
    }
    // Its own picture tells.
    h.receive(update([], ["TAIL", "SAME"]), announce("SAME", "A"), signal);
    return new Set(h.pi.leave().map(({ id }) => id));
  }
  test("while two others are in doubt", () => {
    expect(third(true)).toEqual(new Set([2, 3, 4]));
  });
  test("nor the one that was in doubt before", () => {
    expect(third(false)).toEqual(new Set([3, 4]));
  });
});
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
  test("so Pi keeps them, until it has announced the other too", () => {
    const h = unclear();
    expect([h.pi.count, h.pi.doubt]).toEqual([2, twin]);
    h.receive(update([], ["TAIL"]), announce(noted, "small"), signal);
    expect([h.ids(), h.pi.doubt]).toEqual([[3], undefined]);
    expect(h.take()).toEqual([[3, false]]);
  });
  test("a third one does not end the doubt", () => {
    const h = unclear();
    const next = prompt("followUp", 4, "C");
    h.pi.sent("4", next);
    h.receive(update([], ["SAME", "TAIL", "SAME"]), {
      type: "response",
      command: "prompt",
      id: "4",
      success: true,
      data: { disposition: "queued" },
    });
    // Which of the two is now left? They share a lane, but the one from before
    // may have been in the other.
    const rest = update([], ["TAIL", "SAME"]);
    h.receive(rest, announce(noted, "small"), signal);
    expect([h.pi.count, h.pi.doubt]).toEqual([2, twin]);
  });
  test("equal pictures, or none, leave no doubt that matters", () => {
    for (const data of ["A", undefined]) {
      const h = twins(prompt("steer", 2, data), prompt("followUp", 1, data));
      h.receive(dropped, announce(noted, "small"), signal);
      expect([h.pi.count, h.pi.doubt]).toEqual([2, undefined]);
    }
  });
  test("in one lane Pi takes the first", () => {
    const h = twins(prompt("followUp", 2, "B"), prompt("followUp", 1, "A"));
    const rest = update([], ["TAIL", "SAME"]);
    h.receive(rest, announce(noted, "small"), signal);
    expect([h.ids(), h.pi.doubt]).toEqual([[3, 2], undefined]);
  });
  test("after Pi was asked, each is an uncertain draft, once", () => {
    const h = twins(prompt("steer", 2, "B"), prompt("followUp", 1, "A"));
    const taken = h.early(announce(noted, "small"), signal);
    const rows = taken?.rows.map(({ id, uncertain }) => [id, !!uncertain]);
    expect(rows?.toSorted()).toEqual([
      [1, true],
      [2, true],
      [3, false],
    ]);
    expect(taken?.sent).toBe(1);
    // Nothing of it is left behind.
    expect(h.pi.leave()).toEqual([]);
  });
  test("so they are if the session changes", () => {
    const left = unclear().pi.leave();
    expect(left).toHaveLength(3);
    expect(new Set(left.map(({ id }) => id))).toEqual(new Set([1, 2, 3]));
    expect(left.every(({ uncertain }) => uncertain)).toBe(true);
  });
});
