import type { Message } from "./session-entry.ts";
import { assistantMessage } from "./messages.ts";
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

const user = { role: "user", content: "USER_MARK", timestamp: 1 } as const;
const stop = assistantMessage({
  role: "assistant",
  stopReason: "stop",
  content: [{ type: "text" as const, text: "FINAL_MARK" }],
});
const call = {
  type: "toolCall" as const,
  id: "call",
  name: "bash",
  arguments: { command: "echo 1" },
};
const assistant = assistantMessage({ stopReason: "toolUse", content: [call] });
const result = {
  role: "toolResult" as const,
  timestamp: 1,
  isError: false,
  toolName: "bash",
  toolCallId: "call",
  content: [{ type: "text" as const, text: "ONE" }],
};
function state(
  messages: Array<Message> = [user, assistant, result, stop, user, stop],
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
