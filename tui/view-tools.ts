import { present } from "../src/values.ts";

import { truncateToWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";

import { paint, rail, branch, indent } from "./view-style.ts";
export type Call = {
  name: string;
  command: string;
  label: string;
  output?: string;
  failed?: boolean;
};
export function renderCalls(calls: Array<Call>, width: number, open: boolean) {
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
    appendCall(result, c, width - 4, open);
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
) {
  const prefix = c.name === "bash" ? "$ " : `${c.name} `;
  const command = prefix + c.command;
  const output = c.output ?? "Running…";

  const reason = !open
    ? failurePreview(output, room, c.name === "bash")
    : undefined;
  if (reason) {
    for (const line of reason) {
      result.push(indent + paint("muted", line));
    }
  }
  appendOutput(result, open, room, command, output, reason);
}
function appendOutput(
  result: Array<string>,
  open: boolean,
  room: number,
  command: string,
  output: string,
  reason?: Array<string>,
) {
  const commandLines = open
    ? wrapTextWithAnsi(command, room)
    : [truncateToWidth(command.replaceAll(/\s+/g, " "), room)];
  for (const line of commandLines) {
    result.push(indent + paint("accent", line));
  }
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
