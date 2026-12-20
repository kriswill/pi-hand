import type { Client, Controls } from "./client.ts";
import type {
  RpcExtensionUIRequest,
  JsonAgentSessionEvent,
} from "@earendil-works/pi-coding-agent";
import { clean } from "./view.ts";
import { decodeEdit, editLine } from "./edit-stage.ts";
import type { Event } from "./rpc.ts";
import type { SessionSync } from "./session-sync.ts";

export class Events {
  constructor(
    private readonly client: Client,
    private readonly controls: Omit<Controls, "models" | "actions" | "exit">,
    private readonly sync: SessionSync,
  ) {}
  receive(e: Event) {
    const { playback } = this.controls;
    const { redraw, clock, chat, run, dialog, session } = this.client;
    if (e.type === "extension_error") {
      chat.note(`Extension error (${e.event}): ${e.error}`, true);
    } else if (e.type === "response") {
      if (!this.sync.response(e)) {
        return;
      }
    } else if (e.type === "extension_ui_request") {
      if (playback.accept(e)) {
        return;
      }
      this.extension(e);
    } else {
      this.agent(e);
    }
    clock(run.busy && !dialog.active && !session.closing);
    redraw();
  }

  private extension(e: RpcExtensionUIRequest) {
    const { drafts, playback } = this.controls;
    const { edit, chat, editor, dialog, status, session } = this.client;
    switch (e.method) {
      case "notify":
        if (playback.saved(e.message) && e.notifyType === "info") {
          chat.note("Demo · Trace kept in history.");
        } else {
          chat.note(e.message, e.notifyType === "error");
        }
        break;
      case "setStatus":
        return this.extensionStatus(e);
      case "setWidget":
        if (e.widgetLines?.length) {
          session.widgets.set(e.widgetKey, {
            below: e.widgetPlacement === "belowEditor",
            rows: e.widgetLines.flatMap((line) => clean(line).split("\n")),
          });
        } else {
          session.widgets.delete(e.widgetKey);
        }
        break;
      case "setTitle":
        break;
      case "set_editor_text":
        if (
          !drafts.readingClipboard &&
          !drafts.paste.active &&
          !editor.getText()
        ) {
          editor.setText(e.text);
        }
        break;
      default:
        drafts.cancelPaste();
        edit.finish();
        dialog.ask(e);
        status("blocked");
        break;
    }
  }

  private extensionStatus(
    e: Extract<RpcExtensionUIRequest, { method: "setStatus" }>,
  ) {
    const { restart } = this.controls;
    const { terminal, edit, chat, run, dialog, session } = this.client;
    if (e.statusKey === "pi-hand:dev-reload") {
      if (
        restart.reload &&
        run.busy &&
        session.state &&
        e.statusText === session.state.sessionId
      ) {
        restart.reload.request("Model requested reload");
      }
    } else if (e.statusKey === "pi-hand:workspace") {
      session.trustedSession = e.statusText;
    } else if (e.statusKey === "pi-hand:edit-v1") {
      const event = decodeEdit(e.statusText);
      if (event && !session.closing) {
        if (!dialog.active) {
          edit.play(event, terminal.columns, terminal.rows);
        }
        chat.edit((width) =>
          edit.showing(event) ? [] : [editLine(event, width)],
        );
      }
    } else if (e.statusKey === "pi-hand:auth") {
      session.profile.auth = e.statusText;
    } else if (e.statusKey === "pi-hand:account") {
      session.profile.account = e.statusText;
    } else if (e.statusKey === "pi-hand:mcp") {
      session.profile.mcp = e.statusText;
    } else if (e.statusKey !== "pi-hand") {
      if (e.statusText) {
        session.statuses.set(e.statusKey, e.statusText);
      } else {
        session.statuses.delete(e.statusKey);
      }
    }
  }

  private agent(e: JsonAgentSessionEvent) {
    const { playback, restart, stats } = this.controls;
    const { edit, run, status, devHandoff, session } = this.client;
    // First-turn interruption can close RPC before the settled state refresh.
    if (
      session.ready &&
      e.type === "message_end" &&
      e.message.role === "user"
    ) {
      session.observedSession = session.state?.sessionId;
    }
    if (e.type === "thinking_level_changed" && session.state) {
      session.state.thinkingLevel = e.level;
    }
    if (e.type === "agent_settled" && e.aborted) {
      edit.finish();
    }
    playback.observe(e);
    if (e.type === "message_end") {
      devHandoff?.observe(e.message);
      stats.schedule();
    }
    const outcome = run.event(e);
    if (e.type === "agent_start") {
      stats.pressure.cancel();
      status("working");
    }
    if (e.type === "compaction_end" && !e.errorMessage && !e.aborted) {
      stats.pressure.reset();
      stats.schedule();
    }
    playback.advance(e);
    if (outcome) {
      devHandoff?.settle(
        outcome === "completed" && !!restart.reload?.pending && !run.queued,
      );
      playback.settle(outcome);
      status(outcome === "failed" ? "error" : "done");
      this.sync.refresh();
      if (outcome === "completed" || outcome === "truncated") {
        stats.pressure.settle(session.state?.sessionId, session.syncing);
      }
    }
  }
}
