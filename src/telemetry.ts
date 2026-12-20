import type {
  ContextUsage,
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { branchStats } from "./accounting.ts";

function occupancy(usage?: ContextUsage) {
  const { tokens, contextWindow } = usage ?? {};
  if (
    tokens == null ||
    !Number.isSafeInteger(tokens) ||
    tokens < 0 ||
    !contextWindow ||
    !Number.isSafeInteger(contextWindow) ||
    contextWindow < 1
  )
    return "?";
  return `~${tokens}/${contextWindow} (${((100 * tokens) / contextWindow).toFixed(1)}%)`;
}

// Never fold changing numbers into the system prefix. Leave user messages,
// tools and all durable state alone, including during protected rollover.
export function setupTelemetry(
  pi: ExtensionAPI,
  enabled: () => boolean,
  defaultOn: boolean,
) {
  pi.registerFlag("hand-telemetry", {
    type: "boolean",
    default: defaultOn,
    description:
      "With --hand, send per-call counters to compatible models (default)",
  });
  if (defaultOn)
    pi.registerFlag("no-hand-telemetry", {
      type: "boolean",
      default: false,
      description: "Disable per-call model counters for --hand (on by default)",
    });
  const launchSetting = () =>
    pi.getFlag("hand-telemetry") === true &&
    (!defaultOn || pi.getFlag("no-hand-telemetry") !== true);
  let override: boolean | undefined;
  const requested = () => enabled() && (override ?? launchSetting());
  // Pi folds a forced prompt into the head *after* context_with_system,
  // discarding later system updates. Retain M2b on that path.
  let forced = () => false;
  pi.on("before_agent_start", ({ systemPromptOptions }) => {
    if (enabled())
      forced = () => systemPromptOptions.forceSystemPrompt !== undefined;
  });
  const active = (ctx: ExtensionContext) => {
    if (!requested() || forced() || !ctx.isProjectTrusted()) return false;
    const compat = ctx.model?.compat;
    return (
      !!compat &&
      "supportsMidConvoSystemMessages" in compat &&
      compat.supportsMidConvoSystemMessages === true
    );
  };
  let start: number | undefined;
  const reset = () => {
    start = undefined;
    forced = () => false;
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
    if (enabled()) start ??= performance.now();
  });
  pi.on("context_with_system", ({ messages }, ctx) => {
    if (!active(ctx) || messages[0]?.role !== "system") return;
    const { session } = branchStats(ctx.sessionManager.getBranch());
    const elapsed =
      start == null
        ? "?"
        : `${Math.floor((performance.now() - start) / 1000)}s`;
    const created = Date.parse(ctx.sessionManager.getHeader()?.timestamp ?? "");
    const age = Date.now() - created;
    const elapsedSession = age >= 0 ? `${Math.floor(age / 1000)}s` : "?";
    const content = `[pi-hand: turn ${session.calls + 1} | context ${occupancy(ctx.getContextUsage())} | ${session.snapshot()} | elapsed ${elapsedSession} | run ${elapsed}]`;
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
      override = value;
    },
    label(ctx: ExtensionContext) {
      if (!requested() && override === undefined) return "";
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
