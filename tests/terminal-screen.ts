import type { RGB } from "libghostty-vt";
import { Formatter, Terminal } from "libghostty-vt";
import { visibleWidth } from "@earendil-works/pi-tui";

// Keep only the active screen: old scrollback must never satisfy an assertion.
export class Screen {
  readonly vt: Terminal;
  constructor(
    cols: number,
    rows: number,
    onWritePty: (bytes: Uint8Array) => void,
  ) {
    this.vt = new Terminal({ cols, rows, onWritePty, maxScrollback: 0 });
  }
  text(unwrap = false) {
    using formatter = new Formatter({ format: "plain", trim: true, unwrap });
    return formatter.formatString(this.vt);
  }
  styled() {
    using formatter = new Formatter({ format: "vt" });
    return formatter.formatString(this.vt);
  }
  colors(line: string) {
    const y = this.text()
      .split("\n")
      .findIndex((row) => row.includes(line));
    if (y < 0) {
      return undefined;
    }
    return Array.from(
      { length: this.vt.snapshot().cols },
      (_, x) => this.vt.cellAt({ x, y })?.style?.fg,
    );
  }
  // Pi syntax colors can be truecolor or terminal palette indices.
  tokenColor(line: string, token: string) {
    const row = this.text()
      .split("\n")
      .find((text) => text.includes(line));
    const index = row?.indexOf(token) ?? -1;
    if (!row || index < 0) {
      throw Error(`Missing ${token} on ${line}`);
    }
    const color = this.colors(line)?.[visibleWidth(row.slice(0, index))];
    if (!color) {
      throw Error(`No foreground for ${token} on ${line}`);
    }
    return color;
  }
  hasColor(rgb: RGB, text: string, line = text) {
    return this.text()
      .split("\n")
      .some((row, y) => {
        if (!row.includes(line)) {
          return false;
        }
        let index = row.indexOf(text);
        while (index >= 0) {
          const x = visibleWidth(row.slice(0, index));
          const fg = this.vt.cellAt({ x, y })?.style?.fg;
          if (fg && !("palette" in fg) && rgb.every((v, i) => fg[i] === v)) {
            return true;
          }
          index = row.indexOf(text, index + 1);
        }
        return false;
      });
  }
}
