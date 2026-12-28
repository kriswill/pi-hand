import { stripTerminalSequences as plain } from "@earendil-works/pi-tui";
import { expect } from "bun:test";
import { wire } from "../tui/client.ts";
import type { FollowUpKey } from "../tui/platform.ts";
import { fakeTerminal } from "./fake-terminal.ts";
import { testModel } from "./pi-fixture.ts";
import { required } from "./required.ts";
import { state } from "./session-fixture.ts";

export const enter = "\r",
  altEnter = "\u001b[13;3u",
  ctrlQ = "\u0011",
  esc = "\u001b",
  up = "\u001b[A";
export const pixel = {
  type: "image" as const,
  mimeType: "image/png",
  data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
};

// A busy session with terminal input, a recorded RPC channel and no process.
export function host(
  windows = false,
  followUp: FollowUpKey = windows ? "Ctrl+Q" : "Alt+Enter",
  allowSubmit?: (text: string) => boolean,
) {
  const sent: Array<unknown> = [];
  const app = wire(
    { cwd: process.cwd(), bin: "unused", args: ["--no-session"], env: {} },
    { send: (v) => String(sent.push(v)), close() {}, async run() {} },
    {
      boot: { reloadStarted: 0, reloadId: undefined, incoming: undefined },
      scripted: false,
      windows,
      followUp,
      allowSubmit,
    },
  );
  const { ui, editor, terminal, session, run, clock } = app.client;
  const fake = fakeTerminal();
  for (const [key, value] of Object.entries({
    ...fake.terminal,
    columns: 92,
    rows: 18,
  })) {
    Object.defineProperty(terminal, key, {
      value,
      writable: true,
      configurable: true,
    });
  }
  session.state = state.data;
  session.ready = true;
  run.event({ type: "agent_start" });
  ui.start();
  ui.renderNow();
  return {
    ...app,
    sent,
    editor,
    session,
    key(...keys: Array<string>) {
      for (const data of keys) {
        fake.input(data);
        ui.renderNow();
      }
    },
    screen() {
      ui.renderNow();
      return ui
        .getScreenLines()
        .map((line) => plain(line).trimEnd())
        .join("\n");
    },
    [Symbol.dispose]() {
      clock(false);
      ui.stop();
    },
  };
}
export type Host = ReturnType<typeof host>;

export const idle = (h: Host) =>
  h.client.run.event({ type: "agent_settled", aborted: false });
export function acceptImages(h: Host) {
  h.session.state = {
    ...state.data,
    model: testModel({ input: ["text", "image"] }),
  };
}
// Pi's answer to the first recorded command, a prompt.
export const reply = (h: Host, success: boolean) =>
  h.events.receive({
    type: "response",
    command: "prompt",
    id: "1",
    ...(success
      ? { success, data: { disposition: "queued" } }
      : { success, error: "Synthetic refusal" }),
  });

// What a returned draft may claim about delivery. Never both.
export const notSent = "Not sent: the connection to Pi was closing.",
  uncertain = "may already have accepted";
export const notes = (h: Host) => plain(h.client.chat.render(240).join(" "));
export const prompts = (h: Host) =>
  h.sent.filter((x) => JSON.stringify(x).startsWith('{"type":"prompt"'));

// The real ownership path: Pi's state reply, then its messages and commands.
// History waits for a busy run, so settle it and answer the second refresh.
export function finishSwitch(h: Host, sessionId: string) {
  answerRefresh(h, sessionId);
  if (h.client.run.busy) {
    expect(h.session.ready).toBe(false);
    h.events.receive({ type: "agent_settled", aborted: false });
    answerRefresh(h, sessionId);
  }
  expect([h.session.state?.sessionId, h.session.ready]).toEqual([
    sessionId,
    true,
  ]);
}
function answerRefresh(h: Host, sessionId: string) {
  h.events.receive({
    ...state,
    id: required(h.session.syncing),
    data: { ...state.data, sessionId },
  });
  const id = (type: string) =>
    String(
      h.sent.findLastIndex((x) => JSON.stringify(x) === `{"type":"${type}"}`) +
        1,
    );
  h.events.receive({
    type: "response",
    command: "get_messages",
    id: id("get_messages"),
    success: true,
    data: { messages: [] },
  });
  h.events.receive({
    type: "response",
    command: "get_commands",
    id: id("get_commands"),
    success: true,
    data: { commands: [] },
  });
}
