import { assistantMessage } from "./messages.ts";
import { testModel } from "./pi-fixture.ts";
import { state as session } from "./session-fixture.ts";
import { expect, test } from "bun:test";
import type { RpcSessionState } from "@earendil-works/pi-coding-agent";
import { ReloadDraft } from "../tui/reload.ts";
import { DevHandoff, handoffKey, handoffMark } from "../tui/dev-handoff.ts";

const note = "Handoff after reload: verify remaining work";
function mark(
  text: string,
  stopReason: "stop" | "length" | "aborted" | "error" | "toolUse" = "stop",
  role: "assistant" | "user" | "toolResult" | "custom" = "assistant",
) {
  const content = [{ type: "text" as const, text }],
    timestamp = 1;
  switch (role) {
    case "assistant":
      return handoffMark(assistantMessage({ stopReason, content }));
    case "user":
      return handoffMark({ role, content, timestamp });
    case "toolResult":
      return handoffMark({
        role,
        content,
        timestamp,
        toolName: "bash",
        toolCallId: "x",
        isError: false,
      });
    case "custom":
      return handoffMark({
        role,
        content,
        timestamp,
        customType: "test",
        display: true,
        details: undefined,
      });
  }
}

test("only a complete, explicitly marked assistant response can request a handoff", () => {
  expect(mark(note)).toBeDefined();
  for (const reason of ["length", "aborted", "error", "toolUse"] as const) {
    expect(mark(note, reason)).toBeUndefined();
  }
  for (const role of ["user", "toolResult", "custom"] as const) {
    expect(mark(note, "stop", role)).toBeUndefined();
  }
  expect(mark("Example:\n" + note)).toBeUndefined();
  expect(mark("Handoff after reload: \n")).toBeUndefined();
  expect(handoffMark()).toBeUndefined();
});

test("handoff fingerprint binds the exact saved response, session and model", () => {
  const state: RpcSessionState = {
    ...session.data,
    sessionFile: "/example.jsonl",
    sessionId: "test",
    messageCount: 2,
    model: testModel({ id: "example" }),
  };
  const key = handoffKey(state, mark(note));
  expect(key).toMatch(/^[a-f0-9]{64}$/);
  expect(handoffKey(state, mark(note + "!"))).not.toBe(key);
  expect(handoffKey(state, undefined)).toBeUndefined();
  for (const changes of [
    { sessionFile: undefined },
    { sessionFile: "/other.jsonl" },
    { sessionId: "other" },
    { messageCount: 3 },
    { model: undefined },
    { model: testModel({ provider: "other", id: "example" }) },
    { model: testModel({ id: "other" }) },
  ]) {
    expect(handoffKey({ ...state, ...changes }, mark(note))).not.toBe(key);
  }
});

test("only an armed, successful, unexpired operator turn can be consumed once", () => {
  const state: RpcSessionState = {
    ...session.data,
    sessionFile: "/example.jsonl",
    sessionId: "test",
    messageCount: 2,
    model: testModel({ id: "example" }),
  };
  const h = new DevHandoff();
  const reply = () =>
    h.observe(
      assistantMessage({
        role: "assistant",
        stopReason: "stop",
        content: [{ type: "text", text: note }],
      }),
    );
  h.reset(true);
  reply();
  h.settle(true, 100);
  expect(h.take(state, 101)).toBeDefined();
  expect(h.take(state, 102)).toBeUndefined();
  reply(); // the auto-follow-up cannot arm itself
  h.settle(true, 103);
  expect(h.take(state, 104)).toBeUndefined();
  h.reset(true);
  reply();
  h.settle(false, 100);
  expect(h.take(state, 101)).toBeUndefined();
  h.reset(true);
  reply();
  h.settle(true, 100);
  expect(h.take(state, 300_101)).toBeUndefined();
  h.reset(true);
  reply();
  h.settle(true, 100);
  h.reset();
  expect(h.take(state, 101)).toBeUndefined();
});

test("reload draft captures text, not terminal events or submit actions", () => {
  const draft = new ReloadDraft();
  for (const key of ["\u001b[A", "\u001b[6;20;10t", "\r", "\u001b[<0;14;12M"]) {
    draft.capture(key);
  }
  expect(draft.text).toBe("");
  draft.capture("\u001b[200~first\r\n\u001b[31mreport\u001b[0m\u001b[201~");
  draft.capture("\r");
  draft.capture("/quit");
  draft.capture("🍏");
  draft.capture("\u007f");
  draft.capture("\u001b\r");
  draft.capture("\u001b[97u");
  expect(draft.text).toBe("first\nreport\n/quit\na");
});

test("held drafts handle cancellation, graphemes and submit boundaries", () => {
  const draft = new ReloadDraft();
  draft.capture("lz\u007fine\r\nnext👨‍👩‍👧");
  draft.capture("\u007f");
  draft.capture("\r");
  draft.capture("\u0015");
  draft.capture("\u007f");
  draft.capture("!");
  draft.capture("\u0004");
  expect(draft.text).toBe("line\nnext!");
  draft.capture("\u001b[13;2u");
  draft.capture("\t");
  expect(draft.text).toEndWith("!\n\t");
  draft.capture("\u0003", false);
  expect(draft.text).toBe("");
});
