import { isKeyRelease, isKeyRepeat, matchesKey } from "@earendil-works/pi-tui";
import { pressed } from "./queue-layout.ts";

const sends = ["ctrl+q", "alt+enter", "enter"] as const;
type Send = (typeof sends)[number];
const names = {
  "ctrl+q": "Ctrl+Q",
  "alt+enter": "Alt+Enter",
  enter: "Enter",
} as const;
const sendKey = (data: string) => sends.find((key) => matchesKey(data, key));

// A key that sent a prompt may still be down when the prompt comes back, and
// some terminals do not mark its repeats. So it sends again only after another
// key or its own release, never after a delay.
export class HeldKeys {
  private last?: Send;
  private refused?: Send;
  private told = false;
  constructor(
    private readonly note: (text: string) => void,
    // The composer has the keyboard, so a send key would send.
    private readonly composing: () => boolean,
  ) {}
  // The draft is back in the composer.
  returned() {
    this.refused = this.last;
    this.told = false;
  }
  // Sees every key first. True if this one must do nothing.
  blocks(data: string) {
    const key = sendKey(data);
    if (isKeyRelease(data)) {
      const letter = this.last === "ctrl+q" && matchesKey(data, "q");
      if (key === this.last || letter) {
        this.last = this.refused = undefined;
      }
      return false;
    }
    if (key && key === this.refused && this.composing()) {
      this.tell(names[key]);
      return true;
    }
    if (pressed(data) && !(key && isKeyRepeat(data))) {
      this.last = key;
      this.refused = undefined;
    }
    return false;
  }
  private tell(name: string) {
    if (!this.told) {
      this.told = true;
      this.note(
        `${name} ignored while it may still be down. Press another key first, then ${name}.`,
      );
    }
  }
}
