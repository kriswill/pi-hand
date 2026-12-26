import type { TuiMouseEvent } from "@earendil-works/pi-tui";
import { oneLine } from "./queue-layout.ts";
import type { QueueEdit, WaitingQueue } from "./waiting.ts";

type Click = Pick<TuiMouseEvent, "x" | "y" | "clickCount">;

// Done may release only what was on screen when the key or button went down.
export class Seen {
  private drawn = -1;
  private pressed = -1;
  private refused?: Click;
  // Edits replace the staged rows without advancing the owner version.
  private rows?: QueueEdit["rows"];
  private readonly initial: number;
  keepCompact = false;
  constructor(
    private readonly queue: WaitingQueue,
    private readonly edit: QueueEdit,
  ) {
    this.initial = edit.rows.length;
  }
  get late() {
    return Math.max(0, this.queue.count - this.initial);
  }
  compact(
    valid: boolean,
    panel: { unseen: boolean; edited: boolean },
    width: number,
  ) {
    this.hide();
    if (!valid) {
      return " Queue held";
    }
    const line = oneLine(
      panel.unseen,
      panel.edited,
      this.late && this.queue.count,
      this.queue.blocked,
      width,
    );
    if (!line.keep) {
      this.draw();
    }
    this.keepCompact = line.keep;
    return line.text;
  }
  hide() {
    this.drawn = this.pressed = -1;
  }
  full(editing: boolean) {
    this.keepCompact = false;
    if (editing) {
      this.hide();
    } else {
      this.draw();
    }
  }
  private draw() {
    const { rows } = this.edit;
    if (this.rows !== rows) {
      this.pressed = -1;
    }
    this.rows = rows;
    this.drawn = this.queue.version;
  }
  press() {
    this.pressed = this.drawn;
  }
  allows(click?: Click) {
    const { rows } = this.edit;
    const { version } = this.queue;
    const current =
      (!this.late && !click) ||
      (rows === this.rows && version === (click ? this.pressed : this.drawn));
    this.refused = current ? undefined : click;
    return current;
  }
  // Later clicks of a refused burst, even a cell away, are not a new decision.
  // pi-tui counts 1, 2, 3 and then starts again at 1 without a pause.
  repeats(click: Click) {
    const last = this.refused;
    if (!last) {
      return false;
    }
    const drift = Math.max(
      Math.abs(click.x - last.x),
      Math.abs(click.y - last.y),
    );
    const again =
      (click.clickCount ?? 1) > 1 ||
      drift === 1 ||
      (drift === 0 && last.clickCount === 3);
    this.refused = again ? click : undefined;
    return again;
  }
}
