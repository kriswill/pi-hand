import type { Client, Reply } from "./client.ts";

import type {
  RpcSessionState,
  RpcResponse,
} from "@earendil-works/pi-coding-agent";
import { existsSync } from "node:fs";
import { pressureNotice, pressureWatch } from "./pressure.ts";
import { shortIds } from "./resume.ts";
import { findOrigin } from "./session-file.ts";
import { statusPanel } from "./status.ts";

export class SessionStats {
  readonly pressure = pressureWatch();
  private usageRequest?: string;
  private usageTimer?: ReturnType<typeof setTimeout>;
  private statusRequest?: {
    command: "/status" | "/usage";
    id?: string;
    state?: RpcSessionState;
  };

  constructor(private readonly client: Client) {}
  cancelStatus() {
    this.statusRequest = undefined;
  }

  failure(id?: string) {
    if (id === this.statusRequest?.id) {
      this.cancelStatus();
    }
  }

  show(command: "/status" | "/usage") {
    this.statusRequest = {
      command,
      id: this.client.api.send({ type: "get_state" }),
    };
  }

  cancel() {
    clearTimeout(this.usageTimer);
    this.usageTimer = undefined;
    this.usageRequest = undefined;
    this.pressure.cancel();
  }

  requestUsage() {
    const { api } = this.client;
    this.usageRequest = api.send({ type: "get_session_stats" });
    return this.usageRequest;
  }
  // Pi accounts for persisted messages, not streamed text deltas. Coalesce
  // bursts (parallel tool results) without polling or rebuilding the chat.
  schedule() {
    const { session } = this.client;
    if (this.usageTimer || session.closing || !session.ready) {
      return;
    }
    this.usageTimer = setTimeout(() => {
      this.usageTimer = undefined;
      if (session.ready && !session.closing) {
        this.requestUsage();
      }
    }, 40);
  }

  capture(e: Extract<RpcResponse, { success: false }> | Reply<"get_state">) {
    if (this.statusRequest && e.id === this.statusRequest.id) {
      if (!e.success) {
        this.cancelStatus();
        this.client.chat.note(e.error, true);
        return true;
      }
      this.statusRequest = {
        ...this.statusRequest,
        state: e.data,
        id: this.requestUsage(),
      };
      return true;
    }
    return false;
  }

  receive(e: Reply<"get_session_stats">) {
    if (this.statusRequest && e.id === this.statusRequest.id) {
      const { state, command } = this.statusRequest;
      this.statusRequest = undefined;
      void this.panel(command, e.data, state);
    }
    this.sample(e);
  }
  private async panel(
    command: "/status" | "/usage",
    stats: Reply<"get_session_stats">["data"],
    state?: RpcSessionState,
  ) {
    const { config, ui, chat, session, redraw } = this.client;
    const file = state?.sessionFile;
    const origin =
      file && existsSync(file)
        ? await findOrigin(config.cwd, file).catch(() => undefined)
        : session.origin;
    if (
      state?.sessionId === stats.sessionId &&
      state.sessionId === session.state?.sessionId
    ) {
      const id = file && shortIds(config.cwd)(state.sessionId);
      const { profile, skills } = session;
      chat.addChild(
        statusPanel(command, state, stats, profile, skills, { id, origin }),
      );
      ui.scrollToBottom();
    } else {
      chat.note("Session changed. Retry /status.", true);
    }
    redraw();
  }
  private sample(e: Reply<"get_session_stats">) {
    const { chat, run, menu, session } = this.client;
    if (session.state?.sessionId === e.data.sessionId) {
      const percent = e.data.contextUsage?.percent ?? null;
      if (e.id && e.id === this.usageRequest) {
        session.usage = percent;
      }
      if (
        session.ready &&
        !run.busy &&
        !session.closing &&
        this.pressure.sample(e.data.sessionId, e.id, percent) &&
        percent !== null
      ) {
        chat.addChild(
          pressureNotice(
            percent,
            menu.items.some((item) => item.name === "context" && !item.source),
          ),
        );
      }
    }
  }
}
