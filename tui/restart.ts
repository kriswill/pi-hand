import { reloadPlan } from "./launch.ts";
import { interruption } from "./interruption.ts";
import type { Client } from "./client.ts";
import type { RpcSessionState } from "@earendil-works/pi-coding-agent";
import { noModel } from "./login.ts";
import type { Drafts } from "./drafts.ts";
import type { ModelControls } from "./model-controls.ts";
import { continuation, handoffKey } from "./dev-handoff.ts";
import { liveReload, ReloadDraft } from "./reload.ts";
import { checkoutLauncher } from "./platform.ts";
import { root } from "./layout.ts";
import { answerName } from "../src/config/trusted.ts";

export function readBoot() {
  const reloadStarted = Number(process.env.PI_HAND_RELOAD_STARTED);
  delete process.env.PI_HAND_RELOAD_STARTED;
  const incoming = process.env.PI_HAND_RELOAD_HANDOFF;
  delete process.env.PI_HAND_RELOAD_HANDOFF;
  const reloadId = process.env.PI_HAND_RELOAD_ID;
  delete process.env.PI_HAND_RELOAD_ID;
  return { reloadStarted, incoming, reloadId };
}

export class Restart {
  readonly late = new ReloadDraft();
  readonly reload?: ReturnType<typeof liveReload>;
  restarting?: RpcSessionState;
  restoredMark?: string;
  private restartAt?: number;
  private outgoing?: string;
  constructor(
    private readonly client: Client,
    private readonly drafts: Drafts,
    private readonly models: ModelControls,
    readonly boot: ReturnType<typeof readBoot>,
    private readonly startup: ReloadDraft | undefined,
    exit: () => void,
  ) {
    const { config, session, api, redraw, devHandoff, chat, status } = client;
    this.reload = config.devReload
      ? liveReload(root, {
          idle: () => !this.blocker(),
          current: () => session.state?.sessionId,
          probe: () => api.send({ type: "get_state" }),
          redraw,
          warn: (text) => {
            devHandoff?.reset();
            chat.note(text, true);
          },
          restart: (snapshot) => {
            if (this.trustedDev(snapshot.sessionId)) {
              this.outgoing = devHandoff?.take(snapshot);
            }
            this.restartAt = Date.now();
            this.restarting = snapshot;
            status("working");
            exit();
          },
        })
      : undefined;
  }

  private trustedDev(sessionId: string) {
    const grant = this.client.session.trustedSession;
    return grant?.id === sessionId && grant.cwd === this.client.config.cwd;
  }

  private blocker() {
    return (
      interruption("reload", this.client, this.drafts) ??
      (this.models.pending ? "wait for model" : undefined)
    );
  }
  heldDraft = () => {
    const { dialog, session } = this.client;
    if (session.closing) {
      return this.restarting ? this.late : undefined;
    }
    if (session.firstSync && !session.syncFailed && !dialog.active) {
      return this.startup;
    }
    return undefined;
  };

  pending() {
    const reason = this.reload?.pending;
    if (!reason) {
      return;
    }
    const hint = this.blocker();
    return { reason, hint: hint === "wait for run" ? undefined : hint };
  }

  restoreInput() {
    const { chat } = this.client;
    if (this.startup?.text) {
      if (this.boot.incoming || this.startup.cancelledHandoff) {
        chat.note("Dev handoff cancelled by incoming text.");
      }
      const restored = this.drafts.restore({ text: this.startup.text });
      this.startup.text = "";
      if (restored) {
        chat.note(
          "Input received during reload. Unsent draft: review or edit before sending.",
        );
      }
      this.boot.incoming = undefined;
    }
    if (this.startup && !this.boot.reloadId) {
      this.reload?.request("Deferred restart");
    }
    if (this.reload && this.boot.reloadId) {
      chat.reloaded(
        this.boot.reloadId !== "empty",
        Date.now() - this.boot.reloadStarted,
      );
      const key = this.boot.incoming;
      this.boot.incoming = undefined;
      this.boot.reloadId = undefined;
      if (key) {
        this.continueTask(key);
      }
      this.restoredMark = undefined;
    }
  }

  private idleForHandoff() {
    const { run, editor, dialog, session } = this.client;
    return (
      !run.busy &&
      !session.closing &&
      !dialog.active &&
      !editor.getText() &&
      !session.syncFailed &&
      !this.drafts.paste.active &&
      !this.drafts.readingClipboard &&
      !this.drafts.pictures.count &&
      !this.reload?.pending
    );
  }
  private continueTask(key: string) {
    const { api, chat, session } = this.client;
    if (
      session.state &&
      this.trustedDev(session.state.sessionId) &&
      key === handoffKey(session.state, this.restoredMark) &&
      !session.state.isStreaming &&
      !session.state.isCompacting &&
      !session.state.pendingMessageCount &&
      this.idleForHandoff() &&
      !this.models.failed &&
      !noModel(session.state.model)
    ) {
      if (!api.send({ type: "prompt", message: continuation })) {
        chat.note("Could not submit dev handoff.", true);
      }
    } else {
      chat.note(
        "Dev handoff skipped. Check the restored session before continuing.",
        true,
      );
    }
  }

  finish() {
    const { config } = this.client;
    // Only replace this process after Pi and the terminal shut down successfully.
    if (this.restarting && checkoutLauncher) {
      const { args, id } = reloadPlan(config, this.restarting);
      // Input raced the final idle check. Reconnect to the verified session
      // with this frontend, keeping the draft out of argv, env and disk. Retry
      // the actual frontend replacement only after the draft is resolved.
      if (this.late.text) {
        this.late.cancelledHandoff = !!this.outgoing;
        return { reconnect: args, draft: this.late, id };
      }
      if (process.platform === "win32") {
        if (!process.send) {
          throw Error("Missing dev launcher IPC channel.");
        }
        process.send({
          args,
          id,
          handoff: this.outgoing,
          trust: process.env[answerName],
          restartAt: this.restartAt,
        });
        process.disconnect?.();
        return;
      }
      if (!process.execve) {
        throw Error("Restart unavailable.");
      }
      process.execve(
        process.execPath,
        [process.execPath, "--no-env-file", checkoutLauncher, ...args],
        {
          ...process.env,
          PI_HAND_RELOAD_ID: id,
          PI_HAND_RELOAD_STARTED: String(this.restartAt),
          PI_HAND_RELOAD_HANDOFF: this.outgoing ?? "",
        },
      );
      throw Error("Could not restart the dev launcher.");
    }
    return undefined;
  }
}
