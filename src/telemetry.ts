import { forcedPrompt } from "./prompt.ts";
import { estimateTokens } from "@earendil-works/pi-coding-agent";
import type {
  ContextUsage,
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { branchStats } from "./accounting.ts";

function occupancy(usage?: Pick<ContextUsage, "tokens" | "contextWindow">) {
  const { tokens, contextWindow } = usage ?? {};
  if (
    tokens === null ||
    tokens === undefined ||
    !Number.isSafeInteger(tokens) ||
    tokens < 0 ||
    !contextWindow ||
    !Number.isSafeInteger(contextWindow) ||
    contextWindow < 1
  ) {
    return "?";
  }
  return `~${tokens}/${contextWindow} (${((100 * tokens) / contextWindow).toFixed(1)}%)`;
}

// Never fold changing numbers into the system prefix. Leave user messages,
// tools and all durable state alone, including during protected rollover.
export function setupTelemetry(
  pi: ExtensionAPI,
  enabled: () => boolean,
  defaultOn: boolean,
  details?: (
    ctx: ExtensionContext,
    usage: ContextUsage | undefined,
    calls: number,
  ) => string,
) {
  pi.registerFlag("hand-telemetry", {
    type: "boolean",
    default: defaultOn,
    description:
      "With --hand, send per-call counters to compatible models (default)",
  });
  if (defaultOn) {
    pi.registerFlag("no-hand-telemetry", {
      type: "boolean",
      default: false,
      description: "Disable per-call model counters for --hand (on by default)",
    });
  }
  const launchSetting = () =>
    pi.getFlag("hand-telemetry") === true &&
    (!defaultOn || pi.getFlag("no-hand-telemetry") !== true);
  let override: boolean | undefined;
  const requested = () => enabled() && (override ?? launchSetting());
  // Pi folds a forced prompt into the head *after* context_with_system,
  // discarding later system updates. Retain M2b on that path.
  let forced = notForced;
  pi.on("before_agent_start", ({ systemPromptOptions }) => {
    if (enabled()) {
      forced = () => forcedPrompt(systemPromptOptions);
    }
  });
  const active = (ctx: ExtensionContext) => {
    if (!requested() || forced() || !ctx.isProjectTrusted()) {
      return false;
    }
    const compat = ctx.model?.compat;
    return (
      !!compat &&
      "supportsMidConvoSystemMessages" in compat &&
      compat.supportsMidConvoSystemMessages === true
    );
  };
  let start: number | undefined;
  let receipt = "";
  pi.on("session_compact", ({ reason, compactionEntry }, ctx) => {
    receipt = "";
    if (!active(ctx)) {
      return;
    }
    // Pi has no post-checkpoint usage until the next reply. Match its
    // estimatedTokensAfter instead, before any new prompt arrives.
    const contextWindow = ctx.getContextUsage()?.contextWindow ?? 0;
    const before = occupancy({
      tokens: compactionEntry.tokensBefore,
      contextWindow,
    });
    const tokens = ctx.sessionManager
      .buildSessionProjection()
      .messages.reduce((sum, message) => sum + estimateTokens(message), 0);
    const after = occupancy({ tokens, contextWindow });
    const trigger = reason === "manual" ? reason : `automatic ${reason}`;
    receipt = ` | context compacted: ${trigger}; before ${before}; saved projection after ${after}; summary retained`;
  });
  const reset = () => {
    receipt = "";
    start = undefined;
    forced = notForced;
  };
  pi.on("session_start", () => {
    override = undefined;
    reset();
  });
  pi.on("session_tree", reset);
  pi.on("agent_settled", () => {
    start = undefined;
    // Keep /hand accurate until the next prompt, without retaining its contents.
    const wasForced = forced();
    forced = () => wasForced;
  });
  pi.on("agent_start", () => {
    if (enabled()) {
      start ??= performance.now();
    }
  });
  pi.on("context_with_system", ({ messages }, ctx) => {
    // Do not carry an ineligible request’s receipt into a later task.
    const compacted = receipt;
    receipt = "";
    if (!active(ctx) || messages[0]?.role !== "system") {
      return;
    }
    const { session } = branchStats(ctx.sessionManager.getBranch());
    const elapsed =
      start === null || start === undefined
        ? "?"
        : `${Math.floor((performance.now() - start) / 1000)}s`;
    const created = Date.parse(ctx.sessionManager.getHeader()?.timestamp ?? "");
    const age = Date.now() - created;
    const elapsedSession = age >= 0 ? `${Math.floor(age / 1000)}s` : "?";
    const usage = ctx.getContextUsage();
    const inventory = details?.(ctx, usage, session.calls) ?? "";
    const content = `[pi-hand: turn ${session.calls + 1} | context ${occupancy(usage)} | ${session.snapshot()}${inventory} | elapsed ${elapsedSession} | run ${elapsed}${compacted}]`;
    return {
      messages: [
        ...messages,
        { role: "system", content, timestamp: Date.now() },
      ],
    };
  });
  return {
    active,
    set(value: boolean) {
      if (!value) {
        receipt = "";
      }
      override = value;
    },
    label(ctx: ExtensionContext) {
      if (!requested() && override === undefined) {
        return "";
      }
      const status = !requested()
        ? "off"
        : active(ctx)
          ? "per call"
          : "unavailable (trust/model/prompt)";
      const scope =
        override === undefined ? "" : " (until session change or reload)";
      return ` · telemetry ${status}${scope}`;
    },
  };
}

const notForced: () => boolean = () => false;
