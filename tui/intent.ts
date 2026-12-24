import { textSource } from "./copy.ts";
import type { Mark, Source } from "./copy.ts";
import type { JsonAgentSessionEvent } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { purpose, splitReceipt, outcome } from "../src/intent.ts";
import { localText } from "../src/context/browser.ts";
import { branch, indent, paint, rail } from "./view-style.ts";
import { syntaxLines } from "./syntax.ts";
import type { Call } from "./view-tools.ts";

type Item = Call & {
  done?: boolean;
  summary?: string;
  interrupted?: boolean;
};
// A distinct component per input. The live completion event can arrive before
// Pi publishes the ordered message; only the latter supplies durable output.
export class IntentCalls {
  // Keep answered cells until the response boundary: a later receipt can
  // invalidate a previously good match. Undefined reserves disputed IDs.
  private calls = new Map<string, Item | undefined>();
  constructor(private forget: (source: Source) => void) {}
  register(id: string, call: Item) {
    if (id && !this.calls.has(id)) {
      this.calls.set(id, call);
      return;
    }
    this.dispute(id);
    if (call.name === "bash") {
      missing(call, "Ambiguous ID");
    }
  }
  // A question is a Bash call rendered separately. Don't let a rejected
  // Bash result fall through to a different tool or a stale question.
  rejects(id: string, name: string, call: Call) {
    if (name === "bash") {
      return call.name !== "question" || this.calls.get(id) !== call;
    }
    return call.name === "question" || this.calls.get(id) !== call;
  }
  private dispute(id: string) {
    const call = this.calls.get(id);
    this.calls.set(id, undefined);
    if (call?.name !== "bash" && call?.name !== "question") {
      return;
    }
    if (call.outputCopy) {
      this.forget(call.outputCopy);
    }
    call.output = undefined;
    call.outputCopy = undefined;
    call.summary = undefined;
    missing(call, "Ambiguous ID");
  }
  add(id: string, call: Item, description: unknown) {
    call.label = purpose(description);
    this.register(id, call);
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
    const call = this.calls.get(toolCallId);
    if (call?.name === "bash" && call.output === undefined) {
      // Only a live Pi completion has this guarantee. An older saved result
      // can lack duration even when the command did run.
      if (failed && durationMs === undefined) {
        call.status = "Not executed";
      }
      call.done = true;
      call.failed = failed;
    }
  }
  result(
    id: string,
    name: string,
    text: string,
    failed: boolean,
    details: unknown,
  ) {
    const call = this.calls.get(id);
    if (call?.name !== "bash" && call?.name !== "question") {
      return false;
    }
    if (name !== "bash" || call.output !== undefined) {
      this.dispute(id);
      return false;
    }
    // Only the first receipt may fall through to the question renderer.
    if (call.name === "question") {
      return false;
    }
    this.attach(call, text, failed, details);
    return true;
  }
  private attach(call: Item, text: string, failed: boolean, details: unknown) {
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
  }
  // Replay can end partway through a response. Keep answered cells until
  // the next response boundary in case more receipts arrive incrementally.
  endReplay(status = "No completed result") {
    for (const [id, call] of this.calls) {
      if (call?.name === "bash" && call.output === undefined) {
        missing(call, status);
        this.calls.delete(id);
      }
    }
  }
  close(status?: string) {
    this.endReplay(status);
    this.calls.clear();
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
