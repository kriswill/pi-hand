import type { Conversation } from "./view.ts";

// After a switch to a busy session, a live result may answer a call that comes
// only with the history. That ends with the first live response, which brings
// its own calls. A second result for the same call is a real conflict.
export class EarlierCalls {
  private seen?: Set<string>;
  expect() {
    this.seen = new Set();
  }
  end() {
    this.seen = undefined;
  }
  // Until then, a picture can only belong to such a call too.
  get waiting() {
    return !!this.seen;
  }
  // Whether the result was shown as such.
  answer(chat: Conversation, id: string) {
    if (!this.seen || this.seen.has(id)) {
      return false;
    }
    this.seen.add(id);
    chat.note("Result of an earlier call · history not loaded yet");
    return true;
  }
}
