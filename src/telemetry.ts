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
  optOut: boolean,
  details?: (
    ctx: ExtensionContext,
    usage: ContextUsage | undefined,
    calls: number,
    milestones: boolean,
  ) => string,
  cue?: (ctx: ExtensionContext) => string | undefined,
) {
  const launchSetting = registerFlags(pi, optOut);
  const state: TelemetryState = { forced: notForced };
  const requested = () => enabled() && (state.override ?? launchSetting());
  // Pi folds a forced prompt into the head *after* context_with_system,
  // discarding later system updates. Retain M2b on that path.

  pi.on("before_agent_start", ({ systemPromptOptions }) => {
    if (enabled()) {
      state.forced = () => forcedPrompt(systemPromptOptions);
    }
  });
  const active = (ctx: ExtensionContext) => {
    if (!requested() || state.forced() || !ctx.isProjectTrusted()) {
      return false;
    }
    const compat = ctx.model?.compat;
    return (
      !!compat &&
      "supportsMidConvoSystemMessages" in compat &&
      compat.supportsMidConvoSystemMessages === true
    );
  };
  const clearReceipt = observe(pi, enabled, active, details, state, cue);
  return {
    active,
    requested,
    launched: () => enabled() && launchSetting(),
    set(value: boolean) {
      if (!value) {
        clearReceipt();
      }
      state.override = value;
    },
    label(ctx: ExtensionContext) {
      if (!requested() && state.override === undefined) {
        return "";
      }
      const status = !requested()
        ? "off"
        : active(ctx)
          ? "per call"
          : "unavailable (trust/model/prompt)";
      const scope =
        state.override === undefined ? "" : " (until session change or reload)";
      return ` · telemetry ${status}${scope}`;
    },
  };
}

const notForced: () => boolean = () => false;

// Off by default for now: by the provider's documented rules, a line that the
// next request lacks costs Claude models the cached conversation on every call.
// Simulated, not measured. See docs/M2.md.
function registerFlags(pi: ExtensionAPI, optOut: boolean) {
  pi.registerFlag("hand-telemetry", {
    type: "boolean",
    default: false,
    description:
      "With --hand, send per-call counters to compatible models (off by default)",
  });
  if (optOut) {
    pi.registerFlag("no-hand-telemetry", {
      type: "boolean",
      default: false,
      description: "Disable per-call model counters for --hand (default)",
    });
  }
  const launchSetting = () =>
    pi.getFlag("hand-telemetry") === true &&
    (!optOut || pi.getFlag("no-hand-telemetry") !== true);
  return launchSetting;
}
function observe(
  pi: ExtensionAPI,
  enabled: () => boolean,
  active: (ctx: ExtensionContext) => boolean,
  details: Parameters<typeof setupTelemetry>[3],
  state: TelemetryState,
  cue?: (ctx: ExtensionContext) => string | undefined,
) {
  let start: number | undefined;
  let receipt = "";
  recordCompaction(pi, active, (text) => {
    receipt = text;
  });
  const reset = () => {
    receipt = "";
    start = undefined;
    state.forced = notForced;
  };
  pi.on("session_start", () => {
    state.override = undefined;
    reset();
  });
  pi.on("session_tree", reset);
  pi.on("agent_settled", () => {
    start = undefined;
    // Keep /hand accurate until the next prompt, without retaining its contents.
    const wasForced = state.forced();
    state.forced = () => wasForced;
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
    const reminder = cue?.(ctx);
    const content = summary(
      ctx,
      start,
      compacted,
      details,
      reminder !== undefined,
    );
    return {
      messages: [...messages, signalMessage(content, reminder)],
    };
  });
  return () => {
    receipt = "";
  };
}
function recordCompaction(
  pi: ExtensionAPI,
  active: (ctx: ExtensionContext) => boolean,
  set: (text: string) => void,
) {
  pi.on("session_compact", ({ reason, compactionEntry }, ctx) => {
    set("");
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
    set(
      ` | context compacted: ${trigger}; before ${before}; saved projection after ${after}; summary retained`,
    );
  });
}

type TelemetryState = { forced: () => boolean; override?: boolean };
function summary(
  ctx: ExtensionContext,
  start: number | undefined,
  compacted: string,
  details: Parameters<typeof setupTelemetry>[3],
  milestones: boolean,
) {
  const { session } = branchStats(ctx.sessionManager.getBranch());
  const elapsed =
    start === null || start === undefined
      ? "?"
      : `${Math.floor((performance.now() - start) / 1000)}s`;
  const created = Date.parse(ctx.sessionManager.getHeader()?.timestamp ?? "");
  const age = Date.now() - created;
  const elapsedSession = age >= 0 ? `${Math.floor(age / 1000)}s` : "?";
  const usage = ctx.getContextUsage();
  const inventory = details?.(ctx, usage, session.calls, milestones) ?? "";
  const content = `[pi-hand: turn ${session.calls + 1} | context ${occupancy(usage)} | ${session.snapshot()}${inventory} | elapsed ${elapsedSession} | run ${elapsed}${compacted}]`;
  return content;
}
function signalMessage(content: string, reminder?: string) {
  return {
    role: "system" as const,
    content: reminder ? content + "\n" + reminder : content,
    timestamp: Date.now(),
  };
}
