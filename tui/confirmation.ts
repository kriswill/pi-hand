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
const minWidth = 32;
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
// Tight gives up the blank rows, the side padding and the row for the keys, so
// that a long replacement still fits whole.
type Fit = "regular" | "compact" | "tight";
function card(
  title: string,
  message: string,
  width: number,
  yes: boolean,
  fit: Fit,
  note?: string,
) {
  const pad = fit === "tight" ? 1 : 2;
  const body = width - 2 - 2 * pad;

  const row = (s: string) =>
    edge("│") +
    " ".repeat(pad) +
    s +
    " ".repeat(Math.max(0, body - visibleWidth(s)) + pad) +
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
  const top = edge("╭" + "─".repeat(width - 2) + "╮"),
    bottom = edge("╰" + "─".repeat(width - 2) + "╯");
  if (fit === "tight") {
    // The buttons end with a blank.
    const room = body - 2 * buttonWidth - gap - 1;
    const keys =
      (note ? [hint, "Esc off"] : [hint, "← → Enter Esc", "Esc"]).find(
        (s) => visibleWidth(s) <= room,
      ) ?? "";
    return [
      top,
      ...wrap(title).map((s) => row(edge(s))),
      ...wrap(message).map((s) => row(paint("text", s))),
      row(`${buttons} ${paint("muted", keys)}`),
      bottom,
    ];
  }
  const blank = fit === "compact" ? [] : [row("")];
  return [
    top,
    ...blank,
    ...wrap(title).map((s) => row(edge(s))),
    row(""),
    ...wrap(message).map((s) => row(paint("text", s))),
    row(""),
    center(buttons),
    ...blank,
    center(paint("muted", hint)),
    bottom,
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
        this.answer(this.yes);
        return;
      case "tab":
      case "shift+tab":
        this.yes = !this.yes;
        break;
      case "left":
        this.yes = false;
        break;
      case "right":
        this.yes = true;
        break;
      default:
        // The question can open in the middle of a sentence. Typing never agrees.
        this.yes = false;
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
  // The first layout that fits, or the smallest there is.
  private layout(width: number, height: number) {
    const note = this.note?.();
    const usual = Math.min(68, width - 2);
    const make = (size: number, fit: Fit) => ({
      rows: card(this.title, this.message, size, this.yes, fit, note),
      size,
      fit,
    });
    for (const [size, fit] of [
      [usual, "regular"],
      [usual, "compact"],
      [width - 2, "compact"],
    ] as const) {
      const made = make(size, fit);
      if (made.rows.length <= height) {
        return made;
      }
    }
    return make(width, "tight");
  }
  // The smallest height that works at this width, or at the narrowest one.
  needs(width: number) {
    const columns = Math.max(minWidth, width);
    return { columns, rows: this.layout(columns, 0).rows.length };
  }
  render(width: number) {
    this.bounds = undefined;
    const height = this.ui.terminal.rows;
    if (width < minWidth) {
      this.yes = false;
      return [];
    }
    const { rows, size, fit } = this.layout(width, height);
    // Empty content tells dialogPanel to block input, never clip the decision.
    if (rows.length > height || rows.some((row) => visibleWidth(row) > size)) {
      this.yes = false;
      return [];
    }
    const x = Math.floor((width - size) / 2),
      y = Math.floor((height - rows.length) / 2);
    const tight = fit === "tight";
    this.bounds = {
      x: x + (tight ? 2 : Math.floor((size - 2 * buttonWidth - gap) / 2)),
      y: y + rows.length - (tight ? 2 : fit === "compact" ? 3 : 4),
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
