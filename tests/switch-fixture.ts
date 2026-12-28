// The client with a fake Pi, while an extension command opens another session.
import { expect } from "bun:test";
import { stripTerminalSequences as plain } from "@earendil-works/pi-tui";
import { catalog } from "../tui/commands.ts";
import { altEnter, enter } from "./queue-fixture.ts";
import { connected } from "./queue-pi.ts";
import { required } from "./required.ts";
import { state } from "./session-fixture.ts";

export type Host = ReturnType<typeof connected>;
export const list = "Queue paused";
export const later = (text: string) => [text, "followUp", 0];
// Pi holds these. The client knows one extension command, /jump.
export function queued(...texts: Array<string>) {
  const h = connected();
  h.session.firstSync = false;
  h.client.menu.items = catalog([{ name: "jump", source: "extension" }]);
  for (const text of texts) {
    h.type(text, altEnter);
  }
  h.pi.commands.length = 0;
  return h;
}
// Sent, and Pi has not answered. Returns the ID that its reply carries.
export function jump(h: Host) {
  h.editor.setText("/jump");
  h.client.menu.dismiss();
  h.key(enter);
  expect(h.sent.at(-1)).toMatchObject({ message: "/jump" });
  expect(h.session.commandPending).toBe(true);
  return String(h.sent.length);
}
export function answer(h: Host, id: string, accepted = true) {
  h.pi.emit({
    type: "response",
    command: "prompt",
    id,
    ...(accepted
      ? { success: true, data: { disposition: "handled" } }
      : { success: false, error: "Synthetic refusal" }),
  });
}
// Answer the newest refresh: the state, then the messages and commands.
export function verify(h: Host, sessionId = state.data.sessionId) {
  h.pi.emit({
    ...state,
    id: required(h.session.syncing),
    data: { ...state.data, sessionId },
  });
  const id = String(h.sent.length - 1);
  if (JSON.stringify(h.sent.at(-2)) !== '{"type":"get_messages"}') {
    return;
  }
  const reply = { type: "response", success: true } as const;
  h.pi.emit({ ...reply, command: "get_messages", id, data: { messages: [] } });
  h.pi.emit({
    ...reply,
    command: "get_commands",
    id: String(Number(id) + 1),
    data: { commands: [] },
  });
}
// The command opens another session and starts a run there.
export function opens(h: Host, session: string) {
  h.pi.end();
  h.pi.restart(session);
  h.pi.emit({ type: "agent_start" });
}
export const wrote = (h: Host, from: number) =>
  h.sent
    .slice(from)
    .map((x) => String(JSON.stringify(x).match(/"type":"(\w+)"/u)?.[1]))
    .filter((type) => !type.startsWith("get_"));
export function recovered(h: Host, count: number) {
  return Array.from({ length: count }, () => {
    h.submit("/recover parked");
    const text = h.editor.getText();
    h.editor.setText("");
    return text;
  });
}

export const noted = (h: Host, text: string) =>
  plain(h.client.chat.render(240).join(" ")).split(text).length - 1;
