// `pictx drop` and `pictx keep TEXT`: under the strategy `selective` the model takes the
// Bash output just before out of its context, or replaces it with the facts that matter.
// It starts the next command, which runs as always, or stands alone: see first-line.ts.
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { noteLine } from "../notes.ts";
import { field, size } from "../values.ts";
import { canPropose } from "./capabilities.ts";
import { saveEdit } from "./edit-display.ts";
import {
  commandBelow,
  firstLine,
  late,
  meansLate,
  meansPrevious,
  nothing,
} from "./first-line.ts";
import type { FirstLine } from "./first-line.ts";
import { calls, reserved, usesCall } from "./inventory.ts";
import type { Pair, Row } from "./inventory.ts";
import { readView, validModelSummary } from "./projection.ts";
import type { Decision } from "./projection.ts";

type View = ReturnType<typeof readView>;
export type Before = (
  command: string,
  call: string,
  ctx: ExtensionContext,
  signal?: AbortSignal,
) =>
  // `refused` marks a call that did nothing at all.
  | { text: string; isError: boolean; refused?: true }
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
const alone =
  nothing + " Other pictx and pi-hand: commands need a call of their own.";
// Without that line all of it was facts, perhaps against what the model meant.
const factsOnly = ({ action }: FirstLine) =>
  action === "keep"
    ? "\nNo command ran. To run one, put a line that is exactly `pictx run` below the facts, and the command below that line."
    : "";

const refuse = (text: string) =>
  ({ text, isError: true, refused: true }) as const;

export function setupPrevious(pi: ExtensionAPI, gates: Gates): Before {
  return (command, call, ctx, signal) => {
    if (!gates.selective()) {
      return undefined;
    }
    if (meansLate(command)) {
      return refuse(late);
    }
    if (!meansPrevious(command)) {
      return undefined;
    }
    const line = firstLine(command);
    if (typeof line === "string") {
      return refuse(line);
    }
    const { action, rest } = line;
    if (/^\s*(?:pictx(?![\w-])|pi-hand:)/u.test(rest)) {
      return refuse(alone);
    }
    const done = signal?.aborted
      ? "the run was stopped"
      : apply(pi, gates, line, call, ctx);
    if (typeof done !== "string") {
      return rest
        ? { command: rest }
        : { text: outcome(line, done) + factsOnly(line), isError: false };
    }
    const why = `pictx ${action} not applied: ${done}`;
    return rest
      ? { command: rest, note: noteLine(why) }
      : { text: why + factsOnly(line), isError: true };
  };
}
const outcome = ({ action }: FirstLine, { id, bytes }: Pair) =>
  `${action === "drop" ? "Dropped the output before" : "Kept only your text of the output before"} (${size(bytes)}). Back with: pictx restore ${id}`;
function unfit(text: string | undefined) {
  if (text === undefined) {
    return "the facts contain a control character";
  }
  return text.length > 500
    ? `the facts have ${text.length} characters, at most 500 fit`
    : !validModelSummary(text) && "the facts need some text";
}
// The pair that changed, or why none did.
function apply(
  pi: ExtensionAPI,
  { acts, declined, changed }: Gates,
  { action, text }: FirstLine,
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
  const wrong = action === "keep" && unfit(text);
  if (wrong) {
    return wrong;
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
        : { ...base, action: "summary", text: text ?? "", author: "model" };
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
/** The output that `pictx drop` or `pictx keep` in this call changes, or why it cannot. */
function target(view: View, call: string): Pair | string {
  const own = replyOf(view, call);
  const reply = view.rows[own];
  return reply && calls(reply.message)[0]?.id === call
    ? lastOutput(view, own)
    : "the command before it is in the same reply";
}
/** The same for the next reply, as the `pictx` page in this call says it. */
export function nextTarget(view: View, call: string): Pair | string {
  const own = replyOf(view, call);
  const reply = view.rows[own];
  return reply &&
    calls(reply.message).every(({ id }) => answersPictx(reply, id))
    ? lastOutput(view, own)
    : "several calls in one reply";
}
const replyOf = ({ rows }: View, call: string) =>
  rows.findLastIndex(({ message }) =>
    calls(message).some(({ id }) => id === call),
  );
// The last output before a reply, without the answers of pictx itself.
function lastOutput(view: View, own: number): Pair | string {
  const { rows } = view;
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
      if (!refusedCall(message) && !answersPictx(asked, message.toolCallId)) {
        return editable(view, asked.id);
      }
    }
  }
  return "there is no earlier output";
}
// Nothing ran in it, so the next try acts on the output before it.
const refusedCall = (message: Row["message"]) =>
  message.role === "toolResult" &&
  field(message.details, "piHandRefused") === 1;
function answersPictx({ message }: Row, id: string) {
  const command = calls(message).find((c) => c.id === id)?.arguments?.command;
  return (
    typeof command === "string" && reserved(command) && !commandBelow(command)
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
