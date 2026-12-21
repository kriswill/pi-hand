import { estimateTokens } from "@earendil-works/pi-coding-agent";
import type { ContextEvent } from "@earendil-works/pi-coding-agent";
import type { Pair } from "./inventory.ts";
import { projectedRows } from "./projection.ts";
import type { readView } from "./projection.ts";

type Message = ContextEvent["messages"][number];
function estimate(messages: Array<Message>) {
  try {
    let total = 0;
    for (const message of messages) {
      const n = estimateTokens(message);
      if (!Number.isSafeInteger(n) || n < 0) {
        return "?";
      }
      total += n;
    }
    return Number.isSafeInteger(total) ? `~${total}` : "?";
  } catch {
    return "?";
  }
}

// Split on original entry identity, including when the entire pair is absent.
// Never count a replacement summary as if its original output were still sent.
export function measures(
  view: ReturnType<typeof readView>,
  pair: Pair,
  checkpoint: boolean,
) {
  const { id, result } = pair;
  const state = view.active.get(id)?.action ?? "original";
  const lock = lockFor(view, id);
  const at = view.rows.findIndex((r) => r.id === id);
  if (at < 0 || view.rows[at + 1]?.id !== result) {
    throw new Error("Unverified pair");
  }
  const original = view.rows.map((r) => r.message);
  const left = new Set(view.rows.slice(0, at).map((r) => r.id));
  const before: Array<Message> = [],
    visible: Array<Message> = [],
    after: Array<Message> = [];
  for (const row of projectedRows(view, original)) {
    if (row.id === id || row.id === result) {
      visible.push(row.message);
    } else if (left.has(row.id)) {
      before.push(row.message);
    } else {
      after.push(row.message);
    }
  }
  // Protected user messages can be reinserted later by the rollover hook.
  const prefix = checkpoint ? "?" : estimate(before);
  const suffix = checkpoint ? "?" : estimate(after);
  return {
    state,
    lock,
    prefix,
    suffix,
    gross: estimate(original.slice(at, at + 2)),
    visible: estimate(visible),
  };
}

export function impact(
  view: ReturnType<typeof readView>,
  pair: Pair,
  checkpoint: boolean,
) {
  const { state, lock, prefix, suffix, gross, visible } = measures(
    view,
    pair,
    checkpoint,
  );
  return (
    `${state}; lock: ${lock}. Gross original pair ${gross} tokens. ` +
    `Projected non-system tokens: before ${prefix}, pair ${visible}, after ${suffix}. ` +
    "Not net savings; cache impact unknown."
  );
}
export function lockFor(view: ReturnType<typeof readView>, id: string) {
  return view.groups.has(id)
    ? "batch"
    : view.manual.has(id)
      ? "manual"
      : "none";
}
