import { replayFor } from "./context/projection.ts";
import { candidates, reviewGate } from "./context/strategy.ts";
import type { Dynamic } from "./context/strategy.ts";
import type {
  ContextEvent,
  ContextUsage,
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";

// Only decorate a fresh, single-text result from our own Bash implementation.
// The original message and every earlier message stay intact, including on retries.
export function withFeedback(
  messages: ContextEvent["messages"],
  id: string | undefined,
  usage: () => ContextUsage | undefined,
  guidance?: (tokens: number, window: number) => string,
  separateStats = false,
) {
  const target = feedbackTarget(messages, id);
  if (!target) {
    return;
  }
  const { last, block } = target;
  const current = usage();
  if (!usable(current)) {
    return;
  }
  const extra = guidance?.(current.tokens, current.contextWindow);
  if (separateStats && !extra) {
    return;
  }
  const fields = separateStats
    ? extra
    : `context ~${current.tokens}/${current.contextWindow} tokens${extra ? "; " + extra : ""}`;
  const note = `\n\n[pi-hand: ${fields}]`;
  const updated = { ...last, content: [{ ...block, text: block.text + note }] };
  return { messages: [...messages.slice(0, -1), updated] };
}

export function setupFeedback(
  pi: ExtensionAPI,
  enabled: () => boolean,
  strategy: (ctx: ExtensionContext) => Dynamic | undefined = () => undefined,
  separateStats: (ctx: ExtensionContext) => boolean = () => false,
) {
  pi.registerFlag("hand-feedback", {
    type: "boolean",
    default: false,
    description:
      "With --hand, show estimated context use to the model after Bash",
  });
  const active = () => enabled() && pi.getFlag("hand-feedback") === true;
  let gate = reviewGate();
  let latest: { id: string; guidance?: string } | undefined;
  const clear = () => {
    latest = undefined;
  };
  pi.on("session_start", () => {
    clear();
    gate = reviewGate();
  });
  pi.on("session_tree", clear);
  pi.on("session_compact", clear);
  pi.on("agent_settled", clear);
  clearOnBatch(pi, () => !!latest, clear);
  pi.on("context", ({ messages }, ctx) => {
    const result = latest;
    if (!result || !active()) {
      return;
    }
    const decorated = withFeedback(
      messages,
      result.id,
      () => ctx.getContextUsage(),
      (tokens, window) => {
        const mode = strategy(ctx);
        if (!mode || !ctx.isProjectTrusted()) {
          return "";
        }
        // Provider retries see the same suggestion without consuming a second slot.
        return (result.guidance ??= gate(mode, tokens, window, () =>
          candidates(ctx),
        ));
      },
      separateStats(ctx),
    );
    trackFeedback(ctx.sessionManager, messages, decorated);
    return decorated;
  });
  return {
    active,
    completed: (id: string) => {
      if (active()) {
        latest = { id };
      }
    },
  };
}

function trackFeedback(
  manager: object,
  messages: ContextEvent["messages"],
  decorated: ReturnType<typeof withFeedback>,
) {
  if (decorated) {
    replayFor(manager)?.feedback?.(
      manager,
      messages.at(-1),
      decorated.messages.at(-1),
    );
  }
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
function clearOnBatch(
  pi: ExtensionAPI,
  pending: () => boolean,
  clear: () => void,
) {
  // Pi can reject the next batch before execute() runs, even for a reused ID.
  // Retain the prior completion for provider retries without a new tool batch.
  pi.on("message_end", ({ message }) => {
    if (
      pending() &&
      message.role === "assistant" &&
      message.content.some((p) => p.type === "toolCall")
    ) {
      clear();
    }
  });
}

function feedbackTarget(messages: ContextEvent["messages"], id?: string) {
  const last = messages.at(-1);
  if (
    !id ||
    last?.role !== "toolResult" ||
    last.toolCallId !== id ||
    last.toolName !== "bash" ||
    last.content.length !== 1
  ) {
    return;
  }
  const block = last.content[0];
  if (block?.type !== "text") {
    return;
  }
  return { last, block };
}
