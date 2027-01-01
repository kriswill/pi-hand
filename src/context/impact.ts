import {
  stripTerminalSequences,
  truncateToWidth,
  visibleWidth,
} from "@earendil-works/pi-tui";
import { estimateTokens } from "@earendil-works/pi-coding-agent";
import type { ContextEvent } from "@earendil-works/pi-coding-agent";
import { purpose } from "../intent.ts";
import { localText } from "./browser.ts";
import { imageKey, imageTitle, projectImages } from "./image-edit.ts";
import type { ImageEdit } from "./image-edit.ts";
import { photo } from "./inspector.ts";
import { onlyCall } from "./inventory.ts";
import type { Pair } from "./inventory.ts";
import { authorOf, projectedRows } from "./projection.ts";
import type { Decision, readView } from "./projection.ts";

type Message = ContextEvent["messages"][number];
// The same messages as the next request holds them, each in its place, or
// undefined if that cannot be known.
export type Sent = (messages: Array<Message>) => Array<Message> | undefined;
function count(messages: Array<Message> | undefined) {
  if (!messages) {
    return undefined;
  }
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

export function tokens(total: number | undefined) {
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
  // Here checkpoint means that user messages can be put back after a compaction.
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

// The same estimate for omitting several unedited pairs in one edit: what each
// later request saves, and what stands behind the first change afterwards.
export function groupEffect(
  view: ReturnType<typeof readView>,
  pairs: Array<Pair>,
  checkpoint: boolean,
  sent: Sent = (messages) => messages,
) {
  const original = view.rows.map((r) => r.message);
  const active = new Map(view.active);
  for (const { id, digest } of pairs) {
    active.set(id, { v: 1, id, digest, action: "exclude" });
  }
  const after = projectedRows({ ...view, active }, original);
  const at = view.rows.findIndex(
    (r) => active.has(r.id) && !view.active.has(r.id),
  );
  const kept = new Set(view.rows.slice(0, at + 1).map((r) => r.id));
  const now = count(sent(projectedRows(view, original).map((r) => r.message)));
  const messages = sent(after.map((r) => r.message));
  const then = count(messages);
  const freed =
    now === undefined || then === undefined
      ? undefined
      : Math.max(0, now - then);
  const behind = messages?.filter((_, i) => !kept.has(after[i]?.id ?? ""));
  const resent = checkpoint ? undefined : count(behind);
  return { freed, resent };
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
const hidden =
  /[\p{C}\p{Z}\p{Default_Ignorable_Code_Point}⟦⟧␠⟨⟩\u2800\u2E3A\u2E3B]/u;
// Skin tones, flags and marks: terminals disagree with Pi on the cells that the
// cluster takes, or show nothing for the part alone.
const joined = /.\p{Emoji_Modifier}|\p{RI}{2}/u;
const part = /[\p{M}\p{Emoji_Modifier}\p{RI}]/u;
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
function visibleWord(word: string) {
  let shown = "";
  for (const { segment } of graphemes.segment(word)) {
    const certain =
      !hidden.test(segment) &&
      !joined.test(segment) &&
      !/^\p{M}/u.test(segment) &&
      visibleWidth(segment);
    shown += certain ? segment : Array.from(segment, spelled).join("");
  }
  return shown;
}
// Between marks, a character stands alone and has a width of its own.
const spelled = (c: string) =>
  hidden.test(c) || part.test(c) || !visibleWidth(c)
    ? `⟨U+${c.codePointAt(0)?.toString(16).toUpperCase()}⟩`
    : c;
// Without a break inside, there is nothing to join.
const breaks = (shown: string) =>
  visibleWidth(shown) > 24 ||
  (internalBreak.test(shown) && [...graphemes.segment(shown)].length > 1);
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
      if (breaks(shown)) {
        hints.add("⟦…⟧ = join lines");
        return `⟦${shown}⟧`;
      }
      return shown;
    })
    .join(" ");
  const legend = hints.size ? ` ${[...hints].join(" · ")}` : "";
  return `Save for future requests:${legend}\n${result}`;
}

// Limit both projections to the verified pair. An omitted pair contributes
// nothing, or the whole reply and a note if the reply stays.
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
    { ...view, rows, active, pairs: new Map([[pair.id, pair]]) },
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
  return authorOf(previous) ? "Model summary" : "Manual summary";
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
function comparison(view: View, pair: Pair, decision: Decision) {
  const previous = view.active.get(pair.id);
  const before = count(pairMessages(view, pair, previous));
  const after = count(
    pairMessages(
      view,
      pair,
      decision.action === "restore" ? undefined : decision,
    ),
  );
  // Only a summary is expected to be smaller.
  const larger =
    decision.action === "summary" && (after ?? 0) > (before ?? Infinity)
      ? " (larger)"
      : "";
  const counted = pair.keepsReply ? "Reply + result" : "Call + result";
  return `Now: ${currentForm(previous)}. ${counted}: ${change(before, after)}${larger}`;
}
const size = (n?: number) =>
  n === undefined ? "?" : `~${n.toLocaleString("en-US")}`;
function change(before: number | undefined, after: number | undefined) {
  return `${size(before)} → ${size(after)} tokens`;
}

// The entry's name in the inspector: what the command is for, or the command.
export function nameOf(view: View, pair: Pair) {
  if (pair.description !== purpose(undefined)) {
    return pair.description;
  }
  const row = view.rows.find((r) => r.id === pair.id);
  const command: unknown = row && onlyCall(row.message)?.arguments?.command;
  return typeof command === "string"
    ? localText(command).slice(0, 160).replaceAll(/\s+/g, " ").trim()
    : pair.description;
}
// A name is only a label, so what makes an emoji's width uncertain goes.
export const quoted = (name: string) => {
  const plain = name.replaceAll(
    /[\p{Emoji_Modifier}\p{RI}\p{Default_Ignorable_Code_Point}]/gu,
    "",
  );
  return `‹${stripTerminalSequences(truncateToWidth(plain, 40, "…"))}›`;
};
const verbs = { exclude: "Omit", restore: "Restore", summary: "Shorten" };
export const editTitle = (
  view: View,
  name: string,
  { action }: Decision,
  undo: boolean,
) => `${reversal(undo && view)}${verbs[action]} ${quoted(name)}?`;

const reversal = (view: View | false) =>
  view ? (view.redo ? "Redo: " : "Undo: ") : "";
const stays = "Original stays on branch.";
export function editDetail(
  view: View,
  pair: Pair,
  decision: Decision,
  keeps = false,
) {
  if (decision.id !== pair.id || decision.digest !== pair.digest) {
    throw new Error("Unverified pair");
  }
  const sizes = comparison(view, pair, decision);
  if (decision.action !== "summary") {
    const effect = pair.keepsReply
      ? "The reply stays, with its command. The model gets a short note instead of the output."
      : "The model gets neither the command nor its output.";
    const final = view.reused.has(pair.id)
      ? "\nThis restore cannot be undone: its call ID came up again."
      : "";
    return decision.action === "exclude"
      ? `${sizes}\n${effect}\n${stays}`
      : `${sizes}\nThe model gets the original command and output again.${final}`;
  }
  const text = projectedText(pairMessages(view, pair, decision), decision);
  return [
    sizes,
    displayResult(text),
    keeps ? `${stays} No keeps this text for e.` : stays,
  ].join("\n");
}
export function imageQuestion(
  view: View,
  edit: ImageEdit,
  undo: boolean,
): [title: string, detail: string] {
  const row = view.rows.find((r) => r.id === edit.id);
  const content = row?.message.role === "user" ? row.message.content : [];
  const picture = photo(content[edit.index]);
  const name = row && picture ? imageTitle(picture, row, edit.index) : "image";
  const images = new Map(view.images);
  const key = imageKey(edit.id, edit.index);
  const size = () =>
    row && count([projectImages(edit.id, row.message, images)]);
  const before = size();
  if (edit.omit) {
    images.set(key, edit);
  } else {
    images.delete(key);
  }
  return [
    `${reversal(undo && view)}${edit.omit ? "Omit" : "Restore"} ${quoted(name)}?`,
    `Message with image: ${change(before, size())}\n${edit.omit ? "The model gets a short text marker instead of this image." : "The model gets this image again."}\n${stays}`,
  ];
}
