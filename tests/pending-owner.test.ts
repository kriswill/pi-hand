import { expect, test } from "bun:test";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import { catalog } from "../tui/commands.ts";
import { ReloadDraft } from "../tui/reload.ts";
import { fixture, state } from "./session-fixture.ts";
import { user, assistant, result, stop } from "./context-fixture.ts";
import type { Reply } from "../tui/client.ts";

function start(text = "/jump") {
  const f = fixture();
  const { client, session, events, submit } = f;
  client.clock = () => {};
  session.state = state.data;
  session.ready = true;
  session.firstSync = false;
  client.menu.items = catalog([
    { name: "jump", description: "synthetic", source: "extension" },
  ]);
  const screen = () =>
    client.ui.render(100).map(stripTerminalSequences).join("\n");
  client.chat.prose("OLD_ANSWER");
  submit(text);
  events.receive({ type: "agent_start" });
  return { ...f, screen };
}
function refresh(
  f: ReturnType<typeof start>,
  messages: Reply<"get_messages">["data"]["messages"],
  sessionId = "next",
) {
  const { sync, session, sent } = f;
  sync.response({
    ...state,
    id: session.syncing,
    data: { ...state.data, sessionId },
  });
  const n = sent.length;
  expect(sent.slice(-2)).toEqual([
    { type: "get_messages" },
    { type: "get_commands" },
  ]);
  sync.response({
    type: "response",
    command: "get_messages",
    success: true,
    id: String(n - 1),
    data: { messages },
  });
  sync.response({
    type: "response",
    command: "get_commands",
    success: true,
    id: String(n),
    data: { commands: [] },
  });
}
const handled = {
  type: "response",
  command: "prompt",
  success: true,
  id: "1",
  data: { disposition: "handled" },
} as const;
test("command run hides uncertain rows, ignores stale ownership, parks only the early draft and repairs split pairs", () => {
  const f = start();
  const { events, sync, session, screen, editor, sent } = f;
  const transcript = () =>
    f.client.chat.render(100).map(stripTerminalSequences).join("\n");
  expect(sent.slice(1)).toEqual([{ type: "get_state" }]);
  events.receive({ type: "message_end", message: assistant });
  editor.setText("PRIVATE");
  expect(screen()).not.toContain("OLD_ANSWER");
  expect(sync.response({ ...state, id: "stale" })).toBe(false);
  expect(session.ready).toBe(false);
  refresh(f, [user, assistant, result]);
  expect(screen()).toContain("held in memory");
  expect(editor.getText()).toBe("");
  expect(screen()).not.toContain("PRIVATE");
  events.receive({ type: "message_end", message: result });
  expect(transcript()).toContain("Result of an earlier call");
  expect(transcript()).not.toContain("Unmatched");
  // The same call cannot be answered twice.
  events.receive({ type: "message_end", message: result });
  expect(transcript()).toContain("Unmatched tool result");
  events.receive({ type: "agent_settled", aborted: false });
  const stale = session.syncing;
  sync.response(handled);
  expect(sync.response({ ...state, id: stale })).toBe(false);
  refresh(f, [user, assistant, result, stop]);
  expect(transcript()).not.toMatch(/OLD_ANSWER|Unmatched|earlier call/);
  expect(session.ready).toBe(true);
  const n = sent.length;
  f.submit("/recover parked");
  expect(editor.getText()).toBe("PRIVATE");
  expect(f.drafts.hasParked).toBe(false);
  expect(sent).toHaveLength(n);
});
test("a result after the first live response is never taken for an earlier call's", () => {
  const f = start();
  refresh(f, []);
  f.events.receive({ type: "message_end", message: stop });
  f.events.receive({ type: "message_end", message: result });
  const text = f.client.chat.render(100).map(stripTerminalSequences).join("\n");
  expect(text).toContain("Unmatched tool result");
  expect(text).not.toContain("earlier call");
});
test("rejected switched command never restores into the new editor", () => {
  const f = start();
  refresh(f, []);
  f.sync.response({
    type: "response",
    command: "prompt",
    success: false,
    id: "1",
    error: "rejected",
  });
  expect(f.editor.getText()).toBe("");
  expect(f.drafts.hasParked).toBe(true);
  expect(f.session.commandPending).toBe(false);
});
test("same owner remains pending until handled, plain prompts never probe", () => {
  const f = start();
  refresh(f, [], state.data.sessionId);
  expect(f.screen()).toContain("Command pending");
  expect(f.screen()).not.toMatch(/queues a message|before its next/);
  f.sync.response(handled);
  refresh(f, [], state.data.sessionId);
  expect(f.session.ready).toBe(true);
  expect(f.screen()).toContain("queues a message");
  const plain = start("ordinary");
  expect(plain.sent).toHaveLength(1);
  expect(plain.session.checkingOwner).toBe(false);
});
test("held startup reload capture does not advertise Esc", () => {
  const held = new ReloadDraft();
  held.text = "draft";
  const { client, events } = fixture("synthetic", undefined, held);
  client.clock = () => {};
  events.receive({ type: "agent_start" });
  const screen = client.ui.render(100).map(stripTerminalSequences).join("\n");
  expect(screen).toContain(
    process.platform === "win32" ? "Backspace edits" : "Ctrl+C clears",
  );
  expect(screen).not.toMatch(/esc/i);
});
test("failed early state stays gated and the handled reply can recover it", () => {
  const f = start();
  f.sync.response({
    type: "response",
    command: "get_state",
    success: false,
    id: f.session.syncing,
    error: "synthetic",
  });
  expect(f.session.ready).toBe(false);
  expect(f.session.checkingOwner).toBe(true);
  expect(f.session.syncFailed).toBe(true);
  expect(f.screen()).toContain("Refresh failed · Esc stops run");
  f.events.receive({ type: "agent_settled", aborted: true });
  f.sync.response(handled);
  refresh(f, [user, stop]);
  expect(f.session.checkingOwner).toBe(false);
  expect(f.session.ready).toBe(true);
});

for (const prior of ["get_state", "get_messages", "get_commands"] as const) {
  test(`second start supersedes settlement waiting on ${prior}`, () => {
    const f = start();
    const { events, session, sync, sent } = f;
    refresh(f, [], state.data.sessionId);
    events.receive({ type: "agent_settled", aborted: false });
    const sampled = { ...state, id: session.syncing };
    if (prior !== "get_state") {
      sync.response(sampled);
    }
    const history: Reply<"get_messages"> = {
      type: "response",
      command: "get_messages",
      success: true,
      id: String(sent.length - 1),
      data: { messages: [user] },
    };
    const commands: Reply<"get_commands"> = {
      type: "response",
      command: "get_commands",
      success: true,
      id: String(sent.length),
      data: { commands: [] },
    };
    if (prior === "get_messages") {
      sync.response(commands);
    }
    if (prior === "get_commands") {
      sync.response(history);
    }
    const count = sent.length;
    events.receive({ type: "agent_start" });
    expect(sent.slice(count)).toEqual([{ type: "get_state" }]);
    expect(session.checkingOwner).toBe(true);
    expect(sync.response(sampled)).toBe(false);
    if (prior !== "get_state") {
      expect(sync.response(history)).toBe(false);
      expect(sync.response(commands)).toBe(false);
    }
    expect(session.ready).toBe(false);
    const fresh = { ...user, content: "SECOND_OWNER" };
    events.receive({ type: "message_end", message: fresh });
    refresh(f, [fresh]);
    expect(session.state?.sessionId).toBe("next");
    // Verified, but the command that opened it is still unanswered.
    expect(session.ready && !session.commandPending).toBe(false);
    events.receive({ type: "agent_settled", aborted: false });
    refresh(f, [fresh, stop]);
    sync.response(handled);
    refresh(f, [fresh, stop]);
    expect(session.ready).toBe(true);
    expect(session.checkingOwner).toBe(false);
    const transcript = f.client.chat.render(100).join("\n");
    expect(transcript).not.toContain("OLD_ANSWER");
    expect(transcript.match(/SECOND_OWNER/g)).toHaveLength(1);
  });
}

test("retry checks again before the first owner reply and recovers on the same session", () => {
  const f = start();
  const { session, events, sync } = f;
  const stale = session.syncing;
  events.receive({ type: "agent_start" });
  expect(session.syncing).not.toBe(stale);
  expect(
    sync.response({
      type: "response",
      command: "get_state",
      success: false,
      id: stale,
      error: "late",
    }),
  ).toBe(false);
  expect(session.syncFailed).toBe(false);
  refresh(f, [], state.data.sessionId);
  expect(session.checkingOwner).toBe(false);
  expect(f.screen()).toContain("Command pending");
  expect(f.client.chat.render(100).join("\n")).toContain("OLD_ANSWER");
});
