import { selectShell } from "./shell-selector.ts";
import type { RpcResponse } from "@earendil-works/pi-coding-agent";
import type { Client, Reply } from "./client.ts";
import type { Conversation } from "./view.ts";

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
function label({ command, excludeFromContext }: Command) {
  return excludeFromContext
    ? `!! ${command} · excluded from model context`
    : `! ${command}`;
}
export function shellResult(
  chat: Conversation,
  result: Reply<"bash">["data"] & Command,
) {
  const {
    output,
    exitCode,
    cancelled,
    truncated,
    fullOutputPath,
    fullOutputError,
  } = result;
  chat.note(label(result));
  if (output) {
    chat.note(output.replace(/\n$/, ""));
  }
  if (truncated) {
    chat.note(
      `Output truncated · ${fullOutputPath ?? fullOutputError ?? "full output unavailable"}`,
    );
  }
  const status = cancelled ? "Cancelled" : `Exit ${exitCode ?? "unknown"}`;
  chat.note(status, cancelled || exitCode !== 0);
}

// Operator commands are neither agent turns nor tool calls. Only the matching
// bash reply releases the slot, including after an abort acknowledgement.
export class Shell {
  private pending?: Command & { id: string; shell: string };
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
    if (scripted || run.busy || run.compacting || run.queued || this.running) {
      editor.setText(text);
      chat.note(
        scripted
          ? "Shell commands are unavailable in the demo."
          : "Wait for the current run before starting a shell.",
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
    this.pending = { id, command, excludeFromContext, shell: selected.shell };
    if (!excludeFromContext) {
      editor.addToHistory(text);
    }
    ui.scrollToBottom();
    client.status("working");
  }
  receive(client: Client, e: RpcResponse) {
    if (e.command !== "bash") {
      return false;
    }
    const current = this.pending;
    if (current && current.id === e.id) {
      this.pending = undefined;
      client.status(client.run.busy ? "working" : "idle");
      if (e.success) {
        client.session.observedSession = client.session.state?.sessionId;
        shellResult(client.chat, { ...current, ...e.data });
      } else {
        client.chat.note(e.error, true);
      }
    }
    return true;
  }
}
