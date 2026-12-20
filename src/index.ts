import { setupTitles } from "./titles.ts";
import { recallDestination, setupRecall } from "./context/recall.ts";
import { recallHint } from "./context/excerpt.ts";
import { setupMonitor } from "./context/monitor.ts";
import { setupTelemetry } from "./telemetry.ts";
import { batchHint, canReview, tidyHint } from "./context/batch.ts";
import { setupProposals, proposalHint } from "./context/proposals.ts";
import {
  contextPolicy,
  discovery,
  hint,
  actionPolicy,
} from "./context/pictx.ts";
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
  const proactive = () => enabled() && !pictx();
  const automatic = () =>
    proactive() && pi.getFlag("hand-confirm-edits") !== true;
  const writable = () => enabled() && pi.getFlag("hand-read-only") !== true;
  const writes = () =>
    writable() && (proactive() || pi.getFlag("hand-proposals") === true);
  const batches = () => proactive() || pi.getFlag("hand-batch") === true;
  // Raw RPC reports hasUI even when nobody handles dialog requests.
  const interactive = (ctx: ExtensionContext) =>
    ctx.hasUI &&
    (ctx.mode !== "rpc" || (standalone && pi.getFlag("hand-client") === true));
  const permitted = (ctx: ExtensionContext) =>
    pictx() || (interactive(ctx) && policy?.(ctx) === true);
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
  const reads = () =>
    writable() && (proactive() || pi.getFlag("hand-recall") === true);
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
            writes() && interactive(ctx) && !proposals.declined(),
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
    policy = undefined;
    const compact = ui.start(ctx);
    if (!enabled()) return;
    authStatus(ctx);
    mcpStatus(ctx);
    const tools = shellOnly(pi.getActiveTools());
    const bash =
      tools.length && pi.getAllTools().find((tool) => tool.name === "bash");
    installed = !!bash && bash.sourceInfo.source === "builtin";
    configureTitles = undefined;
    if (installed)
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
          (current) => !permitted(current) || proposals.declined(),
        ),
        dev ? canReload : undefined,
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
    policy = undefined;
    const options = event.systemPromptOptions;
    options.selectedTools = shellOnly(options.selectedTools);
    const useDefault =
      options.forceSystemPrompt === undefined &&
      options.customPrompt === undefined;
    if (useDefault) {
      options.customPrompt = standalone ? STANDALONE_PREAMBLE : PREAMBLE;
      if (dev) {
        options.customPrompt +=
          "\nDevelopment mode: pi-hand is running live TypeScript. Changes under src/ or tui/ automatically reload the harness when idle, resuming this saved session without replaying the turn.";
        if (options.selectedTools.includes("bash") && canReload(ctx))
          options.customPrompt +=
            " To request a reload without an edit, use the Bash tool with exactly `pi-hand:reload` and finish your turn. The restart is deferred; do not retry or kill processes. If work must continue after a pending dev reload, start your final reply with exactly `Handoff after reload:` and summarize the objective, completed steps, outstanding work and verification. This requests one automatic follow-up. Omit it when done or awaiting user input.";
      }
      if (
        installed &&
        ctx.isProjectTrusted() &&
        options.selectedTools.includes("bash")
      ) {
        options.customPrompt += `\n${hint}`;
        // Preserve the explicit pictx strategy experiments, including passive.
        if (proactive() && writes() && interactive(ctx))
          options.customPrompt += `\n${contextPolicy}`;
        if (writes() && (interactive(ctx) || pictx())) {
          if (automatic()) {
            options.customPrompt +=
              " Choose obsolete logs yourself. Edit automatically without asking: pictx exclude ID for superseded output, pictx summarize ID TEXT for useful facts, or pictx restore ID for individual model edits. Check the outcome. Respect explicit instructions.";
            if (canReview(pi, ctx))
              options.customPrompt +=
                " One exclusion may name 2-3 IDs." + tidyHint;
          } else {
            if (proactive()) options.customPrompt += " " + actionPolicy;
            options.customPrompt += " " + proposalHint;
            if (batches() && canReview(pi, ctx))
              options.customPrompt +=
                " " + batchHint + (proactive() ? tidyHint : "");
          }
        } else if (proactive())
          options.customPrompt +=
            " Read-only metadata. Keep logs intact; use targeted reads and short tool outputs.";
        if (
          reads() &&
          (!proactive() || interactive(ctx)) &&
          recallDestination(ctx)
        ) {
          options.customPrompt += " " + recallHint;
          if (proactive())
            options.customPrompt += " Recall requires separate confirmation.";
        }
        if (proactive()) {
          const preamble = options.customPrompt;
          policy = (current) =>
            options.forceSystemPrompt === undefined &&
            options.customPrompt === preamble &&
            current.getSystemPrompt().startsWith(preamble) &&
            pi.getActiveTools().includes("bash");
        }
        const strategy =
          pictx() && feedback.active()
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
    const expected = options.customPrompt;
    if (configureTitles && titles)
      configureTitles(
        titles(
          ctx,
          () =>
            useDefault &&
            options.forceSystemPrompt === undefined &&
            options.customPrompt === expected &&
            options.selectedTools.includes("bash"),
        ),
      );
  });

  pi.registerCommand("hand", {
    description:
      "Status, /hand stats, /hand telemetry [on|off] or /hand context",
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
