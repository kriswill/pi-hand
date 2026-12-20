import { accent, monochrome } from "./activity.ts";

import {
  rgbColor,
  stripTerminalSequences,
  styleText,
} from "@earendil-works/pi-tui";
import type { Component } from "@earendil-works/pi-tui";

export const palette = {
  dim: rgbColor(88, 88, 88),
  muted: rgbColor(160, 160, 160),
  accent: rgbColor(...accent),
  success: rgbColor(48, 220, 125),
  handoff: rgbColor(98, 205, 227),
  error: rgbColor(255, 92, 95),
  text: rgbColor(204, 204, 204),
};
export function paint(key: keyof typeof palette, text: string) {
  return monochrome ? text : styleText(text, { fg: palette[key] }, "truecolor");
}
export function clean(text: string) {
  return stripTerminalSequences(text).replaceAll(/(?!\n)\p{Cc}/gu, " ");
}
export const rail = paint("dim", " │");
export const branch = paint("dim", " ├─ ");
export const indent = rail + "  ";
export function lines(render: (width: number) => Array<string>): Component {
  return {
    render: (width) => (width < 6 ? [] : render(width)),
    invalidate() {},
  };
}

// Pi caches rendered Markdown by text and width. Reuse the styled copy during
// activity frames, without mutating Pi's rows or changing Markdown layout.
