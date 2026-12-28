import { describe, expect, test } from "bun:test";
import { PiQueue } from "../tui/pi-queue.ts";
import type { Queued } from "../tui/pi-queue.ts";
import type { Event } from "../tui/rpc.ts";

const shot = {
  id: 1,
  name: "a.png",
  picture: { type: "image" as const, mimeType: "image/png", data: "" },
};
const plain = (text: string, id: number): Queued => ({
  text,
  id,
  lane: "followUp",
  pictures: [],
});
const look = { ...plain("look", 1), pictures: [shot] };
const command = { ...plain("/nothing", 9), message: "/nothing" };
const listed = (...followUp: Array<string>) =>
  ({ type: "queue_update", steering: [], followUp }) as const;
const reply = (
  id: string,
  disposition: "queued" | "handled" | "started" = "queued",
): Event => ({
  type: "response",
  command: "prompt",
  id,
  success: true,
  data: { disposition },
});
const refused = (id: string): Event => ({
  type: "response",
  command: "prompt",
  id,
  success: false,
  error: "No API key",
});
// Each prompt in order, by ID, then what Pi says. The IDs of the prompts that
// the rows belong to, or none for an extension's.
function owners(sent: Array<Queued>, ...events: Array<Event>) {
  const pi = new PiQueue();
  for (const input of sent) {
    pi.sent(String(input.id), input);
  }
  for (const event of events) {
    pi.receive(event);
  }
  return pi.entries.map(({ input }) => input?.id);
}

describe("two prompts on their way to Pi keep what belongs to each", () => {
  test("a command answered first leaves the other its picture", () => {
    const events = [reply("9", "handled"), listed("look"), reply("1")];
    expect(owners([look, command], ...events)).toEqual([1]);
  });
  test("different texts, listed in either order", () => {
    const b = plain("B", 2);
    const events = [listed("B"), reply("2"), listed("B", "look"), reply("1")];
    expect(owners([look, b], ...events)).toEqual([2, 1]);
    const together = [listed("B"), listed("B", "look")];
    expect(owners([look, b], ...together, reply("2"), reply("1"))).toEqual([
      2, 1,
    ]);
  });
  test("equal texts, each answered at once or both listed first", () => {
    const same = plain("look", 2);
    const rows = [listed("look"), listed("look", "look")] as const;
    const apart = [rows[0], reply("1"), rows[1], reply("2")];
    expect(owners([look, same], ...apart)).toEqual([1, 2]);
    expect(owners([look, same], ...rows, reply("1"), reply("2"))).toEqual([
      1, 2,
    ]);
    // Pi may finish with the later one first.
    expect(owners([look, same], ...rows, reply("2"), reply("1"))).toEqual([
      2, 1,
    ]);
  });
  test("texts that a hook changed, both listed first", () => {
    const events = [listed("LOOK"), listed("LOOK", "B!"), reply("1")];
    const b = plain("B", 2);
    expect(owners([look, b], ...events, reply("2"))).toEqual([1, 2]);
  });
  test("one changed text beside an unchanged one", () => {
    const events = [listed("LOOK"), listed("LOOK", "B"), reply("1")];
    const b = plain("B", 2);
    expect(owners([look, b], ...events, reply("2"))).toEqual([1, 2]);
  });
});
describe("two prompts that are easy to mix up", () => {
  const b = plain("B", 2);
  test("the same text in both lanes", () => {
    const steering: Queued = { ...plain("look", 2), lane: "steer" };
    const both = { ...listed("look"), steering: ["look"] };
    const events = [listed("look"), both, reply("1"), reply("2")];
    // Steering comes first in Pi.
    expect(owners([look, steering], ...events)).toEqual([2, 1]);
  });
  test("a hook gives one the text of the other: neither loses its input", () => {
    const events = [listed("look"), listed("look", "look"), reply("1")];
    const ids = owners([look, b], ...events, reply("2"));
    expect(new Set(ids)).toEqual(new Set([1, 2]));
  });
  test("an extension's prompt before them", () => {
    const events = [listed("X"), listed("X", "LOOK"), listed("X", "LOOK", "B")];
    const ids = owners([look, b], ...events, reply("1"), reply("2"));
    expect(ids).toEqual([undefined, 1, 2]);
  });
});
test("a row that Pi has announced is nobody's any more", () => {
  const pi = new PiQueue();
  const same = plain("look", 2);
  pi.receive({ type: "agent_start" });
  // The message that opens a run was never queued.
  pi.receive({
    type: "message_start",
    message: { role: "user", content: "START", timestamp: 0 },
  });
  pi.sent("1", look);
  pi.sent("2", same);
  // An extension's prompt with the same text goes to the model first.
  for (const event of [
    listed("look"),
    listed(),
    {
      type: "message_start",
      message: { role: "user", content: "look", timestamp: 0 },
    },
    listed("look"),
    reply("1"),
    refused("2"),
  ] satisfies Array<Event>) {
    pi.receive(event);
  }
  expect(pi.entries.map(({ input }) => input?.id ?? "new")).toEqual([1]);
});
const announced = (text: string): Event => ({
  type: "message_start",
  message: { role: "user", content: text, timestamp: 0 },
});
// Pi has taken one of them, but announces it only after this.
const clear = (pi: PiQueue, ...followUp: Array<string>) => {
  pi.receive({ type: "agent_end", messages: [], willRetry: false });
  pi.ask("ask");
  pi.receive(listed());
  pi.receive({
    type: "response",
    command: "clear_queue",
    id: "ask",
    success: true,
    data: { steering: [], followUp },
  });
};
// During a run, without the message that opened it.
const doubt = (sent: Array<Queued>, ...events: Array<Event>) => {
  const pi = new PiQueue();
  pi.receive({ type: "agent_start" });
  pi.receive({
    type: "message_start",
    message: { role: "user", content: "START", timestamp: 0 },
  });
  for (const input of sent) {
    pi.sent(String(input.id), input);
  }
  for (const event of events) {
    pi.receive(event);
  }
  return pi;
};
describe("nobody can tell which row has the picture", () => {
  const why = "a picture may belong to either of two prompts";
  test("a hook queued the same text and rewrote the user's", () => {
    const rows = [listed("look"), listed("look", "LOOKED")];
    const pi = doubt([look], ...rows, reply("1"));
    expect(pi.doubt).toBe(why);
    pi.receive(listed("LOOKED"));
    pi.receive(announced("look"));
    expect([pi.count, pi.doubt]).toEqual([1, why]);
    pi.receive(listed());
    pi.receive(announced("LOOKED"));
    expect([pi.count, pi.doubt]).toEqual([0, undefined]);
    expect(pi.leave()).toEqual([]);
  });
  test("the prompt is a draft, once, until both rows are announced", () => {
    const rows = [listed("look"), listed("look", "LOOKED")];
    for (const sent of [[], [listed("LOOKED"), announced("look")]]) {
      const pi = doubt([look], ...rows, reply("1"), ...sent);
      expect(pi.leave()).toEqual([{ ...look, uncertain: true }]);
    }
  });
  test("a note about a picture belongs to the longest text that fits", () => {
    const long = { ...look, id: 2, text: "look\n\nmore" };
    const texts = ["look", long.text] as const;
    const pi = doubt([look], listed("look"), reply("1"));
    pi.sent("2", long);
    pi.receive(listed(...texts));
    pi.receive(reply("2"));
    clear(pi, ...texts);
    pi.receive(announced(`${long.text}\n\n[Image: resized]`));
    expect(pi.leave().map(({ id }) => id)).toEqual([1]);
  });
  test("one new row, or none with a picture, is no doubt", () => {
    expect(doubt([look], listed("LOOKED"), reply("1")).doubt).toBeUndefined();
    const text = plain("look", 1);
    const rows = [listed("look"), listed("look", "LOOKED")];
    expect(doubt([text], ...rows, reply("1")).doubt).toBeUndefined();
    // The row of the other prompt is known.
    const b = plain("B", 2);
    const events = [listed("B"), reply("2"), listed("B", "look"), reply("1")];
    expect(doubt([look, b], ...events).doubt).toBeUndefined();
  });
  test("before the reply Pi is not asked", () => {
    const pi = doubt([look]);
    pi.receive({ type: "agent_settled", aborted: false });
    expect(pi.safe).toBe(true);
    pi.receive(listed("look"));
    expect(pi.safe).toBe(false);
    pi.receive(reply("1"));
    expect(pi.safe).toBe(true);
    // Text alone has nothing to lose.
    pi.sent("2", plain("B", 2));
    pi.receive(listed("look", "B"));
    expect(pi.safe).toBe(true);
  });
});
test("a text without pictures left the list instead of the one that fits", () => {
  const long = { ...look, id: 2, text: "look\n\nmore" };
  const plainLong: Queued = { ...long, id: 3, pictures: [], lane: "steer" };
  const steered: Queued = { ...look, lane: "steer" };
  const both = (steering: Array<string>): Event => ({
    ...listed(long.text),
    steering,
  });
  const pi = doubt([long], listed(long.text), reply("2"));
  pi.sent("1", steered);
  pi.receive(both(["look"]));
  pi.receive(reply("1"));
  pi.sent("3", plainLong);
  for (const event of [
    both(["look", long.text]),
    reply("3"),
    // Pi has taken the first three. It announces the follow-up, and drops the
    // steered text.
    both([long.text]),
    both([]),
    announced(`${long.text}\n\n[Image: resized]`),
  ]) {
    pi.receive(event);
  }
  expect(pi.entries.map(({ input }) => input?.id)).toEqual([1, 3]);
});
describe("a prompt may contain a note that Pi would add", () => {
  const text = "look\n\n[Image: resized]";
  const [shot] = look.pictures;
  if (!shot) {
    throw Error("No picture");
  }
  const other = { ...shot, picture: { ...shot.picture, data: "other" } };
  const pasted: Queued = { ...look, id: 2, text, pictures: [other] };
  const small: Event = {
    type: "message_start",
    message: {
      role: "user",
      content: [
        { type: "text", text },
        { type: "image", mimeType: "image/png", data: "small" },
      ],
      timestamp: 0,
    },
  };
  const queued = () => {
    const pi = doubt([look], listed("look"), reply("1"));
    pi.sent("2", pasted);
    pi.receive(listed("look", text));
    pi.receive(reply("2"));
    return pi;
  };
  test("the text that left Pi's list tells", () => {
    const pi = queued();
    pi.receive(listed(text));
    pi.receive(small);
    expect(pi.entries.map(({ input }) => input?.id)).toEqual([2]);
  });
  test("after Pi gave its queue back, the pictures tell", () => {
    const pi = queued();
    clear(pi, "look", text);
    pi.receive(small);
    expect(pi.leave().map(({ id }) => id)).toEqual([2]);
  });
  test("nor does a hook that changed the pictures hide what went", () => {
    const pi = queued();
    clear(pi, "look", text);
    pi.receive(announced("look"));
    expect(pi.leave().map(({ id }) => id)).toEqual([2]);
  });
  test("a session change forgets what left the list", () => {
    const pi = queued();
    pi.receive(listed(text));
    pi.leave();
    pi.sent("3", { ...look, id: 3 });
    pi.receive(listed("look"));
    pi.receive(reply("3"));
    pi.receive(announced("another"));
    expect(pi.entries.map(({ input }) => input?.id)).toEqual([3]);
  });
});
describe("a prompt that Pi did not queue takes no row", () => {
  const b = plain("look", 2);
  for (const [name, answer] of [
    ["refused", refused("2")],
    ["handled, or stopped by the profile", reply("2", "handled")],
    ["started", reply("2", "started")],
  ] as const) {
    test(name, () => {
      const row = listed("look");
      expect(owners([look, b], answer, row, reply("1"))).toEqual([1]);
      expect(owners([look, b], row, answer, reply("1"))).toEqual([1]);
    });
  }
});
test("an extension's prompt listed just before keeps no owner", () => {
  const events = [listed("X"), listed("X", "LOOK"), reply("1")];
  expect(owners([look], ...events)).toEqual([undefined, 1]);
  // Also while a slow command has no reply yet.
  expect(owners([look, command], ...events)).toEqual([undefined, 1]);
});
test("a prompt without a reply belongs to the next session only if that lists it", () => {
  // Pi lists a prompt right before its reply.
  const pi = new PiQueue();
  pi.sent("1", look);
  pi.sent("2", plain("B", 2));
  expect(pi.leave()).toEqual([]);
  for (const event of [listed("look"), reply("1"), reply("2")]) {
    pi.receive(event);
  }
  expect(pi.entries.map(({ input }) => input)).toEqual([look]);
  // The old session had listed this one, so an equal row is not its own.
  const old = new PiQueue();
  old.sent("1", look);
  old.receive(listed("look"));
  old.leave();
  old.receive(listed("look"));
  old.receive(reply("1"));
  expect(old.entries.map(({ input }) => input)).toEqual([undefined]);
});
