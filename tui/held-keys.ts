import { isKeyRelease, isKeyRepeat, matchesKey } from "@earendil-works/pi-tui";
import { pressed } from "./queue-layout.ts";

// Ctrl+Q may still be down when Pi refuses its prompt and the prompt comes
// back, and some terminals do not mark repeats. So it queues again only after
// another key or its own release, never after a delay. Enter may always try
// again: each try is refused, and once one is accepted the editor is empty.
export class HeldKeys {
  private down = false;
  private refused = false;
  private told = false;
  constructor(
    private readonly note: (text: string) => void,
    // The composer has the keyboard, and Ctrl+Q queues.
    private readonly queues: () => boolean,
  ) {}
  // The draft is back in the composer.
  returned() {
    this.refused = this.down;
    this.told = false;
  }
  // Sees every key first. True if this one must do nothing.
  blocks(data: string) {
    const key = matchesKey(data, "ctrl+q");
    if (isKeyRelease(data)) {
      // Ctrl may go up first.
      if (key || matchesKey(data, "q")) {
        this.down = this.refused = false;
      }
      return false;
    }
    if (key && this.refused && this.queues()) {
      this.tell();
      return true;
    }
    if (pressed(data) && !(key && isKeyRepeat(data))) {
      this.down = key;
      this.refused = false;
    }
    return false;
  }
  private tell() {
    if (!this.told) {
      this.told = true;
      this.note(
        "Ctrl+Q ignored while it may still be down. Press another key first, then Ctrl+Q.",
      );
    }
  }
}
