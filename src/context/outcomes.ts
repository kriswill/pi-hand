import { isDeepStrictEqual } from "node:util";
import type {
  CustomEntry,
  ExtensionContext,
  SessionEntry,
} from "@earendil-works/pi-coding-agent";
import { field } from "../values.ts";
import { kind } from "./projection.ts";
import type { ContextMessages, readView } from "./projection.ts";
import { uniqueCall } from "./receipt.ts";

type View = ReturnType<typeof readView>;
export const pendingResult =
  "Proposal queued for pre-call validation, not an approval. Check pictx inspect before relying on it.";
const pendingContent = [{ type: "text", text: pendingResult }];
const notApplied = "Not applied. No change. Do not retry automatically.";
const editCall = /^pictx (?:(?:exclude|summarize|restore|tidy) |apply$)/u;
// An approved edit is saved directly after its pending result. Without that
// record the branch only shows that nothing was applied, not why: the person
// may have declined, the question expired, Pi stopped, or the decision was
// made on another branch. Never look there: requests of one branch must not
// change with another. Derived for each request, so that every later one, also
// after a resume or a fork, says the same. It is a receipt of that step, not
// the state after an undo or reset. Waiting prompts and other passing states
// must not decide this either.
export function outcomes(
  enabled: (ctx: ExtensionContext) => boolean,
  // The call whose question is still open.
  asking: () => string | undefined,
) {
  const pending = (ctx: ExtensionContext) => {
    const branch = ctx.sessionManager.getBranch();
    return !enabled(ctx)
      ? []
      : branch.flatMap((entry, i) =>
          entry.type === "message" &&
          entry.message.role === "toolResult" &&
          entry.message.toolCallId !== asking() &&
          entry.message.isError === false &&
          isDeepStrictEqual(entry.message.content, pendingContent)
            ? [
                {
                  leaf: entry.parentId,
                  message: entry.message,
                  next: branch[i + 1],
                },
              ]
            : [],
        );
  };
  function show(view: View, messages: ContextMessages, ctx: ExtensionContext) {
    const found = pending(ctx).flatMap(({ leaf, message, next }) => {
      const call = message.toolCallId;
      const at = view.rows.findIndex((row) => row.id === leaf);
      const command = calledBy(view.rows[at]?.message, call);
      const exact =
        !!leaf &&
        editCall.test(command) &&
        uniqueCall(view, { leaf, call, command }) &&
        isDeepStrictEqual(view.rows[at + 1]?.message, message);
      const text = exact && textFor(next, command);
      return text ? [[call, { message, text }] as const] : [];
    });
    const texts = new Map(found);
    return !texts.size
      ? messages
      : messages.map((m) => {
          const to = m.role === "toolResult" && texts.get(m.toolCallId);
          return to && isDeepStrictEqual(to.message, m)
            ? {
                ...to.message,
                content: [{ type: "text" as const, text: to.text }],
              }
            : m;
        });
  }
  return { show, pending };
}
function textFor(next: SessionEntry | undefined, command: string) {
  if (!modelDecision(next)) {
    return notApplied;
  }
  return requested(command, next.data) ? appliedText(next.data) : undefined;
}
// The decision must be the one that this command asked for.
function requested(command: string, data: unknown) {
  const action = field(data, "action"),
    group = field(data, "targets");
  const verb = action === "summary" ? "summarize" : action;
  const targets: Array<unknown> = Array.isArray(group) ? group : [data];
  return (
    command === "pictx apply" ||
    (command.startsWith(`pictx ${verb} `) &&
      targets.every((t) => command.includes(String(field(t, "id")))))
  );
}
const modelDecision = (entry: SessionEntry | undefined): entry is CustomEntry =>
  entry?.type === "custom" &&
  entry.customType === kind &&
  field(entry.data, "origin") === "model";
function calledBy(
  message: View["rows"][number]["message"] | undefined,
  id: string,
) {
  const call =
    message?.role === "assistant" &&
    message.content.find((c) => c.type === "toolCall" && c.id === id);
  const command: unknown =
    call && call.type === "toolCall" ? call.arguments.command : undefined;
  return typeof command === "string" ? command : "";
}
function appliedText(saved: unknown) {
  const authorization = field(saved, "authorization"),
    targets = field(saved, "targets");
  const pairs = Array.isArray(targets)
    ? `${targets.length} Bash pairs`
    : "1 Bash pair";
  return typeof authorization === "string"
    ? `Applied at this step: ${field(saved, "action")} (${pairs}, ${authorization}). History preserved. Later changes do not show here; check pictx inspect.`
    : undefined;
}
