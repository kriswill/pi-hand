import { questionResult } from "../src/question.ts";
import { field } from "../src/values.ts";
import type { Result } from "./shell.ts";
import { shellResult } from "./shell.ts";
import { createHash } from "node:crypto";
import type { JsonAgentSessionEvent } from "@earendil-works/pi-coding-agent";
import { continuation, continuationText, isHandoff } from "./dev-handoff.ts";
import type { Conversation } from "./view.ts";
import { EarlierCalls } from "./earlier-calls.ts";
import { outcome } from "./compaction.ts";

type Message = Extract<
  JsonAgentSessionEvent,
  { type: "message_end" }
>["message"];

// The separator offset refers to raw text, before display cleanup. Old
// sessions and other tools without a marker keep every line verbatim.
function displayResult(
  text: string,
  result: Extract<Message, { role: "toolResult" }>,
) {
  if (result.toolName !== "bash" || result.content.length !== 1) {
    return text;
  }
  const at = field(result.details, "piHandSeparator");
  if (
    typeof at !== "number" ||
    !Number.isSafeInteger(at) ||
    at < 1 ||
    !text.startsWith("\n\n\n", at - 1)
  ) {
    return text;
  }
  return text.slice(0, at) + text.slice(at + 1);
}

// The RPC receipt has no persistence timestamp. Compare the fields Pi records,
// including the translated script rather than the editor's selector spelling.
function shellKey(m: Result) {
  return digest([
    "bashExecution",
    m.command,
    m.output,
    m.exitCode,
    m.cancelled,
    m.truncated,
    m.fullOutputPath,
    m.fullOutputError,
    !!m.excludeFromContext,
  ]);
}
function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
function fingerprint(m: Message) {
  return m.role === "bashExecution" ? shellKey(m) : digest(m);
}
function isVisible(m: Message) {
  return (
    m.role === "bashExecution" ||
    m.role === "user" ||
    m.role === "assistant" ||
    m.role === "toolResult" ||
    m.role === "custom"
  );
}
export type Outcome = "completed" | "failed" | "interrupted" | "truncated";

export class Run {
  started?: number;
  readonly earlier = new EarlierCalls();
  phase = "Thinking";
  queued = 0;
  // Pi has accepted a prompt and is about to begin its run.
  starting = false;
  // By request, until Pi's reply, and by Pi's own events.
  private requested = false;
  private summarizing = false;
  private since?: number;
  private outcome = "";
  private input = 0;
  private cached = 0;
  private written = 0;
  private tokens = 0;
  private partial?: Extract<
    JsonAgentSessionEvent,
    { type: "message_update" }
  >["usage"];
  private tools = 0;
  private displayed: Array<string> = [];
  private afterHandoff = false;
  constructor(
    readonly chat: Conversation,
    private readonly dev = false,
  ) {}

  get busy() {
    return this.started !== undefined;
  }
  get compacting() {
    return this.requested || this.summarizing;
  }
  // Without a run, Pi refuses prompts until the compaction is over.
  get compactingAlone() {
    return this.compacting && !this.busy;
  }
  // Something is going on that Escape stops.
  get working() {
    return this.busy || this.compacting;
  }
  get elapsed() {
    const start = this.started ?? this.since;
    return start === undefined ? 0 : (performance.now() - start) / 1000;
  }
  get activityPhase() {
    return this.tools ? "Running" : this.compacting ? "Compacting" : this.phase;
  }
  get turnTokens() {
    // Those of the last run are not this compaction's.
    if (this.compactingAlone) {
      return { fresh: 0, cached: 0, written: 0, output: 0 };
    }
    return {
      fresh: this.input + (this.partial?.input ?? 0),
      cached: this.cached + (this.partial?.cacheRead ?? 0),
      written: this.written + (this.partial?.cacheWrite ?? 0),
      output: this.outputTokens,
    };
  }
  get outputTokens() {
    return this.tokens + (this.partial?.output ?? 0);
  }

  // A tree navigation can change the active messages without changing sessionId.
  // Keep fingerprints, not a second copy of the conversation or attachment data.
  reconcile(messages: Array<Message>, changed: boolean, reset: () => void) {
    const visible = messages.filter(isVisible);
    if (
      !changed &&
      visible.length === this.displayed.length &&
      visible.every((m, i) => fingerprint(m) === this.displayed[i])
    ) {
      return;
    }
    reset();
    this.earlier.end();
    this.displayed = [];
    this.afterHandoff = false;
    for (const message of visible) {
      this.render(message);
    }
    this.chat.intent?.endReplay();
  }

  // Only live completions can settle a turn or change the token meter.
  message(m: Message) {
    if (m.role === "assistant") {
      this.outcome = m.stopReason;
      this.partial = undefined;
      this.input += m.usage.input;
      this.cached += m.usage.cacheRead;
      this.written += m.usage.cacheWrite;
      this.tokens += m.usage.output;
    }
    this.render(m);
  }

  shell(result: Result, script: string) {
    this.afterHandoff = false;
    this.displayed.push(shellKey({ ...result, command: script }));
    shellResult(this.chat, result, "live");
  }
  private render(m: Message) {
    if (!isVisible(m)) {
      return;
    }
    const afterHandoff = this.afterHandoff;
    this.afterHandoff = this.dev && isHandoff(m);
    this.displayed.push(fingerprint(m));
    if (m.role === "bashExecution") {
      return shellResult(this.chat, m, "history");
    }
    if (m.role === "assistant") {
      return this.assistant(m);
    }
    const text =
      typeof m.content === "string"
        ? m.content
        : m.content
            .filter((p) => p.type === "text")
            .map((p) => p.text)
            .join("\n");
    if (m.role === "custom") {
      if (m.display) {
        this.chat.note(text);
      }
      return;
    }
    if (m.role === "user") {
      const self = afterHandoff && text === continuation;
      this.chat.user(self ? `[Self-prompt] ${continuationText}` : text, self);
      if (typeof m.content !== "string") {
        this.pictures(m.content);
      }
    } else {
      this.result(m, text);
    }
  }
  private result(m: Extract<Message, { role: "toolResult" }>, text: string) {
    // Its text and pictures come with the history.
    if (this.earlier.answer(this.chat, m.toolCallId)) {
      return;
    }
    this.chat.result(
      m.toolCallId,
      displayResult(text, m),
      m.isError,
      questionResult(m.details),
      m.details,
      m.toolName,
    );
    this.pictures(m.content);
  }
  private pictures(
    content: Extract<Message, { role: "toolResult" }>["content"],
  ) {
    for (const part of content) {
      if (part.type === "image") {
        this.chat.picture(part);
      }
    }
  }
  private assistant(m: Extract<Message, { role: "assistant" }>) {
    this.earlier.end();
    this.chat.intent?.close();
    this.chat.endDelta();
    const parts = m.content.filter((part) => part.type === "text");
    const first = parts.find((part) => part.text.trim());
    for (const part of m.content) {
      if (part.type === "text") {
        this.chat.prose(
          part.text,
          part === first ? parts.map((p) => p.text).join("\n\n") : null,
        );
      }
      if (part.type === "toolCall") {
        this.chat.tool(part.id, part.name, part.arguments);
      }
    }
    if (m.errorMessage) {
      this.chat.note(m.errorMessage, true);
    }
  }

  event(e: JsonAgentSessionEvent) {
    switch (e.type) {
      case "agent_start":
        this.starting = false;
        if (!this.busy) {
          this.input = this.cached = this.written = 0;
          this.tokens = 0;
          this.partial = undefined;
          this.outcome = "";
        }
        this.started ??= performance.now();
        this.phase = "Thinking";
        break;
      case "message_start":
        this.partial = undefined;
        this.phase = "Thinking";
        break;
      case "message_update": {
        this.partial = e.usage;
        const delta = e.assistantMessageEvent;
        if (delta.type === "text_delta") {
          this.phase = "Writing";
          this.chat.delta(delta.delta);
        }
        break;
      }
      case "message_end":
        this.message(e.message);
        break;
      case "agent_settled":
        this.starting = false;
        return this.settle(e.aborted);
      default:
        this.activity(e);
    }
    return undefined;
  }
  compact(requested: boolean) {
    this.requested = requested;
    this.time();
  }
  private time() {
    this.since = this.compacting
      ? (this.since ?? performance.now())
      : undefined;
  }
  private settle(aborted: boolean) {
    if (!this.busy) {
      return;
    }
    const outcome: Outcome =
      aborted || this.outcome === "aborted"
        ? "interrupted"
        : this.outcome === "length"
          ? "truncated"
          : this.outcome === "stop"
            ? "completed"
            : "failed";
    this.chat.finish(outcome, this.elapsed);
    this.started = undefined;
    this.tools = 0;
    return outcome;
  }
  private activity(e: JsonAgentSessionEvent) {
    switch (e.type) {
      case "tool_execution_start":
        this.tools++;
        break;
      case "tool_execution_end":
        this.chat.intent?.completed(e);
        this.tools = Math.max(0, this.tools - 1);
        break;
      case "queue_update":
        this.queued = e.steering.length + e.followUp.length;
        break;
      case "auto_retry_start":
        this.phase = `Retrying ${e.attempt}/${e.maxAttempts}`;
        break;
      case "compaction_start":
        this.summarizing = true;
        this.time();
        break;
      case "compaction_end": {
        this.summarizing = false;
        this.time();
        const { text, error } = outcome(e);
        this.chat.note(text, error);
        this.phase = "Thinking";
        break;
      }
      case "auto_retry_end":
        if (e.finalError) {
          this.chat.retryEnded(e.finalError);
        }
        this.phase = "Thinking";
        break;
      default:
        // Other Pi events and replies have no effect on this controller.
        return;
    }
  }
}
