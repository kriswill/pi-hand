import { present } from "./values.ts";
import type {
  ExtensionAPI,
  ExtensionContext,
  Theme,
} from "@earendil-works/pi-coding-agent";
import { ink } from "./colors.ts";
import { liveStatus } from "./live.ts";
import { timeline } from "./timeline.ts";
import { activity } from "./tool-view.ts";
import { mountChrome } from "./chrome.ts";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

export function presentation(pi: ExtensionAPI, ctx: ExtensionContext) {
  const requested = pi.getFlag("hand-ui") ?? "auto";
  const off = (reason: string) => ({
    active: false,
    label: `UI ${requested} → off (${reason})`,
  });
  if (pi.getFlag("hand") !== true) {
    return off("profile disabled");
  }
  if (ctx.mode !== "tui") {
    return off("not interactive");
  }
  if (requested === "off") {
    return off("requested");
  }
  if (requested !== "auto" && requested !== "on") {
    return off("expected auto, on or off");
  }
  if (requested === "auto") {
    if (
      pi
        .getCommands()
        .some((c) => c.source === "extension" && c.name === "open-tui")
    ) {
      return off("pi-open-tui");
    }
    if (ctx.ui.getEditorComponent()) {
      return off("custom editor");
    }
  }
  return { active: true, label: `UI ${requested} → pi-hand` };
}

export function contextMeter(
  width: number,
  percent: number | null,
  accent: (text: string) => string,
  track: (text: string) => string,
  compact = false,
) {
  const known = percent !== null && Number.isFinite(percent) && percent >= 0;
  const level = known ? `${Math.round(percent)}%` : "?";
  const size = compact
    ? Math.min(18, width - level.length - 9)
    : Math.max(12, Math.min(40, Math.floor(width / 4)));
  const filled = known ? Math.min(size, Math.round((percent * size) / 100)) : 0;
  const bar =
    known && (compact ? size >= 5 : width >= 55)
      ? accent("━".repeat(filled)) + track("─".repeat(size - filled)) + " "
      : "";
  return width >= (compact ? 12 : 24) ? `context ${bar}${level}` : level;
}

export function footerLine(
  width: number,
  model: string,
  percent: number | null,
  accent = (s: string) => s,
  shortcut = "",
  track = (s: string) => s,
) {
  const usage = contextMeter(width, percent, accent, track);
  const room = width - visibleWidth(usage);
  if (room < 3) {
    return truncateToWidth(usage, width);
  }
  const hint = shortcut ? `   ${shortcut}` : "";
  const left = truncateToWidth(
    visibleWidth(model + hint) + 4 <= room ? model + hint : model,
    room - 2,
  );
  return left + " ".repeat(room - visibleWidth(left)) + usage;
}

function mount(ctx: ExtensionContext, live: ReturnType<typeof liveStatus>) {
  ctx.ui.setWorkingIndicator({ frames: ["●", "●", "•", "●"] });
  const key = mountChrome(ctx, () => live.active);
  live.bind(key);
  ctx.ui.setFooter((_tui, theme, data) => {
    // getContextUsage builds the session projection. Avoid doing it per frame.
    let lastLeaf: string | null | undefined;
    let lastModel: typeof ctx.model;
    let usage: number | null = null;
    return {
      invalidate() {
        lastLeaf = undefined;
      },
      render(width) {
        const leaf = ctx.sessionManager.getLeafId();
        const model = ctx.model;
        if (leaf !== lastLeaf || model !== lastModel) {
          usage = ctx.getContextUsage()?.percent ?? null;
          lastLeaf = leaf;
          lastModel = model;
        }
        const { label, hint } = footerLabels(ctx, key, live.active);
        const inset = width >= 60 ? "  " : "";
        const line = footerLine(
          width - inset.length * 2,
          label,
          usage,
          (s) => ink(theme, "accent", s),
          hint,
          (s) => ink(theme, "dim", s),
        );
        const lines = [inset + theme.fg("muted", line)];
        for (const [key, status] of data.getExtensionStatuses()) {
          if (key !== "pi-hand" && status) {
            lines.push(truncateToWidth(status.replaceAll(/\s+/g, " "), width));
          }
        }
        return lines;
      },
    };
  });
}

export function setupPresentation(pi: ExtensionAPI) {
  pi.registerFlag("hand-ui", {
    type: "string",
    default: "auto",
    description: "Terminal presentation with --hand: auto, on or off",
  });
  let state = { active: false, label: "UI off (profile disabled)" };
  let theme: Theme | undefined;
  const group = activity();
  const live = liveStatus(pi);
  pi.on("tool_execution_end", (event) => {
    if (event.isError || event.toolName !== "bash") {
      group.break();
    }
  });
  const run: RunState = {};
  pi.registerMarkdownTransformer(
    (text, { messageType, availableWidth }) =>
      state.active
        ? timeline(text, availableWidth, messageType === "user", theme)
        : text,
    { messageTypes: ["user", "assistant"] },
  );
  observeRun(pi, group, live, () => state.active, run);
  return {
    start(ctx: ExtensionContext) {
      run.start = undefined;
      run.outcome = undefined;
      state = presentation(pi, ctx);
      live.reset();
      theme = state.active ? ctx.ui.theme : undefined;
      if (state.active) {
        mount(ctx, live);
      }
      group.break();
      return state.active ? group : undefined;
    },
    get label() {
      return state.label;
    },
  };
}

function footerLabels(
  ctx: ExtensionContext,
  key: ReturnType<typeof mountChrome>,
  active: boolean,
) {
  const model = ctx.model;
  const label = [model?.name ?? model?.id ?? "No model", ctx.thinkingLevel]
    .filter(Boolean)
    .join(" · ");
  const binding = key(active ? "tui.input.submit" : "app.tools.expand");
  const hint = binding
    ? `${binding} ${active ? "queues a message" : "details"}`
    : "";
  return { label, hint };
}
type RunState = { start?: number; outcome?: "error" | "aborted" | "length" };
function observeRun(
  pi: ExtensionAPI,
  group: ReturnType<typeof activity>,
  live: ReturnType<typeof liveStatus>,
  active: () => boolean,
  run: RunState,
) {
  pi.on("agent_start", (_event, ctx) => {
    if (!active()) {
      return;
    }
    run.start ??= performance.now();
    live.start(ctx, run.start);
  });
  pi.on("message_end", ({ message }) => {
    if (run.start === undefined) {
      return;
    }
    if (message.role === "user") {
      group.break();
    }
    if (message.role !== "assistant") {
      return;
    }
    if (
      message.content.some(
        (part) =>
          (part.type === "text" && part.text.trim()) ||
          (part.type === "thinking" && part.thinking.trim()),
      )
    ) {
      group.break();
    }
    const reason = message.stopReason;
    run.outcome =
      reason === "error" || reason === "aborted" || reason === "length"
        ? reason
        : undefined;
  });
  pi.on("agent_settled", (event, ctx) => {
    if (run.start === undefined) {
      return;
    }
    live.reset();
    ctx.ui.setWorkingMessage();
    group.break();
    const seconds = ((performance.now() - run.start) / 1000).toFixed(1);
    run.start = undefined;
    const outcome = run.outcome;
    run.outcome = undefined;
    notify(ctx, event.aborted, outcome, seconds);
  });
}
function notify(
  ctx: ExtensionContext,
  aborted: boolean,
  outcome: RunState["outcome"],
  seconds: string,
) {
  const label =
    aborted || outcome === "aborted"
      ? "■ Interrupted after"
      : outcome === "length"
        ? "■ Reply cut short after"
        : outcome === "error"
          ? "✗ Failed after"
          : "✓ Worked for";

  const paint = ctx.ui.theme;
  const icon =
    label[0] === "✓"
      ? ink(paint, "success", "✓")
      : paint.fg(label[0] === "✗" ? "error" : "warning", present(label[0]));
  ctx.ui.notify(
    ink(paint, "dim", "╰─ ") +
      icon +
      ink(paint, "muted", `${label.slice(1)} ${seconds}s`),
    "info",
  );
}
