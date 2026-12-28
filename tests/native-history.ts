// Whole conversations, for native-reading.ts to show in both clients: what Pi's records
// become, in which order, and what belongs together.
import type { JsonAgentSessionEvent } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import { labeledReceipt } from "../src/intent.ts";
import type { JsonObject } from "../src/values.ts";
import { CopyControls } from "../tui/copy.ts";
import { Run } from "../tui/run.ts";
import { Conversation } from "../tui/view.ts";
import { commands, outputs } from "./native-calls.ts";
import { pick, random } from "./native-random.ts";

type Event = Extract<
  JsonAgentSessionEvent,
  { type: "message_end" | "tool_execution_end" }
>;
type Message = Extract<
  JsonAgentSessionEvent,
  { type: "message_end" }
>["message"];
const usage = {
  input: 1,
  output: 1,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 2,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};
const texts = [
  "Plain answer.",
  "# Title\n\nSome **bold** text\n\n- a\n- b",
  "Look:\n\n```ts\nconst a = 1;\n```\n\nDone.",
  `\`\`\`\n${"line\n".repeat(14)}\`\`\``,
  "| a | b |\n|---|---|\n| 1 | 2 |",
  "  ",
];
const asked = [
  "hello",
  "a longer question that has to wrap on a narrow terminal, 你好世界",
  "two\nlines",
  '<skill name="review" location="/s/review">\nReferences are relative to /s.\n\nDo it.\n</skill>\n\nnow please',
  '<skill name="review" location="/s/review">\nSomething else\n</skill>',
];
let calls = 0;
// Providers have been seen to use one twice.
const callId = () => `call-${random(12) ? ++calls : calls}`;
type Answer = Extract<Message, { role: "assistant" }>;
function answer(): Answer {
  const content: Answer["content"] = [];
  for (let i = 1 + random(3); i > 0; i--) {
    if (random(2)) {
      content.push({ type: "text", text: pick(texts) });
    } else {
      const name = pick(["bash", "bash", "bash", "read"]);
      const command = random(8)
        ? pick(commands)
        : 'pi-hand:ask {"text":"Which one?","choices":["A","B"]}';
      content.push({
        type: "toolCall",
        id: callId(),
        name,
        arguments:
          name === "bash"
            ? {
                command,
                ...(random(3) ? { description: "Do a thing" } : null),
              }
            : { path: "a.ts" },
      });
    }
  }
  return {
    role: "assistant",
    content,
    api: "openai-completions",
    provider: "p",
    model: "m",
    usage,
    stopReason: "stop",
    timestamp: 1,
    ...(random(9) ? null : { errorMessage: pick(["Overloaded", "No key"]) }),
  };
}
type ToolCall = Extract<Answer["content"][number], { type: "toolCall" }>;
type Receipt = Extract<Message, { role: "toolResult" }>["details"];
type Printed = { text: string; details?: Receipt };
const statuses = [
  "Exit code: 0 · 0.1s",
  "Exit code: 2 · 1.250s",
  "Command aborted · 3.0s",
];
// As src/bash.ts ends the output of our own Bash, in both of its styles.
function shellOutput(call: ToolCall, simple: boolean): Printed {
  const text = pick(outputs);
  const command: unknown = call.arguments.command;
  if (typeof command === "string" && command.startsWith("pi-hand:ask")) {
    const details = random(4) ? { piHandQuestion: 1 } : undefined;
    return { text: "User answer: A", details };
  }
  if (!random(4)) {
    return { text };
  }
  if (simple) {
    const label = call.arguments.description;
    const made = labeledReceipt(text, label, pick(statuses), !random(5));
    return { text: made.body, details: made.details };
  }
  const body = `${text || "x"}\n`;
  return {
    text: `${body}\n\n"Do a thing" · Exit code: 0 · 0.1s`,
    details: { piHandSeparator: body.length },
  };
}
function result(call: ToolCall, simple: boolean): Message {
  const { text, details } =
    call.name === "bash"
      ? shellOutput(call, simple)
      : { text: pick(outputs), details: undefined };
  return {
    role: "toolResult",
    toolCallId: random(30) ? call.id : "unknown",
    toolName: random(20) ? call.name : "read",
    content: [{ type: "text", text }],
    details,
    isError: !random(3),
    timestamp: 1,
  };
}
function ended(call: ToolCall): Event {
  return {
    type: "tool_execution_end",
    toolCallId: call.id,
    toolName: call.name,
    result: { content: [], details: undefined },
    isError: !random(3),
    ...(random(3) ? { durationMs: 12 } : null),
  };
}
function outcome(call: ToolCall, simple: boolean): Array<Event> {
  return [
    ...(random(3) ? [] : [ended(call)]),
    ...(random(12)
      ? [{ type: "message_end" as const, message: result(call, simple) }]
      : []),
  ];
}
function conversation(simple: boolean) {
  const out: Array<Event> = [];
  const add = (message: Message) => out.push({ type: "message_end", message });
  for (let i = 1 + random(3); i > 0; i--) {
    add({ role: "user", content: pick(asked), timestamp: 1 });
    for (let j = 1 + random(3); j > 0; j--) {
      const said = answer();
      add(said);
      out.push(
        ...said.content
          .filter((part) => part.type === "toolCall")
          .flatMap((part) => outcome(part, simple)),
      );
    }
    if (!random(4)) {
      add({
        role: "custom",
        customType: "x",
        content: "A notice\nin two lines",
        display: true,
        timestamp: 1,
      });
    }
  }
  return out;
}
// The button that copies is not a row's text.
const withoutButton = (row: string) =>
  stripTerminalSequences(row).replace(/ *(?:md |code |table )?⧉.*$/u, "");
export function historyCases(
  add: (ask: JsonObject, expected: Array<string>) => void,
) {
  for (let i = 0; i < 1500; i++) {
    const simple = !!random(3);
    const events = conversation(simple);
    const width = [90, 60, 40][random(3)] ?? 90;
    const open = !random(3);
    const chat = new Conversation(() => {}, false, simple);
    chat.copy = new CopyControls(
      () => {},
      async () => {},
    );
    const run = new Run(chat);
    for (const event of events) {
      run.event(event);
    }
    if (open) {
      chat.toggle();
    }
    const rows = chat.render(width).map(withoutButton);
    add(
      {
        ask: "history",
        width,
        open,
        simple,
        records: events.map((event) => JSON.stringify(event)),
      },
      rows,
    );
  }
}
