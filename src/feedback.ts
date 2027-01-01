import { uncounted } from "./context/edit-display.ts";
import { readView, replayFor } from "./context/projection.ts";
import { candidates, reviewGate } from "./context/strategy.ts";
import type { Dynamic } from "./context/strategy.ts";
import { appended, bashText, noteLine, withLine, withNotes } from "./notes.ts";
import type { Result } from "./notes.ts";
import { estimateTokens } from "@earendil-works/pi-coding-agent";
import type {
  ContextEvent,
  ContextUsage,
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";

type Messages = ContextEvent["messages"];
type Gate = (ctx: ExtensionContext) => boolean;
/** An output from this size on gets a line with its size. In tokens, as Pi counts them. */
const large = 1000;

// The context with this result, before the next request. Pi counts it once it is saved.
export function contextNote(message: Result, usage: ContextUsage | undefined) {
  return usable(usage)
    ? noteLine(
        `context ~${usage.tokens + estimateTokens(message)}/${usage.contextWindow} tokens`,
      )
    : undefined;
}
export function sizeNote(
  message: Result,
  usage: ContextUsage | undefined,
  // What edits since the last reply took from Pi's count.
  edited = 0,
) {
  const size = estimateTokens(message);
  if (size < large || message.isError) {
    return undefined;
  }
  const context = usable(usage)
    ? ` tokens; context ~${Math.max(size, usage.tokens + size + edited)}/${usage.contextWindow} tokens`
    : " tokens";
  return noteLine(`this output ~${size}${context}`);
}
function editedSince(ctx: ExtensionContext) {
  try {
    const manager = ctx.sessionManager;
    return uncounted(manager, readView(manager));
  } catch {
    return undefined;
  }
}

export function setupFeedback(
  pi: ExtensionAPI,
  enabled: () => boolean,
  strategy: (ctx: ExtensionContext) => Dynamic | undefined = () => undefined,
  separateStats: Gate = () => false,
  sizes: () => boolean = () => false,
) {
  pi.registerFlag("hand-feedback", {
    type: "boolean",
    default: false,
    description:
      "With --hand, show estimated context use to the model after Bash",
  });
  const active = () => enabled() && pi.getFlag("hand-feedback") === true;
  const guide = guidance(pi, strategy);
  const done = completions(pi, guide.clear);
  function lineFor(message: Result, ctx: ExtensionContext) {
    const usage = ctx.getContextUsage();
    const size = sizes() && sizeNote(message, usage, editedSince(ctx));
    const context = active() && done.last(message.toolCallId);
    return (
      size ||
      (context && !separateStats(ctx) ? contextNote(message, usage) : undefined)
    );
  }
  // The one place where a result can still change before Pi saves it.
  pi.on("message_end", ({ message }, ctx) => {
    const line =
      enabled() &&
      message.role === "toolResult" &&
      bashText(message) !== undefined &&
      done.ran(message.toolCallId) &&
      lineFor(message, ctx);
    return line
      ? { message: { ...message, details: withLine(message.details, line) } }
      : undefined;
  });
  pi.on("context", ({ messages }, ctx) => {
    if (!enabled()) {
      return undefined;
    }
    const noted = withNotes(messages);
    const last = messages.at(-1);
    const ours =
      active() && last?.role === "toolResult" && done.last(last.toolCallId);
    const extra = ours && bashText(last) !== undefined && guide.text(ctx);
    if (extra) {
      noted.splice(-1, 1, guided(last, noted.at(-1), extra));
    }
    if (noted.every((message, i) => message === messages[i])) {
      return undefined;
    }
    const { sessionManager: manager } = ctx;
    replayFor(manager)?.feedback?.(manager, messages, noted);
    return { messages: noted };
  });
  return { active, completed: done.add };
}
// What a reminder strategy says goes with one request only: it is not about the result.
function guided(
  message: Result,
  noted: Messages[number] | undefined,
  extra: string,
) {
  const text = bashText(noted) ?? "";
  return noted !== message && text.endsWith("]")
    ? {
        ...message,
        content: [
          { type: "text" as const, text: `${text.slice(0, -1)}; ${extra}]` },
        ],
      }
    : appended(message, noteLine(extra));
}
function guidance(
  pi: ExtensionAPI,
  strategy: (ctx: ExtensionContext) => Dynamic | undefined,
) {
  let gate = reviewGate();
  // For the latest batch of calls. Its IDs do not tell: a provider can use one again.
  let given: string | undefined;
  pi.on("session_start", () => {
    gate = reviewGate();
  });
  function text(ctx: ExtensionContext) {
    const mode = strategy(ctx);
    const usage = ctx.getContextUsage();
    if (!usable(usage) || !mode || !ctx.isProjectTrusted()) {
      return "";
    }
    // Provider retries see the same suggestion without consuming a second slot.
    const { tokens, contextWindow } = usage;
    given ??= gate(mode, tokens, contextWindow, () => candidates(ctx));
    return given;
  }
  return {
    text,
    clear: () => {
      given = undefined;
    },
  };
}
// The calls of the latest reply that our own Bash has run. Pi can reject a call before it
// runs, even one with an ID that was there before, so a new reply starts anew.
function completions(pi: ExtensionAPI, cleared: () => void) {
  const ran = new Set<string>();
  let final: string | undefined;
  const clear = () => {
    ran.clear();
    final = undefined;
    cleared();
  };
  pi.on("session_start", clear);
  pi.on("session_tree", clear);
  pi.on("session_compact", clear);
  pi.on("agent_settled", clear);
  pi.on("message_end", ({ message }) => {
    if (message.role !== "assistant") {
      return;
    }
    const calls = message.content.filter((part) => part.type === "toolCall");
    if (calls.length) {
      clear();
      final = calls.at(-1)?.id;
    }
  });
  return {
    add: (id: string) => {
      ran.add(id);
    },
    ran: (id: string) => ran.has(id),
    // The note about the context stands under the last result of a reply.
    last: (id: string) => ran.has(id) && id === final,
  };
}
function usable(
  current?: ContextUsage,
): current is ContextUsage & { tokens: number } {
  return !(
    !current ||
    current.tokens === null ||
    current.tokens === undefined ||
    !Number.isSafeInteger(current.tokens) ||
    current.tokens < 0 ||
    !Number.isSafeInteger(current.contextWindow) ||
    current.contextWindow <= 0
  );
}
