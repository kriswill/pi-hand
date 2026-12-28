import { readStatus, waitingTitle } from "../src/client-channel.ts";
import type { Client } from "./client.ts";
import type { Event } from "./rpc.ts";

// The rest is the session ID, whatever Pi allows in one.
const shape = new RegExp(`^${waitingTitle} (new|waiting|clear) (.+)$`, "su");

// While prompts wait, the model may not change its own context. The bundled
// extension asks Pi whether any do, and Pi cannot see the ones held here. So
// the extension keeps one question open, and this answers it. An answer to a
// question that is gone goes nowhere.
export class QueueHold {
  private question?: string;
  // What the extension has noted. Unknown from an answer to its confirmation.
  private noted?: string;
  // The session of the instance that asks. None: nobody asks.
  session?: string;
  // The session that asked last, also while its extension is being replaced.
  latest?: string;
  // Counts sessions, so that one entered twice is not taken for the same visit.
  arrival = 0;
  // Pi is replacing the extension, and the new instance has not asked yet.
  ended = false;
  constructor(private readonly client: Client) {}

  // The extension asks, but has not noted yet that prompts wait. One that never
  // asked has no rules.
  get blocks() {
    return !!this.session && this.noted !== "waiting";
  }
  tell(waiting: boolean) {
    const value = waiting ? "waiting" : "clear";
    if (this.question && this.noted !== value) {
      const { question: id } = this;
      this.question = this.noted = undefined;
      this.client.api.send({ type: "extension_ui_response", id, value });
    }
  }
  // True if the event is only between this client and its extension.
  receive(e: Event) {
    if (e.type !== "extension_ui_request") {
      return false;
    }
    // Another extension may use the title. Its question goes to the user.
    const [, noted, session] =
      e.method === "input" && e.title === waitingTitle
        ? (shape.exec(e.placeholder ?? "") ?? [])
        : [];
    if (session) {
      this.noted = noted;
      this.session = session;
      if (session !== this.latest) {
        this.latest = session;
        this.arrival++;
      }
      this.question = e.id;
      this.ended = false;
      return true;
    }
    if (
      e.method === "setStatus" &&
      readStatus(e.statusKey, e.statusText)?.kind === "over"
    ) {
      this.question = this.noted = this.session = undefined;
      this.ended = true;
      return true;
    }
    return false;
  }
}
