import { field, objectJSON, present } from "../src/values.ts";
import { demoRate, motion } from "./activity.ts";
import type { RequestBody, BashCall } from "../tests/fixture.ts";

const encode = (choices: Array<unknown>, usage?: unknown) =>
  new TextEncoder().encode(
    `data: ${JSON.stringify({
      id: "demo",
      object: "chat.completion.chunk",
      model: "fixture",
      created: 1,
      choices,
      usage,
    })}\n\n`,
  );

export const opening =
  "The third check is red. Can you fix the footer without breaking wide screens?";
export const cleanup =
  "Keep the fix. Can you clear the old width trace before the retest?";
/** Today's client starts anew itself. The next one asks, and its player then does. */
export const again = "demo";
const trace = "Original footer width trace";
const marker = "width=320 label=36 spare=284";
export const repaired =
  "The fix is in place. The width trace is no longer needed.";
export const contextWindow = 8192;
export const followup =
  "The footer shrank from 36 to 11 columns. Can you verify all three widths?";
const summary =
  "Footer handoff: use compact labels below 40 columns. Verify 32, 40 and 80 columns.";
// The sandbox can have a byte-counting C locale. Keep the width probe ASCII.
const fullLabel = "context 72%  |  shift+enter to queue";
const check = `for width in 32 40 80; do
  if (( width < $(cat breakpoint.txt) )); then
    label='context 72%'
  else
    label='${fullLabel}'
  fi
  if (( \${#label} > width )); then
    echo "FAIL $width columns: label overflows"
    exit 1
  fi
  echo "PASS $width columns: $label"
done`;

// Pi serializes compaction as one user text block. Split turns can
// carry a prior summary as well as the summary of the current turn.
const prefix =
  "The conversation history before this point was compacted into the following summary:\n\n<summary>\n";
const split = "\n\n---\n\n**Turn Context (split turn):**\n\n";
function isHandoff({ role, content }: { role: string; content?: unknown }) {
  if (
    role !== "user" ||
    !Array.isArray(content) ||
    content.length !== 1 ||
    field(content[0], "type") !== "text"
  ) {
    return false;
  }
  const text = field(content[0], "text");
  return [
    summary,
    `No prior history.${split}${summary}`,
    `${summary}${split}${summary}`,
  ].some((body) => text === `${prefix}${body}\n</summary>`);
}

function tracePair(result: string) {
  const rows = result.split("\n");
  if (rows.length !== 2) {
    return;
  }
  try {
    const pair = objectJSON(present(rows[1]));
    if (
      pair.description === trace &&
      pair.state === "original" &&
      typeof pair.id === "string" &&
      /^[\w-]{1,64}$/.test(pair.id)
    ) {
      return {
        id: pair.id,
        result: pair.result,
        bytes: pair.bytes,
      };
    }
  } catch {
    /* discovery failed */
  }
  return undefined;
}

// Only the disposable demo creates this one-shot reviewer. Bind its answer to
// the exact original pair returned by Pi, never a prompt prefix or a timer.
export function demoReview() {
  let expected: string | undefined;
  let consumed = false;
  let saved: string | undefined;
  return {
    observe(output: string) {
      const pair = tracePair(output);
      if (
        consumed ||
        !pair ||
        typeof pair.result !== "string" ||
        !/^[\w-]{1,64}$/.test(pair.result) ||
        pair.id === pair.result ||
        !Number.isSafeInteger(pair.bytes) ||
        Number(pair.bytes) <= 0
      ) {
        return;
      }
      saved = `Model context saved: exclude ${pair.id} (confirmed) · /hand context undo`;
      expected =
        `Model proposal: exclude ${pair.id} + ${pair.result}?\n` +
        `${pair.bytes} bytes · Description (untrusted): "${trace}"\n` +
        "Omit the call and output from requests.\n" +
        "History stays on this branch. /hand context undo reverses the change. Type yes to confirm.";
    },
    accept(title: string, placeholder?: string) {
      if (consumed) {
        return false;
      }
      consumed = true;
      if (placeholder !== "yes" || expected !== title) {
        saved = undefined;
      }
      return saved !== undefined;
    },
    saved(message: string) {
      return consumed && message === saved;
    },
  };
}

interface Scene {
  text: string;
  pause?: number;
  tool?: BashCall;
  input?: number;
}
// Select the next scene from the wire, not a timer or a mutable script cursor.
// Shell commands are fixed. Only a validated entry ID goes into the reserved pictx helper.
type Messages = ReadonlyArray<{ role: string; content?: unknown }>;
function userPrompt(content: unknown) {
  if (typeof content === "string") {
    return content;
  }
  if (Array.isArray(content)) {
    return field(
      content.find((part) => field(part, "text")),
      "text",
    );
  }
  return undefined;
}
const failed = {
  text: "I couldn’t verify the sample. Expand the shell output with **Ctrl+O**, then type `demo` to retry.",
};
export function scene(body: {
  messages: Messages;
  tools?: RequestBody["tools"];
}): Scene {
  if (!body.tools?.length) {
    return { text: summary };
  }
  const start = body.messages.findLastIndex((m) => m.role === "user");
  const content = body.messages[start]?.content;
  const prompt = userPrompt(content);
  const results = body.messages
    .slice(start + 1)
    .flatMap((m) =>
      m.role === "tool" ? [typeof m.content === "string" ? m.content : ""] : [],
    );
  const prior = body.messages.slice(0, start);
  if (prompt === followup) {
    return retest(prior, results);
  }
  if (prompt === cleanup) {
    return removeTrace(prior, results);
  }
  if (prompt === again) {
    return { text: "Once more, in a new session." };
  }
  if (prompt !== opening) {
    return {
      text: "This is a scripted local demo. Type `demo` to replay or `/status` to see usage.",
    };
  }
  return reproduce(results);
}
function retest(prior: Messages, results: Array<string>): Scene {
  if (!prior.some(isHandoff)) {
    return {
      text: "The handoff was missing from the next request. Type `demo` to retry.",
    };
  }
  if (!results.length) {
    return {
      text: "The summary kept the **40-column breakpoint** and the three test widths. I’ll run the same check again.",
      tool: {
        description: "Test the compact, boundary and wide layouts",
        command: check,
      },
    };
  }
  if (![32, 40, 80].every((n) => results[0]?.includes(`PASS ${n} columns`))) {
    return failed;
  }
  return {
    text: [
      "## All three layouts fit",
      "",
      "| Width | Label | Result |",
      "| ---: | :--- | :--- |",
      "| 32 | Compact | ✅ Pass |",
      "| 40 | Full | ✅ Pass |",
      "| 80 | Full | ✅ Pass |",
      "",
      "Only the narrow layout changed. The full hint still fits at `40` columns.",
      "",
      "The same rule in JavaScript:",
      "```bash",
      "node - <<'JS'",
      "for (const width of [32, 40, 80])",
      '    console.log(width, width < 40 ? "compact" : "full");',
      "JS",
      "```",
      "",
      "**Ctrl+O** inspect commands · `/status` usage · `demo` replay · `/quit` exit",
    ].join("\n"),
  };
}
function removeTrace(prior: Messages, results: Array<string>): Scene {
  const hasTrace = prior.some(
    (m) =>
      m.role === "tool" &&
      typeof m.content === "string" &&
      m.content.includes(marker),
  );
  if (!results.length && hasTrace) {
    return {
      text: "I’ll look for the 300 measurements, not the failure or the patch.",
      tool: {
        description: "Locate the old trace",
        command: `pictx find ${trace}`,
      },
    };
  }
  const id = tracePair(results[0] ?? "")?.id;
  if (!id || results.length > 2) {
    return failed;
  }
  if (results.length === 1 && hasTrace) {
    return {
      text: "I’ll drop the trace from working memory. The failure and the fix stay in view.",
      tool: {
        description: "Clear 300 measurements from working context",
        command: `pictx exclude ${id}`,
      },
    };
  }
  return reviewResult(results[1], hasTrace);
}
function reviewResult(result: string | undefined, hasTrace: boolean): Scene {
  const applied =
    result ===
      "Applied: exclude (1 Bash pair, confirmed). History preserved." &&
    !hasTrace;
  const declined =
    result === "Not approved. No change. Do not retry automatically." &&
    hasTrace;
  if (!applied && !declined) {
    return failed;
  }
  // Let the real edit stage snap and rebound before the next streamed paragraph.
  return {
    input: contextWindow - 196,
    pause: applied && motion ? 5700 : undefined,
    text:
      (applied
        ? "**300 measurements out of view.** The trace stayed in history."
        : "The trace stayed in this request.") +
      "\n\nNext, Pi will compact the conversation. Let’s see if the breakpoint survives.",
  };
}
function reproduce(results: Array<string>): Scene {
  if (!results.length) {
    return {
      text: "",
      tool: {
        description: trace,
        command: `label='${fullLabel}'
n=\${#label}
for ((w=21; w<=320; w++)); do printf 'width=%d label=%d spare=%d\\n' "$w" "$n" "$((w-n))"; done`,
      },
    };
  }
  if (!results.shift()?.includes(marker)) {
    return failed;
  }
  if (!results.length) {
    return {
      text: "The editor and timeline passed. I’ll reproduce the **narrow footer** failure first.",
      tool: {
        description: "Reproduce the overflow at 32 columns",
        command: `echo 24 > breakpoint.txt\n${check}`,
      },
    };
  }
  if (!results[0]?.includes("FAIL 32 columns")) {
    return failed;
  }
  if (results.length === 1) {
    return {
      text: "At 32 columns the shortcut crowds out the meter. I’ll hide the shortcut below 40, not the meter.",
      tool: {
        description: "Adjust the sample breakpoint",
        command: "echo 40 > breakpoint.txt && cat breakpoint.txt",
      },
    };
  }
  if (!results[1]?.includes("40")) {
    return failed;
  }
  return {
    text: [
      "### One change in `breakpoint.txt`",
      "```diff",
      "-24",
      "+40",
      "```",
      repaired,
    ].join("\n"),
  };
}

export function showcase(body: RequestBody) {
  const { text, tool, input = 420, pause } = scene(body);

  const delta = (value: object, finish_reason: string | null = null) =>
    encode([{ index: 0, delta: value, finish_reason }]);
  const frames = [
    delta({ role: "assistant" }),
    ...Array.from(text.matchAll(/.{1,16}(?:\s|$)|\s+|.{1,16}/gu), (m) =>
      delta({ content: m[0] }),
    ),
  ];
  if (tool) {
    frames.push(
      delta({
        tool_calls: [
          {
            index: 0,
            id: `demo_${crypto.randomUUID()}`,
            type: "function",
            function: { name: "bash", arguments: JSON.stringify(tool) },
          },
        ],
      }),
    );
  }
  frames.push(
    delta({}, tool ? "tool_calls" : "stop"),
    encode([], {
      prompt_tokens: input,
      completion_tokens: 32,
      total_tokens: input + 32,
    }),
    new TextEncoder().encode("data: [DONE]\n\n"),
  );
  let timer: ReturnType<typeof setTimeout>;
  return new Response(
    new ReadableStream({
      start(controller) {
        function send() {
          controller.enqueue(present(frames.shift()));
          if (!frames.length) {
            controller.close();
          } else {
            timer = setTimeout(send, 65 / demoRate);
          }
        }
        timer = setTimeout(
          send,
          (pause ?? (body.tools?.length ? 420 : 1100)) / demoRate,
        );
      },
      cancel() {
        clearTimeout(timer);
      },
    }),
    { headers: { "Content-Type": "text/event-stream" } },
  );
}
