import { HistoryTrip, historyPage } from "./history-dialog.ts";
import { hiveGrid, hiveKey, moveHive } from "./hive.ts";
import { decodePrintableKey, parseKey } from "@earendil-works/pi-tui";
import type { TUI, TuiMouseEvent, Component } from "@earendil-works/pi-tui";
import { copyToClipboard } from "@earendil-works/pi-coding-agent";
import { localText } from "../src/context/browser.ts";
import { readSnapshot } from "../src/context/inspector.ts";
import type { Snapshot } from "../src/context/inspector.ts";
import {
  bookmark,
  InspectorModel,
  original,
  scrollDelta,
} from "./inspector-model.ts";
import { refusal } from "./inspector-hints.ts";
import { InspectorView, layout } from "./inspector-view.ts";

function search(m: InspectorModel, key: string, data: string) {
  if (key === "enter") {
    m.editing = false;
    m.seek = !!m.entry && !!m.state.query;
    return;
  }
  let query: string;
  if (key === "backspace") {
    query = Array.from(m.state.query).slice(0, -1).join("");
  } else {
    const paste =
      data.startsWith("\u001b[200~") && data.endsWith("\u001b[201~")
        ? data.slice(6, -6)
        : undefined;
    const char =
      paste ??
      decodePrintableKey(data) ??
      (Array.from(data).length === 1 ? data : "");
    if (!char || /^\p{Cc}$/u.test(char)) {
      return;
    }
    query = Array.from(m.state.query + localText(char).replaceAll("\n", " "))
      .slice(0, 160)
      .join("");
  }
  if (query !== m.state.query) {
    m.detour();
    m.state.query = query;
    m.refresh(true);
  }
}
export class Inspector implements Component {
  readonly capturesViewportInput = true;
  readonly view = new InspectorView();
  private shown = false;
  private width = 0;
  private dragging = false;
  constructor(
    private readonly ui: TUI,
    readonly model: InspectorModel,
    private readonly choose: (response: string) => void,
    private readonly cancel: () => void = () => {},
  ) {}
  invalidate() {
    this.shown = false;
    this.view.preview.invalidate();
  }
  render(width: number) {
    this.width = width;
    const height = this.ui.terminal.rows;
    const rows = this.view.render(this.model, width, height);
    this.shown = height >= 14 && rows.length === height;
    return rows;
  }
  private get grid() {
    return layout(
      this.width,
      this.ui.terminal.rows,
      this.model.full,
      this.model.mapping,
    );
  }
  private redraw() {
    this.shown = false;
    this.ui.requestRender();
  }
  escape() {
    if (this.model.snapshot.proposal || !this.model.escape()) {
      return false;
    }
    this.redraw();
    return true;
  }
  handleInput(data: string) {
    if (!this.width) {
      return;
    }
    this.dispatch(parseKey(data) ?? data, data);
  }
  private dispatch(key: string, data: string) {
    const m = this.model;
    m.notice = "";
    if (m.snapshot.proposal) {
      this.proposal(key);
    } else if (m.editing) {
      this.searchInput(key, data);
    } else if (key === "?") {
      m.help = !m.help;
      m.helpOffset = 0;
    } else if (m.help) {
      this.scroll(key);
    } else {
      this.command(key);
    }
    this.redraw();
  }
  private searchInput(key: string, data: string) {
    const m = this.model;
    if (!m.mapping && (key === "up" || key === "down")) {
      m.editing = false;
      this.move(key);
      return;
    }
    if (m.mapping && ["up", "down", "left", "right"].includes(key)) {
      m.editing = false;
      this.moveCell(key);
      return;
    }
    search(m, key, data);
  }
  private moveCell(key: string) {
    const g = this.grid;
    return moveHive(
      this.model,
      key,
      hiveGrid(g.list, g.count, this.model.snapshot.entries.length).columns,
    );
  }
  private wheel(delta: number) {
    if (!this.model.mapping) {
      this.model.select(this.model.position + delta);
      return;
    }
    for (let i = 0; i < Math.min(Math.abs(delta), this.grid.count); i++) {
      const before = this.model.position;
      this.moveCell(delta > 0 ? "down" : "up");
      if (before === this.model.position) {
        break;
      }
    }
  }
  private proposal(key: string) {
    if (["a", "e", "g"].includes(key) && this.shown) {
      this.choose(key);
    } else {
      this.scroll(key);
    }
  }
  private historyKey(key: string) {
    return (
      (key === "H" || key === "shift+h") &&
      this.model.snapshot.history &&
      !this.model.state.expanded &&
      this.shown
    );
  }
  private command(key: string) {
    const m = this.model;
    if (this.historyKey(key)) {
      this.choose(`history:${m.snapshot.token}:` + JSON.stringify(m.rows));
      return;
    }
    if (key === "enter" && m.entry) {
      m.state.expanded = !m.state.expanded;
      return;
    }
    if (m.state.expanded) {
      if (key === "[" || key === "]") {
        m.select(m.position + (key === "[" ? -1 : 1));
        return;
      }
      if (this.scroll(key)) {
        return;
      }
    } else if (this.browse(key)) {
      return;
    }
    if (key === "v") {
      m.state.raw = !m.state.raw;
      return;
    }
    if (!this.shown) {
      return;
    }
    this.submit(key);
  }
  private submit(key: string) {
    if (this.model.hidden) {
      return;
    }
    if (this.model.state.hive.marks.size && key !== "y") {
      if (["s", "e", "d", "r", "u"].includes(key)) {
        this.model.notice = "Clear marks to edit";
      }
      return;
    }
    if (key === "u" && this.model.snapshot.undo) {
      this.choose("undo");
      return;
    }
    this.action(key);
  }
  private browse(key: string) {
    const m = this.model;
    const g = this.grid;
    if (
      hiveKey(
        m,
        key,
        hiveGrid(g.list, g.count, m.snapshot.entries.length).columns,
      )
    ) {
      return true;
    }
    if (key === "backspace" && m.canBack) {
      m.back();
      return true;
    }
    if (key === "/") {
      m.editing = true;
      return true;
    }
    if (key === "tab" || key === "shift+tab") {
      m.filter(key === "tab" ? 1 : -1);
      return true;
    }
    if (key === "z") {
      m.sort();
      return true;
    }
    return this.move(key);
  }
  private action(key: string) {
    const m = this.model;
    const entry = m.entry;
    if (!entry) {
      return;
    }
    if (key === "y") {
      void copyToClipboard(original(entry))
        .then(
          () => {
            m.notice = "Copied original text";
          },
          () => {
            m.notice = "Clipboard unavailable";
          },
        )
        .finally(() => this.redraw());
    } else if (key.length === 1 && entry.actions.includes(key)) {
      this.choose(`${key}:${m.rows[m.position]}`);
    } else if (["s", "e", "d", "r"].includes(key)) {
      m.notice = refusal(entry, key);
    }
  }
  private move(key: string) {
    const m = this.model;

    const positions = new Map([
      ["j", m.position + 1],
      ["down", m.position + 1],
      ["k", m.position - 1],
      ["up", m.position - 1],
      ["g", 0],
      ["G", m.rows.length - 1],
    ]);
    const next = positions.get(key);
    if (next !== undefined) {
      m.select(next);
      return true;
    }
    return this.scroll(key);
  }
  private scroll(key: string) {
    const m = this.model;
    const page = m.help ? this.ui.terminal.rows - 8 : this.grid.body;
    const delta = scrollDelta(key, page);
    if (delta === undefined) {
      return false;
    }
    if (m.help) {
      m.helpOffset += delta;
    } else if (m.entry) {
      m.state.offset += delta;
    }
    return true;
  }
  private listMouse({ wheelDelta, x, y, type, shift }: TuiMouseEvent) {
    const m = this.model;
    if (wheelDelta) {
      this.wheel(wheelDelta);
    } else if (m.mapping) {
      const pos = this.view.cellAt(x, y);
      if (pos !== undefined) {
        const mark = shift || pos === m.position;
        m.editing = false;
        m.select(pos);
        if (mark) {
          m.state.hive.mark(m);
        }
      }
    } else if (type === "click" && y - 4 + this.view.start < m.rows.length) {
      m.editing = false;
      m.select(this.view.start + y - 4);
    }
  }
  private track(event: TuiMouseEvent) {
    const { x, y, width, type, button } = event;
    const g = this.grid;
    if (!this.model.entry || type === "release") {
      this.dragging = false;
      return false;
    }
    if (
      type === "press" &&
      button === "left" &&
      x === width - 2 &&
      y > g.top &&
      y <= g.top + g.body &&
      this.view.total > g.body
    ) {
      this.dragging = true;
    }
    if (!this.dragging) {
      return false;
    }
    this.model.state.offset = Math.round(
      ((y - g.top - 1) / Math.max(1, g.body - 1)) * (this.view.total - g.body),
    );
    this.redraw();
    return true;
  }
  private click(event: TuiMouseEvent) {
    const action = this.view.hit(event.x, event.y);
    if (action === undefined) {
      return false;
    }
    const m = this.model;
    if (action === "escape") {
      if (!this.escape()) {
        this.cancel();
      }
    } else if (typeof action === "number" || action === "tab") {
      m.editing = false;
      m.notice = "";
      if (action !== m.state.filter) {
        m.filter(action === "tab" ? 1 : action - m.state.filter);
      }
      this.redraw();
    } else if (action === "/") {
      m.editing = true;
      m.notice = "";
      this.redraw();
    } else {
      this.dispatch(action, "");
    }
    return true;
  }
  private consumeClick(event: TuiMouseEvent) {
    return event.button !== "left" || !this.current(event) || this.click(event);
  }
  private current(event: TuiMouseEvent) {
    return (
      this.shown &&
      event.width === this.width &&
      event.height === this.ui.terminal.rows
    );
  }
  handleMouse(event: TuiMouseEvent) {
    const { type } = event;
    const m = this.model;
    if (!m.help && this.track(event)) {
      return { capture: true, render: true };
    }
    if (!["click", "wheel"].includes(type)) {
      return { handled: true, render: false };
    }
    if (type === "click" && this.consumeClick(event)) {
      return { handled: true, render: true };
    }
    return this.paneMouse(event);
  }
  private imageClick({ type, x, y }: TuiMouseEvent) {
    const g = this.grid;
    return (
      type === "click" &&
      !!this.model.entry?.picture &&
      y > g.top &&
      x > (g.stacked ? 0 : g.list)
    );
  }
  private paneMouse(event: TuiMouseEvent) {
    const g = this.grid;
    const { x, y, wheelDelta } = event;
    const m = this.model;
    if (m.help) {
      m.helpOffset += wheelDelta ?? 0;
      return { handled: true, render: true };
    }
    if (!this.shown || y < 4 || y >= event.height - 4) {
      return { handled: true };
    }
    if (this.imageClick(event)) {
      this.command("enter");
    } else if (x <= g.list && y < 4 + g.count) {
      this.listMouse(event);
    } else if (wheelDelta && m.entry) {
      m.state.offset += wheelDelta;
    }
    this.redraw();
    return { handled: true, render: true };
  }
}
function step(
  trip: HistoryTrip,
  ui: TUI,
  [packet = ""]: Array<string>,
  choose: (value: string) => void,
) {
  try {
    return trip.open(ui, packet, choose);
  } catch {
    return undefined;
  }
}
export function inspectorHost(ui: TUI, cancel: () => void) {
  let saved = bookmark("");
  let active: Pick<Inspector, "escape"> | undefined;
  let trip: HistoryTrip | undefined;
  type Reply = (value: string) => void;
  function open(snapshot: Snapshot, choose: Reply, resumed?: InspectorModel) {
    if (saved.token !== snapshot.token) {
      saved = bookmark(snapshot.token);
    }
    const state = snapshot.proposal ? { ...saved, offset: 0 } : saved;
    const model = resumed ?? new InspectorModel(snapshot, state);
    const instance = new Inspector(
      ui,
      model,
      (value) => {
        if (value.startsWith("history:")) {
          trip = new HistoryTrip(model);
        }
        choose(value);
      },
      () => {
        if (active === instance) {
          cancel();
        }
      },
    );
    active = instance;
    return instance;
  }
  const host = {
    // Whether the next question can come from the list that was answered.
    listed: false,
    select(options: Array<string>, choose: Reply, ready = () => true) {
      const suspended = trip;
      trip = undefined;
      if (suspended && historyPage(options)) {
        const next = step(suspended, ui, options, (value) => {
          trip = suspended;
          choose(value);
        });
        if (next && "snapshot" in next) {
          return open(next.snapshot, choose, next);
        }
        // Esc bypasses the normal input gate. Consume it without popping or
        // sending until the current dialog can actually accept the reply.
        active = next && { escape: () => !ready() || next.escape() };
        return next;
      }
      const snapshot = readSnapshot(options);
      return snapshot ? open(snapshot, choose) : undefined;
    },
    // Whether the user was waiting for a History page.
    discard: () => {
      const waiting = !!trip;
      trip = undefined;
      return waiting;
    },
    clear() {
      active = undefined;
    },
    escape: () => active?.escape() ?? false,
  };
  return host;
}
