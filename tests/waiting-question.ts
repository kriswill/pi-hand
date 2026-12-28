import { waitingTitle } from "../src/client-channel.ts";
import type { Event, connect } from "../tui/rpc.ts";

// The extension's standing question is not for the user. These clients hold no
// prompts, so the answer is always the same. True if it was that question.
export function saysNoneWaits(
  e: Event,
  rpc: Pick<ReturnType<typeof connect>, "send">,
) {
  if (
    e.type !== "extension_ui_request" ||
    e.method !== "input" ||
    e.title !== waitingTitle
  ) {
    return false;
  }
  if (!e.placeholder?.startsWith(`${waitingTitle} clear `)) {
    rpc.send({ type: "extension_ui_response", id: e.id, value: "clear" });
  }
  return true;
}
