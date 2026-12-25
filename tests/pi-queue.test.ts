import { expect, test } from "bun:test";
import { PiQueue } from "../tui/pi-queue.ts";
import type { Event } from "../tui/rpc.ts";

const user = (content: string) =>
  ({
    type: "message_start",
    message: { role: "user", content, timestamp: 0 },
  }) as const;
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
test("a prompt that left the list before the clear is not counted again", () => {
  const pi = queue(started, signal, listed("same", "same"), {
    type: "turn_end",
    message: user("").message,
    toolResults: [],
  });
  pi.ask("ask");
  const events = [listed("same"), listed(), cleared("same"), user("same")];
  expect(rest(pi, ...events, signal)).toEqual([["same"], 0]);
});
test("a note about a resized picture still matches the prompt", () => {
  const pi = queue(started, signal);
  pi.sent("p", {
    text: "look",
    lane: "followUp",
    pictures: [
      {
        id: 1,
        name: "a.png",
        picture: { type: "image", mimeType: "image/png", data: "" },
      },
    ],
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
test("after the loop ends, a long compaction is a safe moment", () => {
  const pi = queue(started, signal, listed("A"));
  pi.receive({
    type: "turn_end",
    message: user("").message,
    toolResults: [],
  });
  expect(pi.safe).toBe(false);
  // In mid-run Pi may compact with a prompt taken and not yet announced.
  pi.receive({ type: "compaction_start", reason: "threshold" });
  expect(pi.safe).toBe(false);
  pi.receive({ type: "agent_end", messages: [], willRetry: false });
  expect(pi.safe).toBe(true);
  pi.receive(started);
  expect(pi.safe).toBe(false);
});
