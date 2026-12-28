import { scrollDelta } from "./inspector-model.ts";
import {
  parseKey,
  truncateToWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import type { TUI, TuiMouseEvent } from "@earendil-works/pi-tui";
import { objectJSON, field } from "../src/values.ts";
import { localText } from "../src/context/browser.ts";
import type { Sample } from "../src/context/retained-series.ts";
import type { InspectorModel } from "./inspector-model.ts";
import { History } from "./history.ts";

function flags(value: unknown) {
  const checkpoint = field(value, "checkpoint"),
    edit = field(value, "edit");
  if (typeof checkpoint !== "boolean" || typeof edit !== "boolean") {
    throw Error("Invalid events");
  }
  return { checkpoint, edit };
}
function number(value: unknown) {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    throw Error("Invalid number");
  }
  return value;
}
function sample(value: unknown, i: number): Sample {
  const input = field(value, "input"),
    change = field(value, "change"),
    link = field(value, "link");
  if (link !== null && link !== i + 1) {
    throw Error("Invalid selection");
  }
  return {
    ...flags(value),
    input: input === null ? null : number(input),
    change: change === null ? null : number(change),
    link: link === null ? null : i + 1,
  };
}
function chart(raw: unknown, m: InspectorModel) {
  const rows = field(raw, "samples");
  if (!Array.isArray(rows)) {
    throw Error("Invalid measurements");
  }
  const filter = (m.tab ?? "All") + (m.state.query ? " · search" : "");
  return new History(
    { samples: rows.map(sample), pending: flags(field(raw, "pending")) },
    filter,
  );
}
function working(raw: unknown) {
  const title = field(raw, "title"),
    text = field(raw, "working");
  if (typeof title !== "string" || typeof text !== "string") {
    throw Error("Invalid preview");
  }
  const form = field(raw, "summary") === true ? "Summary" : "Original";
  const original = number(field(raw, "original")),
    now = number(field(raw, "tokens"));
  const size =
    original === now
      ? `~${now} tokens`
      : `Original ~${original} · working now ~${now}`;
  return [
    "History / Working now · read only",
    localText(title).replaceAll("\n", " "),
    `${form} · ${size}`,
    field(raw, "protected")
      ? "Protected from edits · not a past request"
      : "Not a past request",
    "",
    localText(text),
  ].join("\n");
}
type Reply = (s: string) => void;
class Page {
  readonly capturesViewportInput = true;
  private shown = false;
  private geometry?: { columns: number; rows: number; width: number };
  private sent = false;
  private limit = 0;
  private get current() {
    const t = this.ui.terminal;
    return (
      !this.sent &&
      this.geometry?.columns === t.columns &&
      this.geometry.rows === t.rows
    );
  }
  private offset = 0;
  constructor(
    private ui: TUI,
    private history: History,
    private send: Reply,
    private text?: string,
  ) {}
  invalidate() {
    this.geometry = undefined;
    this.shown = false;
  }
  render(width: number) {
    const h = this.ui.terminal.rows;
    this.shown = !this.text || (width >= 34 && h >= 14);
    this.geometry = this.shown
      ? { columns: this.ui.terminal.columns, rows: h, width }
      : undefined;
    if (!this.text) {
      return this.history.render(width, h);
    }
    if (!this.shown) {
      return [truncateToWidth("Resize to 34×14 · Esc Back", width)];
    }
    const rows = wrapTextWithAnsi(this.text, width);
    this.limit = Math.max(0, rows.length - h + 1);
    this.scroll(0);
    const out = rows.slice(this.offset, this.offset + h - 1);
    while (out.length < h - 1) {
      out.push("");
    }
    return [...out, truncateToWidth("Esc Back  PgUp/PgDn  Home/End", width)];
  }
  private scroll(delta: number) {
    this.offset = Math.max(0, Math.min(this.limit, this.offset + delta));
  }
  private update(action?: string) {
    this.shown = false;
    if (action) {
      this.sent = true;
      this.send(action);
    } else {
      this.ui.requestRender();
    }
  }
  escape() {
    if (!this.sent) {
      this.update(this.text ? "back" : this.history.key("escape"));
    }
    return true;
  }
  handleInput(data: string) {
    if (!this.current) {
      return;
    }
    const key = parseKey(data) ?? data;
    if (this.text) {
      const delta = scrollDelta(key, this.ui.terminal.rows - 1);
      if (delta !== undefined) {
        this.scroll(delta);
        this.update();
      }
    } else if (
      ["left", "right", "home", "end"].includes(key) ||
      (this.shown && key === "enter")
    ) {
      this.update(this.history.key(key));
    }
  }
  private hitReady(e: TuiMouseEvent) {
    return (
      this.current &&
      this.shown &&
      e.width === this.geometry?.width &&
      e.width === this.ui.terminal.columns &&
      e.height === this.ui.terminal.rows
    );
  }
  handleMouse(e: TuiMouseEvent) {
    if (e.type !== "click" && e.type !== "wheel") {
      return { handled: true, render: false };
    }
    if (!this.hitReady(e)) {
      return { handled: true };
    }
    if (!this.text) {
      this.update(this.history.mouse(e));
    } else if (e.wheelDelta) {
      this.scroll(e.wheelDelta);
      this.update();
    } else if (
      e.type === "click" &&
      e.button === "left" &&
      e.x < 8 &&
      e.y === e.height - 1
    ) {
      this.escape();
    }
    return { handled: true, render: true };
  }
}
// Only the next matching inspector select can resume this suspended model.
export class HistoryTrip {
  private history?: History;
  private token = "";
  private expected = "history";
  constructor(readonly model: InspectorModel) {}
  // Pi can refuse any step while the inspector still holds. It then says why.
  private resume(token: string, reason: unknown) {
    const refused = typeof reason === "string";
    if (
      token !== this.model.snapshot.token ||
      (!refused && this.expected !== "resume")
    ) {
      return;
    }
    if (refused) {
      this.model.notice = localText(reason).replaceAll("\n", " ");
    }
    return this.model;
  }
  open(ui: TUI, header: string, choose: Reply) {
    const packet = objectJSON(header),
      { page, token } = packet;
    if (typeof token !== "string" || !token) {
      return;
    }
    if (page === "resume") {
      return this.resume(token, packet.reason);
    }
    if (page !== this.expected) {
      return;
    }
    if (page === "history") {
      if (packet.parent !== this.model.snapshot.token) {
        return;
      }
      this.token = token;
      this.history = chart(packet.series, this.model);
    }
    if (token !== this.token || !this.history) {
      return;
    }
    const text = page === "working" ? working(packet.preview) : undefined;
    const send = (action: string) => {
      const back = action === "back";
      this.expected = back ? (text ? "chart" : "resume") : "working";
      choose(back ? `back:${token}` : `preview:${token}:${action.slice(8)}`);
    };
    return new Page(ui, this.history, send, text);
  }
}

export function historyPage(options: Array<string>) {
  if (options.length !== 1) {
    return false;
  }
  try {
    return typeof objectJSON(options[0] ?? "").page === "string";
  } catch {
    return false;
  }
}
