import { questionTitle } from "../src/question.ts";
import {
  draftProgress,
  historyClosed,
  historyFailed,
} from "../src/context/inspector.ts";
import type { Edit } from "../src/client-channel.ts";
import type { Client, Controls } from "./client.ts";
import type {
  RpcResponse,
  RpcExtensionUIRequest,
  JsonAgentSessionEvent,
} from "@earendil-works/pi-coding-agent";
import { clean } from "./view.ts";
import { showKey, shownPicture } from "../src/show-image.ts";
import { readStatus } from "../src/client-channel.ts";
import { editLine, ModelReceipt } from "./edit-stage.ts";
import type { Event } from "./rpc.ts";
import { QueueHold } from "./queue-hold.ts";
import type { SessionSync } from "./session-sync.ts";

export class Events {
  // Without a waiting list, nothing ever waits.
  private readonly hold: QueueHold;
  constructor(
    private readonly client: Client,
    private readonly controls: Omit<Controls, "models" | "actions" | "exit">,
    private readonly sync: SessionSync,
  ) {
    this.hold = controls.queue?.handoff.hold ?? new QueueHold(client);
  }
  receive(e: Event) {
    const { queue } = this.controls;
    const { arrival } = this.hold;
    if (this.hold.receive(e)) {
      this.follow(this.hold.session, arrival !== this.hold.arrival);
      if (queue) {
        queue.observe(undefined);
      } else {
        this.hold.tell(false);
      }
      this.client.redraw();
    } else {
      queue?.receive(e);
      this.dispatch(e);
    }
  }
  // An extension can open another session at any time, and Pi does not say so.
  // Nothing may go there before the client has left the old one.
  private follow(id: string | undefined, arrived: boolean) {
    const { state } = this.client.session;
    if (id && state && id !== state.sessionId) {
      if (arrived) {
        this.sync.leave();
      }
      this.sync.refresh(true);
    }
  }
  private dispatch(e: Event) {
    const { playback } = this.controls;
    if (this.previewEvent(e)) {
      return;
    }
    const { redraw, clock, chat, run, dialog, session } = this.client;
    if (e.type === "extension_error") {
      chat.note(`Extension error (${e.event}): ${e.error}`, true);
    } else if (e.type === "response") {
      if (!this.response(e)) {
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
    this.controls.queue?.observe(
      e.type === "agent_settled" ? e.aborted : undefined,
    );
    clock(run.working && !dialog.active && !session.closing);
    session.settled?.();
    redraw();
  }

  // False if nothing here waited for it.
  private response(e: RpcResponse) {
    const { client } = this;
    const { run, session } = client;
    if (
      e.command === "prompt" &&
      e.success &&
      e.data.disposition === "started"
    ) {
      run.starting = true;
    }
    return (
      session.shell.receive(client, e, () => this.controls.stats.schedule()) ||
      session.compaction.receive(client, e) ||
      this.sync.response(e)
    );
  }

  private previewEvent(e: Event) {
    if (e.type === "agent_settled") {
      this.client.presentation.show?.();
    }
    if (e.type !== "extension_ui_request") {
      return false;
    }
    const { presentation } = this.client;
    if (e.method === "input") {
      return presentation.request?.(e.id, e.title, e.placeholder) ?? false;
    }
    if (e.method !== "setStatus") {
      return false;
    }
    if (e.statusKey === "pi-hand:drive-answer") {
      presentation.request?.(e.id, e.statusKey);
      return true;
    }
    if (e.statusKey === "pi-hand:drive-frame") {
      presentation.show?.(e.statusText);
      return true;
    }
    return false;
  }
  private extension(e: RpcExtensionUIRequest) {
    const { drafts } = this.controls;
    const { edit, editor, dialog, status } = this.client;
    switch (e.method) {
      case "notify":
        this.notify(e);
        break;
      case "setStatus":
        return this.extensionStatus(e);
      case "setWidget":
        this.widget(e);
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
        this.client.presentation.show?.();
        dialog.ask(e);
        status("blocked");
        break;
    }
  }

  private notify(e: Extract<RpcExtensionUIRequest, { method: "notify" }>) {
    const { chat, dialog } = this.client;
    if ([historyClosed, historyFailed].includes(e.message)) {
      // Pi has said it, so the client does not.
      dialog.discardHistory();
    }
    if (this.controls.playback.saved(e.message) && e.notifyType === "info") {
      chat.modelSaved("Demo · Trace kept in history.");
    } else if (
      e.notifyType === "info" &&
      e.message.startsWith("Model context saved: ")
    ) {
      chat.modelSaved(e.message);
    } else {
      chat.note(e.message, e.notifyType === "error");
    }
  }

  private extensionStatus(
    e: Extract<RpcExtensionUIRequest, { method: "setStatus" }>,
  ) {
    const { session } = this.client;

    if ([draftProgress, questionTitle].includes(e.statusKey)) {
      this.client.dialog.finishDraft(e.statusText, e.statusKey);
      return;
    }
    if (e.statusKey === showKey) {
      this.showPicture(e.statusText);
      return;
    }
    const signal = readStatus(e.statusKey, e.statusText);
    if (signal) {
      this.signal(signal);
    } else if (e.statusKey !== "pi-hand") {
      if (e.statusText) {
        session.statuses.set(e.statusKey, e.statusText);
      } else {
        session.statuses.delete(e.statusKey);
      }
    }
  }

  private signal(signal: NonNullable<ReturnType<typeof readStatus>>) {
    const { session } = this.client;
    switch (signal.kind) {
      case "announced":
      case "over":
        return;
      case "unsent":
        return this.controls.drafts.returned();
      case "reload":
        return this.requestReload(signal.value);
      case "workspace":
        session.trustedSession = signal.value;
        break;
      case "edit":
        return this.displayEdit(signal.value);
      default:
        session.profile[signal.kind] = signal.value;
    }
  }

  private showPicture(data?: string) {
    const { session, run, chat } = this.client;
    if (run.busy && !run.earlier.waiting && !session.closing) {
      const pic = shownPicture(data, session.state?.sessionId);
      if (pic) {
        chat.picture(pic);
      }
    }
  }
  private displayEdit(event?: Edit) {
    const { terminal, edit, chat, dialog, session } = this.client;
    if (!event || session.closing) {
      return;
    }
    if (!dialog.active) {
      edit.play(event, terminal.columns, terminal.rows);
    }
    if (event.actor === "model") {
      chat.modelEdit(new ModelReceipt(event, () => edit.showing(event)));
      return;
    }
    chat.edit((width) => (edit.showing(event) ? [] : [editLine(event, width)]));
  }
  private agent(e: JsonAgentSessionEvent) {
    const { playback, restart, stats } = this.controls;
    const { run, status, devHandoff, session } = this.client;

    this.observeSession(e);
    playback.observe(e);
    if (e.type === "message_end") {
      devHandoff?.observe(e.message);
      stats.schedule();
    }
    session.compaction.observe(this.client, e);
    const outcome = run.event(e);
    this.activity(e);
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
  private activity(e: JsonAgentSessionEvent) {
    const { status, run } = this.client;
    const { stats } = this.controls;
    if (e.type === "entry_appended" && e.entry.type === "usage") {
      stats.schedule();
    }
    if (e.type === "agent_start") {
      stats.pressure.cancel();
      this.sync.checkCommandOwner();
      status("working");
    }
    if (e.type === "compaction_start") {
      status("working");
    }
    if (e.type === "compaction_end" && !run.working) {
      status(e.errorMessage ? "error" : "done");
    }
    if (e.type === "compaction_end" && !e.errorMessage && !e.aborted) {
      stats.pressure.reset();
      stats.schedule();
    }
  }
  private widget(e: Extract<RpcExtensionUIRequest, { method: "setWidget" }>) {
    const { session } = this.client;
    if (e.widgetLines?.length) {
      session.widgets.set(e.widgetKey, {
        below: e.widgetPlacement === "belowEditor",
        rows: e.widgetLines.flatMap((line) => clean(line).split("\n")),
      });
    } else {
      session.widgets.delete(e.widgetKey);
    }
  }
  private requestReload(id?: string) {
    const { restart } = this.controls;
    const { run, session } = this.client;
    if (
      restart.reload &&
      run.busy &&
      session.state &&
      id === session.state.sessionId
    ) {
      restart.reload.request("Model requested reload");
    }
  }
  private observeSession(e: JsonAgentSessionEvent) {
    const { edit, session } = this.client;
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
    if (e.type === "agent_settled" && session.state) {
      session.state.isStreaming = false;
    }
    if (e.type === "agent_settled" && e.aborted) {
      edit.finish();
    }
  }
}
