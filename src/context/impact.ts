import {
  stripTerminalSequences,
  truncateToWidth,
  visibleWidth,
} from "@earendil-works/pi-tui";
import { estimateTokens } from "@earendil-works/pi-coding-agent";
import type { ContextEvent } from "@earendil-works/pi-coding-agent";
import type { Pair } from "./inventory.ts";
import { projectedRows } from "./projection.ts";
import type { Decision, readView } from "./projection.ts";

type Message = ContextEvent["messages"][number];
function count(messages: Array<Message>) {
  try {
    let total = 0;
    for (const message of messages) {
      const n = estimateTokens(message);
      if (!Number.isSafeInteger(n) || n < 0) {
        return undefined;
      }
      total += n;
    }
    return Number.isSafeInteger(total) ? total : undefined;
  } catch {
    return undefined;
  }
}

function tokens(total: number | undefined) {
  return total === undefined ? "?" : `~${total}`;
}
function estimate(messages: Array<Message>) {
  return tokens(count(messages));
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

type View = ReturnType<typeof readView>;
type Summary = Extract<Decision, { action: "summary" }>;
// Pi wraps a word at a space, but also splits CJK and oversized words
// without one. Delimit only runs that can break internally. The narrowest
// readable Confirmation has 24 body cells (32 columns − 2 outer − 6 card).
const internalBreak =
  /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Hangul}\p{scx=Bopomofo}]/u;
const hidden = /[\p{C}\p{Z}\p{Default_Ignorable_Code_Point}⟦⟧␠⟨⟩\u2800]/u;
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
function visibleWord(word: string) {
  let shown = "";
  for (const { segment } of graphemes.segment(word)) {
    if (
      hidden.test(segment) ||
      /^\p{M}/u.test(segment) ||
      !visibleWidth(segment)
    ) {
      for (const c of segment) {
        shown += `⟨U+${c.codePointAt(0)?.toString(16).toUpperCase()}⟩`;
      }
    } else {
      shown += segment;
    }
  }
  return shown;
}
function displayResult(text: string) {
  const hints = new Set<string>();
  const result = text
    .split(/(?<=\S) (?=\S)/u)
    .map((word) => {
      const shown = word.split(" ").map(visibleWord).join("␠");
      if (word.includes(" ")) {
        hints.add("␠ = space");
      }
      if (word.replaceAll(" ", "␠") !== shown) {
        hints.add("⟨U+…⟩ = code point");
      }
      if (internalBreak.test(shown) || visibleWidth(shown) > 24) {
        hints.add("⟦…⟧ = join lines");
        return `⟦${shown}⟧`;
      }
      return shown;
    })
    .join(" ");
  const legend = hints.size ? ` ${[...hints].join(" · ")}` : "";
  return `Save for future requests:${legend}\n${result}`;
}

// Limit both projections to the verified pair. In particular, an omitted
// pair currently contributes neither a call nor a result.
function pairMessages(view: View, pair: Pair, decision?: Decision) {
  const at = view.rows.findIndex((r) => r.id === pair.id);
  if (at < 0 || view.rows[at + 1]?.id !== pair.result) {
    throw new Error("Unverified pair");
  }
  const rows = view.rows.slice(at, at + 2);
  const active = new Map<string, Decision>();
  if (decision) {
    active.set(pair.id, decision);
  }
  return projectedRows(
    { ...view, rows, active },
    rows.map((r) => r.message),
  ).map((r) => r.message);
}
function currentForm(previous?: Decision) {
  if (previous?.action === "exclude") {
    return "Omitted";
  }
  if (previous?.action !== "summary") {
    return "Original";
  }
  return previous.origin === "model" || previous.author === "model"
    ? "Model summary"
    : "Manual summary";
}
function projectedText(next: Array<Message>, decision: Summary) {
  const result = next[1];
  const block = result?.role === "toolResult" ? result.content[0] : undefined;
  if (
    next[0]?.role !== "assistant" ||
    block?.type !== "text" ||
    !block.text.endsWith(decision.text)
  ) {
    throw new Error("Unverified replacement");
  }
  return block.text;
}
function summaryComparison(
  view: View,
  pair: Pair,
  decision: Summary,
  keeps: boolean,
) {
  const previous = view.active.get(pair.id);
  const now = pairMessages(view, pair, previous);
  const next = pairMessages(view, pair, decision);
  if (decision.id !== pair.id || decision.digest !== pair.digest) {
    throw new Error("Unverified pair");
  }
  const text = projectedText(next, decision);
  const before = count(now),
    after = count(next);
  const larger =
    before !== undefined && after !== undefined && after > before
      ? " (larger)"
      : "";
  const call = previous?.action === "exclude" ? "call returns" : "call stays";
  return [
    // It only names the pair. The replacement below is always whole.
    `Description: ${stripTerminalSequences(truncateToWidth(pair.description, 56, "…"))}`,
    `Now: ${currentForm(previous)} · ${call}. Call + result: ${tokens(before)} → ${tokens(after)} tokens${larger}`,
    displayResult(text),
    keeps
      ? "Original stays on branch. No keeps this text for e."
      : "Original stays on branch.",
  ].join("\n");
}

export const reversal = (view: View | false) =>
  view ? (view.redo ? "Redo: " : "Undo: ") : "";
export function editDetail(
  view: View,
  pair: Pair,
  decision: Decision,
  undo: boolean,
  keeps = false,
) {
  if (!undo && decision.action === "summary" && !decision.origin) {
    return summaryComparison(view, pair, decision, keeps);
  }
  const detail =
    decision.action === "summary"
      ? `Replace output with: ${decision.text}`
      : decision.action === "exclude"
        ? "Omit both call and result from model requests."
        : "Show the original call and output to the model.";
  return `Description: ${pair.description}\n${pair.bytes} output bytes. ${detail}\nOriginal history stays on this branch. The decision is saved.`;
}
