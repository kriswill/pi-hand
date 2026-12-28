import type { Client, Reply } from "./client.ts";

import type {
  RpcSessionState,
  RpcResponse,
} from "@earendil-works/pi-coding-agent";
import { pressureNotice, pressureWatch } from "./pressure.ts";
import { shortIds } from "./resume.ts";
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
    const { tracing } = this.client.session;
    if (tracing) {
      void tracing.then(() => this.show(command));
      return;
    }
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
    const { config, ui, chat, session } = this.client;
    if (this.statusRequest && e.id === this.statusRequest.id) {
      const { state: snapshot, command } = this.statusRequest;
      this.statusRequest = undefined;
      if (
        snapshot &&
        snapshot.sessionId === e.data.sessionId &&
        snapshot.sessionId === session.state?.sessionId
      ) {
        chat.addChild(
          statusPanel(
            command,
            snapshot,
            e.data,
            session.profile,
            session.skills,
            {
              id:
                snapshot.sessionFile &&
                shortIds(config.cwd)(snapshot.sessionId),
              origin: session.origin,
            },
          ),
        );
        ui.scrollToBottom();
      } else {
        chat.note("Session changed. Retry /status.", true);
      }
    }
    this.sample(e);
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
