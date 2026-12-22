import { createHash } from "node:crypto";
import type {
  JsonAgentSessionEvent,
  RpcSessionState,
} from "@earendil-works/pi-coding-agent";

type Message = Extract<
  JsonAgentSessionEvent,
  { type: "message_end" }
>["message"];

// The assistant's note stays in its original role in the saved transcript. Never
// copy it (or a previous user prompt, command or attachment) into a new prompt.
export const continuationText =
  "Verify the restart first. Address each outstanding task in the preceding handoff against its acceptance criteria. Report what you directly verified, any verification gaps and any blockers. Do not repeat completed actions or request another automatic continuation.";

export const continuation = `[pi-hand dev reload] ${continuationText}`;

export function isHandoff(message?: Message) {
  if (message?.role !== "assistant" || message.stopReason !== "stop") {
    return false;
  }
  const text = message.content.find((part) => part.type === "text")?.text;
  return !!text && /^Handoff after reload:\s*\S/.test(text);
}

export function handoffMark(message?: Message) {
  if (!isHandoff(message)) {
    return;
  }
  return createHash("sha256").update(JSON.stringify(message)).digest("hex");
}

// Only a fingerprint crosses exec/IPC. Recompute from Pi's restored branch,
// never by searching an old session file for instructions.
export function handoffKey(state: RpcSessionState, mark?: string) {
  if (!mark || !state.sessionFile || !state.messageCount || !state.model) {
    return;
  }
  return createHash("sha256")
    .update(
      JSON.stringify([
        state.sessionId,
        state.sessionFile,
        state.messageCount,
        state.model.provider,
        state.model.id,
        mark,
      ]),
    )
    .digest("hex");
}

// A user-submitted task can grant one continuation. The synthetic continuation
// never goes through the editor, so its own reply cannot arm another restart.
export class DevHandoff {
  private armed = false;
  private mark?: string;
  private expires = 0;

  reset(arm = false) {
    this.armed = arm;
    this.mark = undefined;
    this.expires = 0;
  }

  observe(message: Message) {
    if (this.armed) {
      this.mark = handoffMark(message);
    }
  }

  settle(success: boolean, now = performance.now()) {
    if (!this.armed || !success || !this.mark) {
      return this.reset();
    }
    this.armed = false;
    this.expires = now + 5 * 60_000;
  }

  take(state: RpcSessionState, now = performance.now()) {
    const key = now < this.expires ? handoffKey(state, this.mark) : undefined;
    this.reset();
    return key;
  }
}
