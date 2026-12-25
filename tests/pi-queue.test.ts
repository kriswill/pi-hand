import { describe, expect, test } from "bun:test";
import { PiQueue } from "../tui/pi-queue.ts";
import type { Event } from "../tui/rpc.ts";

const user = (content: string) =>
  ({
    type: "message_start",
    message: { role: "user", content, timestamp: 0 },
  }) as const;
const picture = {
  id: 1,
  name: "a.png",
  picture: { type: "image" as const, mimeType: "image/png", data: "" },
};
const listed = (...followUp: Array<string>) =>
  ({ type: "queue_update", steering: [], followUp }) as const;
const cleared = (...followUp: Array<string>): Event => ({
  type: "response",
  command: "clear_queue",
  id: "ask",
  success: true,
  data: { steering: [], followUp },
});
const signal = {
  type: "extension_ui_request",
  id: "signal",
  method: "setStatus",
  statusKey: "pi-hand:announced",
  statusText: "1",
} as const;
const started = { type: "agent_start" } as const;
const settled = { type: "agent_settled", aborted: true } as const;
function queue(...events: Array<Event>) {
  const pi = new PiQueue();
  for (const event of events) {
    pi.receive(event);
  }
  return pi;
}
function rest(pi: PiQueue, ...events: Array<Event>) {
  for (const event of events) {
    expect(pi.collect()).toBeUndefined();
    pi.receive(event);
  }
  const { rows, sent } = pi.collect() ?? { rows: [], sent: -1 };
  return [rows.map(({ text }) => text), sent];
}

test("the prompt that starts a run never stands for an equal queued one", () => {
  const pi = queue(listed("same"), settled);
  pi.ask("ask");
  const events = [started, listed(), cleared("same"), user("same"), signal];
  expect(rest(pi, ...events)).toEqual([["same"], 0]);
});
test("a run an extension starts has no such first prompt", () => {
  const pi = queue(listed("same"), settled);
  pi.ask("ask");
  const custom = {
    type: "message_start",
    message: {
      role: "custom",
      customType: "x",
      content: "",
      display: false,
      timestamp: 0,
    },
  } as const;
  const events = [started, listed(), cleared("same"), custom, user("same")];
  expect(rest(pi, ...events, signal)).toEqual([[], 1]);
});
test("a prompt that left the list before the clear goes to the model once", () => {
  const pi = queue(started, signal, listed("same", "same"), {
    type: "turn_end",
    message: user("").message,
    toolResults: [],
  });
  pi.ask("ask");
  const events = [listed("same"), listed(), cleared("same"), user("same")];
  expect(rest(pi, ...events, signal)).toEqual([["same"], 1]);
});
test("a note about a resized picture still matches the prompt", () => {
  const pi = queue(started, signal);
  pi.sent("p", {
    text: "look",
    lane: "followUp",
    pictures: [picture],
  });
  pi.receive(listed("look"));
  pi.receive({
    type: "response",
    command: "prompt",
    id: "p",
    success: true,
    data: { disposition: "queued" },
  });
  pi.receive({
    type: "turn_end",
    message: user("").message,
    toolResults: [],
  });
  pi.ask("ask");
  const announced = user("look\n\n[Image: resized]");
  expect(rest(pi, listed(), cleared("look"), announced, signal)).toEqual([
    [],
    1,
  ]);
});
describe("a taken prompt with a picture is not the plain one beside it", () => {
  for (const note of ["", "\n\n[Image: resized]"]) {
    test(note ? "with a note about its size" : "of the same text", () => {
      const pi = queue(started, signal, listed("look"), {
        type: "turn_end",
        message: user("").message,
        toolResults: [],
      });
      // Pi has taken "look" with its picture. A plain "look" now steers.
      pi.sent("p", { text: "look", lane: "steer", pictures: [] });
      const followUp = ["look"];
      pi.receive({ type: "queue_update", steering: ["look"], followUp });
      pi.receive({
        type: "response",
        command: "prompt",
        id: "p",
        success: true,
        data: { disposition: "queued" },
      });
      pi.entries
        .filter((row) => row.lane === "followUp")
        .forEach((row) => {
          row.input = { text: "look", lane: "followUp", pictures: [picture] };
        });
      pi.ask("ask");
      const content = [
        { type: "text" as const, text: `look${note}` },
        picture.picture,
      ];
      const message = { role: "user" as const, content, timestamp: 0 };
      const taken = { type: "message_start", message } as const;
      for (const event of [listed(), cleared("look"), taken, signal]) {
        pi.receive(event);
      }
      expect(pi.collect()).toEqual({
        rows: [{ text: "look", lane: "steer", pictures: [] }],
        sent: 1,
      });
    });
  }
});
test("what Pi returned for certain is not lost to a later equal prompt", () => {
  const pi = queue(started, signal, listed("same"));
  pi.ask("ask");
  // Between our clear and its reply, an extension queues the same text.
  const turn = {
    type: "turn_end",
    message: user("").message,
    toolResults: [],
  } satisfies Event;
  const later = [listed("same", "B"), turn, listed("B"), user("same")];
  expect(rest(pi, listed(), ...later, cleared("same"))).toEqual([["same"], 0]);
  expect(pi.count).toBe(1);
});
test("a list emptied by its last prompt is not taken for the clear", () => {
  const turn = {
    type: "turn_end",
    message: user("").message,
    toolResults: [],
  } as const;
  const asked = () => {
    const pi = queue(started, signal, listed("A"), {
      ...turn,
      toolResults: [],
    });
    pi.ask("ask");
    return pi;
  };
  // Pi delists A, announces it, and only then reads the command.
  const events = [listed(), user("A"), listed(), cleared()];
  expect(rest(asked(), ...events, signal)).toEqual([[], 0]);
  // The command comes between the two halves of the announcement.
  const between = [listed(), listed(), cleared(), user("A")];
  expect(rest(asked(), ...between, signal)).toEqual([[], 1]);
});
test("a prompt whose text an extension changed does not stay counted", () => {
  const pi = queue(started, signal, listed("A", "B"));
  for (const event of [listed("B"), user("A, rewritten"), signal]) {
    pi.receive(event);
  }
  expect(pi.entries.map(({ text }) => text)).toEqual(["B"]);
});
test("an equal prompt that arrives after the clear stays in Pi", () => {
  const pi = queue(started, signal, listed("same"), {
    type: "turn_end",
    message: user("").message,
    toolResults: [],
  });
  pi.ask("ask");
  const events = [
    listed(),
    cleared("same"),
    listed("same"),
    listed(),
    user("same"),
  ];
  expect(rest(pi, ...events, signal)).toEqual([[], 1]);
  expect(pi.count).toBe(1);
});
const ended: Event = { type: "agent_end", messages: [], willRetry: false };
const compacting = { type: "compaction_start", reason: "threshold" } as const;
const compacted = {
  type: "compaction_end",
  reason: "threshold",
  result: undefined,
  aborted: false,
  willRetry: false,
} as const;
function safe(pi: PiQueue, ...events: Array<Event>) {
  return events.map((event) => {
    pi.receive(event);
    return pi.safe;
  });
}
test("after agent_end Pi may already have taken the next prompt", () => {
  const pi = queue(started, signal, listed("A", "B"));
  expect(safe(pi, ended, started, listed("B"), user("A"), signal)).toEqual([
    false,
    false,
    false,
    false,
    true,
  ]);
});
test("a compaction between runs is safe until it ends", () => {
  const pi = queue(started, signal, listed("A"));
  expect(safe(pi, ended, compacting, compacted, started)).toEqual([
    false,
    true,
    false,
    false,
  ]);
  // Once Pi has settled, nothing can be taken either way.
  const idle = queue(started, signal, listed("A"), ended, settled);
  expect(safe(idle, compacting, compacted)).toEqual([true, true]);
});
test("a compaction in the middle of a run is not safe", () => {
  const pi = queue(started, signal, listed("A"));
  pi.receive({
    type: "turn_end",
    message: user("").message,
    toolResults: [],
  });
  expect(safe(pi, compacting, compacted)).toEqual([false, false]);
  // Nor when an earlier run of the same job had ended.
  const again = queue(started, ended, started);
  expect(safe(again, compacting)).toEqual([false]);
});
test("a wait before a retry is not safe, because nothing marks its end", () => {
  const pi = queue(started, signal, listed("A"), ended);
  const retry = {
    type: "auto_retry_start",
    attempt: 1,
    maxAttempts: 3,
    delayMs: 2000,
    errorMessage: "overloaded",
  } as const;
  expect(safe(pi, retry)).toEqual([false]);
});
test("a reply that lands after the compaction is judged by what follows", () => {
  const compaction = () => {
    const pi = queue(started, signal, listed("A", "B"), ended, compacting);
    expect(pi.safe).toBe(true);
    pi.ask("ask");
    return pi;
  };
  const landed = [compacted, listed(), cleared("A", "B")];
  // Pi went on with A before it read the command.
  const taken = [...landed, started, user("A"), signal];
  expect(rest(compaction(), ...taken)).toEqual([["B"], 1]);
  // Or it had taken nothing, and stopped.
  expect(rest(compaction(), ...landed, settled)).toEqual([["A", "B"], 0]);
  // Emptied while Pi was still compacting: all of it is back.
  const during = [listed(), cleared("A", "B")];
  expect(rest(compaction(), ...during)).toEqual([["A", "B"], 0]);
});
