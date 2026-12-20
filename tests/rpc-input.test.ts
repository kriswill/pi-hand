import { parsePiEvent } from "../tui/rpc-frame.ts";
import { expect, test } from "bun:test";
import { channelForInput } from "../tui/rpc.ts";

test("rejected RPC writes close once and retain the Pi error for the operator", async () => {
  let ends = 0;
  const channel = channelForInput({
    stdin: {
      write() {
        return Promise.reject(Error("broken pipe"));
      },
      end() {
        ends++;
      },
    },
    exited: Promise.resolve(1),
    kill() {},
  });
  expect(channel.send({ type: "get_state" })).toBe("hand-1");
  await Promise.resolve();
  expect(channel.closing).toBe(true);
  expect(channel.send({ type: "get_state" })).toBeUndefined();
  channel.close();
  expect(ends).toBe(1);
  expect(() => channel.check("Startup error\n")).toThrow(
    "Could not write to Pi. Startup error",
  );
});

test("reject malformed frames before dispatching to UI and session handlers", () => {
  const reply = {
    type: "response",
    command: "get_messages",
    success: true,
  } as const;
  for (const event of [
    { type: 1 },
    { type: "response" },
    { ...reply, data: { messages: [null] } },
    { ...reply, success: false, error: 12 },
    {
      type: "extension_ui_request",
      id: "x",
      method: "select",
      options: [null],
      title: "x",
    },
    { type: "message_end", message: { role: 1 } },
  ]) {
    expect(() => parsePiEvent(JSON.stringify(event))).toThrow(
      "Malformed Pi RPC event",
    );
  }
  const valid = { ...reply, data: { messages: [] } };
  expect(parsePiEvent(JSON.stringify(valid))).toEqual(valid);
});

test("future host events and UI methods are ignored, not dispatched as typed events", () => {
  for (const event of [
    { type: "constructor" },
    { type: "future_event" },
    { type: "extension_ui_request", id: "test", method: "future_method" },
    { type: "response", success: true, command: "future_operation" },
  ]) {
    expect(parsePiEvent(JSON.stringify(event))).toBeUndefined();
  }
  expect(() => parsePiEvent('{"type":"response"}')).toThrow(
    "Malformed Pi RPC event: response",
  );
});
