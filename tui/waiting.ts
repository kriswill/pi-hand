import type { Attachment } from "./attachments.ts";

export type Lane = "steer" | "followUp";
export type WaitingInput = {
  readonly text: string;
  readonly lane: Lane;
  readonly pictures: ReadonlyArray<Attachment>;
  // What Pi receives for a template or skill. Other prompts send their text.
  readonly message?: string;
  // Queued by an extension. Pi returned only its text, already expanded.
  readonly foreign?: boolean;
};
export type WaitingItem = WaitingInput & { readonly id: number };
export type RunState = "active" | "finishing" | "stopped" | "closed";

// Only literal, editor-round-trippable prompts. Reclassification as a command
// or shell invocation after editing/withdrawal would change the user's intent.
function eligible(text: string) {
  return !!text.trim() && !/^\s*[!/]/u.test(text) && !/[\r\t]/u.test(text);
}

// Prompts taken back from Pi, and any typed while those wait. Pi's own queue
// holds everything else. No RPC submissions or wake-ups here.
export class WaitingQueue {
  private items: Array<WaitingItem> = [];
  private next = 1;
  private revision = 0;
  get version() {
    return this.revision;
  }
  private transaction?: QueueEdit;
  private state: RunState = "active";
  private lost = false;
  private held = false;
  constructor(private session = "") {}
  get sessionId() {
    return this.session;
  }
  // The client is in another session now. What waited belongs to the old one.
  leave(session: string) {
    const left = this.items;
    this.items = [];
    this.transaction = undefined;
    this.held = false;
    this.session = session;
    this.revision++;
    return left;
  }
  get count() {
    return this.items.length;
  }
  get available() {
    return !this.lost;
  }
  get paused() {
    return this.held || this.blocked;
  }
  // An open list, or one closed without its edits.
  get editing() {
    return this.held;
  }
  get status() {
    return this.state;
  }
  get blocked() {
    return this.state === "stopped" || this.state === "closed";
  }
  finish() {
    if (this.state === "active") {
      this.state = "finishing";
    }
  }
  stop() {
    this.state = "stopped";
  }
  // A new run releases what an earlier Stop held.
  resume() {
    if (this.state !== "closed") {
      this.state = "active";
    }
  }
  close() {
    this.state = "closed";
  }
  revoke() {
    this.lost = true;
    this.held = true;
    this.transaction = undefined;
  }
  // One that leads goes ahead of what a Stop left here.
  append(input: WaitingInput, leads = false) {
    if (
      !this.available ||
      (this.blocked && !leads) ||
      (input.message === undefined && !eligible(input.text))
    ) {
      return false;
    }
    this.revision++;
    const row = {
      ...input,
      id: this.next++,
      pictures: [...input.pictures],
    };
    if (leads) {
      this.items.unshift(row);
    } else {
      this.items.push(row);
    }
    return true;
  }
  // What Pi returned goes ahead of anything typed since. Keep it verbatim: it
  // was already accepted once.
  load(inputs: ReadonlyArray<WaitingInput & { id?: number }>, busy: boolean) {
    if (!this.count) {
      this.state = busy ? "active" : "finishing";
      this.held = false;
    }
    if (!this.count && inputs.every(({ id }) => id === undefined)) {
      this.next = 1;
    }
    const rows = inputs.map((input) => ({
      ...input,
      id: input.id ?? this.next++,
    }));
    this.items.unshift(...rows);
    this.revision++;
  }
  get first() {
    return this.items[0];
  }
  // Pi refused it, so it is first in line again.
  putBack(item: WaitingItem) {
    this.items.unshift(item);
    this.revision++;
  }
  // Only a still-owned item can be taken. Once taken it is absent from
  // snapshots. Without a lane, the next one in order.
  take(lane?: Lane) {
    if (this.paused || !this.available) {
      return;
    }
    const i = this.items.findIndex((row) => !lane || row.lane === lane);
    if (i >= 0) {
      this.revision++;
      return this.items.splice(i, 1)[0];
    }
    return;
  }
  withdraw() {
    if (
      this.available &&
      !this.transaction &&
      this.count === 1 &&
      !this.first?.foreign
    ) {
      this.held = false;
      this.revision++;
      return this.items.pop();
    }
    return;
  }
  begin() {
    if (!this.available || !this.count || this.transaction) {
      return;
    }
    this.revision++;
    this.held = true;
    const size = this.count;
    const edit: QueueEdit = new QueueEdit(this.items.slice(), (rows) => {
      if (this.transaction !== edit || !this.available) {
        return false;
      }
      // Arrivals during the hold are a locked suffix within their own lane.
      if (rows) {
        this.items = [...rows, ...this.items.slice(size)];
        this.held = false;
      }
      this.revision++;
      this.transaction = undefined;
      return true;
    });
    this.transaction = edit;
    return edit;
  }
}

export class QueueEdit {
  private staged: Array<WaitingItem>;
  private previous: Array<Array<WaitingItem>> = [];
  private ended = false;
  constructor(
    rows: Array<WaitingItem>,
    private readonly finish: (rows?: Array<WaitingItem>) => boolean,
  ) {
    this.staged = [
      ...rows.filter((x) => x.lane === "steer"),
      ...rows.filter((x) => x.lane === "followUp"),
    ];
  }
  get rows(): ReadonlyArray<WaitingItem> {
    return this.staged;
  }
  get changes() {
    return this.previous.length;
  }
  private replace(next: Array<WaitingItem>) {
    if (this.ended) {
      return false;
    }
    this.previous.push(this.staged);
    this.staged = next;
    return true;
  }
  undo() {
    if (this.ended) {
      return;
    }
    this.staged = this.previous.pop() ?? this.staged;
  }
  edit(id: number, text: string) {
    const row = this.staged.find((x) => x.id === id);
    if (!row || row.foreign) {
      return false;
    }
    // Saving without a change keeps a template or skill as it was.
    if (row.message !== undefined && text === row.text) {
      return true;
    }
    if (!eligible(text)) {
      return false;
    }
    const { message: _sent, ...plain } = row;
    return this.replace(
      this.staged.map((x) => (x.id === id ? { ...plain, text } : x)),
    );
  }
  remove(id: number) {
    const next = this.staged.filter((x) => x.id !== id);
    return next.length < this.staged.length && this.replace(next);
  }
  move(id: number, index: number) {
    const from = this.staged.findIndex((x) => x.id === id),
      row = this.staged[from];
    if (!row || from === index || row.lane !== this.staged[index]?.lane) {
      return false;
    }
    const next = this.staged.slice();
    next.splice(from, 1);
    next.splice(index, 0, row);
    return this.replace(next);
  }
  commit() {
    if (this.ended) {
      return false;
    }
    this.ended = true;
    return this.finish(this.staged);
  }
  abandon() {
    if (!this.ended) {
      this.ended = true;
      this.finish();
    }
  }
}
