import {
  matchesKey,
  isKeyRepeat,
  truncateToWidth,
} from "@earendil-works/pi-tui";
import type { TUI, TuiMouseEvent } from "@earendil-works/pi-tui";
import { makeDialogEditor } from "./input.ts";
import {
  aroundCursor,
  arrivals,
  buttonRow,
  closing,
  details,
  detailView,
  dragHint,
  heading,
  listRow,
  minimumRows,
  motion,
  paused,
  phrases,
  shortcuts,
  title,
} from "./queue-layout.ts";
import type { Action, Hit, PanelHost as Host } from "./queue-layout.ts";
import { Seen } from "./queue-seen.ts";
import { paint } from "./view.ts";
import type { QueueEdit, WaitingItem, WaitingQueue } from "./waiting.ts";

export class QueuePanel {
  focused = false;
  // Paging keys belong to the inline editor, not the transcript above.
  readonly capturesViewportInput = true;
  private index = 0;
  private top = 0;
  private scroll = 0;
  private drag?: { id: number; to?: number };
  private inline?: ReturnType<typeof makeDialogEditor>;
  private hint = "";
  private escapeArmed = true;
  // Enter opened or saved an edit, and may still be down.
  private enterArmed = true;
  private hits: Array<Hit> = [];
  // What the last frame drew. Mouse input is only meaningful against this.
  private shown = { key: "", width: 0, rows: 0, height: 0 };
  private readonly seen: Seen;
  private listRows = 0;
  private detailRows = 0;
  constructor(
    private readonly ui: TUI,
    private readonly queue: WaitingQueue,
    readonly edit: QueueEdit,
    private readonly host: Host,
  ) {
    this.seen = new Seen(queue, edit);
  }
  interrupted() {
    const { current: row, inline } = this;
    return row && inline && { id: row.id, text: inline.getExpandedText() };
  }
  // As saved here, though not in the queue yet. The open editor wins.
  get texts() {
    const open = this.interrupted();
    const rows = this.edit.rows.map(({ id, text }) => [id, text] as const);
    return new Map(open ? [...rows, [open.id, open.text]] : rows);
  }
  restore(draft: { id: number; text: string }) {
    const i = this.edit.rows.findIndex((x) => x.id === draft.id);
    if (i < 0) {
      return;
    }
    this.index = i;
    this.change();
    this.inline?.setText(draft.text);
    this.hint = "Recovered · Enter save · Esc cancel";
  }
  private get current() {
    return this.edit.rows[this.index];
  }
  private select(index: number) {
    this.index = Math.max(0, Math.min(index, this.edit.rows.length - 1));
    this.scroll = 0;
  }
  private move(id: number, to: number) {
    if (this.edit.move(id, to)) {
      this.index = to;
    } else {
      this.hint = "Move within the same lane";
    }
  }
  private remove = () => {
    if (this.current) {
      this.edit.remove(this.current.id);
    }
    this.select(this.index);
  };
  private undo = () => {
    const id = this.current?.id;
    this.edit.undo();
    this.select(this.edit.rows.findIndex((x) => x.id === id));
  };
  private change = () => {
    const row = this.current;
    if (!row) {
      return;
    }
    if (row.foreign) {
      this.hint = "Queued by an extension · move or remove only";
      return;
    }
    if (this.inline) {
      const text = this.inline.getExpandedText();
      if (!this.edit.edit(row.id, text)) {
        this.hint = "Use plain prompt text";
        return;
      }
      this.inline = undefined;
      return;
    }
    const editor = makeDialogEditor(this.ui, () => "");
    editor.setText(row.text);
    editor.focused = true;
    this.seen.hide();
    this.inline = editor;
  };
  private cancel = () => {
    this.inline = undefined;
    this.drag = undefined;
  };
  get edited() {
    return !!(this.inline ?? this.edit.changes);
  }
  // One line shows neither an edit nor whether this Escape repeats the last.
  get unseen() {
    return this.edited || !this.escapeArmed;
  }
  // Reopening is deliberate, so Escape works normally again.
  reopen() {
    this.seen.hide();
    this.changed();
    this.escapeArmed = this.enterArmed = true;
    this.hint = this.inline ? "Recovered · Enter save · Esc cancel" : "";
  }
  private done = (click?: TuiMouseEvent) => {
    if (this.seen.allows(click)) {
      return this.host.done();
    }
    // Repeats of this press must not accept what the next frame shows.
    this.escapeArmed = false;
    this.hint = "Review · Done or ↓ then Esc";
  };
  private escape(data: string) {
    if (this.seen.keepCompact || (this.tiny() && this.unseen)) {
      this.host.keep();
      return;
    }
    if (!this.escapeArmed && data === "\u001b") {
      this.hint = "Click Done or select a row";
      return;
    }
    if (this.drag || this.inline) {
      this.escapeArmed = false;
      this.cancel();
    } else {
      this.done();
    }
  }
  // Too small to show a prompt and its actions. Only Escape works, and says so.
  private tiny(room = this.host.room(this.ui.terminal.columns)) {
    return room.height < minimumRows;
  }
  explain(text: string) {
    this.hint = text;
  }
  // The buttons on screen belong to the last frame. After a change, ignore the
  // mouse until the next one, or a fast second click presses the old button.
  private changed() {
    this.hits = [];
    this.shown = { key: "", width: 0, rows: 0, height: 0 };
  }
  key(data: string) {
    this.changed();
    this.hint = "";
    if (matchesKey(data, "escape")) {
      this.escape(data);
      return;
    }
    this.escapeArmed = true;
    const held = data === "\r" && !this.enterArmed;
    this.enterArmed = data !== "\r";
    if (this.drag || this.tiny()) {
      return;
    }
    // Without enhanced keys, Ctrl+J is a bare line feed that also matches
    // Enter. While editing text it must add a line, not save.
    if (matchesKey(data, "enter") && !(this.inline && data === "\n")) {
      if (!held) {
        this.change();
      }
      return;
    }
    if (this.inline) {
      this.inline.handleInput(data);
      return;
    }
    const step = motion(data);
    if (step && this.current) {
      this.move(this.current.id, this.index + step);
    } else {
      this.navigate(data);
    }
  }
  private navigate(key: string) {
    if (matchesKey(key, "up") || matchesKey(key, "k")) {
      this.select(this.index - 1);
    } else if (matchesKey(key, "down") || matchesKey(key, "j")) {
      this.select(this.index + 1);
    } else if (matchesKey(key, "home")) {
      this.select(0);
    } else if (matchesKey(key, "end")) {
      this.select(this.edit.rows.length - 1);
    } else if (!isKeyRepeat(key) && matchesKey(key, "delete")) {
      this.remove();
    } else if (matchesKey(key, "ctrl+z")) {
      this.undo();
    }
  }
  invalidate() {
    this.inline?.invalidate();
  }
  private get stopping(): Array<Action> {
    const { columns } = this.ui.terminal;
    return this.queue.blocked
      ? []
      : [{ label: "Stop", x: columns - 6, act: this.host.stop }];
  }
  // Undo and Stop fit on one row. Otherwise Undo starts a second row.
  private get wide() {
    return this.ui.terminal.columns >= 37;
  }
  // Offer only what would do something now. Done stands apart from Edit and
  // Remove, and from Save and Cancel, which are drawn above their columns.
  private listActions(y: number) {
    const item = this.current
      ? [
          { label: "Edit", x: 1, act: this.change },
          { label: "Remove", x: 8, act: this.remove },
        ]
      : [];
    const row = [...item, { label: "Done", x: 17, act: this.done }];
    const undo = { label: "Undo", x: 24, act: this.undo };
    const extra = this.edit.changes ? [undo] : [];
    if (this.wide || !extra.length) {
      return [buttonRow([...row, ...extra, ...this.stopping], y)];
    }
    return [
      buttonRow(row, y),
      buttonRow([{ ...undo, x: 1 }, ...this.stopping], y + 1),
    ];
  }
  // The queue count is drawn on the last of these two rows while the list is
  // closed. Neither holds a button, so repeating the click that opened the
  // list, even a cell away, does nothing.
  private captions(width: number) {
    const { inline, edit, queue } = this;
    const { late } = this.seen;
    const more =
      late && !inline
        ? arrivals(late, queue.blocked, width)
        : shortcuts(!!inline, edit, width);
    return [paint("muted", this.caption(width)), more];
  }
  private caption(width: number) {
    if (this.hint) {
      return truncateToWidth(` ${this.hint}`, width);
    }
    if (this.inline) {
      return phrases(["Enter save", "Esc cancel edit"], width);
    }
    if (this.drag) {
      return dragHint(this.edit, this.index, this.drag.to, width);
    }
    const item = this.current ? ["Enter edit", "Del remove"] : [];
    const position = width < 40 ? this.position() : "";
    const place = position ? [position] : [];
    const left = this.edit.rows.length + this.seen.late;
    const close = closing(left, this.queue.blocked, width);
    return phrases([close, ...place, ...item], width);
  }
  private header(width: number) {
    const { blocked, status } = this.queue;
    if (this.inline && this.current) {
      return heading(
        [
          `Editing ${width < 40 ? `#${this.current.id}` : title(this.current)}`,
          blocked ? "queue held" : "queue paused",
        ],
        "",
        width,
      );
    }
    const { late } = this.seen,
      { changes } = this.edit;
    return heading(
      [
        ...paused(blocked, status === "finishing", width),
        ...(changes ? [`${changes} edit${changes === 1 ? "" : "s"}`] : []),
        ...(late ? [`+${late} held`] : []),
      ],
      width < 40 ? "" : this.position(),
      width,
    );
  }
  // Shown only when some rows are out of view.
  private position() {
    const { length } = this.edit.rows;
    return this.listRows < length ? `${this.index + 1}/${length}` : "";
  }
  private row(item: WaitingItem, i: number, width: number) {
    const chosen = this.index === i;
    const target = this.drag?.to === i;
    const drop = i < this.index ? "↑" : "↓";
    return listRow(item, target ? drop : chosen ? "›" : " ", width);
  }
  private detail(width: number) {
    if (!this.current || !this.detailRows) {
      return [];
    }
    const lines = details(this.current, width);
    const last = Math.max(0, lines.length - this.detailRows);
    this.scroll = Math.max(0, Math.min(this.scroll, last));
    return detailView(lines, this.scroll, this.detailRows, width);
  }
  private list(width: number, room: number) {
    const items = this.edit.rows;
    if (!items.length) {
      this.listRows = this.detailRows = 0;
      return [
        this.seen.late ? " All listed prompts removed" : " No prompts left",
      ];
    }
    const wanted = Math.max(
      ...items.map((item) => details(item, width).length),
    );
    const reserve = Math.min(wanted, Math.floor((room - 1) / 2));
    this.listRows = Math.max(1, Math.min(items.length, room - reserve));
    this.detailRows = Math.min(wanted, room - this.listRows);
    this.top = Math.max(
      0,
      Math.min(
        this.index,
        Math.max(this.index - this.listRows + 1, this.top),
        items.length - this.listRows,
      ),
    );
    return [
      ...items
        .slice(this.top, this.top + this.listRows)
        .map((item, i) => this.row(item, this.top + i, width)),
      ...this.detail(width),
    ];
  }
  private composeList(width: number, available: number) {
    const bar = this.listActions(0).length;
    // Leave about half the screen for the conversation when possible.
    const half = 1 + Math.max(6, Math.floor(this.ui.terminal.rows / 2));
    const body = this.list(width, Math.min(available, half) - 3 - bar);
    const actions = this.listActions(1 + body.length);
    this.hits = actions.flatMap(({ hits }) => hits);
    return [
      paint("accent", this.header(width)),
      ...body,
      ...actions.map(({ row }) => paint("accent", row)),
      ...this.captions(width),
    ];
  }
  // The buttons sit above the text. After Save the same place shows a prompt
  // or the heading, so repeated or drifting clicks cannot reach Done.
  private composeEdit(
    editor: NonNullable<typeof this.inline>,
    width: number,
    available: number,
  ) {
    const rows = editor.render(width);
    const [top = "", bottom = ""] = [rows[0], rows.at(-1)];
    const view = aroundCursor(rows.slice(1, -1), available - 5);
    const above = view.above || top.includes("↑");
    const below = view.below || bottom.includes("↓");
    const bar = buttonRow(
      [
        { label: "Save", x: 1, act: this.change },
        // The second row of list buttons would put Remove right below.
        { label: "Cancel", x: this.wide ? 8 : 24, act: this.cancel },
      ],
      1,
      above ? `${" ".repeat(this.wide ? 18 : 9)}↑ more` : "",
    );
    const rule = `──${below ? " ↓ more " : ""}`.padEnd(
      width - (this.stopping.length ? 7 : 0),
      "─",
    );
    const foot = buttonRow(this.stopping, 2 + view.rows.length, rule);
    this.hits = [...bar.hits, ...foot.hits];
    return [
      paint("accent", this.header(width)),
      paint("accent", bar.row),
      ...view.rows,
      paint("accent", foot.row),
      ...this.captions(width),
    ];
  }
  private compose(width: number, available: number) {
    return this.inline
      ? this.composeEdit(this.inline, width, available)
      : this.composeList(width, available);
  }
  render(width: number) {
    const room = this.host.room(width),
      { rows: height } = this.ui.terminal;
    if (!this.host.valid() || this.tiny(room)) {
      this.drag = undefined;
      this.changed();
      const text = this.seen.compact(this.host.valid(), this, width);
      return [paint("accent", text)];
    }
    let rows = this.compose(width, room.height);
    const key = [width, height, room.below, rows.length].join(":");
    // The rows moved under a held pointer. Drop the gesture, not the edits.
    if (this.drag && this.shown.key !== key) {
      this.drag = undefined;
      rows = this.compose(width, room.height);
    }
    this.shown = { key, width, rows: height, height: rows.length };
    this.seen.full(!!this.inline);
    return rows;
  }
  handleMouse(e: TuiMouseEvent) {
    const { width, rows, height } = this.shown;
    const { columns, rows: screen } = this.ui.terminal;
    if (
      this.host.valid() &&
      width === columns &&
      rows === screen &&
      e.width === width &&
      e.height === height
    ) {
      this.mouse(e);
    } else {
      this.drag = undefined;
    }
    return { handled: true, capture: !!this.drag, render: true };
  }
  private mouse(e: TuiMouseEvent) {
    this.hint = "";
    if (e.type === "press") {
      this.escapeArmed = this.enterArmed = true;
      this.seen.press();
    }
    if (e.type === "click") {
      this.click(e);
    } else if (!this.inline) {
      if (e.type === "wheel") {
        this.wheel(e);
      } else {
        this.pointer(e);
      }
    }
  }
  private click(e: TuiMouseEvent) {
    if (e.button === "left") {
      const hit = this.hits.find(
        (h) => e.y === h.y && e.x >= h.left && e.x < h.right,
      );
      if (hit && !this.seen.repeats(e)) {
        this.changed();
        hit.act(e);
      }
    }
  }
  private wheel(e: TuiMouseEvent) {
    const step = Math.sign(e.wheelDelta ?? 0);
    const first = 1 + this.listRows;
    this.drag = undefined;
    if (e.y >= first && e.y < first + this.detailRows) {
      this.scroll += step;
    } else {
      this.select(this.index + step);
    }
  }
  private pointer(e: TuiMouseEvent) {
    const i = e.y - 1 + this.top;
    const item =
      e.y >= 1 && e.y < 1 + this.listRows && e.x >= 0 && e.x < e.width
        ? this.edit.rows[i]
        : undefined;
    if (e.type === "press" && e.button === "left" && item) {
      this.select(i);
      this.drag = e.x < 4 ? { id: item.id } : undefined;
      return;
    }
    if (this.drag) {
      this.drop(e, item, i);
    }
  }
  private drop(e: TuiMouseEvent, item: WaitingItem | undefined, i: number) {
    const d = this.drag;
    if (!d) {
      return;
    }
    const legal = item && item.lane === this.current?.lane && item.id !== d.id;
    if (e.type === "drag") {
      d.to = legal ? i : undefined;
      return;
    }
    if (e.type === "release") {
      this.drag = undefined;
      if (legal && d.to === i) {
        this.move(d.id, i);
      } else if (item && item.id !== d.id) {
        this.hint = "Move within the same lane";
      }
    }
  }
}
