import { textSource } from "./copy.ts";
import type { Mark } from "./copy.ts";
import type { JsonAgentSessionEvent } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { purpose, splitReceipt, outcome } from "../src/intent.ts";
import { localText } from "../src/context/browser.ts";
import { branch, indent, paint, rail } from "./view-style.ts";
import { syntaxLines } from "./syntax.ts";
import type { Call } from "./view-tools.ts";

type Item = Call & {
  status?: string;
  done?: boolean;
  summary?: string;
  interrupted?: boolean;
};
// A distinct component per input. The live completion event can arrive before
// Pi publishes the ordered message; only the latter supplies durable output.
export class IntentCalls {
  private seen = new Set<string>();
  private pending = new Map<string, Item>();
  add(id: string, call: Item, description: unknown) {
    call.label = purpose(description);
    const other = this.pending.get(id);
    if (!id || this.seen.has(id)) {
      this.pending.delete(id);
      missing(call, "Ambiguous ID");
      if (other) {
        missing(other, "Ambiguous ID");
      }
    } else {
      this.seen.add(id);
      this.pending.set(id, call);
    }
    return (width: number, open: boolean, mark: Mark) =>
      render(call, width, open, mark);
  }
  completed(
    event: Extract<JsonAgentSessionEvent, { type: "tool_execution_end" }>,
  ) {
    if (event.toolName !== "bash" || event.parentToolCallId) {
      return;
    }
    const { toolCallId, isError: failed, durationMs } = event;
    const call = this.pending.get(toolCallId);
    if (call) {
      // Only a live Pi completion has this guarantee. An older saved result
      // can lack duration even when the command did run.
      if (failed && durationMs === undefined) {
        call.status = "Not executed";
      }
      call.done = true;
      call.failed = failed;
    }
  }
  result(id: string, text: string, failed: boolean, details: unknown) {
    const call = this.pending.get(id);
    if (!call) {
      return false;
    }
    this.pending.delete(id);
    const receipt = splitReceipt(text, details);

    const body = receipt?.output ?? text;
    call.output = localText(body);
    call.outputCopy = textSource("Output", body);
    call.failed = failed;
    call.status =
      failed && call.status
        ? call.status
        : outcome(failed, call.output, receipt);
    call.interrupted =
      failed && receipt?.status?.startsWith("Command aborted · ");
    if (call.interrupted) {
      call.status = receipt?.status?.replace("Command aborted", "Interrupted");
    }
    call.summary = summary(call);
    return true;
  }
  close(status = "No completed result") {
    for (const call of this.pending.values()) {
      missing(call, status);
    }
    this.seen.clear();
    this.pending.clear();
  }
}
function missing(call: Item, status: string) {
  call.failed = true;
  call.status = status;
  call.interrupted = status.startsWith("Interrupted");
}
function render(call: Item, width: number, open: boolean, mark: Mark) {
  const room = width - 4;
  const icon = call.interrupted
    ? paint("warning", "■")
    : call.failed
      ? paint("error", "⊘")
      : call.output !== undefined
        ? paint("success", "✓")
        : paint("accent", "$");
  const title = `${icon} ${call.label}`;
  const rows = [rail];
  const lines = open
    ? wrapTextWithAnsi(title, room)
    : [truncateToWidth(title, room)];
  for (const [i, line] of lines.entries()) {
    rows.push((i ? indent : branch) + line);
  }
  appendDetails(rows, call, room, open, mark);
  return rows;
}
function appendDetails(
  rows: Array<string>,
  call: Item,
  room: number,
  open: boolean,
  mark: Mark,
) {
  const state =
    call.status ?? (call.done ? "Finished · awaiting result" : "Running…");
  if (!open) {
    if (call.done || call.status) {
      rows.push(
        indent +
          truncateToWidth(
            paint(color(call), `  ${call.summary ?? state}`),
            room,
          ),
      );
    }
    return;
  }
  mark(rows.length, call.commandCopy);
  const input =
    paint("accent", "$ ") +
    syntaxLines(localText(call.command), "bash").join("\n");
  for (const line of wrapTextWithAnsi(input, room)) {
    rows.push(indent + line);
  }
  if (call.output) {
    mark(rows.length, call.outputCopy);
    const body = wrapTextWithAnsi(call.output, Math.max(2, room - 2));
    for (const line of body) {
      rows.push(indent + paint("muted", (room >= 4 ? "│ " : "") + line));
    }
  }
  const end = paint(color(call), `╰ ${state}`);
  for (const line of wrapTextWithAnsi(end, room)) {
    rows.push(indent + line);
  }
}

// Do not infer a cause from the last line of a compound shell command.
// Keep successful output folded: it can include sensitive or very long text.
function summary(call: Item) {
  const status = call.status ?? "";
  if (call.interrupted || !call.output) {
    return status;
  }
  const lines = call.output.trimEnd().split("\n");
  const size = `${lines.length} ${lines.length === 1 ? "line" : "lines"}`;
  if (!call.failed) {
    return `${size} · ${status.replace(/^OK · Exit code: 0 · /u, "")}`;
  }
  if (status === "Not executed") {
    const reason = lines
      .find((line) => line.trimStart().startsWith("- "))
      ?.trim()
      .slice(2);
    return reason ? `${status} · ${reason}` : status;
  }
  const detail =
    lines.length === 1 ? `output: ${lines[0]}` : `${size} · click to expand`;
  return `${status} · ${detail}`;
}

function color(call: Item) {
  return call.interrupted ? "warning" : call.failed ? "error" : "muted";
}
