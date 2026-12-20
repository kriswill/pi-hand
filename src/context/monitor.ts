import {
  DEFAULT_COMPACTION_SETTINGS,
  estimateTokens,
} from "@earendil-works/pi-coding-agent";
import type {
  ContextUsage,
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { ordinaryBash } from "./inventory.ts";
import { kind, projectedRows, readView } from "./projection.ts";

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
  const settings = pi.getSettings().compaction;
  if (settings?.enabled === false) {
    return "off";
  }
  const model = ctx.model;
  if (
    !usage ||
    usage.tokens === null ||
    usage.tokens === undefined ||
    !model ||
    model.api === "pi-virtual"
  ) {
    return "?";
  }
  const reserve =
    settings?.modelOverrides?.[`${model.provider}/${model.id}`]
      ?.reserveTokens ??
    settings?.reserveTokens ??
    DEFAULT_COMPACTION_SETTINGS.reserveTokens;
  if (!Number.isSafeInteger(reserve) || reserve < 0) {
    return "?";
  }
  return `~${Math.max(0, usage.contextWindow - reserve - usage.tokens)}`;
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

export function setupMonitor(pi: ExtensionAPI) {
  let gate = pressureGate();
  let last: { tokens: number | null; turn: number; model: string } | undefined;
  let turn = 0;
  let largeSeen = false;
  let due = false;
  let awaitingCandidates = false;
  let reminder = false;
  let pendingSignal = "";
  pi.on("message_end", ({ message }) => {
    if (
      message.role === "assistant" &&
      message.stopReason !== "error" &&
      message.stopReason !== "aborted"
    ) {
      pendingSignal = "";
      reminder = false;
    }
  });
  let cached:
    | {
        length: number;
        leaf: string;
        protectedCalls: Set<string>;
        session: string;
        stats: ReturnType<typeof inventoryStats>;
      }
    | undefined;
  const reset = () => {
    awaitingCandidates = reminder = false;
    pendingSignal = "";
    gate = pressureGate();
    due = false;
    cached = undefined;
    last = undefined;
    largeSeen = false;
    turn = 0;
  };
  pi.on("session_start", reset);
  pi.on("session_tree", reset);
  pi.on("session_compact", reset);
  pi.on("model_select", reset);
  const modelKey = (ctx: ExtensionContext) =>
    `${ctx.model?.provider}/${ctx.model?.id}`;
  function reviewed(ctx: ExtensionContext, hasLarge: boolean) {
    last = {
      tokens: ctx.getContextUsage()?.tokens ?? null,
      turn,
      model: modelKey(ctx),
    };
    awaitingCandidates = reminder = false;
    pendingSignal = "";
    largeSeen = hasLarge;
    due = false;
  }
  function signal(
    ctx: ExtensionContext,
    usage: ContextUsage | undefined,
    calls: number,
    actionable = true,
  ) {
    turn = calls + 1;
    try {
      const branch = ctx.sessionManager.getBranch();
      const compacts = branch.filter((e) => e.type === "compaction").length;
      const edits = branch.filter(
        (e) =>
          e.type === "custom" &&
          e.customType === kind &&
          (e.data as { action?: string })?.action !== "reset",
      ).length;
      const leaf = ctx.sessionManager.getLeafId();
      const session = ctx.sessionManager.getSessionId();
      if (!leaf || !session) {
        return " | context inventory unavailable";
      }
      // Current-turn assistant/tool rows cannot become candidates until the
      // next user boundary. A reused call ID can invalidate an older pair.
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
                part.type !== "toolCall" ||
                !previous.protectedCalls.has(part.id),
            )
          );
        });
      if (!sameTurn) {
        const view = readView(ctx.sessionManager);
        const protectedCalls = new Set<string>();
        for (const { id, message } of view.rows) {
          if (!view.pairs.has(id) || message.role !== "assistant") {
            continue;
          }
          const call = message.content[0];
          if (call?.type === "toolCall") {
            protectedCalls.add(call.id);
          }
        }
        cached = {
          leaf,
          session,
          length: branch.length,
          protectedCalls,
          stats: inventoryStats(view),
        };
      } else {
        cached = { ...previous, leaf, length: branch.length };
      }
      const { count, bytes, largest, removed, active } = cached.stats;
      const tokens = usage?.tokens;
      const known =
        !!usage &&
        tokens !== null &&
        tokens !== undefined &&
        Number.isSafeInteger(tokens) &&
        tokens >= 0 &&
        usage.contextWindow > 0;
      const percent = known ? (100 * tokens) / usage.contextWindow : Number.NaN;
      const level = actionable ? gate(percent) : "";
      const growth =
        known && last && last.tokens !== null && last.model === modelKey(ctx)
          ? tokens - last.tokens
          : undefined;
      const review = last
        ? `turn ${last.turn || "?"}, growth ${growth === undefined ? "?" : `~${growth}`}`
        : "none";
      const large = largest >= 16_384;
      const early = large && !largeSeen;
      // A HIGH crossing may precede the user boundary that unlocks the
      // first pair. Send one reminder, without rearming either pressure gate.
      if (!count) {
        awaitingCandidates = true;
        reminder = due = false;
      }
      if (actionable) {
        largeSeen = large;
        pendingSignal = level || pendingSignal || (early ? "LARGE" : "");
        if (count && pendingSignal) {
          due = true;
        }
        if (count && awaitingCandidates && (known || pendingSignal)) {
          reminder = percent >= highThreshold && !pendingSignal;
          awaitingCandidates = false;
        }
      }
      const action = !actionable
        ? ""
        : pendingSignal
          ? ` | ${pendingSignal}${count ? ": pictx review" : ": no candidates"}`
          : due || reminder
            ? " | review due"
            : "";
      return ` | until compact ${headroom(pi, ctx, usage)} | eligible ${count}/${bytes}B max ${largest}B | edits ${edits} active ${active} projected removed ~${removed} tokens | compactions ${compacts} | last review ${review}${action}`;
    } catch {
      return " | context inventory unavailable";
    }
  }
  return { signal, reviewed };
}
