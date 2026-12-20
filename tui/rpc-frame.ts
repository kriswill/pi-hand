// Framing for the pinned Pi subprocess, not a general SDK schema validator.
// Pi owns nested SDK objects (models, usage, entries and message contents).
import type {
  RpcExtensionUIRequest,
  RpcResponse,
} from "@earendil-works/pi-coding-agent";
import type { Event } from "./rpc.ts";
import { field, isRecord } from "../src/values.ts";

type Check = (value: unknown) => boolean;
const text = (v: unknown) => typeof v === "string";
const flag = (v: unknown) => typeof v === "boolean";
const number = (v: unknown) => typeof v === "number" && Number.isFinite(v);
const list = (check: Check) => (v: unknown) =>
  Array.isArray(v) && v.every(check);
const optional = (check: Check) => (v: unknown) => v === undefined || check(v);
const fields = (checks: Record<string, Check>) => (v: unknown) =>
  isRecord(v) &&
  Object.entries(checks).every(([key, check]) => check(field(v, key)));
function matches<T extends string>(
  table: Record<T, Check>,
  key: unknown,
  value: unknown,
) {
  return (
    typeof key === "string" &&
    Object.entries<Check>(table).some(
      ([name, check]) => key === name && check(value),
    )
  );
}
const ui: Record<RpcExtensionUIRequest["method"], Check> = {
  select: fields({ title: text, options: list(text) }),
  confirm: fields({ title: text, message: text }),
  input: fields({ title: text, placeholder: optional(text) }),
  editor: fields({ title: text, prefill: optional(text) }),
  notify: fields({ message: text }),
  setStatus: fields({ statusKey: text, statusText: optional(text) }),
  setWidget: fields({ widgetKey: text, widgetLines: optional(list(text)) }),
  setTitle: fields({ title: text }),
  set_editor_text: fields({ text }),
};
const message = fields({ role: text });
const model = fields({ id: text });
const disposition = fields({ disposition: text });
const switched = fields({ cancelled: flag });
const queues = fields({ steering: list(text), followUp: list(text) });
const noData = (data: unknown) => data === undefined;
type Success = Extract<RpcResponse, { success: true }>;
const replies: Record<Success["command"], Check> = {
  prompt: disposition,
  steer: disposition,
  follow_up: disposition,
  abort: noData,
  clear_queue: queues,
  new_session: switched,
  switch_session: switched,
  clone: switched,
  fork: switched,
  get_state: fields({ sessionId: text, model: optional(model) }),
  set_model: model,
  cycle_model: (data) => data === null || fields({ model })(data),
  get_available_models: fields({ models: list(model) }),
  set_thinking_level: noData,
  cycle_thinking_level: (data) =>
    data === null || fields({ level: text })(data),
  get_available_thinking_levels: fields({ levels: list(text) }),
  set_steering_mode: noData,
  set_follow_up_mode: noData,
  compact: fields({ summary: text }),
  set_auto_compaction: noData,
  set_auto_retry: noData,
  abort_retry: noData,
  bash: fields({
    output: text,
    cancelled: flag,
    truncated: flag,
    exitCode: optional(number),
  }),
  abort_bash: noData,
  get_session_stats: fields({ tokens: isRecord }),
  export_html: fields({ path: text }),
  get_fork_messages: fields({ messages: list(isRecord) }),
  get_entries: fields({ entries: list(isRecord) }),
  get_tree: fields({ tree: list(isRecord) }),
  get_last_assistant_text: isRecord,
  set_session_name: noData,
  get_messages: fields({ messages: list(message) }),
  get_commands: fields({
    commands: list(fields({ name: text, source: text })),
  }),
};
function response(value: unknown) {
  const command = field(value, "command");
  if (!text(command) || !optional(text)(field(value, "id"))) {
    return false;
  }
  const success = field(value, "success");
  return success === true
    ? matches(replies, command, field(value, "data"))
    : success === false && text(field(value, "error"));
}
const tool = fields({ toolName: text, toolCallId: text });
const events: Record<Event["type"], Check> = {
  response,
  extension_error: fields({ event: text, error: text }),
  extension_ui_request: (v) =>
    text(field(v, "id")) &&
    optional(number)(field(v, "timeout")) &&
    matches(ui, field(v, "method"), v),
  agent_start: isRecord,
  turn_start: isRecord,
  turn_end: fields({ message, toolResults: list(isRecord) }),
  message_start: fields({ message }),
  message_end: fields({ message }),
  message_update: fields({
    usage: isRecord,
    assistantMessageEvent: fields({ type: text }),
  }),
  tool_execution_start: tool,
  tool_execution_update: tool,
  tool_execution_end: (v) => tool(v) && flag(field(v, "isError")),
  agent_end: fields({ messages: list(message), willRetry: flag }),
  agent_settled: fields({ aborted: flag }),
  queue_update: queues,
  compaction_start: fields({ reason: text }),
  entry_appended: fields({ entry: isRecord }),
  session_info_changed: fields({ name: optional(text) }),
  thinking_level_changed: fields({ level: text }),
  compaction_end: fields({ errorMessage: optional(text) }),
  auto_retry_start: fields({
    attempt: number,
    maxAttempts: number,
    delayMs: number,
    errorMessage: text,
  }),
  auto_retry_end: fields({ success: flag }),
  summarization_retry_scheduled: fields({
    attempt: number,
    maxAttempts: number,
    delayMs: number,
    errorMessage: text,
  }),
  summarization_retry_attempt_start: fields({ source: text }),
  summarization_retry_finished: isRecord,
  bash_execution_update: fields({ delta: text }),
};
function isPiEvent(frame: unknown): frame is Event {
  return matches(events, field(frame, "type"), frame);
}
// Host Pi may be newer than the SDK used to build this client. Never
// dispatch a future variant as one of the known, typed events.
function futureVariant(frame: object, type: string) {
  if (type === "extension_ui_request") {
    const method = field(frame, "method");
    return typeof method === "string" && !Object.hasOwn(ui, method);
  }
  if (type === "response" && field(frame, "success") === true) {
    const command = field(frame, "command");
    return typeof command === "string" && !Object.hasOwn(replies, command);
  }
  return !Object.hasOwn(events, type);
}
export function parsePiEvent(line: string): Event | undefined {
  const frame: unknown = JSON.parse(line);
  if (
    !isRecord(frame) ||
    !("type" in frame) ||
    typeof frame.type !== "string"
  ) {
    throw Error("Malformed Pi RPC event: missing type");
  }
  const type = frame.type;
  if (futureVariant(frame, type)) {
    return undefined;
  }
  if (!isPiEvent(frame)) {
    throw Error(`Malformed Pi RPC event: ${type}`);
  }
  return frame;
}
