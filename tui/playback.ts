import type { Outcome } from "./run.ts";
import type { Client } from "./client.ts";
import {
  opening,
  cleanup,
  repaired,
  followup,
  demoReview,
} from "./showcase.ts";
import { attachment } from "./input.ts";
import { root } from "./layout.ts";
import { join } from "node:path";
import type {
  JsonAgentSessionEvent,
  RpcExtensionUIRequest,
} from "@earendil-works/pi-coding-agent";

export class Playback {
  private handoff?: "repair" | "repaired" | "cleanup" | "compacted";
  private review?: ReturnType<typeof demoReview>;
  playSample: boolean;
  constructor(private readonly client: Client) {
    this.playSample = client.scripted;
  }

  cancel() {
    this.handoff = undefined;
  }

  saved(message: string) {
    return this.review?.saved(message);
  }

  ready() {
    const { api, ui } = this.client;
    if (!this.playSample) {
      return;
    }
    this.playSample = false;
    this.handoff = "repair";
    ui.scrollToBottom();
    api.send({
      type: "prompt",
      message: opening,
      images: [attachment(join(root, "tests/assets/checks.png"))],
    });
  }

  accept(e: RpcExtensionUIRequest) {
    const { scripted, api, run, dialog, session } = this.client;
    if (
      scripted &&
      this.handoff === "cleanup" &&
      this.review &&
      e.method === "input" &&
      this.review.accept(e.title, e.placeholder) &&
      run.busy &&
      !run.queued &&
      !session.closing &&
      !dialog.active
    ) {
      api.send({ type: "extension_ui_response", id: e.id, value: "yes" });
      return true;
    }
    return false;
  }

  observe(e: JsonAgentSessionEvent) {
    if (
      this.handoff === "cleanup" &&
      this.review &&
      e.type === "message_end" &&
      e.message.role === "toolResult" &&
      e.message.toolName === "bash" &&
      !e.message.isError &&
      e.message.content.length === 1 &&
      e.message.content[0]?.type === "text"
    ) {
      this.review.observe(e.message.content[0].text);
    }
  }

  advance(e: JsonAgentSessionEvent) {
    const { chat } = this.client;
    if (
      this.handoff === "repair" &&
      e.type === "message_end" &&
      e.message.role === "assistant" &&
      e.message.stopReason === "stop" &&
      e.message.content.some(
        (p) => p.type === "text" && p.text.endsWith(repaired),
      )
    ) {
      this.handoff = "repaired";
    }
    if (
      this.handoff === "cleanup" &&
      e.type === "compaction_end" &&
      e.reason === "threshold" &&
      e.result &&
      !e.aborted &&
      !e.errorMessage
    ) {
      chat.note(
        "◆ Context compacted · Pi saved a summary for the next request.",
      );
      this.handoff = "compacted";
    }
  }

  settle(outcome: Outcome) {
    const { scripted, api, run, session } = this.client;
    const next =
      outcome === "completed" && !session.closing && !run.queued
        ? this.handoff
        : undefined;
    this.handoff = undefined;
    this.review = undefined;
    if (scripted && next === "repaired") {
      this.review = demoReview();
      this.handoff = "cleanup";
      api.send({ type: "prompt", message: cleanup });
    } else if (next === "compacted") {
      api.send({
        type: "prompt",
        message: followup,
        images: [attachment(join(root, "tests/assets/footer.png"))],
      });
    }
  }
}
