import { readStatus } from "../src/client-channel.ts";
import type { Client } from "./client.ts";
import type { Event } from "./rpc.ts";

// While prompts wait, the model may not change its own context. The bundled
// extension asks Pi whether any do, and Pi cannot see the ones held here. So
// tell the extension before Pi's queue is emptied, until none is left here.
export class QueueHold {
  private token?: string;
  private request?: string;
  private confirmed = false;
  // Commands without a reply. Nothing else in the client may react to them.
  private readonly sent = new Set<string>();
  constructor(private readonly client: Client) {}

  // Whether the extension knows. Undefined if it will not.
  take() {
    if (!this.token) {
      const token = crypto.randomUUID();
      this.request = this.send("hold", token);
      this.token = this.request && token;
    }
    return this.token ? this.confirmed : undefined;
  }
  // The extension forgets its holds as a session starts. One that is still on
  // its way may reach the new session.
  leave() {
    if (this.confirmed) {
      this.token = undefined;
    }
    this.release();
  }
  release() {
    if (this.token) {
      this.send("release", this.token);
    }
    this.token = this.request = undefined;
    this.confirmed = false;
  }
  private send(what: "hold" | "release", token: string) {
    // Without the command, Pi would send this text to the model.
    const { menu, api } = this.client;
    if (!menu.items.some(({ name }) => name === "hand")) {
      return;
    }
    const id = api.send({ type: "prompt", message: `/hand ${what} ${token}` });
    if (id) {
      this.sent.add(id);
    }
    return id;
  }
  // "refused" if Pi answered and the extension did not. True for any other
  // event that is only about a hold.
  receive(e: Event) {
    if (e.type === "extension_ui_request" && e.method === "setStatus") {
      const signal = readStatus(e.statusKey, e.statusText);
      if (signal?.kind !== "held") {
        return false;
      }
      this.confirmed ||= !!signal.value && signal.value === this.token;
      return true;
    }
    if (e.type !== "response" || !e.id || !this.sent.delete(e.id)) {
      return false;
    }
    return e.id === this.request && !this.confirmed ? "refused" : true;
  }
}
