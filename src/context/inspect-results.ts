import type { ToolCall } from "@earendil-works/pi-ai";
import { purpose, splitReceipt, outcome } from "../intent.ts";
import { localText, rowText } from "./browser.ts";
import type { Entry } from "./inspector.ts";
import type { Row } from "./inventory.ts";

type Input = { command: string; title: string; result?: Row };
// Display-only links within a native tool batch. No changes to editable pairs,
// message costs or the text used to authorize/draft a context edit.
export function resultLinks(rows: Array<Row>) {
  const calls = new Map<string, Input | undefined>();
  const results = new Map<Row, Input>();
  for (const row of rows) {
    const m = row.message;
    if (m.role === "assistant") {
      calls.clear();
      indexCalls(calls, m);
    } else if (m.role === "toolResult") {
      const input = calls.get(m.toolCallId);
      if (!input || !m.toolCallId) {
        continue;
      }
      if (input.result) {
        results.delete(input.result);
        calls.delete(m.toolCallId);
      } else if (m.toolName !== "bash") {
        calls.delete(m.toolCallId);
      } else {
        input.result = row;
        results.set(row, input);
      }
    } else if (m.role === "user") {
      calls.clear();
    }
  }
  return results;
}
export function annotateResult(
  inputs: Map<Row, Input>,
  entry: Entry,
  row?: Row,
) {
  if (
    !row ||
    row.message.role !== "toolResult" ||
    row.message.toolName !== "bash"
  ) {
    return;
  }
  const input = inputs.get(row);
  if (!input) {
    entry.title = "Unmatched Bash result";
    return;
  }
  const text = rowText(row);
  const receipt = splitReceipt(text, row.message.details);
  if (receipt) {
    entry.outputLength = localText(receipt.output).length;
  }
  entry.role = "Bash";
  entry.title = input.title;
  entry.command = input.command;
  entry.outcome = outcome(
    row.message.isError,
    receipt?.output ?? text,
    receipt,
  );
}

function indexCalls(
  calls: Map<string, Input | undefined>,
  m: Extract<Row["message"], { role: "assistant" }>,
) {
  for (const part of m.content) {
    if (part.type !== "toolCall") {
      continue;
    }
    const command = part.arguments?.command;
    const input =
      part.name === "bash" && typeof command === "string"
        ? {
            command: localText(command),
            title: purpose(part.arguments?.description),
          }
        : undefined;
    calls.set(part.id, calls.has(part.id) ? undefined : input);
  }
}

export function protectedTitle(
  call: ToolCall,
  command: string,
  simple: boolean,
) {
  const label = call.arguments.description;
  if (simple && call.id) {
    return purpose(label);
  }
  // An empty ID previously exposed only the command in the simple inspector.
  const title =
    !simple && typeof label === "string" ? localText(label) : command;
  return title.replaceAll(/\s+/g, " ").slice(0, 180);
}
