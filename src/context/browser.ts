import { splitReceipt } from "../intent.ts";
import type { Block } from "./inspector.ts";
import { isRecord } from "../values.ts";
import { besideCall, onlyCall } from "./inventory.ts";
import type { Pair, Row } from "./inventory.ts";
import type { readView } from "./projection.ts";
import { stripTerminalSequences } from "@earendil-works/pi-tui";

type View = ReturnType<typeof readView>;
export function localText(source: string) {
  return stripTerminalSequences(source).replaceAll(
    /(?!\n)[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,
    " ",
  );
}
export function rowText({ message: m }: Row) {
  switch (m.role) {
    case "user":
    case "assistant":
    case "toolResult":
    case "custom":
      if (m.role === "custom" && !m.display) {
        return "Hidden extension message";
      }
      if (typeof m.content === "string") {
        return m.content;
      }
      return m.content
        .map((part) => {
          if (part.type === "text") {
            return part.text;
          }
          if (part.type === "toolCall") {
            return `${part.name}\n${JSON.stringify(part.arguments, null, 2)}`;
          }
          return part.type === "image" ? "[Image]" : "[Protected reasoning]";
        })
        .join("\n");
    case "bashExecution":
      return `${m.excludeFromContext ? "!!" : "!"} ${m.command}\n${m.output}`;
    case "compactionSummary":
    case "branchSummary":
      return m.summary;
    default:
      return "Protected entry";
  }
}
export function pairSource(view: View, pair: Pair) {
  const index = view.rows.findIndex((r) => r.id === pair.id);
  const call = view.rows[index]?.message;
  const result = view.rows[index + 1];
  if (
    call?.role !== "assistant" ||
    result?.id !== pair.result ||
    result.message.role !== "toolResult"
  ) {
    return;
  }
  const command: unknown = onlyCall(call)?.arguments?.command;
  return typeof command === "string" ? draftSource(command, result) : undefined;
}
// What a reply says beside its command, for display. Empty for a command alone.
export const replyText = ({ message }: Row) =>
  localText(
    besideCall(message)
      .map((part) =>
        part.type === "text" ? part.text : "[Protected reasoning]",
      )
      .join("\n"),
  );
export function draftSource(command: string, result: Row) {
  const text = rowText(result);
  const details =
    result.message.role === "toolResult" ? result.message.details : undefined;
  const output = splitReceipt(text, details)?.output ?? text;
  return localText(`Command\n${command}\n\nOutput\n${output}`);
}

// Keep the original text representation for plain view and copy. Only genuine
// tool-call blocks are unpacked; never interpret pasted JSON or shell escapes.
function toolLabel(name: string) {
  return localText(name === "bash" ? "Bash" : name);
}
function toolBlocks(name: string, args: unknown): Array<Block> {
  const label = toolLabel(name).replaceAll(/\s+/g, " ");
  if (!isRecord(args)) {
    return [
      { kind: "json", label, value: localText(JSON.stringify(args) ?? "") },
    ];
  }
  const fields: Array<[string, unknown]> = Object.entries(args);
  const blocks: Array<Block> = [];
  const extra: Array<[string, unknown]> = [];
  for (const [key, value] of fields) {
    if (typeof value !== "string") {
      extra.push([key, value]);
      continue;
    }
    const shell = name === "bash" && key === "command";
    const title = shell
      ? "Bash · Command"
      : key === "description"
        ? `${label} · Description`
        : `${label} · ${key}`;
    const part: Block = {
      kind: shell ? "bash" : "argument",
      label: localText(title).replaceAll(/\s+/g, " "),
      value: localText(value),
    };
    if (key === "description") {
      blocks.unshift(part);
    } else {
      blocks.push(part);
    }
  }
  if (!blocks.length || extra.length) {
    blocks.push({
      kind: "json",
      label: `${label} · Arguments`,
      value: localText(JSON.stringify(Object.fromEntries(extra), null, 2)),
    });
  }
  return blocks;
}
export function assistantBlocks({ message }: Row): Array<Block> | undefined {
  if (
    message.role !== "assistant" ||
    message.content.every((p) => p.type === "text")
  ) {
    return;
  }
  const blocks: Array<Block> = [];
  let protectedPart = false;
  for (const part of message.content) {
    if (part.type === "text") {
      blocks.push({ kind: "markdown", label: "", value: localText(part.text) });
    } else if (part.type === "toolCall") {
      blocks.push(...toolBlocks(part.name, part.arguments));
    } else {
      protectedPart = true;
    }
  }
  if (protectedPart) {
    blocks.push({ kind: "note", label: "", value: "[Protected reasoning]" });
  }
  return blocks;
}
