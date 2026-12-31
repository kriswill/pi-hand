// The first thing on pi-hand's screen when a folder needs trust. Pi starts after it.
import {
  compositeTuiLine,
  isKeyRelease,
  parseKey,
  ProcessTerminal,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import type { Component, TUI, TuiMouseEvent } from "@earendil-works/pi-tui";
import type { TrustQuestion } from "../src/config/trust.ts";
import { answer, answerName } from "../src/config/trusted.ts";
import { wordmark } from "./activity.ts";
import { ThemeScreen, themePreference } from "./theme.ts";
import { clean, paint } from "./view-style.ts";

const widest = 68;
const narrowest = 32;
/** Keys that were typed before anyone could read the question do not answer it. */
const settling = 300;
/** So long a choice has to be on the screen before Enter can confirm it. Keys that come at
 * once were typed for something else, however late they are. */
const seen = 100;
const edge = (text: string) => paint("accent", text);

const hints = [
  ["↑↓", " choose"],
  ["Enter", " select"],
  ["Esc", " quit"],
];
type Layout = { spaced: boolean; airy: boolean; about: boolean };
const smallest = { spaced: false, airy: false, about: false };
/** The roomiest that fits is used. `head` is for the program's name above the card. */
const layouts = [
  { head: 2, spaced: true, airy: true, about: true },
  { head: 2, spaced: true, airy: false, about: true },
  { head: 2, spaced: false, airy: false, about: true },
  { head: 0, spaced: false, airy: false, about: true },
  { head: 0, ...smallest },
];

export class TrustDialog implements Component {
  readonly capturesViewportInput = true;
  /** One is always chosen. The last gives no trust. */
  private picked: number;
  private shownAt?: number | undefined;
  /** When a key last changed what is chosen, or could have. */
  private pickedAt = -Infinity;
  /** Where each option is on the screen, or nothing while the card does not fit. */
  private places?: Array<{ from: number; to: number }> | undefined;
  private left = 0;
  private size = 0;
  constructor(
    private readonly ui: Pick<TUI, "requestRender" | "terminal">,
    private readonly question: TrustQuestion,
    private readonly answered: (picked: number | undefined) => void,
  ) {
    this.picked = question.options.length - 1;
  }
  invalidate() {
    this.places = undefined;
  }
  handleInput(data: string) {
    if (isKeyRelease(data)) {
      return;
    }
    const key = parseKey(data);
    if (key === "escape" || key === "ctrl+c") {
      this.answered(undefined);
      return;
    }
    const now = performance.now();
    if (!this.places || now - (this.shownAt ?? Infinity) < settling) {
      return;
    }
    if (key === "enter") {
      if (now - this.pickedAt >= seen) {
        this.answered(this.picked);
      }
      return;
    }
    this.pickedAt = now;
    this.picked = this.moved(key);
    this.ui.requestRender();
  }
  private moved(key: string | undefined) {
    const n = this.question.options.length;
    switch (key) {
      case "up":
      case "k":
      case "shift+tab":
        return (this.picked + n - 1) % n;
      case "down":
      case "j":
      case "tab":
        return (this.picked + 1) % n;
      default: {
        const number = Number(key);
        return number >= 1 && number <= n ? number - 1 : this.picked;
      }
    }
  }
  handleMouse(event: TuiMouseEvent) {
    const inside = event.x > this.left && event.x < this.left + this.size - 1;
    if (event.type === "click" && event.button === "left" && inside) {
      const at = this.places?.findIndex(
        ({ from, to }) => event.y >= from && event.y < to,
      );
      if (at !== undefined && at >= 0) {
        this.answered(at);
      }
    }
    return { handled: true, render: false };
  }
  private card(width: number, { spaced, airy, about: explained }: Layout) {
    const body = width - 6;
    const row = (text = "") =>
      `${edge("│")}  ${text}${" ".repeat(Math.max(0, body - visibleWidth(text)))}  ${edge("│")}`;
    const wrap = (text: string, room = body) =>
      wrapTextWithAnsi(clean(text), room);
    const blank = airy ? [row()] : [];
    const rows = [
      edge(`╭${"─".repeat(width - 2)}╮`),
      ...blank,
      ...wrap(this.question.title).map((text) => row(edge(text))),
      row(),
      ...this.question.text
        .split("\n")
        .flatMap((line, i) =>
          wrap(line).map((text) => row(paint(i ? "muted" : "text", text))),
        ),
      row(),
    ];
    const places = this.question.options.map((option, i) => {
      if (spaced && i) {
        rows.push(row());
      }
      const from = rows.length;
      const [name = "", about = ""] = option.split("\n");
      const on = this.picked === i;
      wrap(name, body - 5).forEach((text, line) => {
        const lead = line ? "     " : `${on ? "❯" : " "} ${i + 1}. `;
        rows.push(row(paint(on ? "accent" : "text", lead + text)));
      });
      if (explained) {
        for (const text of wrap(about, body - 5)) {
          rows.push(row(`     ${paint("muted", text)}`));
        }
      }
      return { from, to: rows.length };
    });
    const hint = (width >= 40 ? hints : hints.map(([key]) => [key, ""]))
      .map(([key = "", does = ""]) => edge(key) + paint("muted", does))
      .join(paint("muted", " · "));
    rows.push(
      ...blank,
      edge(`╰${"─".repeat(width - 2)}╯`),
      " ".repeat(Math.floor((width - visibleWidth(hint)) / 2)) + hint,
    );
    return { rows, places };
  }
  render(width: number) {
    this.places = undefined;
    const height = this.ui.terminal.rows;
    const size = Math.min(widest, width - 2);
    const fitting =
      width < narrowest
        ? undefined
        : layouts
            .map(({ head, ...layout }) => ({
              head,
              ...this.card(size, layout),
            }))
            .find(({ rows, head }) => rows.length + head <= height);
    if (!fitting) {
      this.picked = this.question.options.length - 1;
      const { length } =
        width < narrowest ? { length: 0 } : this.card(size, smallest).rows;
      return [
        length ? `Needs ${length} rows` : `Needs ${narrowest} columns`,
        "Esc quits",
      ].map((text) => paint("accent", text.slice(0, width)));
    }
    const { rows, places, head } = fitting;
    const top = Math.floor((height - rows.length - head) / 2) + head;
    this.size = size;
    this.left = Math.floor((width - size) / 2);
    this.places = places.map(({ from, to }) => ({
      from: from + top,
      to: to + top,
    }));
    this.shownAt ??= performance.now();
    return Array.from({ length: height }, (_, y) => {
      const line =
        head && y === top - 2
          ? " ".repeat(this.left + 2) + wordmark()
          : rows[y - top];
      return line === undefined
        ? " ".repeat(width)
        : y === top - 2
          ? line
          : compositeTuiLine(" ".repeat(width), line, this.left, size, width);
    });
  }
}

/** Asks on pi-hand's own screen, and leaves the answer for our extension. False if the
 * user wants to quit. */
export async function askTrust(question: TrustQuestion) {
  const terminal = new ProcessTerminal();
  const ui = new ThemeScreen(terminal, false, undefined, { mouse: true });
  ui.initialize(themePreference());
  const { promise, resolve } = Promise.withResolvers<number | undefined>();
  const stop = () => {
    resolve(undefined);
  };
  let picked: number | undefined;
  process.on("SIGTERM", stop);
  try {
    const dialog = new TrustDialog(ui, question, resolve);
    ui.addChild(dialog);
    ui.setFocus(dialog);
    ui.start();
    ui.watchTheme(() => true);
    picked = await promise;
  } finally {
    process.off("SIGTERM", stop);
    ui.stop({ preserveScreen: true });
  }
  if (picked === undefined) {
    return false;
  }
  process.env[answerName] = answer(question.folder, picked);
  return true;
}
