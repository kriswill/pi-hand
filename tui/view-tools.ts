import { textSource } from "./copy.ts";
import type { Mark, Source } from "./copy.ts";
import { isQuestion, readQuestion } from "../src/question.ts";
import { present } from "../src/values.ts";

import { truncateToWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";

import { commandInk } from "./syntax.ts";
import {
  clean,
  paint,
  outputDivider,
  rail,
  branch,
  indent,
} from "./view-style.ts";
export type Call = {
  name: string;
  command: string;
  commandCopy?: Source;
  outputCopy?: Source;
  syntax?: () => string;
  label: string;
  output?: string;
  failed?: boolean;
  status?: string;
};
function questionCall(command: string): Call {
  try {
    return { name: "question", command, label: readQuestion(command).text };
  } catch {
    return { name: "question", command, label: "Invalid question" };
  }
}
export function toolCall(
  name: string,
  args: { command?: unknown; description?: unknown },
): Call {
  const raw = typeof args?.command === "string" ? args.command : undefined;
  const command = clean(raw ?? JSON.stringify(args) ?? "");
  if (isQuestion(name, raw)) {
    return questionCall(command);
  }
  return {
    name,
    command,
    commandCopy: textSource("Command", raw),
    label: clean(
      typeof args?.description === "string" ? args.description : name,
    ),
    syntax:
      raw !== undefined && (name === "bash" || name === "python")
        ? commandInk(command, name, name === "bash" ? 2 : name.length + 1)
        : undefined,
  };
}
function questionRows(call: Call, width: number) {
  if (!call.output) {
    return [];
  }
  const rows = [
    rail,
    ...wrapTextWithAnsi(paint("accent", call.label), width - 4).map(
      (line, i) => (i ? indent : branch) + line,
    ),
  ];
  const text = call.output.replace(/^User answer: /u, "You: ");
  for (const line of wrapTextWithAnsi(text, width - 4)) {
    rows.push(indent + paint(call.failed ? "error" : "text", line));
  }
  return rows;
}
function disputedFallback(call: Call, width: number, open: boolean) {
  const room = width - 4;
  const rows = [
    rail,
    branch + truncateToWidth(paint("error", "⊘ Ambiguous ID"), room),
  ];
  if (open) {
    rows.push(
      ...commandRows(call, "$ ", room, true).map((line) => indent + line),
    );
  }
  return rows;
}
export function renderCalls(
  calls: Array<Call>,
  width: number,
  open: boolean,
  mark: Mark,
) {
  const first = calls[0];
  if (first?.name === "question") {
    return questionRows(first, width);
  }
  // An unmarked question falls back to a standalone Bash row. A later
  // conflicting receipt withdraws its output, not its completed state.
  if (first?.status === "Ambiguous ID") {
    return disputedFallback(first, width, open);
  }
  const failed = calls.filter((c) => c.failed).length;
  const active = calls.find((c) => c.output === undefined);
  const title =
    active?.label ??
    (calls.length === 1
      ? present(calls[0]).label
      : `Ran ${calls.length} shell commands`);
  const summary =
    paint("muted", title.replaceAll(/\s+/g, " ")) +
    (failed ? paint("muted", " · ") + paint("error", `${failed} failed`) : "");
  const result = [rail, branch + truncateToWidth(summary, width - 4)];
  for (const c of calls) {
    if (!open && !c.failed) {
      continue;
    }
    appendCall(result, c, width - 4, open, mark);
  }
  return result;
}

// Pi appends the rejected arguments (sometimes an entire script) after the
// validation errors. For executed tools keep exit/timeout and the diagnostic tail.
function failurePreview(output: string, width: number, bash: boolean) {
  // A shell can itself print Pi-like validation messages. The last status
  // wins, including when a silent command produced nothing but that status.
  if (bash) {
    const start = output.lastIndexOf("\n\n");
    const status = start < 0 ? output : output.slice(start + 2);
    if (/^[^\n]+ · \d+\.\d+s$/.test(status)) {
      const head = wrapTextWithAnsi(status, width).slice(0, 3);
      if (start < 0) {
        return head;
      }
      return diagnosticTail(output.slice(0, start).trimEnd(), width, head);
    }
  }
  if (/^(Validation failed|Invalid arguments) for tool /.test(output)) {
    return wrapTextWithAnsi(
      present(output.split("\n\nReceived arguments:", 1)[0]),
      width,
    ).slice(0, 6);
  }
  return undefined;
}

function appendCall(
  result: Array<string>,
  c: Call,
  room: number,
  open: boolean,
  mark: Mark,
) {
  const prefix = c.name === "bash" ? "$ " : `${c.name} `;
  const command = commandRows(c, prefix, room, open);
  const output = c.output ?? "Running…";

  const reason = !open
    ? failurePreview(output, room, c.name === "bash")
    : undefined;
  if (reason) {
    for (const line of reason) {
      result.push(indent + paint("muted", line));
    }
  }
  if (open) {
    mark(result.length, c.commandCopy);
  }
  for (const line of command) {
    result.push(indent + line);
  }
  if (open && c.output && c.syntax) {
    result.push(indent + outputDivider(room));
  }
  if (open) {
    mark(result.length, c.outputCopy);
  }
  appendOutput(result, open, room, output, reason);
}
function commandRows(c: Call, prefix: string, room: number, open: boolean) {
  if (open && c.syntax) {
    return wrapTextWithAnsi(paint("accent", prefix) + c.syntax(), room);
  }
  const command = prefix + c.command;
  const rows = open
    ? wrapTextWithAnsi(command, room)
    : [truncateToWidth(command.replaceAll(/\s+/g, " "), room)];
  return rows.map((row) => paint("accent", row));
}
function appendOutput(
  result: Array<string>,
  open: boolean,
  room: number,
  output: string,
  reason?: Array<string>,
) {
  const body = reason ? [] : wrapTextWithAnsi(output, room);
  if (reason || (!open && body.length > 6)) {
    result.push(indent + truncateToWidth("… click for full output", room));
  }
  for (const line of open ? body : body.slice(-6)) {
    result.push(indent + paint("muted", line));
  }
}
function diagnosticTail(body: string, width: number, head: Array<string>) {
  const room = 6 - head.length;
  // Check source lines, not wrapped text: an unrelated continuation can
  // look identical to the beginning of a verifier diagnostic.
  let diagnostic: RegExpMatchArray | undefined;
  for (const match of body.matchAll(
    /^[ \t]*(?:FAIL(?:ED)?|ERROR|FATAL)\b[^\n]*/gim,
  )) {
    diagnostic = match;
  }
  if (diagnostic) {
    const fromFailure = wrapTextWithAnsi(body.slice(diagnostic.index), width);
    if (fromFailure.length > room) {
      const detail = wrapTextWithAnsi(diagnostic[0], width).slice(
        0,
        Math.min(2, room - 1),
      );
      return [...head, ...detail, ...fromFailure.slice(detail.length - room)];
    }
  }
  return [...head, ...wrapTextWithAnsi(body, width).slice(-room)];
}
