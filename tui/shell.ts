import type { Source } from "./copy.ts";
import { exclusive } from "./interruption.ts";
import { selectShell } from "./shell-selector.ts";
import type { RpcResponse } from "@earendil-works/pi-coding-agent";
import type { Client, Reply } from "./client.ts";
import type { Conversation } from "./view.ts";
import { clean, paint } from "./view.ts";
import { outputDivider } from "./view-style.ts";
import { commandInk } from "./syntax.ts";
import { shellInk } from "./shell-prompt.ts";
import { wrapTextWithAnsi } from "@earendil-works/pi-tui";

type Command = { command: string; excludeFromContext?: boolean };
export function shellAction(input: string) {
  const excludeFromContext = input.startsWith("!!");
  const command = input.slice(excludeFromContext ? 2 : 1).trim();
  return command
    ? ({ kind: "shell", command, excludeFromContext } as const)
    : ({
        kind: "error",
        message:
          "Use !command for Bash or !!command to exclude it from model context.",
      } as const);
}
export type Result = Reply<"bash">["data"] & Command;

function receipt(
  result: Result,
  width: number,
  command: string,
  outputRow: (row: number) => void,
) {
  const {
    excludeFromContext,
    output,
    exitCode,
    cancelled,
    truncated,
    fullOutputPath,
    fullOutputError,
  } = result;
  const indent = width >= 16 ? "     " : "";
  const detail = (text: string, tone: "muted" | "error" | "success") =>
    wrapTextWithAnsi(clean(text), Math.max(1, width - indent.length)).map(
      (line) => indent + paint(tone, line),
    );
  const prefix = excludeFromContext ? "!!" : "!";
  const rows = wrapTextWithAnsi(
    shellInk(prefix + " ") + command,
    Math.max(1, width),
  );
  if (output) {
    outputRow(rows.length + 1);
    rows.push(
      indent + outputDivider(width - indent.length),
      ...detail(output.replace(/\n$/, ""), "muted"),
    );
  }
  if (truncated) {
    rows.push(
      ...detail(
        `Output truncated · ${fullOutputPath ?? fullOutputError ?? "full output unavailable"}`,
        "muted",
      ),
    );
  }
  const status = cancelled ? "Cancelled" : `exit ${exitCode ?? "unknown"}`;
  rows.push(
    ...detail(status, cancelled || exitCode !== 0 ? "error" : "success"),
  );
  return rows;
}

function operatorInk(source: string, prefixWidth: number) {
  const selector = /^[a-z][\w-]*: */i.exec(source)?.[0] ?? "";
  if (selector && !/^(?:ba)?sh:/i.test(selector)) {
    return () => shellInk(source);
  }
  const body = commandInk(source.slice(selector.length), "bash", prefixWidth);
  return () => (selector ? shellInk(selector) : "") + body();
}

export function shellResult(
  chat: Conversation,
  result: Result,
  origin: "live" | "history",
) {
  const source = clean(result.command);
  const command = operatorInk(source, result.excludeFromContext ? 3 : 2);
  const input: Source = { kind: "Command", value: result.command };
  const output: Source = { kind: "Output", value: result.output };
  chat.edit((width, mark) => {
    mark(0, input);
    return receipt(result, width, command(), (row) => mark(row, output));
  }, true);
  if (result.excludeFromContext) {
    chat.note(
      "Not sent to the model. Pi can still save this command and output locally.",
    );
  } else if (origin === "live") {
    chat.note(
      "The model will see this output with your next message (!! runs without sharing).",
    );
  }
}

// Operator commands are neither agent turns nor tool calls. Only the matching
// bash reply releases the slot, including after an abort acknowledgement.
export class Shell {
  private pending?: Command & { id: string; shell: string; script: string };
  get running() {
    return !!this.pending;
  }
  get hint() {
    const privacy = this.pending?.excludeFromContext
      ? " · excluded from model context"
      : "";
    return `Running ${this.pending?.shell ?? "Bash"} · Esc to cancel${privacy}`;
  }
  start(client: Client, action: Command, text: string) {
    const { api, run, editor, chat, scripted, ui } = client;
    if (scripted || exclusive(client) || run.queued) {
      editor.setText(text);
      chat.note(
        scripted
          ? "Shell commands are unavailable in the demo."
          : "Wait for the current operation before starting a shell.",
        true,
      );
      return;
    }
    const { command, excludeFromContext } = action;
    const selected = selectShell(command);
    if (selected.error !== undefined) {
      editor.setText(text);
      chat.note(selected.error, true);
      return;
    }
    const id = api.send({
      type: "bash",
      command: selected.command,
      excludeFromContext,
    });
    if (!id) {
      editor.setText(text);
      chat.note("Unable to send shell command.", true);
      return;
    }
    this.pending = {
      id,
      command,
      excludeFromContext,
      script: selected.command,
      shell: selected.shell,
    };
    if (!excludeFromContext) {
      editor.addToHistory(text);
    }
    ui.scrollToBottom();
    client.status("working");
  }
  receive(client: Client, e: RpcResponse, refreshUsage: () => void) {
    if (e.command !== "bash") {
      return false;
    }
    const current = this.pending;
    if (current && current.id === e.id) {
      this.pending = undefined;
      client.status(client.run.busy ? "working" : "idle");
      if (e.success) {
        client.session.observedSession = client.session.state?.sessionId;
        client.run.shell({ ...current, ...e.data }, current.script);
        if (!current.excludeFromContext) {
          refreshUsage();
        }
      } else {
        client.chat.note(e.error, true);
      }
    }
    return true;
  }
}
