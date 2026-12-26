import { setupImageWindow } from "./context/image-window.ts";
import { clientAttached, publish } from "./client-channel.ts";
import { simpleAccess } from "./context/simple.ts";
import { contextCapabilities, sourceSession } from "./context/capabilities.ts";
import { settledReceipts } from "./context/settled.ts";
import { setupTitles } from "./titles.ts";
import { setupRecall } from "./context/recall.ts";
import { composePrompt, projectGuide, promptHints } from "./prompt.ts";
import { setupMonitor } from "./context/monitor.ts";
import { setupTelemetry } from "./telemetry.ts";
import { setupProposals } from "./context/proposals.ts";
import { discovery } from "./context/pictx.ts";
import { setupRollover } from "./context/rollover.ts";
import { setupContext } from "./context/commands.ts";
import { strategies } from "./context/strategy.ts";
import type { Dynamic } from "./context/strategy.ts";
import { setupFeedback } from "./feedback.ts";
import { setupMetrics } from "./metrics.ts";
import { setupPresentation } from "./presentation.ts";
import type { DevCommand } from "./bash.ts";
import { registerBash } from "./bash.ts";
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { endHolds, holdCommand, startHolds } from "./hold.ts";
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
  extra?: DevCommand,
  guide?: (profile: Profile) => void,
) {
  const profile = profileServices(pi, standalone, dev, extra);
  startSessions(profile);
  configurePrompt(profile);
  guide?.(profile);
  pi.on("context_with_system", ({ messages }, ctx) => {
    if (!profile.enabled()) {
      return;
    }
    return { messages: projectGuide(messages, profile.state.preview?.(ctx)) };
  });
  announceTurns(pi);
  pi.on("session_shutdown", (_event, ctx) => endHolds(pi, ctx));
  registerHand(profile);
}
// Pi announces every prompt it took from its queue before it builds a request,
// and takes no more until that turn ends. Tell the client when that is done.
function announceTurns(pi: ExtensionAPI) {
  pi.on("context_with_system", (_event, ctx) => {
    if (clientAttached(pi, ctx)) {
      publish(ctx.ui, { kind: "announced", value: "1" });
    }
  });
}
function profileServices(
  pi: ExtensionAPI,
  standalone: boolean,
  dev = false,
  extra?: DevCommand,
) {
  const state: ProfileState = { installed: false };
  const { ui, enabled, metrics } = features(pi);
  const pictx = contextFlags(pi, enabled);
  const services = contexts(
    pi,
    standalone,
    enabled,
    pictx,
    (ctx) => state.policy?.(ctx) === true,
    sourceSession(pi, dev && standalone, () => state.installed && enabled()),
    extra,
  );
  const counters = reporting(pi, standalone, enabled, state, services);
  const profile = {
    pi,
    standalone,
    dev,
    extra,
    state,
    enabled,
    ui,
    metrics,
    pictx,
    ...services,
    ...counters,
  };
  return profile;
}

function publishAuth(ctx: ExtensionContext, model = ctx.model) {
  const registry = ctx.modelRegistry;
  if (model && !registryModel(model)) {
    return;
  }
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

function contextFlags(pi: ExtensionAPI, enabled: () => boolean) {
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
  return pictx;
}
function features(pi: ExtensionAPI) {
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
  return { ui, enabled, metrics };
}
function contexts(
  pi: ExtensionAPI,
  standalone: boolean,
  enabled: () => boolean,
  pictx: () => boolean,
  allowed: (ctx: ExtensionContext) => boolean,
  source: (ctx: ExtensionContext) => boolean,
  extra?: DevCommand,
) {
  const caps = contextCapabilities(pi, standalone, enabled, pictx, allowed);
  const { proactive, automatic, writes, reads, batches, permitted } = caps;
  const receipts = settledReceipts(pi, caps, source, extra);
  const proposals = setupProposals(
    pi,
    (ctx) => writes() && permitted(ctx),
    batches,
    proactive,
    automatic,
    receipts.workspace?.compile,
  );
  pi.registerFlag("hand-recall", {
    type: "boolean",
    default: false,
    description:
      "With --hand-pictx, allow recall without per-request confirmation (including on resume)",
  });
  const recall = setupRecall(pi, (ctx) => reads() && permitted(ctx), proactive);
  const images = setupImageWindow(
    pi,
    (ctx) => automatic() && writes() && permitted(ctx),
  );
  const monitor = setupMonitor(pi);
  const context = setupContext(pi, enabled, proposals, recall, receipts.settle);
  setupRollover(pi, pictx);
  return {
    images,
    ...receipts,
    ...caps,
    proposals,
    recall,
    monitor,
    context,
  };
}
function reporting(
  pi: ExtensionAPI,
  standalone: boolean,
  enabled: () => boolean,
  state: ProfileState,
  { monitor, advertise, proposals, simple }: ReturnType<typeof contexts>,
) {
  const titles = standalone
    ? setupTitles(pi, () => state.installed && enabled())
    : undefined;
  pi.registerFlag("hand-strategy", {
    type: "string",
    default: "passive",
    description: `With --hand-feedback and --hand-pictx: ${strategies.join(", ")}`,
  });
  const telemetry = setupTelemetry(
    pi,
    enabled,
    !standalone,
    (ctx, usage, calls, milestones) =>
      state.policy?.(ctx)
        ? monitor.signal(
            ctx,
            usage,
            calls,
            advertise(ctx).edit && !proposals.declined(),
            simple(),
            milestones,
          )
        : "",
    (ctx) => state.cue?.(ctx),
  );
  const feedback = setupFeedback(
    pi,
    enabled,
    (ctx) => state.guidance?.(ctx),
    telemetry.active,
  );

  return { feedback, telemetry, titles };
}
function publishWorkspace(
  pi: ExtensionAPI,
  ctx: ExtensionContext,
  tools: Array<string>,
  installed: boolean,
) {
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
}
function clientStatus(pi: ExtensionAPI, enabled: () => boolean) {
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
  return (ctx: ExtensionContext) => {
    authStatus(ctx);
    mcpStatus(ctx);
  };
}
export type Profile = ReturnType<typeof profileServices>;
function questions(
  { pi, standalone, state, enabled }: Profile,
  ctx: ExtensionContext,
) {
  return (
    standalone &&
    enabled() &&
    state.installed &&
    clientAttached(pi, ctx) &&
    ctx.hasUI &&
    ctx.isProjectTrusted() &&
    pi.getActiveTools().includes("bash")
  );
}
function reloadGuard({ pi, state, dev, standalone, enabled }: Profile) {
  return sourceSession(
    pi,
    dev && standalone,
    () => state.installed && enabled(),
  );
}
function startSessions(profile: Profile) {
  const {
    pi,
    state,
    enabled,
    ui,
    feedback,
    writes,
    proposals,
    reads,
    recall,
    proactive,
    monitor,
    permitted,
  } = profile;
  const canReload = reloadGuard(profile);
  const notify = clientStatus(pi, enabled);
  pi.on("session_start", ({ reason }, ctx) => {
    startHolds(pi, ctx, reason);
    state.guidance = undefined;
    state.policy = undefined;
    const compact = ui.start(ctx);
    if (!enabled()) {
      return;
    }
    notify(ctx);
    const tools = shellOnly(pi.getActiveTools());
    const bash =
      tools.length && pi.getAllTools().find((tool) => tool.name === "bash");
    state.installed = !!bash && bash.sourceInfo.source === "builtin";
    state.configureTitles = undefined;
    if (state.installed) {
      const helper = discovery(
        pi,
        writes() ? proposals.offer : undefined,
        reads() ? recall : undefined,
        proactive() ? monitor.reviewed : undefined,
        (current) => !writes() || !permitted(current) || proposals.declined(),
        profile.images,
        (current) => simpleAccess(profile, current),
        state.preview,
      );
      state.configureTitles = registerBash(
        pi,
        ctx.cwd,
        compact,
        feedback.completed,
        profile.workspace?.route(helper, proposals.offer) ?? helper,
        profile.dev ? canReload : undefined,
        profile.extra,
        profile.standalone
          ? (current) => questions(profile, current)
          : undefined,
        profile.simple(),
      );
    }
    pi.setActiveTools(tools);
    publishWorkspace(pi, ctx, tools, state.installed);
  });
}
function configurePrompt(profile: Profile) {
  const { pi, enabled, state, standalone, titles } = profile;
  const canReload = reloadGuard(profile);
  pi.on("before_agent_start", (event, ctx) => {
    if (!enabled()) {
      return;
    }
    state.guidance = undefined;
    state.policy = undefined;
    const prompt = composePrompt(event.systemPromptOptions, {
      standalone,
      requestGuide: state.guided?.(ctx) === true,
      dev: profile.dev,
      canReload: () => canReload(ctx),
      questions: questions(profile, ctx),
      extra: profile.extra?.enabled(ctx) ? profile.extra.hint : undefined,
      context: () => promptHints(profile, ctx),
    });
    const resolved = (current: ExtensionContext) =>
      prompt.resolved(current.getSystemPrompt(), pi.getActiveTools());
    if (prompt.proactive) {
      state.policy = resolved;
    }
    if (prompt.mode) {
      state.guidance = (current) =>
        resolved(current) ? prompt.mode : undefined;
    }
    if (state.configureTitles && titles) {
      state.configureTitles(titles(ctx, prompt.title));
    }
  });
}
function registerHand({
  pi,
  state,
  writes,
  proposals,
  enabled,
  context,
  metrics,
  telemetry,
  ui,
  feedback,
}: Profile) {
  pi.registerCommand("hand", {
    description:
      "Status, /hand stats, /hand telemetry [on|off] or /hand context",
    handler: async (args, ctx) => {
      if (holdCommand(pi, args, ctx)) {
        return;
      }
      if (
        writes() &&
        state.installed &&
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
        showTelemetry(args, ctx, telemetry);
        return;
      }
      showStatus(ctx);
    },
  });
  function showStatus(ctx: ExtensionContext) {
    const tools = pi.getActiveTools().join(", ") || "none";
    ctx.ui.notify(
      `pi-hand ${enabled() ? "on" : "off"} · tools: ${tools} · ${contextLabel(ctx.getContextUsage())} · ${ui.label}${feedback.active() ? " · feedback requested" : ""}${telemetry.label(ctx)}${state.settings?.() ?? ""}`,
      "info",
    );
  }
}
function showTelemetry(
  args: string,
  ctx: ExtensionContext,
  telemetry: Profile["telemetry"],
) {
  const mode = args.trim().slice(9).trim();
  if (mode === "on" || mode === "off") {
    telemetry.set(mode === "on");
  } else if (mode) {
    ctx.ui.notify("Usage: /hand telemetry [on|off]", "warning");
    return;
  }
  ctx.ui.notify(`pi-hand${telemetry.label(ctx) || " · telemetry off"}`, "info");
}
type ProfileState = {
  // Set by the standalone clients' guide. pi --hand leaves all four unset.
  cue?: (ctx: ExtensionContext) => string | undefined;
  preview?: (ctx: ExtensionContext) => string | undefined;
  settings?: () => string;
  guided?: (ctx: ExtensionContext) => boolean;
  installed: boolean;
  configureTitles?: ReturnType<typeof registerBash>;
  policy?: (ctx: ExtensionContext) => boolean;
  guidance?: (ctx: ExtensionContext) => Dynamic | undefined;
};
function registryModel(
  model: NonNullable<ExtensionContext["model"]>,
): model is Parameters<ExtensionContext["modelRegistry"]["isUsingOAuth"]>[0] {
  return typeof model.api === "string";
}
