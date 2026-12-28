import { expect, test } from "bun:test";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import { fixture, state } from "./session-fixture.ts";
import { assistant, call, result, stop, user } from "./context-fixture.ts";
import type { Reply } from "../tui/client.ts";

const ask = {
  ...assistant,
  content: [
    { ...call, arguments: { command: 'pi-hand:ask {"text":"Color?"}' } },
  ],
};
const answer = (color: string) => ({
  ...result,
  details: { piHandQuestion: 1 },
  content: [{ type: "text" as const, text: `User answer: ${color}` }],
});
const blue = answer("Blue"),
  green = answer("Green");
type Messages = Reply<"get_messages">["data"]["messages"];
function setup() {
  const base = fixture();
  const { client, session, sent, sync, events } = base;
  session.state = state.data;
  session.ready = true;
  session.firstSync = false;
  client.clock = () => {};
  const render = () =>
    client.chat.render(100).map(stripTerminalSequences).join("\n");
  const snapshots = (sessionId = "synthetic") => {
    const id = session.syncing;
    expect(id).toBeDefined();
    sync.response({
      ...state,
      id,
      data: { ...state.data, sessionId, isStreaming: client.run.busy },
    });
    expect(sent.slice(-2)).toEqual([
      { type: "get_messages" },
      { type: "get_commands" },
    ]);
    const n = sent.length;
    return {
      history: (messages: Messages) =>
        sync.response({
          type: "response",
          command: "get_messages",
          success: true,
          id: String(n - 1),
          data: { messages },
        }),
      commands: () =>
        sync.response({
          type: "response",
          command: "get_commands",
          success: true,
          id: String(n),
          data: { commands: [] },
        }),
    };
  };
  const handled = () =>
    sync.response({
      type: "response",
      success: true,
      command: "prompt",
      data: { disposition: "handled" },
    });
  const emit = (message: Messages[number]) =>
    events.receive({ type: "message_end", message });
  const settle = () =>
    events.receive({ type: "agent_settled", aborted: false });
  events.receive({ type: "agent_start" });
  emit(user);
  emit(ask);
  return { ...base, snapshots, render, emit, handled, settle };
}
test("busy snapshots never publish tentative answers; settlement fetches the final branch", () => {
  const h = setup();
  for (const n of [0, 1]) {
    h.handled();
    const s = h.snapshots();
    if (n) {
      s.commands();
    }
    s.history([user, ask, blue]);
    if (!n) {
      s.commands();
    }
    expect(h.render()).not.toContain("You:");
    expect(h.session.ready).toBe(true);
  }
  h.emit(green);
  h.emit(stop);
  h.settle();
  expect(h.render()).toContain("You: Green");
  expect(h.render()).not.toContain("Unmatched");
  const settled = h.snapshots();
  settled.history([user, ask, green, stop]);
  expect(h.session.ready).toBe(false);
  settled.commands();
  expect(h.session.ready).toBe(true);
  expect(h.render().match(/You: Green/g)).toHaveLength(1);
});
test("live first does not consume a later real conflict or the next response", () => {
  for (const later of [green, blue]) {
    const h = setup();
    h.emit(blue);
    h.handled();
    const s = h.snapshots();
    s.history([user, ask, blue]);
    s.commands();
    h.emit(later);
    expect(h.render()).not.toContain("You:");
    h.emit(ask);
    h.emit(green);
    expect(h.render()).toContain("You: Green");
    h.settle();
    const final = h.snapshots();
    final.commands();
    final.history([user, ask, blue, later, ask, green]);
    expect(h.render().match(/You:/g)).toHaveLength(1);
  }
});
test("session change opens input before its history; stale snapshot cannot overwrite settled branch", () => {
  const h = setup();
  h.handled();
  const stale = h.snapshots("new");
  stale.commands();
  expect(h.session.ready).toBe(false);
  stale.history([user, ask, blue]);
  expect(h.session.ready).toBe(true);
  expect(h.session.awaitingHistory).toBe(true);
  expect(h.render()).not.toContain("You:");
  h.settle();
  const final = h.snapshots("new");
  expect(stale.history([user, ask, blue])).toBe(false);
  final.history([user, ask, green]);
  final.commands();
  expect(h.render()).not.toContain("Blue");
  expect(h.render()).toContain("You: Green");
  expect(h.session.ready).toBe(true);
});

test("fresh same-session branch wins; next ordinary settlement needs no full replay", () => {
  const h = setup();
  h.handled();
  const s = h.snapshots();
  s.history([user, ask, blue]);
  s.commands();
  h.emit(blue);
  h.emit(stop);
  h.settle();
  const branch = h.snapshots();
  branch.history([user, ask, green, stop]);
  branch.commands();
  expect(h.render()).toContain("You: Green");
  expect(h.render()).not.toContain("You: Blue");
  h.events.receive({ type: "agent_start" });
  h.emit(user);
  h.emit(ask);
  h.emit(blue);
  h.emit(stop);
  h.settle();
  const count = h.sent.length;
  h.sync.response({ ...state, id: h.session.syncing });
  expect(h.sent.slice(count)).not.toContainEqual({ type: "get_messages" });
  expect(h.session.ready).toBe(true);
  expect(h.render().match(/You: Blue/g)).toHaveLength(1);
});
test("verified busy switch retires old rows and copy targets before either reply", () => {
  const h = setup();
  const { chat } = h.client;
  chat.prose("OLD_HISTORY_ONLY");
  const old = chat.children.at(-1);
  if (!old) {
    throw Error("no row");
  }
  const line = old.render(80).map(stripTerminalSequences);
  const y = line.findIndex((row) => row.includes("⧉"));
  expect(y).toBeGreaterThanOrEqual(0);
  const x = line[y]?.indexOf("⧉") ?? -1;
  const click = () =>
    old.handleMouse({
      type: "click",
      button: "left",
      x,
      y,
      screenX: x,
      screenY: y,
      width: 80,
      height: line.length,
      ctrl: false,
      shift: false,
      alt: false,
    });
  h.client.editor.setText("PARK_ME");
  h.handled();
  const s = h.snapshots("new");
  expect(h.render()).not.toContain("OLD_HISTORY_ONLY");
  expect(h.drafts.hasParked).toBe(true);
  expect(h.client.editor.getText()).toBe("");
  expect(click()).toBeUndefined();
  h.emit({ ...user, content: "CURRENT_LIVE" });
  s.history([{ ...user, content: "PROVISIONAL" }]);
  s.commands();
  expect(h.render()).not.toMatch(/OLD_HISTORY_ONLY|PROVISIONAL/);
  const count = h.sent.length;
  h.submit("STEER_IT");
  expect(h.sent.slice(count)).toMatchObject([
    { type: "prompt", message: "STEER_IT", streamingBehavior: "steer" },
  ]);
  const steered = { ...user, content: "STEER_IT" };
  h.emit(steered);
  expect(h.client.editor.getText()).toBe("");
  h.settle();
  const final = h.snapshots("new");
  final.history([{ ...user, content: "CURRENT_LIVE" }, steered, stop]);
  final.commands();
  expect(h.render().match(/CURRENT_LIVE/g)).toHaveLength(1);
  expect(h.render().match(/STEER_IT/g)).toHaveLength(1);
  expect(h.session.ready).toBe(true);
});
test("failed changed-session replay stays closed until sync succeeds", () => {
  const h = setup();
  h.handled();
  const s = h.snapshots("new");
  s.history([user]);
  s.commands();
  h.settle();
  h.sync.response({
    type: "response",
    command: "get_state",
    success: false,
    id: h.session.syncing,
    error: "synthetic failure",
  });
  expect(h.session.syncFailed).toBe(true);
  expect(h.session.ready).toBe(false);
  expect(h.render()).toContain("/sync");
  h.submit("/sync");
  const retry = h.snapshots("new");
  retry.commands();
  retry.history([user, stop]);
  expect(h.session.ready).toBe(true);
  expect(h.session.syncFailed).toBe(false);
});
