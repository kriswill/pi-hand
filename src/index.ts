import { clientAttached, publish } from "./client-channel.ts";
import { contextCapabilities } from "./context/capabilities.ts";
import { setupTitles } from "./titles.ts";
import { recallDestination, setupRecall } from "./context/recall.ts";
import { composePrompt } from "./prompt.ts";
import { setupMonitor } from "./context/monitor.ts";
import { setupTelemetry } from "./telemetry.ts";
import { canReview } from "./context/batch.ts";
import { setupProposals } from "./context/proposals.ts";
import { discovery } from "./context/pictx.ts";
import { setupRollover } from "./context/rollover.ts";
import { setupContext } from "./context/commands.ts";
import { strategies } from "./context/strategy.ts";
import type { Dynamic } from "./context/strategy.ts";
import { setupFeedback } from "./feedback.ts";
import { setupMetrics } from "./metrics.ts";
import { setupPresentation } from "./presentation.ts";
import { registerBash } from "./bash.ts";
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { contextLabel, shellOnly } from "./profile.ts";

export default function piHand(pi: ExtensionAPI): void {
  // The standalone launcher explicitly supplies its own profile. Match its
  // RPC argument prefix, not user prompt text or an inherited environment flag.
  const [mode, rpc, extension, , hand, client] = process.argv.slice(2);
  if (
    mode === "--mode" &&
    rpc === "rpc" &&
    extension === "-e" &&
    hand === "--standalone-hand" &&
    client === "--standalone-hand-client"
  ) {
    return;
  }
  registerProfile(pi, false);
}

export function registerProfile(
  pi: ExtensionAPI,
  standalone: boolean,
  dev = false,
): void {
  pi.registerFlag("hand", {
    type: "boolean",
    default: false,
    description:
      "Use pi-hand: minimal default preamble and only already-enabled Bash",
  });
  pi.registerFlag("hand-client", {
    type: "boolean",
    default: false,
    description: "Report auth mode to the standalone client",
  });
  const ui = setupPresentation(pi);
  const enabled = () => pi.getFlag("hand") === true;
  const metrics = setupMetrics(pi, enabled);
  pi.registerFlag("hand-pictx", {
    type: "boolean",
    default: false,
    description:
      "Use protected rollover instead of proactive defaults; proposals and recall require separate flags",
  });
  const pictx = () => enabled() && pi.getFlag("hand-pictx") === true;
  pi.registerFlag("hand-proposals", {
    type: "boolean",
    default: false,
    description: "With --hand-pictx: allow confirmed context proposals",
  });
  pi.registerFlag("hand-batch", {
    type: "boolean",
    default: false,
    description:
      "With --hand-pictx and --hand-proposals: allow confirmed standalone batch exclusions",
  });
  pi.registerFlag("hand-review-v1", {
    type: "boolean",
    default: false,
    description: "Trusted client supports batch previews",
  });
  pi.registerFlag("hand-read-only", {
    type: "boolean",
    default: false,
    description: "Disable model context edits and recall",
  });
  pi.registerFlag("hand-confirm-edits", {
    type: "boolean",
    default: false,
    description:
      "Ask before model context edits instead of applying them automatically",
  });
  const { proactive, automatic, writes, reads, batches, advertise, permitted } =
    contextCapabilities(
      pi,
      standalone,
      enabled,
      pictx,
      (ctx) => policy?.(ctx) === true,
    );
  const proposals = setupProposals(
    pi,
    (ctx) => writes() && permitted(ctx),
    batches,
    proactive,
    automatic,
  );
  pi.registerFlag("hand-recall", {
    type: "boolean",
    default: false,
    description:
      "With --hand-pictx, allow recall without per-request confirmation (including on resume)",
  });
  const recall = setupRecall(pi, (ctx) => reads() && permitted(ctx), proactive);
  const monitor = setupMonitor(pi);
  const context = setupContext(pi, enabled, proposals, recall);
  setupRollover(pi, pictx);
  let installed = false;
  let configureTitles: ReturnType<typeof registerBash> | undefined;
  const titles = standalone
    ? setupTitles(pi, () => installed && enabled())
    : undefined;
  pi.registerFlag("hand-strategy", {
    type: "string",
    default: "passive",
    description: `With --hand-feedback and --hand-pictx: ${strategies.join(", ")}`,
  });
  let guidance: ((ctx: ExtensionContext) => Dynamic | undefined) | undefined;
  // The standalone launcher resolves its own default and explicit opt-out.
  let policy: ((ctx: ExtensionContext) => boolean) | undefined;
  const telemetry = setupTelemetry(
    pi,
    enabled,
    !standalone,
    (ctx, usage, calls) =>
      policy?.(ctx)
        ? monitor.signal(
            ctx,
            usage,
            calls,
            advertise(ctx).edit && !proposals.declined(),
          )
        : "",
  );
  const feedback = setupFeedback(
    pi,
    enabled,
    (ctx) => guidance?.(ctx),
    telemetry.active,
  );

  const canReload = (ctx: ExtensionContext) =>
    dev &&
    standalone &&
    installed &&
    enabled() &&
    clientAttached(pi, ctx) &&
    ctx.isProjectTrusted() &&
    !!ctx.sessionManager.getSessionFile() &&
    pi.getActiveTools().includes("bash");
  const authStatus = (ctx: ExtensionContext, model = ctx.model) => {
    if (!enabled() || !clientAttached(pi, ctx)) {
      return;
    }
    publishAuth(ctx, model);
  };
  const mcpStatus = (ctx: ExtensionContext) => {
    if (enabled() && clientAttached(pi, ctx)) {
      publish(ctx.ui, {
        kind: "mcp",
        value: String(pi.getMcpServers().length),
      });
    }
  };
  pi.on("model_select", ({ model }, ctx) => {
    authStatus(ctx, model);
  });
  pi.on("session_start", (_event, ctx) => {
    guidance = undefined;
    policy = undefined;
    const compact = ui.start(ctx);
    if (!enabled()) {
      return;
    }
    authStatus(ctx);
    mcpStatus(ctx);
    const tools = shellOnly(pi.getActiveTools());
    const bash =
      tools.length && pi.getAllTools().find((tool) => tool.name === "bash");
    installed = !!bash && bash.sourceInfo.source === "builtin";
    configureTitles = undefined;
    if (installed) {
      configureTitles = registerBash(
        pi,
        ctx.cwd,
        compact,
        feedback.completed,
        discovery(
          pi,
          writes() ? proposals.offer : undefined,
          reads() ? recall : undefined,
          proactive() ? monitor.reviewed : undefined,
          (current) => !writes() || !permitted(current) || proposals.declined(),
        ),
        dev ? canReload : undefined,
      );
    }
    pi.setActiveTools(tools);
    if (clientAttached(pi, ctx)) {
      const manager = ctx.sessionManager;
      const sameRoot =
        manager.getCwd() === ctx.cwd && manager.getHeader()?.cwd === ctx.cwd;
      publish(ctx.ui, {
        kind: "workspace",
        value:
          installed && ctx.isProjectTrusted() && sameRoot
            ? { id: manager.getSessionId(), cwd: ctx.cwd }
            : undefined,
      });
    }
    if (ctx.hasUI) {
      ctx.ui.setStatus(
        "pi-hand",
        tools.length ? "pi-hand · bash" : "pi-hand · no tools",
      );
    }
  });

  pi.on("before_agent_start", (event, ctx) => {
    if (!enabled()) {
      return;
    }
    guidance = undefined;
    policy = undefined;
    const prompt = composePrompt(event.systemPromptOptions, {
      standalone,
      dev,
      canReload: () => canReload(ctx),
      context: () => {
        if (!installed || !ctx.isProjectTrusted()) {
          return;
        }
        const available = advertise(ctx);
        return {
          edit: available.edit,
          recall: available.recall && !!recallDestination(ctx),
          proactive: proactive(),
          automatic: automatic(),
          review: canReview(pi, ctx),
          batches: batches(),
          strategy:
            pictx() && feedback.active()
              ? pi.getFlag("hand-strategy")
              : "passive",
        };
      },
    });
    const resolved = (current: ExtensionContext) =>
      prompt.resolved(current.getSystemPrompt(), pi.getActiveTools());
    if (prompt.proactive) {
      policy = resolved;
    }
    if (prompt.mode) {
      guidance = (current) => (resolved(current) ? prompt.mode : undefined);
    }
    if (configureTitles && titles) {
      configureTitles(titles(ctx, prompt.title));
    }
  });

  pi.registerCommand("hand", {
    description:
      "Status, /hand stats, /hand telemetry [on|off] or /hand context",
    handler: async (args, ctx) => {
      if (
        writes() &&
        installed &&
        /^context (grant(?: |$)|revoke$)/.test(args.trim())
      ) {
        return proposals.permission(args.trim().slice(8), ctx);
      }
      if (enabled() && /^context(?:\s|$)/.test(args.trim())) {
        return context(args.trim().slice(7).trim(), ctx);
      }
      if (enabled() && args.trim() === "stats") {
        ctx.ui.notify(metrics(ctx), "info");
        return;
      }
      if (enabled() && /^telemetry(?:\s|$)/.test(args.trim())) {
        const mode = args.trim().slice(9).trim();
        if (mode === "on" || mode === "off") {
          telemetry.set(mode === "on");
        } else if (mode) {
          ctx.ui.notify("Usage: /hand telemetry [on|off]", "warning");
          return;
        }
        ctx.ui.notify(
          `pi-hand${telemetry.label(ctx) || " · telemetry off"}`,
          "info",
        );
        return;
      }
      const tools = pi.getActiveTools().join(", ") || "none";
      ctx.ui.notify(
        `pi-hand ${enabled() ? "on" : "off"} · tools: ${tools} · ${contextLabel(ctx.getContextUsage())} · ${ui.label}${feedback.active() ? " · feedback requested" : ""}${telemetry.label(ctx)}`,
        "info",
      );
    },
  });
}

function publishAuth(ctx: ExtensionContext, model = ctx.model) {
  const registry = ctx.modelRegistry;
  const label = !model
    ? "no model"
    : registry.isUsingOAuth(model)
      ? "OAuth configured"
      : registry.hasConfiguredAuth(model)
        ? "configured"
        : "not configured";
  publish(ctx.ui, { kind: "auth", value: label });
  publish(ctx.ui, {
    kind: "account",
    value: model ? registry.getProviderDisplayName(model.provider) : "unknown",
  });
}
