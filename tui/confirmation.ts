import {
  compositeTuiLine,
  getTerminalColorMode,
  parseKey,
  styleText,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import type { Component, TUI, TuiMouseEvent } from "@earendil-works/pi-tui";
import { monochrome } from "./activity.ts";
import { clean, paint, palette } from "./view-style.ts";

export type Backdrop = { width: number; rows: Array<string> };
const buttonWidth = 9;
const gap = 2;
function button(label: string, selected: boolean) {
  const text = ` ${label} `;
  if (!selected) {
    const idle = `  ${text}  `.padEnd(buttonWidth);
    return monochrome
      ? idle
      : styleText(
          idle,
          { fg: palette.text, bg: palette.panel },
          getTerminalColorMode(),
        );
  }
  const value = ` [${text}] `.padEnd(buttonWidth);
  return monochrome
    ? value
    : styleText(
        value,
        { fg: palette.background, bg: palette.accent },
        getTerminalColorMode(),
      );
}
const edge = (s: string) => paint("accent", s);
function card(
  title: string,
  message: string,
  width: number,
  yes: boolean,
  compact: boolean,
  note?: string,
) {
  const body = width - 6;

  const row = (s: string) =>
    edge("│") +
    "  " +
    s +
    " ".repeat(Math.max(0, body - visibleWidth(s)) + 2) +
    edge("│");
  const wrap = (text: string) => wrapTextWithAnsi(clean(text), body);
  const buttons = button("No", !yes) + " ".repeat(gap) + button("Yes", yes);
  const hint = note
    ? visibleWidth(note) <= body
      ? note
      : "Esc off until next key"
    : body >= 47
      ? "← →  Choose    Enter  Select    Esc  Cancel"
      : "← →   Enter   Esc";
  const center = (s: string) =>
    row(" ".repeat(Math.max(0, Math.floor((body - visibleWidth(s)) / 2))) + s);
  return [
    edge("╭" + "─".repeat(width - 2) + "╮"),
    ...(compact ? [] : [row("")]),
    ...wrap(title).map((s) => row(edge(s))),
    row(""),
    ...wrap(message).map((s) => row(paint("text", s))),
    row(""),
    center(buttons),
    ...(compact ? [] : [row("")]),
    center(paint("muted", hint)),
    edge("╰" + "─".repeat(width - 2) + "╯"),
  ];
}

export class Confirmation implements Component {
  readonly capturesViewportInput = true;
  private yes = false;
  private bounds?: { x: number; y: number; width: number; height: number };
  constructor(
    private readonly ui: TUI,
    private readonly title: string,
    private readonly message: string,
    private readonly answer: (yes: boolean) => void,
    private readonly backdrop?: Backdrop,
    private readonly note?: () => string | undefined,
  ) {}
  invalidate() {
    this.bounds = undefined;
  }
  handleInput(data: string) {
    if (!this.bounds) {
      return;
    }
    const key = parseKey(data);
    switch (key) {
      case "enter":
      case "space":
        this.answer(this.yes);
        return;
      case "tab":
      case "shift+tab":
        this.yes = !this.yes;
        break;
      case "h":
      case "left":
        this.yes = false;
        break;
      case "l":
      case "right":
        this.yes = true;
        break;
      default:
        return;
    }
    this.ui.requestRender();
  }
  handleMouse(event: TuiMouseEvent) {
    const b = this.bounds;
    if (
      b &&
      event.type === "click" &&
      event.button === "left" &&
      event.width === b.width &&
      event.height === b.height &&
      event.y === b.y
    ) {
      const col = event.x - b.x;
      if (col >= 0 && col < buttonWidth) {
        this.answer(false);
      }
      if (col >= buttonWidth + gap && col < 2 * buttonWidth + gap) {
        this.answer(true);
      }
    }
    return { handled: true, render: false };
  }
  render(width: number) {
    this.bounds = undefined;
    const height = this.ui.terminal.rows;
    if (width < 32) {
      this.yes = false;
      return [];
    }
    const note = this.note?.();
    let size = Math.min(68, width - 2);
    const regular = card(this.title, this.message, size, this.yes, false, note);
    const compact = regular.length > height;
    let rows = compact
      ? card(this.title, this.message, size, this.yes, true, note)
      : regular;
    if (rows.length > height && size < width - 2) {
      size = width - 2;
      rows = card(this.title, this.message, size, this.yes, true, note);
    }
    // Empty content tells dialogPanel to block input, never clip the decision.
    if (rows.length > height || rows.some((row) => visibleWidth(row) > size)) {
      this.yes = false;
      return [];
    }
    const x = Math.floor((width - size) / 2),
      y = Math.floor((height - rows.length) / 2);
    this.bounds = {
      x: x + Math.floor((size - 2 * buttonWidth - gap) / 2),
      y: y + rows.length - (compact ? 3 : 4),
      width,
      height,
    };
    const base =
      this.backdrop?.width === width && this.backdrop.rows.length === height
        ? this.backdrop.rows
        : [];
    return Array.from({ length: height }, (_, i) => {
      const line = paint("dim", base[i] ?? " ".repeat(width));
      const overlay = rows[i - y];
      return overlay === undefined
        ? line
        : compositeTuiLine(line, overlay, x, size, width);
    });
  }
}
