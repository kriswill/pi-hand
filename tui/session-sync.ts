import type { Client, Controls, Reply } from "./client.ts";

import { unchanged } from "./sessions.ts";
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
  private outstanding = new Set<string>();
  private changedSession = false;
  refresh(block = false) {
    const { drafts, models, stats } = this.controls;
    const { api, menu, session } = this.client;
    stats.cancel();
    if (block) {
      drafts.cancelPaste();
      models.cancelPicker();
      menu.dismiss();
      stats.cancelStatus();
      session.ready = false;
      session.syncFailed = false;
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
    )
      throw Error("Resume stopped: Pi opened a different session.");
    if (
      restart.reload &&
      session.firstSync &&
      restart.boot.reloadId &&
      restart.boot.reloadId !== "empty" &&
      e.data.sessionId !== restart.boot.reloadId
    )
      throw Error("Reload stopped: Pi opened a different session.");
    if (session.switching) {
      if (
        session.switching.id !== e.data.sessionId ||
        session.switching.path !== e.data.sessionFile ||
        !unchanged(session.switching)
      )
        throw Error(
          "Session changed during switch. Reopen a verified session.",
        );
      session.switching = undefined;
    }
  }

  private state(e: Reply<"get_state">) {
    const { drafts, models, stats } = this.controls;
    const { api, edit, checkpoint, devHandoff, session } = this.client;
    if (stats.capture(e)) return;
    if (e.id !== session.syncing) return;
    session.syncing = undefined;
    this.verify(e);
    if (models.restore(e.data)) return;
    const changed = session.state?.sessionId !== e.data.sessionId;
    if (changed) {
      devHandoff?.reset();
      checkpoint?.clear();
      drafts.cancelPaste();
      session.usage = null;
      session.observedSession = undefined;
      edit.finish();
      stats.pressure.reset();
    }
    session.state = e.data;
    stats.pressure.link(e.data.sessionId, e.id, stats.requestUsage());
    this.changedSession ||= changed;
    if (this.changedSession || !session.ready) {
      session.ready = false;
      this.outstanding = new Set(["get_commands", "get_messages"]);
      api.send({ type: "get_messages" });
      api.send({ type: "get_commands" });
    }
  }

  private messages(e: Reply<"get_messages">) {
    const { drafts, restart } = this.controls;
    const { edit, chat, run, session } = this.client;
    if (session.firstSync && restart.boot.incoming)
      restart.restoredMark = handoffMark(e.data.messages.at(-1));
    run.reconcile(e.data.messages, this.changedSession, () => {
      run.queued = 0;
      drafts.clear();
      edit.finish();
      chat.clear();
      header(this.client);
    });
    this.changedSession = false;
  }

  private complete(command: string) {
    const { models, playback, restart } = this.controls;
    const { scripted, chat, run, status, session } = this.client;
    if (!this.outstanding.delete(command) || this.outstanding.size) return;
    session.ready = true;
    status(run.busy ? "working" : "idle");
    if (session.firstSync && !scripted) {
      session.firstSync = false;
      restart.restoreInput();
      models.report();
      if (this.signedIn === false)
        chat.note(
          "Sign-in cancelled or incomplete. Retry /login or use /model to check existing models.",
        );
      if (noModel(session.state?.model)) chat.note(setupHint);
      else if (this.signedIn)
        chat.note(
          "Pi setup finished. Use /model to choose a model and /status to check your selection.",
        );
    }
    playback.ready();
  }

  private failure(e: Extract<RpcResponse, { success: false }>) {
    const { models, playback, stats } = this.controls;
    const { chat, session } = this.client;
    if (models.failure(e.id)) this.refresh(true);
    stats.failure(e.id);
    chat.note(e.error, true);
    if (e.command === "switch_session") session.switching = undefined;
    if (e.command === "new_session") playback.playSample = false;
    if (["new_session", "clone", "switch_session"].includes(e.command))
      this.refresh(true);
    if (
      !session.ready &&
      ["get_state", "get_messages", "get_commands"].includes(e.command)
    ) {
      session.syncFailed = true;
      chat.note(
        "Session refresh failed. Enter /sync to retry or /exit to quit.",
        true,
      );
    }
  }

  response(e: RpcResponse) {
    const { drafts, restart } = this.controls;
    if (
      e.command === "get_state" &&
      restart.reload?.response(e.id, e.success ? e.data : undefined)
    )
      return false;
    drafts.acknowledge(e.id, e.success);
    if (!e.success) this.failure(e);
    else {
      this.success(e);
      this.complete(e.command);
    }
    return true;
  }

  private success(e: Extract<RpcResponse, { success: true }>) {
    const { models, playback, restart, stats } = this.controls;
    const { chat, menu, canRecover, session } = this.client;
    switch (e.command) {
      case "prompt":
        if (e.data.disposition === "handled") this.refresh(true);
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
      case "get_available_models":
        return models.models(e);
      case "get_available_thinking_levels":
        return models.levels(e);
      case "set_model":
      case "set_thinking_level": {
        const result =
          e.command === "set_model" ? models.selected(e) : models.effort(e);
        if (result !== "pending") this.refresh(result === "restore");
        break;
      }
      case "set_session_name":
        chat.note("Session renamed.");
        this.refresh();
        break;
      case "clone":
        this.refresh(true);
        break;
      case "new_session":
        if (e.data.cancelled) playback.playSample = false;
        this.refresh(true);
        break;
      case "switch_session":
        if (e.data.cancelled) {
          session.switching = undefined;
          chat.note("Session switch cancelled.");
        }
        this.refresh(true);
        break;
    }
  }
}
