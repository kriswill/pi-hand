import { setupTitles } from "./titles.ts";
import { recallDestination, setupRecall } from "./context/recall.ts";
import { recallHint } from "./context/excerpt.ts";
import { setupTelemetry } from "./telemetry.ts";
import { batchHint, canReview } from "./context/batch.ts";
import { setupProposals, proposalHint } from "./context/proposals.ts";
import { discovery, hint } from "./context/pictx.ts";
import { setupRollover } from "./context/rollover.ts";
import { setupContext } from "./context/commands.ts";
import {
  dynamic,
  instruction,
  strategies,
  type Dynamic,
} from "./context/strategy.ts";
import { setupFeedback } from "./feedback.ts";
import { setupMetrics } from "./metrics.ts";
import { setupPresentation } from "./presentation.ts";
import { registerBash } from "./bash.ts";
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import {
  contextLabel,
  PREAMBLE,
  STANDALONE_PREAMBLE,
  shellOnly,
} from "./profile.ts";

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
  )
    return;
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
  const titles = standalone ? setupTitles(pi) : undefined;
  const ui = setupPresentation(pi);
  const enabled = () => pi.getFlag("hand") === true;
  const metrics = setupMetrics(pi, enabled);
  pi.registerFlag("hand-pictx", {
    type: "boolean",
    default: false,
    description: "Enable protected automatic rollover and pictx",
  });
  const pictx = () => enabled() && pi.getFlag("hand-pictx") === true;
  pi.registerFlag("hand-proposals", {
    type: "boolean",
    default: false,
    description:
      "Allow pictx to ask for confirmation of a proposed context change",
  });
  pi.registerFlag("hand-batch", {
    type: "boolean",
    default: false,
    description: "Allow confirmed 2-3 pair exclusions in the standalone client",
  });
  pi.registerFlag("hand-review-v1", {
    type: "boolean",
    default: false,
    description: "Trusted client supports batch previews",
  });
  const writes = () => pictx() && pi.getFlag("hand-proposals") === true;
  const proposals = setupProposals(pi, writes);
  pi.registerFlag("hand-recall", {
    type: "boolean",
    default: false,
    description:
      "Let the current provider receive excerpts of model-excluded Bash results, including on resume (requires --hand-pictx)",
  });
  const reads = () => pictx() && pi.getFlag("hand-recall") === true;
  const recall = setupRecall(pi, reads);
  const context = setupContext(pi, enabled, proposals, recall);
  setupRollover(pi, pictx);
  let installed = false;
  pi.registerFlag("hand-strategy", {
    type: "string",
    default: "passive",
    description: `With --hand-feedback and --hand-pictx: ${strategies.join(", ")}`,
  });
  let guidance: ((ctx: ExtensionContext) => Dynamic | undefined) | undefined;
  const telemetry = setupTelemetry(pi, enabled);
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
    ctx.mode === "rpc" &&
    pi.getFlag("hand-client") === true &&
    ctx.isProjectTrusted() &&
    !!ctx.sessionManager.getSessionFile() &&
    pi.getActiveTools().includes("bash");
  const authStatus = (ctx: ExtensionContext, model = ctx.model) => {
    if (ctx.mode !== "rpc" || !enabled() || pi.getFlag("hand-client") !== true)
      return;
    const registry = ctx.modelRegistry;
    const label = !model
      ? "no model"
      : registry.isUsingOAuth(model)
        ? "OAuth configured"
        : registry.hasConfiguredAuth(model)
          ? "configured"
          : "not configured";
    ctx.ui.setStatus("pi-hand:auth", label);
    ctx.ui.setStatus(
      "pi-hand:account",
      model ? registry.getProviderDisplayName(model.provider) : "unknown",
    );
  };
  const mcpStatus = (ctx: ExtensionContext) => {
    if (ctx.mode === "rpc" && enabled() && pi.getFlag("hand-client") === true)
      ctx.ui.setStatus("pi-hand:mcp", String(pi.getMcpServers().length));
  };
  pi.on("model_select", ({ model }, ctx) => {
    authStatus(ctx, model);
  });
  pi.on("session_start", (_event, ctx) => {
    guidance = undefined;
    const compact = ui.start(ctx);
    if (!enabled()) return;
    authStatus(ctx);
    mcpStatus(ctx);
    const tools = shellOnly(pi.getActiveTools());
    const bash =
      tools.length && pi.getAllTools().find((tool) => tool.name === "bash");
    installed = !!bash && bash.sourceInfo.source === "builtin";
    if (installed)
      registerBash(
        pi,
        ctx.cwd,
        compact,
        feedback.completed,
        pictx()
          ? discovery(
              pi,
              writes() ? proposals.offer : undefined,
              reads() ? recall : undefined,
            )
          : undefined,
        dev ? canReload : undefined,
        standalone &&
          ctx.isProjectTrusted() &&
          !!ctx.sessionManager.getSessionFile(),
      );
    pi.setActiveTools(tools);
    if (ctx.mode === "rpc" && pi.getFlag("hand-client") === true) {
      const manager = ctx.sessionManager;
      const sameRoot =
        manager.getCwd() === ctx.cwd && manager.getHeader()?.cwd === ctx.cwd;
      ctx.ui.setStatus(
        "pi-hand:workspace",
        installed && ctx.isProjectTrusted() && sameRoot
          ? JSON.stringify({ id: manager.getSessionId(), cwd: ctx.cwd })
          : undefined,
      );
    }
    if (ctx.hasUI)
      ctx.ui.setStatus(
        "pi-hand",
        tools.length ? "pi-hand · bash" : "pi-hand · no tools",
      );
  });

  pi.on("before_agent_start", (event, ctx) => {
    if (!enabled()) return;
    guidance = undefined;
    const options = event.systemPromptOptions;
    options.selectedTools = shellOnly(options.selectedTools);
    const naming = titles?.(
      ctx,
      installed &&
        ctx.mode === "rpc" &&
        ctx.isProjectTrusted() &&
        !!ctx.sessionManager.getSessionFile() &&
        options.selectedTools.includes("bash") &&
        options.forceSystemPrompt === undefined &&
        options.customPrompt === undefined,
    );
    if (
      options.forceSystemPrompt === undefined &&
      options.customPrompt === undefined
    ) {
      options.customPrompt = standalone ? STANDALONE_PREAMBLE : PREAMBLE;
      if (naming)
        options.customPrompt +=
          (ctx.sessionManager.getSessionName()
            ? "\nOnly if the session topic has changed substantially, update sessionTitle"
            : "\nOn the first needed Bash call, set sessionTitle") +
          " to a short, non-sensitive topic in the user’s language. Never call Bash just to name a session.";
      if (dev) {
        options.customPrompt +=
          "\nDevelopment mode: pi-hand is running live TypeScript. Changes under src/ or tui/ automatically reload the harness when idle, resuming this saved session without replaying the turn.";
        if (options.selectedTools.includes("bash") && canReload(ctx))
          options.customPrompt +=
            " To request a reload without an edit, use the Bash tool with exactly `pi-hand:reload` and finish your turn. The restart is deferred; do not retry or kill processes.";
      }
      if (
        installed &&
        pictx() &&
        ctx.isProjectTrusted() &&
        options.selectedTools.includes("bash")
      ) {
        options.customPrompt += `\n${hint}${writes() ? " " + proposalHint : ""}`;
        if (writes() && pi.getFlag("hand-batch") === true && canReview(pi, ctx))
          options.customPrompt += " " + batchHint;
        if (reads() && recallDestination(ctx))
          options.customPrompt += " " + recallHint;
        const strategy = feedback.active()
          ? pi.getFlag("hand-strategy")
          : "passive";
        const mode = dynamic.find((name) => name === strategy);
        if (mode) {
          // Later extensions can still change these shared options. Check the resolved
          // prompt as well, since Pi can refresh it between model calls.
          const preamble = options.customPrompt;
          guidance = (current) =>
            options.forceSystemPrompt === undefined &&
            options.customPrompt === preamble &&
            current.getSystemPrompt().startsWith(preamble) &&
            pi.getActiveTools().includes("bash")
              ? mode
              : undefined;
        }
        if (strategy === "instructed")
          options.customPrompt += `\n${instruction}`;
      }
    }
  });

  pi.registerCommand("hand", {
    description:
      "Show status, usage (/hand stats) or manage working context (/hand context)",
    handler: async (args, ctx) => {
      if (
        writes() &&
        installed &&
        /^context (grant(?: |$)|revoke$)/.test(args.trim())
      )
        return proposals.permission(args.trim().slice(8), ctx);
      if (enabled() && /^context(?:\s|$)/.test(args.trim()))
        return context(args.trim().slice(7).trim(), ctx);
      if (enabled() && args.trim() === "stats") {
        ctx.ui.notify(metrics(ctx), "info");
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
