import type { JsonAgentSessionEvent } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { purpose, splitReceipt, outcome } from "../src/intent.ts";
import { localText } from "../src/context/browser.ts";
import { branch, indent, paint, rail } from "./view-style.ts";
import { syntaxLines } from "./syntax.ts";
import type { Call } from "./view-tools.ts";

type Item = Call & { status?: string; done?: boolean; clipped?: boolean };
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
    return (width: number, open: boolean) => render(call, width, open);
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
    call.clipped = receipt?.clipped;
    call.output = localText(receipt?.output ?? text);
    call.failed = failed;
    call.status =
      failed && call.status
        ? call.status
        : outcome(failed, call.output, receipt);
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
}
function render(call: Item, width: number, open: boolean) {
  const room = width - 4;
  const icon = call.failed
    ? paint("error", "✗")
    : call.output !== undefined
      ? paint("success", "✓")
      : paint("accent", "…");
  const title = `${icon} ${call.label}`;
  const rows = [rail];
  const lines = open
    ? wrapTextWithAnsi(title, room)
    : [truncateToWidth(title, room)];
  for (const [i, line] of lines.entries()) {
    rows.push((i ? indent : branch) + line);
  }
  appendDetails(rows, call, room, open);
  return rows;
}
function appendDetails(
  rows: Array<string>,
  call: Item,
  room: number,
  open: boolean,
) {
  const state =
    call.status ?? (call.done ? "Finished · awaiting result" : "Running…");
  if (!open && !call.failed) {
    if (
      (call.done && !call.status) ||
      call.clipped ||
      (!call.output && call.status)
    ) {
      rows.push(indent + truncateToWidth(state, room));
    }
    return;
  }
  appendInput(rows, call, room, open);
  appendBody(rows, call, room, open);
  const end = paint(call.failed ? "error" : "muted", `╰ ${state}`);
  for (const line of wrapTextWithAnsi(end, room)) {
    rows.push(indent + line);
  }
}
function appendInput(
  rows: Array<string>,
  call: Item,
  room: number,
  open: boolean,
) {
  const command = localText(call.command);
  const input = open
    ? wrapTextWithAnsi(
        paint("accent", "$ ") + syntaxLines(command, "bash").join("\n"),
        room,
      )
    : [truncateToWidth("$ " + command.replaceAll(/\s+/gu, " "), room)];
  for (const line of input) {
    rows.push(indent + line);
  }
}
function appendBody(
  rows: Array<string>,
  call: Item,
  room: number,
  open: boolean,
) {
  if (call.output) {
    const body = wrapTextWithAnsi(call.output, Math.max(2, room - 2));
    if (!open && body.length > 3) {
      rows.push(indent + truncateToWidth("… click for full output", room));
    }
    for (const line of open ? body : folded(body, call)) {
      rows.push(indent + paint("muted", (room >= 4 ? "│ " : "") + line));
    }
  }
}

// Keep validation diagnostics ahead of Pi's potentially very large argument
// dump. Preview selection never determines whether the command ran.
function folded(body: Array<string>, call: Item) {
  return call.status === "Not executed" ||
    call.output?.startsWith("Validation failed for tool ")
    ? body.slice(0, 3)
    : body.slice(-3);
}
