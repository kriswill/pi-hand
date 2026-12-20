import type {
  SessionEntry,
  SessionMessageEntry,
  CustomEntry,
  CompactionEntry,
  ContextEditEntry,
} from "@earendil-works/pi-coding-agent";
import type {
  AssistantMessage,
  UserMessage,
  ToolResultMessage,
} from "@earendil-works/pi-ai";
import { assistantMessage } from "./messages.ts";
type Draft<T> = Omit<T, "id" | "parentId" | "timestamp">;
type Entry =
  | Draft<SessionMessageEntry>
  | Draft<CustomEntry<unknown>>
  | Draft<CompactionEntry>
  | Draft<ContextEditEntry>;
export type Message = SessionMessageEntry["message"];
export function appender(entries: Array<SessionEntry>, prefix: string) {
  return (data: Entry) =>
    entries.push({
      ...data,
      id: `${prefix}${entries.length}`,
      parentId: entries.at(-1)?.id ?? null,
      timestamp: new Date(0).toISOString(),
    });
}
type Exchange =
  | Pick<AssistantMessage, "role" | "stopReason" | "content">
  | Omit<UserMessage, "timestamp">
  | Omit<ToolResultMessage, "timestamp">;
export function conversation(append: ReturnType<typeof appender>) {
  return (input: Exchange) =>
    append({
      type: "message",
      message:
        input.role === "assistant"
          ? assistantMessage(input)
          : { ...input, timestamp: 1 },
    });
}
