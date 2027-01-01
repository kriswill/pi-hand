// `pictx drop` and `pictx keep TEXT`: under the strategy `selective` the model takes the
// Bash output just before out of its context, or replaces it with the facts that matter.
// It is the first line of the next command, which runs as always, or stands alone.
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { noteLine } from "../notes.ts";
import { size } from "../values.ts";
import { canPropose } from "./capabilities.ts";
import { saveEdit } from "./edit-display.ts";
import {
  calls,
  firstLine,
  meansPrevious,
  reserved,
  usesCall,
} from "./inventory.ts";
import type { Pair, Row } from "./inventory.ts";
import { readView, validModelSummary } from "./projection.ts";
import type { Decision } from "./projection.ts";

type View = ReturnType<typeof readView>;
type Line = NonNullable<ReturnType<typeof firstLine>>;
export type Previous = {
  /** Whether the tool should name the two actions. */
  offered: boolean;
  before: Before;
};
type Before = (
  command: string,
  call: string,
  ctx: ExtensionContext,
  signal?: AbortSignal,
) =>
  | { text: string; isError: boolean }
  // `note` says in one line why the edit was not made.
  | { command: string; note?: string }
  | undefined;
type Gates = {
  selective: () => boolean;
  /** Whether edits of the model apply here without a question. */
  acts: (ctx: ExtensionContext) => boolean;
  declined: () => boolean;
  changed: (ctx: ExtensionContext) => void;
};
const shape =
  "Nothing ran and nothing was edited. `pictx drop` or `pictx keep TEXT` is the whole first line; the next command starts on the line below.";
const alone =
  "Nothing ran and nothing was edited. Other pictx and pi-hand: commands need a call of their own.";

export function setupPrevious(pi: ExtensionAPI, gates: Gates): Before {
  return (command, call, ctx, signal) => {
    if (!gates.selective() || !meansPrevious(command)) {
      return undefined;
    }
    const line = firstLine(command);
    if (!line) {
      return { text: shape, isError: true };
    }
    const { action, rest } = line;
    if (/^\s*(?:pictx(?![\w-])|pi-hand:)/u.test(rest)) {
      return { text: alone, isError: true };
    }
    const done = signal?.aborted
      ? "the run was stopped"
      : apply(pi, gates, line, call, ctx);
    if (typeof done !== "string") {
      return rest
        ? { command: rest }
        : { text: outcome(line, done), isError: false };
    }
    const why = `pictx ${action} not applied: ${done}`;
    return rest
      ? { command: rest, note: noteLine(why) }
      : { text: why, isError: true };
  };
}
const outcome = ({ action }: Line, { id, bytes }: Pair) =>
  `${action === "drop" ? "Dropped the output before" : "Kept only your text of the output before"} (${size(bytes)}). Back with: pictx restore ${id}`;
// The pair that changed, or why none did.
function apply(
  pi: ExtensionAPI,
  { acts, declined, changed }: Gates,
  { action, text }: Line,
  call: string,
  ctx: ExtensionContext,
) {
  if (!acts(ctx)) {
    return "this session does not apply edits of the model by itself";
  }
  if (declined()) {
    return "an edit was declined in this run";
  }
  if (!canPropose(pi, ctx)) {
    return "no edits while a message of the person waits";
  }
  if (action === "keep" && !validModelSummary(text)) {
    return "TEXT must be one line of 1 to 500 characters";
  }
  try {
    const view = readView(ctx.sessionManager);
    const pair = target(view, call);
    if (typeof pair === "string") {
      return pair;
    }
    const base = {
      v: 1,
      id: pair.id,
      digest: pair.digest,
      output: true,
      origin: "model",
      authorization: "automatic",
    } as const;
    const decision: Decision =
      action === "drop"
        ? { ...base, action: "exclude" }
        : { ...base, action: "summary", text, author: "model" };
    saveEdit(pi, ctx, decision, "model");
    changed(ctx);
    ctx.ui.notify(
      `Model context saved: ${decision.action} ${pair.id} (automatic) · /hand context undo`,
      "info",
    );
    return pair;
  } catch {
    return "the working context could not be read";
  }
}
// The last output before this reply, without the answers of pictx itself.
function target(view: View, call: string): Pair | string {
  const { rows } = view;
  const own = rows.findLastIndex(({ message }) =>
    calls(message).some(({ id }) => id === call),
  );
  const reply = rows[own];
  if (!reply || calls(reply.message)[0]?.id !== call) {
    return "the command before it is in the same reply";
  }
  for (let i = own - 1; i >= 0; i--) {
    const message = rows[i]?.message;
    if (message?.role === "toolResult") {
      const asked = rows
        .slice(0, i)
        .findLast(
          (row) =>
            calls(row.message).length &&
            usesCall(row.message, message.toolCallId),
        );
      if (!asked) {
        return "its command is not in the context";
      }
      if (!answersPictx(asked, message.toolCallId)) {
        return editable(view, asked.id);
      }
    }
  }
  return "there is no earlier output";
}
function answersPictx({ message }: Row, id: string) {
  const command = calls(message).find((c) => c.id === id)?.arguments?.command;
  return (
    typeof command === "string" &&
    reserved(command) &&
    !firstLine(command)?.rest
  );
}
function editable(view: View, id: string): Pair | string {
  if (view.active.has(id)) {
    return "that output was edited already";
  }
  if (view.manual.has(id)) {
    return "the person has changed that output";
  }
  return (
    view.pairs.get(id) ??
    view.open.get(id) ??
    view.refused.get(id) ??
    view.reasons.get(id) ??
    "that output cannot be edited"
  );
}
