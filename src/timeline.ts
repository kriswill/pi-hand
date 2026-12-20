import type { Theme } from "@earendil-works/pi-coding-agent";
import { ink } from "./colors.ts";
import { wrapTextWithAnsi } from "@earendil-works/pi-tui";

/** Only reflow unambiguous prose. Pi owns block Markdown and code wrapping. */
export function timeline(
  text: string,
  width: number,
  user: boolean,
  theme?: Theme,
): string {
  if (
    width < 8 ||
    !/^[\p{L}\p{N}]/u.test(text) ||
    /^[^\n]*\||^\d+[.)]\s|^[^\n]+\n[=-]+(?:\n|$)/.test(text)
  ) {
    return text;
  }
  if (/`|^ {0,3}(?:=+|-+)[ \t]*$/m.test(text)) {
    return text;
  }
  const mark = (glyph: string) =>
    theme ? ink(theme, user ? "accent" : "dim", glyph) : glyph;
  const prefix = mark(user ? "›" : "├─") + " ";
  if (
    text.includes("\u001b") ||
    /:\/\/|[\t\r|<>[\]*_~#$\\]|^\s*\d+[.)]\s|^[ +-]/m.test(text)
  ) {
    return prefix + text;
  }
  const continuation = user ? "  " : mark("│") + "  ";
  const rows = text
    .split("\n")
    .flatMap((line) => wrapTextWithAnsi(line, width - (user ? 2 : 3)));
  return rows
    .map((line, index) => (index === 0 ? prefix : continuation) + line)
    .join("\n");
}
