import { present } from "../values.ts";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type {
  ContextEvent,
  SessionProjection,
} from "@earendil-works/pi-coding-agent";

export const reserved = (command: string) =>
  /^pictx(?![\w-])/.test(command.trimStart());
export function ordinaryBash(message: Row["message"]) {
  if (message.role !== "assistant" || message.content.length !== 1) {
    return false;
  }
  const call = message.content[0];
  const cmd =
    call?.type === "toolCall" &&
    call.name === "bash" &&
    call.arguments?.command;
  return typeof cmd === "string" && !!cmd.trim() && !reserved(cmd);
}

type Message = ContextEvent["messages"][number];
export type Row = { id: string; message: Message; original: boolean };
export type Pair = {
  id: string;
  result: string;
  digest: string;
  bytes: number;
  description: string;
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
      if (message.role === "assistant") {
        for (const part of message.content) {
          if (part.type === "toolCall") {
            counts.set(part.id, (counts.get(part.id) ?? 0) + 1);
          }
        }
      }
      if (message.role === "toolResult") {
        counts.set(
          message.toolCallId,
          (counts.get(message.toolCallId) ?? 0) + 1,
        );
      }
    }
  }
  const pairs = new Map<string, Pair>();
  // Only completed, superseded exchanges. Keep the entire latest user turn,
  // failures, partial turns, reasoning, mixed prose and multi-call groups intact.
  let start = -1;
  for (const [i, row] of rows.entries()) {
    if (row.message.role !== "user") {
      continue;
    }
    const end = rows[i - 1]?.message;
    if (start >= 0 && end?.role === "assistant" && end.stopReason === "stop") {
      for (let j = start + 1; j + 1 < i - 1; j++) {
        const a = present(rows[j]),
          b = present(rows[j + 1]);
        const m = a.message,
          r = b.message;
        if (
          !a.original ||
          !b.original ||
          edited.has(a.id) ||
          edited.has(b.id) ||
          m.role !== "assistant" ||
          m.stopReason !== "toolUse" ||
          m.content.length !== 1 ||
          r.role !== "toolResult" ||
          r.toolName !== "bash" ||
          r.isError !== false ||
          r.content.length !== 1
        ) {
          continue;
        }
        const call = m.content[0],
          output = r.content[0];
        if (
          call?.type !== "toolCall" ||
          !call.id ||
          call.name !== "bash" ||
          call.id !== r.toolCallId ||
          counts.get(call.id) !== 2 ||
          output?.type !== "text"
        ) {
          continue;
        }
        const digest = createHash("sha256")
          .update(JSON.stringify([a.id, call, b.id, output]))
          .digest("hex");
        const raw = call.arguments?.description;
        const label =
          typeof raw === "string"
            ? stripTerminalSequences(raw)
                .replaceAll(/[\p{Cc}\p{Cf}\s]+/gu, " ")
                .trim()
            : "";
        const description =
          Array.from(label).slice(0, 160).join("") || "No Bash description";
        pairs.set(a.id, {
          id: a.id,
          result: b.id,
          digest,
          description,
          bytes: Buffer.byteLength(output.text),
        });
      }
    }
    start = i;
  }
  return { rows, pairs };
}
