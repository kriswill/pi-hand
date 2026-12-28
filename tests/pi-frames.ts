// The native client must accept, ignore and refuse exactly the records that the
// TypeScript client does. Start from one valid record of each kind, then damage
// every field in turn. Run by scripts/blood-build.ts.
import { parsePiEvent } from "../tui/rpc-frame.ts";
import type { Json, JsonObject } from "../src/values.ts";

const message = { role: "user", content: "é\u2028" };
const model = { id: "m", provider: "p" };
const retry = { attempt: 1, maxAttempts: 3, delayMs: 5, errorMessage: "e" };
const tool = { toolName: "bash", toolCallId: "t" };
const queues = { steering: ["a"], followUp: ["b", "c"] };
const events: Record<string, JsonObject> = {
  extension_error: { event: "e", error: "x" },
  agent_start: {},
  turn_start: {},
  turn_end: { message, toolResults: [{}] },
  message_start: { message },
  message_end: { message },
  message_update: { usage: {}, assistantMessageEvent: { type: "text_delta" } },
  tool_execution_start: tool,
  tool_execution_update: tool,
  tool_execution_end: { ...tool, isError: false },
  agent_end: { messages: [message], willRetry: false },
  agent_settled: { aborted: false },
  queue_update: queues,
  compaction_start: { reason: "r" },
  entry_appended: { entry: {} },
  session_info_changed: { name: "n" },
  thinking_level_changed: { level: "off" },
  compaction_end: { errorMessage: "e" },
  auto_retry_start: retry,
  auto_retry_end: { success: true },
  summarization_retry_scheduled: retry,
  summarization_retry_attempt_start: { source: "s" },
  summarization_retry_finished: {},
  bash_execution_update: { delta: "d" },
  future_event: { anything: 1 },
  constructor: {},
};
const dialogs: Record<string, JsonObject> = {
  select: { title: "t", options: ["a"] },
  confirm: { title: "t", message: "m" },
  input: { title: "t", placeholder: "p" },
  editor: { title: "t", prefill: "p" },
  notify: { message: "m" },
  setStatus: { statusKey: "k", statusText: "t" },
  setWidget: { widgetKey: "k", widgetLines: ["l"] },
  setTitle: { title: "t" },
  set_editor_text: { text: "t" },
  future_method: {},
};
const replies: Record<string, Json | undefined> = {
  prompt: { disposition: "started" },
  steer: { disposition: "queued" },
  follow_up: { disposition: "queued" },
  abort: undefined,
  clear_queue: queues,
  new_session: { cancelled: false },
  switch_session: { cancelled: false },
  clone: { cancelled: false },
  fork: { cancelled: false },
  get_state: { sessionId: "s", model },
  set_model: model,
  cycle_model: { model },
  get_available_models: { models: [model] },
  set_thinking_level: undefined,
  cycle_thinking_level: { level: "off" },
  get_available_thinking_levels: { levels: ["off"] },
  set_steering_mode: undefined,
  set_follow_up_mode: undefined,
  compact: { summary: "s" },
  set_auto_compaction: undefined,
  set_auto_retry: undefined,
  abort_retry: undefined,
  bash: { output: "o", cancelled: false, truncated: false, exitCode: 0 },
  abort_bash: undefined,
  get_session_stats: { tokens: {} },
  export_html: { path: "p" },
  get_fork_messages: { messages: [{}] },
  get_entries: { entries: [{}] },
  get_tree: { tree: [{}] },
  get_last_assistant_text: { text: "t" },
  set_session_name: undefined,
  get_messages: { messages: [message] },
  get_commands: { commands: [{ name: "n", source: "s" }] },
  future_command: {},
};

function* damaged(value: Json): Generator<Json | undefined> {
  yield undefined;
  for (const other of [null, 1, "x", true, [], {}, [null], [1]]) {
    yield other;
  }
  if (Array.isArray(value)) {
    for (const [i, item] of value.entries()) {
      for (const next of damaged(item)) {
        yield value.with(i, next ?? null);
      }
    }
  } else if (typeof value === "object" && value !== null) {
    yield* damagedFields(value);
  }
}
function* damagedFields(value: JsonObject): Generator<JsonObject> {
  for (const [key, item] of Object.entries(value)) {
    for (const next of item === undefined ? [] : damaged(item)) {
      yield { ...value, [key]: next };
    }
  }
}
function corpus() {
  const valid: Array<JsonObject> = [
    ...Object.entries(events).map(([type, body]) => ({ type, ...body })),
    ...Object.entries(dialogs).map(([method, body]) => ({
      type: "extension_ui_request",
      id: "i",
      timeout: 5,
      method,
      ...body,
    })),
    ...Object.entries(replies).flatMap(([command, data]) => [
      { type: "response", id: "i", command, success: true, data },
      { type: "response", id: "i", command, success: false, error: "e" },
    ]),
  ];
  const lines = new Set<string>();
  for (const record of valid) {
    lines.add(JSON.stringify(record));
    for (const next of damaged(record)) {
      lines.add(JSON.stringify(next) ?? "nothing");
    }
  }
  for (const line of [
    "",
    "{",
    '{"type":"agent_start"} x',
    '{"type":"agent_start",}',
    ' {"type":"agent_start"} ',
    '{"type":"auto_retry_start","attempt":1e999,"maxAttempts":1,"delayMs":1,"errorMessage":""}',
    String.raw`{"type":"agent\u005fstart"}`,
  ]) {
    lines.add(line);
  }
  return [...lines];
}
function verdict(line: string) {
  try {
    return parsePiEvent(line) ? "ok" : "ignored";
  } catch {
    return "refused";
  }
}

const [client] = process.argv.slice(2);
if (!client) {
  throw Error("usage: pi-frames.ts NATIVE_CLIENT");
}
const lines = corpus();
const run = Bun.spawnSync([client, "--check-frames"], {
  stdin: new TextEncoder().encode(`${lines.join("\n")}\n`),
});
const actual = run.stdout.toString().trimEnd().split("\n");
const wrong = lines.flatMap((line, i) => {
  const expected = verdict(line);
  return actual[i] === expected
    ? []
    : [`${line}\n  TypeScript: ${expected}, native: ${actual[i]}`];
});
if (run.exitCode !== 0 || actual.length !== lines.length || wrong.length) {
  throw Error(
    `${wrong.length} of ${lines.length} records differ\n${wrong.slice(0, 20).join("\n")}\n${run.stderr.toString()}`,
  );
}
console.log(`Pi records: ${lines.length} judged alike by both clients.`);
