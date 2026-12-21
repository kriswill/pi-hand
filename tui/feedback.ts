import type { Component, TUI, TuiMouseEvent } from "@earendil-works/pi-tui";
import {
  Input,
  isKeyRepeat,
  matchesKey,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { question } from "../src/question.ts";
import { objectJSON, present } from "../src/values.ts";
import { paint } from "./view-style.ts";

export class Feedback {
  private input = new Input({
    prompt: paint("accent", "› "),
    placeholder: "Type your feedback",
  });
  private selected = 0;
  private targets: Array<number> = [];
  private start = 0;
  private size = "";
  constructor(
    readonly prompt: ReturnType<typeof question>,
    readonly finish: (value?: string) => void,
  ) {
    this.input.focused = true;
  }
  render(width: number, height: number, local = false) {
    this.size = "";
    this.targets = [];
    if (width < 34) {
      return ["Resize · Esc Skip"];
    }
    const { choices, text } = this.prompt;
    const controls =
      this.input.getValue().length > 500
        ? "Feedback is limited to 500 characters · Esc Skip"
        : choices.length
          ? "↑↓ or number to choose · Enter sends to model · Esc Skip"
          : "Enter sends to model · Esc Skip";
    const title = wrapTextWithAnsi(text, width - 4).map((s) =>
      paint("text", "  " + s),
    );
    const rows = [
      ...title,
      ...this.options(width),
      ...wrapTextWithAnsi(controls, width - 4).map((s) =>
        paint("muted", "  " + s),
      ),
    ];
    if (rows.length > height - 5) {
      return ["Resize for feedback · Esc Skip"];
    }
    this.start = (local ? 1 : height - 2 - rows.length) + title.length;
    this.size = `${width}:${height}`;
    return rows;
  }
  private options(width: number) {
    const { choices } = this.prompt;
    if (!choices.length) {
      return this.input.render(width);
    }
    return choices.flatMap((choice, i) =>
      wrapTextWithAnsi(choice, width - 6).map((line, j) => {
        this.targets.push(i);
        return paint(
          i === this.selected ? "accent" : "text",
          (j ? "     " : `${i === this.selected ? "›" : " "} ${i + 1}. `) +
            line,
        );
      }),
    );
  }
  click(event: TuiMouseEvent, height = event.height) {
    if (
      event.type !== "click" ||
      event.button !== "left" ||
      this.size !== `${event.width}:${height}`
    ) {
      return;
    }
    const choice = this.targets[event.y - this.start];
    if (choice !== undefined) {
      this.selected = choice;
    }
  }
  key(data: string, width: number, height: number) {
    if (matchesKey(data, "escape")) {
      this.finish();
      return;
    }
    if (this.size !== `${width}:${height}`) {
      return;
    }
    const { choices } = this.prompt;
    if (matchesKey(data, "enter")) {
      if (!isKeyRepeat(data)) {
        this.submit();
      }
    } else if (!choices.length) {
      this.input.handleInput(data);
      const value = this.input.getValue();
      const clean = value.replaceAll(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ");
      if (clean !== value) {
        this.input.setValue(clean);
      }
    } else if (matchesKey(data, "up")) {
      this.selected = Math.max(0, this.selected - 1);
    } else if (matchesKey(data, "down") || matchesKey(data, "tab")) {
      this.selected = (this.selected + 1) % choices.length;
    } else if (/^[1-5]$/u.test(data) && Number(data) <= choices.length) {
      this.selected = Number(data) - 1;
    }
  }
  private submit() {
    const { choices } = this.prompt;
    const value = choices.length
      ? present(choices[this.selected])
      : this.input.getValue().trim();
    if (
      value &&
      value.length <= 500 &&
      !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value)
    ) {
      this.finish(value);
    }
  }
}

export function questionPanel(
  ui: TUI,
  payload: string,
  finish: (value?: string) => void,
  footer: (width: number) => string,
): Component {
  const form = new Feedback(question(objectJSON(payload)), finish);
  return {
    invalidate() {},
    handleInput(data) {
      form.key(data, ui.terminal.columns, ui.terminal.rows);
      ui.requestRender();
    },
    handleMouse(event) {
      form.click(event, ui.terminal.rows);
      return { handled: true, render: true };
    },
    render(width) {
      const rows = form.render(width, ui.terminal.rows, true);
      const title = " Model question ";
      const edge = paint("dim", "─".repeat(width));
      const top =
        width >= title.length + 4
          ? paint("dim", "──") +
            paint("accent", title) +
            paint("dim", "─".repeat(width - title.length - 2))
          : edge;
      return [top, ...rows, edge, footer(width)];
    },
  };
}
