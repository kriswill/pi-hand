import { interruption } from "./interruption.ts";
import { historyFailed } from "../src/context/inspector.ts";
import type { Client, Controls, Reply } from "./client.ts";

import { unchanged } from "./sessions.ts";
import type { Target } from "./sessions.ts";
import { handoffMark } from "./dev-handoff.ts";
import { catalog } from "./commands.ts";
import { header } from "./screen.ts";
import { noModel, setupHint } from "./login.ts";
import type { RpcResponse } from "@earendil-works/pi-coding-agent";

export class SessionSync {
  constructor(
    private readonly client: Client,
    private readonly controls: Omit<Controls, "actions" | "exit">,
    private readonly signedIn?: boolean,
  ) {}
  private readonly outstanding = new Map<string, string>();
  private replayPending = false;
  private closed?: string;
  private replacing?: string;
  private approved = false;

  private block(paste = false) {
    const { drafts, models, stats } = this.controls;
    const { menu, session } = this.client;
    if (!paste) {
      drafts.cancelPaste();
    }
    models.cancelPicker();
    menu.dismiss();
    stats.cancelStatus();
    session.ready = false;
    session.syncFailed = false;
  }

  replace(target: "new_session" | "clone" | Target) {
    const { api, session } = this.client;
    const reason = interruption("resume", this.client, this.controls.drafts);
    if (reason || this.client.editor.getText()) {
      this.client.chat.note(switchHint(reason), true);
      return false;
    }
    this.client.editor.forgetSurface();
    this.block();
    this.controls.stats.cancel();
    this.outstanding.clear();
    session.syncing = undefined;
    session.switching = typeof target === "string" ? undefined : target;
    this.approved = true;
    this.replacing = api.send(
      typeof target === "string"
        ? { type: target }
        : { type: "switch_session", sessionPath: target.path },
    );
    return true;
  }

  // Pi has just opened another session, and what is on screen belongs to the one
  // before. The note waits, because verifying the session clears the chat.
  leave() {
    this.closed ??= this.client.dialog.leaveContext();
  }
  // An awaited extension command can start a different session's run long
  // before its handled reply. Reuse refresh ownership and stale-reply checks.
  checkCommandOwner() {
    const { session } = this.client;
    if (session.commandPending) {
      session.checkingOwner = true;
      this.refresh(true);
    }
  }

  refresh(block = false) {
    if (this.replacing || (!block && this.client.session.syncFailed)) {
      return;
    }
    const { api, session } = this.client;
    this.controls.stats.cancel();
    this.outstanding.clear();
    // Nothing goes to Pi while the history loads: an extension may have opened
    // another session, and Pi's commands name none. A paste is only ours.
    const replay = this.replayPending && !this.client.run.busy;
    if (block || replay) {
      this.block(!block);
    }
    session.syncing = api.send({ type: "get_state" });
  }

  private verify(e: Reply<"get_state">) {
    const { restart } = this.controls;
    const { config, session } = this.client;
    if (
      session.firstSync &&
      config.resumeId &&
      config.resumeId !== e.data.sessionId
    ) {
      throw Error("Resume stopped: Pi opened a different session.");
    }
    if (
      restart.reload &&
      session.firstSync &&
      restart.boot.reloadId &&
      restart.boot.reloadId !== "empty" &&
      e.data.sessionId !== restart.boot.reloadId
    ) {
      throw Error("Reload stopped: Pi opened a different session.");
    }
    this.verifySwitch(e);
  }
  private verifySwitch(e: Reply<"get_state">) {
    const { session } = this.client;
    if (session.switching) {
      if (
        session.switching.id !== e.data.sessionId ||
        session.switching.path !== e.data.sessionFile ||
        !unchanged(session.switching)
      ) {
        throw Error(
          "Session changed during switch. Reopen a verified session.",
        );
      }
      session.switching = undefined;
    }
  }

  private state(e: Reply<"get_state">) {
    const { drafts, models, stats } = this.controls;
    const { api, edit, checkpoint, devHandoff, session } = this.client;

    this.verify(e);
    if (models.restore(e.data)) {
      return;
    }
    const changed = session.state?.sessionId !== e.data.sessionId;
    if (changed) {
      session.awaitingHistory = true;
      // A busy replacement defers replay, but the prior transcript and its
      // actions must retire as soon as the new owner is verified.
      this.client.chat.clear();
      this.client.run.earlier.expect();
      header(this.client);
      devHandoff?.reset();
      checkpoint?.clear();
      drafts.changeSession(e.data.sessionId, this.approved);
      this.client.run.queued = 0;
      session.usage = null;
      session.observedSession = undefined;
      edit.finish();
      stats.pressure.reset();
    }
    if (this.closed) {
      drafts.announce("history", this.closed);
      this.closed = undefined;
    }
    session.checkingOwner = false;
    this.approved = false;
    session.state = e.data;
    stats.pressure.link(e.data.sessionId, e.id, stats.requestUsage());
    if (session.awaitingHistory || !session.ready) {
      session.ready &&= !changed;
      for (const type of ["get_messages", "get_commands"] as const) {
        const id = api.send({ type });
        if (!id) {
          this.failedRefresh();
          return;
        }
        this.outstanding.set(type, id);
      }
    }
  }

  private messages(e: Reply<"get_messages">) {
    const { restart } = this.controls;
    const { edit, chat, run, session } = this.client;
    // Pi state can already contain a result still awaiting an extension's
    // message_end replacement. Never publish that snapshot over a live run.
    // Settlement refreshes from current state; retain no message or ID credit.
    if (run.busy) {
      this.replayPending = true;
      return;
    }
    this.replayPending = false;
    if (session.firstSync && restart.boot.incoming) {
      restart.restoredMark = handoffMark(e.data.messages.at(-1));
    }
    run.reconcile(e.data.messages, session.awaitingHistory, () => {
      edit.finish();
      chat.clear();
      header(this.client);
    });
    if (session.awaitingHistory) {
      this.controls.drafts.reportSwitch();
    }
    session.awaitingHistory = false;
  }

  private complete() {
    const { models, playback, restart } = this.controls;
    const { scripted, chat, run, status, session } = this.client;
    if (session.awaitingHistory) {
      // A run holds back the history, not the user. The session is verified and
      // its commands are known. A first sync still has a reload's input to place.
      session.ready = !session.firstSync;
      return;
    }
    session.ready = true;
    status(run.busy ? "working" : "idle");
    if (session.firstSync && !scripted) {
      session.firstSync = false;
      restart.restoreInput();
      models.report();
      if (this.signedIn === false) {
        chat.note(
          "Sign-in cancelled or incomplete. Retry /login or use /model to check existing models.",
        );
      }
      if (noModel(session.state?.model)) {
        chat.note(setupHint);
      } else if (this.signedIn) {
        chat.note(
          "Pi setup finished. Use /model to choose a model and /status to check your selection.",
        );
      }
    }
    playback.ready();
  }

  private failure(e: Extract<RpcResponse, { success: false }>) {
    const { models, playback, stats } = this.controls;
    const { chat, session } = this.client;
    if (models.failure(e.id)) {
      this.refresh(true);
    }
    stats.failure(e.id);
    chat.note(e.error, true);
    if (e.command === "switch_session") {
      session.switching = undefined;
    }
    if (e.command === "new_session") {
      playback.playSample = false;
    }
    if (["new_session", "clone", "switch_session"].includes(e.command)) {
      this.refresh(true);
    }
  }

  private failedRefresh() {
    this.outstanding.clear();
    this.client.session.ready = false;
    this.client.session.syncFailed = true;
    this.client.chat.note(
      "Session refresh failed. Enter /sync to retry or /exit to quit.",
      true,
    );
  }

  // Check ownership before changing the transcript, command catalog or readiness.
  response(e: RpcResponse) {
    const part = e.command === "get_commands" || e.command === "get_messages";
    if (e.command === "get_state") {
      const handled = this.stateReply(e);
      if (handled !== undefined) {
        return handled;
      }
    } else if (part) {
      if (!e.id || this.outstanding.get(e.command) !== e.id) {
        return false;
      }
      this.outstanding.delete(e.command);
    } else if (["new_session", "clone", "switch_session"].includes(e.command)) {
      if (!e.id || e.id !== this.replacing) {
        return false;
      }
      this.replacing = undefined;
    }
    return this.applyReply(e, part);
  }
  private stateReply(
    e: Extract<RpcResponse, { success: false }> | Reply<"get_state">,
  ) {
    const { restart, stats } = this.controls;
    const { session } = this.client;
    if (restart.reload?.response(e.id, e.success ? e.data : undefined)) {
      return false;
    }
    if (stats.capture(e)) {
      return true;
    }
    if (!e.id || e.id !== session.syncing) {
      return false;
    }
    session.syncing = undefined;
    return undefined;
  }
  private applyReply(e: RpcResponse, part: boolean) {
    const { session } = this.client;
    const { drafts } = this.controls;
    // The command ended while a History page was still expected.
    if (e.command === "prompt" && this.client.dialog.discardHistory()) {
      this.client.chat.note(historyFailed);
    }
    drafts.acknowledge(e.id, e.success);
    if (!e.success) {
      this.failure(e);
      const needed = !session.ready || session.awaitingHistory;
      if (needed && (part || e.command === "get_state")) {
        this.failedRefresh();
      }
    } else {
      this.success(e);
      if (part && !this.outstanding.size) {
        this.complete();
      }
    }
    this.finishSetting(e);
    return true;
  }

  private finishSetting(e: RpcResponse) {
    const { session } = this.client;
    if (session.setting && session.setting === e.id) {
      session.setting = undefined;
    }
  }
  private success(e: Extract<RpcResponse, { success: true }>) {
    const { restart, stats } = this.controls;
    const { menu, canRecover, session } = this.client;
    switch (e.command) {
      case "prompt":
        if (e.data.disposition === "handled") {
          this.refresh(true);
        }
        break;
      case "get_state":
        return this.state(e);
      case "get_session_stats":
        return stats.receive(e);
      case "get_messages":
        return this.messages(e);
      case "get_commands": {
        menu.items = catalog(e.data.commands, canRecover(), !!restart.reload);
        session.skills = e.data.commands.filter(
          (c) => c.source === "skill",
        ).length;
        break;
      }
      default:
        return this.mutation(e);
    }
  }
  private mutation(e: Extract<RpcResponse, { success: true }>) {
    const { models } = this.controls;
    switch (e.command) {
      case "get_available_models":
        return models.models(e);
      case "get_available_thinking_levels":
        return models.levels(e);
      case "set_model":
      case "set_thinking_level": {
        const result =
          e.command === "set_model" ? models.selected(e) : models.effort(e);
        if (result !== "pending") {
          this.refresh(result === "restore");
        }
        break;
      }
      default:
        return this.sessionResult(e);
    }
  }
  private sessionResult(e: Extract<RpcResponse, { success: true }>) {
    const { playback } = this.controls;
    const { chat, session } = this.client;
    switch (e.command) {
      case "set_session_name":
        chat.note("Session renamed.");
        this.refresh();
        break;
      case "clone":
        this.refresh(true);
        break;
      case "new_session":
        if (e.data.cancelled) {
          playback.playSample = false;
        }
        this.refresh(true);
        break;
      case "switch_session":
        if (e.data.cancelled) {
          session.switching = undefined;
          chat.note("Session switch cancelled.");
        }
        this.refresh(true);
        break;
      default:
        // Other Pi events and replies have no effect on this controller.
        return;
    }
  }
}

function switchHint(reason?: ReturnType<typeof interruption>) {
  switch (reason) {
    case "resolve checkpoint":
      return "Use /discard to forget the checkpoint before switching.";
    case "recover draft":
      return "Use /recover to resolve held drafts before switching. Detach any staged images first.";
    case "detach images":
      return "Send the staged images or use /detach before switching.";
    default:
      return `Before switching: ${reason ?? "clear draft"}.`;
  }
}
