import { appender } from "./session-entry.ts";
import { buildSessionProjection } from "@earendil-works/pi-coding-agent";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";

const pair = (id: string, description: string) => [
  {
    ...assistant,
    content: [{ ...call, id, arguments: { command: "PRIVATE", description } }],
  },
  { ...result, toolCallId: id },
];

const user = { role: "user", content: "USER_MARK" };
const stop = {
  role: "assistant",
  stopReason: "stop",
  content: [{ type: "text", text: "FINAL_MARK" }],
};
const call = {
  type: "toolCall",
  id: "call",
  name: "bash",
  arguments: { command: "echo 1" },
};
const assistant = { role: "assistant", stopReason: "toolUse", content: [call] };
const result = {
  role: "toolResult",
  isError: false,
  toolName: "bash",
  toolCallId: "call",
  content: [{ type: "text", text: "ONE" }],
};
function state(
  messages = [user, assistant, result, stop, user, stop] as Array<object>,
) {
  const entries: Array<SessionEntry> = [];
  const append = appender(entries, "id-");
  for (const message of messages) {
    append({ type: "message", message });
  }
  return {
    getBranch: () => entries,
    buildSessionProjection: () => buildSessionProjection(entries),
    append,
    getSessionId: () => "session",
    getLeafId: () => entries.at(-1)?.id ?? null,
  };
}

export { user, assistant, result, call, stop, pair, state };
