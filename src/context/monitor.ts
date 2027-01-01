import { olderHint } from "./older.ts";
import { field } from "../values.ts";
import {
  DEFAULT_COMPACTION_SETTINGS,
  estimateTokens,
} from "@earendil-works/pi-coding-agent";
import type {
  ContextUsage,
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { onlyCall, ordinaryBash } from "./inventory.ts";
import { kind, projectedRows, readView } from "./projection.ts";

const modelKey = (ctx: ExtensionContext) =>
  `${ctx.model?.provider}/${ctx.model?.id}`;

const highThreshold = 85;

// Hysteresis is independent for each crossing. Unknown usage never rearms.
export function pressureGate() {
  let review = true,
    high = true;
  return (percent: number) => {
    if (!Number.isFinite(percent) || percent < 0) {
      return "";
    }
    if (percent < 60) {
      review = true;
    }
    if (percent < 75) {
      high = true;
    }
    if (percent >= highThreshold && high) {
      high = review = false;
      return "HIGH";
    }
    if (percent >= 70 && review) {
      review = false;
      return "REVIEW";
    }
    return "";
  };
}

function headroom(
  pi: ExtensionAPI,
  ctx: ExtensionContext,
  usage?: ContextUsage,
) {
  const left = distanceToCompact(pi, ctx, usage);
  return typeof left === "number" ? `~${left}` : left;
}
export function distanceToCompact(
  pi: ExtensionAPI,
  ctx: ExtensionContext,
  usage?: ContextUsage,
) {
  const settings = pi.getSettings().compaction;
  if (settings?.enabled === false) {
    return "off";
  }
  const model = ctx.model;
  if (
    typeof usage?.tokens !== "number" ||
    !model ||
    model.api === "pi-virtual"
  ) {
    return "?";
  }
  const reserve = reserveFor(settings, modelKey(ctx));
  return remaining(usage.contextWindow, usage.tokens, reserve);
}
function remaining(window: number, tokens: number, reserve: number) {
  if (!Number.isSafeInteger(reserve) || reserve < 0) {
    return "?";
  }
  return Math.max(0, window - reserve - tokens);
}

export function inventoryStats(view: ReturnType<typeof readView>) {
  let count = 0,
    bytes = 0,
    largest = 0;
  for (const row of view.rows) {
    const pair = view.pairs.get(row.id);
    if (
      !pair ||
      view.active.has(row.id) ||
      view.manual.has(row.id) ||
      !ordinaryBash(row.message)
    ) {
      continue;
    }
    count++;
    bytes += pair.bytes;
    largest = Math.max(largest, pair.bytes);
  }
  // Compare only changed rows. A replacement summary can be larger than the output.
  let removed = 0;
  if (view.active.size) {
    const originals = view.rows.map((r) => r.message);
    const projected = new Map(
      projectedRows(view, originals).map((r) => [r.id, r.message]),
    );
    for (const { id, message } of view.rows) {
      const visible = projected.get(id);
      if (visible !== message) {
        removed +=
          estimateTokens(message) - (visible ? estimateTokens(visible) : 0);
      }
    }
  }
  return { count, bytes, largest, removed, active: view.active.size };
}

type Cache = {
  length: number;
  leaf: string;
  protectedCalls: Set<string>;
  session: string;
  stats: ReturnType<typeof inventoryStats>;
  older: ReturnType<typeof olderHint>;
};
type Last = { tokens: number | null; turn: number; model: string };
type Monitor = {
  gate: ReturnType<typeof pressureGate>;
  last?: Last;
  turn: number;
  largeSeen: boolean;
  due: boolean;
  awaitingCandidates: boolean;
  reminder: boolean;
  pendingSignal: string;
  cached?: Cache;
  announced?: string;
  offering?: string;
};
function monitoring(): Monitor {
  return {
    gate: pressureGate(),
    last: undefined,
    turn: 0,
    largeSeen: false,
    due: false,
    awaitingCandidates: false,
    reminder: false,
    pendingSignal: "",
    cached: undefined,
    announced: undefined,
    offering: undefined,
  };
}
export function setupMonitor(pi: ExtensionAPI) {
  const state = monitoring();
  pi.on("message_end", ({ message }) => {
    if (message.role !== "assistant") {
      return;
    }
    // A later call can bypass signal() entirely, e.g. after /hand telemetry off.
    const offered = state.offering;
    state.offering = undefined;
    if (message.stopReason !== "error" && message.stopReason !== "aborted") {
      if (offered) {
        state.announced = offered;
      }
      state.pendingSignal = "";
      state.reminder = false;
    }
  });
  const reset = () => {
    Object.assign(state, monitoring());
  };
  pi.on("session_start", reset);
  pi.on("session_tree", reset);
  pi.on("session_compact", reset);
  pi.on("model_select", reset);

  function reviewed(ctx: ExtensionContext, hasLarge: boolean) {
    state.last = {
      tokens: ctx.getContextUsage()?.tokens ?? null,
      turn: state.turn,
      model: modelKey(ctx),
    };
    state.awaitingCandidates = state.reminder = false;
    state.pendingSignal = "";
    state.largeSeen = hasLarge;
    state.due = false;
  }
  return { reviewed, signal: tracking(pi, state) };
}
function tracking(pi: ExtensionAPI, state: ReturnType<typeof monitoring>) {
  return signal;
  function signal(
    ctx: ExtensionContext,
    usage: ContextUsage | undefined,
    calls: number,
    actionable = true,
    simple = false,
    milestones = false,
  ) {
    state.offering = undefined;
    state.turn = calls + 1;
    try {
      const branch = ctx.sessionManager.getBranch();
      const compacts = branch.filter((e) => e.type === "compaction").length;
      const edits = branch.filter(
        (e) =>
          e.type === "custom" &&
          e.customType === kind &&
          field(e.data, "action") !== "reset",
      ).length;
      const leaf = ctx.sessionManager.getLeafId();
      const session = ctx.sessionManager.getSessionId();
      if (!leaf || !session) {
        return " | context inventory unavailable";
      }
      state.cached = inventory(ctx, branch, session, leaf, state.cached);
      const { count, bytes, largest, removed, active } = state.cached.stats;
      const { known, percent, tokens } = occupancy(usage);
      const level = actionable ? state.gate(percent) : "";
      const review = reviewLabel(ctx, state.last, known ? tokens : undefined);
      updatePressure(state, count, largest, actionable, level, known, percent);
      if (simple) {
        return ` | until compact ${headroom(pi, ctx, usage)} | compactions ${compacts} | last review ${review}${simplePressure(state, milestones)}`;
      }
      const action = pressureLabel(state, actionable, count);
      const hint = state.cached.older;
      offerOlder(state, actionable, hint);
      return ` | until compact ${headroom(pi, ctx, usage)} | eligible ${count}/${bytes}B max ${largest}B | edits ${edits} active ${active} projected removed ~${removed} tokens | compactions ${compacts} | last review ${review}${action}${state.offering ? hint?.text : ""}`;
    } catch {
      return " | context inventory unavailable";
    }
  }
}
function simplePressure(state: Monitor, milestones: boolean) {
  if (milestones) {
    return "";
  }
  const alert =
    state.pendingSignal ||
    (state.due || state.reminder ? "pressure pending" : "");
  return alert ? ` | ${alert}` : "";
}
function offerOlder(state: Monitor, actionable: boolean, hint: Cache["older"]) {
  if (actionable && hint && state.announced !== hint.key) {
    state.offering = hint.key;
  }
}
function reviewLabel(
  ctx: ExtensionContext,
  last: Last | undefined,
  tokens: number | undefined,
) {
  const growth =
    tokens !== undefined &&
    last &&
    last.tokens !== null &&
    last.model === modelKey(ctx)
      ? tokens - last.tokens
      : undefined;
  return last
    ? `turn ${last.turn || "?"}, growth ${growth === undefined ? "?" : `~${growth}`}`
    : "none";
}
function updatePressure(
  state: ReturnType<typeof monitoring>,
  count: number,
  largest: number,
  actionable: boolean,
  level: string,
  known: boolean,
  percent: number,
) {
  const large = largest >= 16_384;
  const early = large && !state.largeSeen;
  // A HIGH crossing may precede the user boundary that unlocks the
  // first pair. Send one reminder, without rearming either pressure gate.
  if (!count) {
    state.awaitingCandidates = true;
    state.reminder = state.due = false;
  }
  if (actionable) {
    state.largeSeen = large;
    state.pendingSignal =
      level || state.pendingSignal || (early ? "LARGE" : "");
    if (count && state.pendingSignal) {
      state.due = true;
    }
    remind(state, count, known, percent);
  }
}
function remind(
  state: Monitor,
  count: number,
  known: boolean,
  percent: number,
) {
  if (count && state.awaitingCandidates && (known || state.pendingSignal)) {
    state.reminder = percent >= highThreshold && !state.pendingSignal;
    state.awaitingCandidates = false;
  }
}
function pressureLabel(state: Monitor, actionable: boolean, count: number) {
  return !actionable
    ? ""
    : state.pendingSignal
      ? ` | ${state.pendingSignal}${count ? ": pictx review" : ": no candidates"}`
      : state.due || state.reminder
        ? " | review due"
        : "";
}
function occupancy(usage: ContextUsage | undefined) {
  const tokens = usage?.tokens;
  const known =
    !!usage &&
    tokens !== null &&
    tokens !== undefined &&
    Number.isSafeInteger(tokens) &&
    tokens >= 0 &&
    usage.contextWindow > 0;
  const percent = known ? (100 * tokens) / usage.contextWindow : Number.NaN;
  return { known, percent, tokens: known ? tokens : undefined };
}
function inventory(
  ctx: ExtensionContext,
  branch: ReturnType<ExtensionContext["sessionManager"]["getBranch"]>,
  session: string,
  leaf: string,
  cached: Cache | undefined,
) {
  // Current-turn assistant/tool rows cannot become candidates until the next
  // user boundary, or with an edit, whose entry ends this cache. A reused call ID can invalidate an older pair.
  // Never reuse this cache for authorization, projection or recall.
  const previous = cached;
  const sameTurn =
    previous &&
    previous.session === session &&
    branch[previous.length - 1]?.id === previous.leaf &&
    branch.slice(previous.length).every((entry) => {
      if (entry.type !== "message") {
        return false;
      }
      const m = entry.message;
      if (m.role === "toolResult") {
        return !previous.protectedCalls.has(m.toolCallId);
      }
      return (
        m.role === "assistant" &&
        m.content.every(
          (part) =>
            part.type !== "toolCall" || !previous.protectedCalls.has(part.id),
        )
      );
    });
  if (!sameTurn) {
    const view = readView(ctx.sessionManager);
    const protectedCalls = new Set<string>();
    for (const { id, message } of view.rows) {
      if (!view.pairs.has(id)) {
        continue;
      }
      const call = onlyCall(message);
      if (call) {
        protectedCalls.add(call.id);
      }
    }
    return {
      leaf,
      session,
      length: branch.length,
      protectedCalls,
      stats: inventoryStats(view),
      older: olderHint(view),
    };
  } else {
    return { ...previous, leaf, length: branch.length };
  }
}
function reserveFor(
  settings: ReturnType<ExtensionAPI["getSettings"]>["compaction"],
  key: string,
) {
  return (
    settings?.modelOverrides?.[key]?.reserveTokens ??
    settings?.reserveTokens ??
    DEFAULT_COMPACTION_SETTINGS.reserveTokens
  );
}
