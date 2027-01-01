import { questionResult } from "../question.ts";
import { field, present } from "../values.ts";
import { purpose } from "../intent.ts";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type {
  ContextEvent,
  SessionProjection,
} from "@earendil-works/pi-coding-agent";

export const reserved = (command: string) =>
  /^pictx(?![\w-])/.test(command.trimStart());
// `pictx drop` or `pictx keep TEXT` for the output before, alone or as the first line of
// an ordinary command.
export const meansPrevious = (command: string) =>
  /^pictx (?:drop|keep)(?![\w-])/u.test(command.trimStart());
export function firstLine(command: string) {
  const [, action, text = "", rest = ""] =
    /^\s*pictx (drop|keep)(?:[ \t]+([^\r\n]*?))?[ \t]*(?:\r?\n([^]*))?$/u.exec(
      command,
    ) ?? [];
  return action === "keep" || (action === "drop" && !text)
    ? { action, text, rest: rest.trim() ? rest : "" }
    : undefined;
}
// The one call of a reply. Text or reasoning may stand beside it, no other call.
export function onlyCall(message: Row["message"]) {
  const [call, ...more] = calls(message);
  return more.length ? undefined : call;
}
export function ordinaryBash(message: Row["message"]) {
  const call = onlyCall(message);
  const cmd = call?.name === "bash" && call.arguments?.command;
  if (typeof cmd !== "string") {
    return false;
  }
  const own = reserved(cmd) ? (firstLine(cmd)?.rest ?? "") : cmd;
  return !!own.trim() && !reserved(own);
}

type Message = ContextEvent["messages"][number];
export type Row = { id: string; message: Message; original: boolean };
export type Pair = {
  id: string;
  result: string;
  digest: string;
  bytes: number;
  description: string;
  // The reply also has text or reasoning. It is never changed, so an omission
  // replaces its output instead of removing both messages.
  keepsReply: boolean;
  // Edited with the line before the next command: only its output is replaced, then
  // and later. An edit that replaces this one has to say so again.
  outputOnly?: true;
};

// Preserve provenance before comparing Pi's non-system request copy. Offsets are
// used only to check adjacency, never persisted or exposed as identities.
export function inventory(projection: SessionProjection) {
  const rows: Array<Row> = [];
  const seen = new Set<string>();
  const edited = new Set<string>();
  const counts = new Map<string, number>();
  for (const { sourceEntry: entry, messages } of projection.entries) {
    if (!entry.id || seen.has(entry.id)) {
      throw new Error("ambiguous source entry");
    }
    seen.add(entry.id);
    if (entry.type === "context_edit") {
      edited.add(entry.targetId);
    }
    for (const message of messages) {
      if (message.role === "system") {
        continue;
      }
      rows.push({
        id: entry.id,
        message,
        original:
          entry.type === "message" &&
          messages.length === 1 &&
          isDeepStrictEqual(message, entry.message),
      });
      countCalls(message, counts);
    }
  }
  return { rows, ...completedPairs(rows, edited, counts) };
}
export function countCalls(message: Message, counts: Map<string, number>) {
  if (message.role === "assistant") {
    for (const part of message.content) {
      if (part.type === "toolCall") {
        counts.set(part.id, (counts.get(part.id) ?? 0) + 1);
      }
    }
  }
  if (message.role === "toolResult") {
    counts.set(message.toolCallId, (counts.get(message.toolCallId) ?? 0) + 1);
  }
}
// Short enough for one row of the inspector, behind "Protected · " or, for the
// first and the last, a word of their own.
export const inLatest = "in the latest turn",
  changedElsewhere = "changed outside the Studio",
  neverEdited = "never edited";
const unfinished = "its turn did not finish",
  notUnique = "its call ID is not unique";
// Either the pairs that can change or, for each command, the rule against it.
function completedPairs(
  rows: Array<Row>,
  edited: Set<string>,
  counts: Map<string, number>,
) {
  const pairs = new Map<string, Pair>();
  // Only the ID of these came up again. They cannot be edited, but an edit
  // saved before that still applies.
  const reused = new Map<string, Pair>();
  const reasons = new Map<string, string>();
  // Only completed, superseded exchanges. Keep the entire latest user turn,
  // failures, partial turns and multi-call groups intact.
  let start = -1;
  for (const [i, row] of rows.entries()) {
    if (row.message.role !== "user") {
      continue;
    }
    const end = rows[i - 1]?.message;
    if (start >= 0 && end?.role === "assistant" && end.stopReason === "stop") {
      addTurn(start, i);
    } else {
      refuse(rows.slice(start + 1, i), unfinished);
    }
    start = i;
  }
  refuse(rows.slice(start + 1), inLatest);
  const late = openPairs(rows, reasons, edited, counts);
  return { pairs, reused, ...late, reasons };
  function refuse(some: Array<Row>, reason: string) {
    for (const { id, message } of some) {
      if (message.role === "toolResult" || calls(message).length) {
        reasons.set(id, reason);
      }
    }
  }
  function addTurn(start: number, i: number) {
    for (let j = start + 1; j + 1 < i - 1; j++) {
      const a = present(rows[j]),
        b = present(rows[j + 1]);
      const pair = eligiblePair(a, b, edited, counts);
      if (typeof pair !== "string") {
        pairs.set(a.id, pair);
      } else if (a.message.role === "assistant") {
        // The results of one reply share its reason.
        const rest = rows.slice(j + 1, i);
        const end = rest.findIndex((r) => r.message.role !== "toolResult");
        refuse([a, ...rest.slice(0, end)], pair);
        const again = pair === notUnique && eligiblePair(a, b, edited);
        if (again && typeof again !== "string") {
          reused.set(a.id, again);
        }
      }
    }
  }
}
// Those of the latest turn and of turns that did not finish. Only an edit made right after
// the output applies to them.
function openPairs(
  rows: Array<Row>,
  reasons: Map<string, string>,
  edited: Set<string>,
  counts: Map<string, number>,
) {
  const open = new Map<string, Pair>();
  const openReused = new Map<string, Pair>();
  // Why such an edit is not possible, by reply.
  const refused = new Map<string, string>();
  const late = ({ id, message }: Row) =>
    message.role === "assistant" &&
    [inLatest, unfinished].includes(reasons.get(id) ?? "");
  for (const [i, a] of rows.entries()) {
    const b = rows[i + 1];
    if (!b || !late(a)) {
      continue;
    }
    const pair = eligiblePair(a, b, edited, counts);
    if (typeof pair !== "string") {
      open.set(a.id, pair);
      continue;
    }
    refused.set(a.id, pair);
    const again = pair === notUnique && eligiblePair(a, b, edited);
    if (again && typeof again !== "string") {
      openReused.set(a.id, again);
    }
  }
  return { open, openReused, refused };
}
function eligiblePair(
  a: Row,
  b: Row,
  edited: Set<string>,
  counts?: Map<string, number>,
): Pair | string {
  if (!a.original || !b.original || edited.has(a.id) || edited.has(b.id)) {
    return changedElsewhere;
  }
  const parts = matchOrReason(a.message, b.message, counts);
  if (typeof parts === "string") {
    return parts;
  }
  const { call, output } = parts;
  const digest = createHash("sha256")
    .update(JSON.stringify([a.id, call, b.id, output]))
    .digest("hex");
  const description = purpose(call.arguments?.description);
  return {
    id: a.id,
    result: b.id,
    digest,
    description,
    bytes: Buffer.byteLength(output.text),
    keepsReply: besideCall(a.message).length > 0,
  };
}
function protectedReceipt(details: unknown) {
  if (questionResult(details)) {
    return "an answer to a question";
  }
  return field(details, "piHandShow") === 1 && "an image shown to you";
}
export const calls = (m: Message) =>
  m.role === "assistant" ? m.content.filter((p) => p.type === "toolCall") : [];
export const besideCall = (m: Message) =>
  m.role === "assistant" ? m.content.filter((p) => p.type !== "toolCall") : [];
export function matchingCall(
  m: Message,
  r: Message,
  counts: Map<string, number>,
) {
  const parts = matchOrReason(m, r, counts);
  return typeof parts === "string" ? undefined : parts;
}
// Without counts, every rule but the one that the ID is unique.
function matchOrReason(m: Message, r: Message, counts?: Map<string, number>) {
  if (m.role !== "assistant" || r.role !== "toolResult") {
    return "its result is missing";
  }
  if (calls(m).length > 1) {
    return "several calls in one reply";
  }
  if (r.toolName !== "bash") {
    return "not a Bash command";
  }
  if (m.stopReason !== "toolUse") {
    return "the reply was cut off";
  }
  if (r.isError !== false) {
    return "the command failed";
  }
  const call = onlyCall(m),
    output = r.content[0];
  if (r.content.length !== 1 || output?.type !== "text") {
    return "its output is not plain text";
  }
  if (!uniqueCall(call, r.toolCallId, counts)) {
    return notUnique;
  }
  return protectedReceipt(r.details) || { call, output };
}
type AssistantMessage = Extract<Message, { role: "assistant" }>;
type ToolCall = Extract<
  AssistantMessage["content"][number],
  { type: "toolCall" }
>;
function uniqueCall(
  call: ToolCall | undefined,
  id: string,
  counts?: Map<string, number>,
): call is ToolCall {
  return (
    !!call?.id &&
    call.name === "bash" &&
    call.id === id &&
    (!counts || counts.get(id) === 2)
  );
}
export const usesCall = (m: Message, id: string) =>
  m.role === "toolResult"
    ? m.toolCallId === id
    : calls(m).some((call) => call.id === id);
