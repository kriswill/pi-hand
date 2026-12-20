import type { SessionManager } from "@earendil-works/pi-coding-agent";
import { required } from "./required.ts";
export function branch(session: SessionManager, leaf = session.getLeafId()) {
  return required(session.createBranchedSession(required(leaf)));
}
export function firstAssistant(session: SessionManager) {
  return required(
    session
      .getBranch()
      .find((e) => e.type === "message" && e.message.role === "assistant"),
  );
}
