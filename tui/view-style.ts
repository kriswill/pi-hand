import { monochrome, setActivityColors } from "./activity.ts";

import {
  rgbColor,
  stripTerminalSequences,
  styleText,
} from "@earendil-works/pi-tui";
import type { Component, RgbColor } from "@earendil-works/pi-tui";

import { tangerine } from "./highlight.ts";
import type { RGB } from "./highlight.ts";
const dark = {
  background: rgbColor(23, 23, 23),
  panel: rgbColor(38, 38, 38),
  warning: rgbColor(242, 184, 75),
  shell: rgbColor(255, 71, 126),
  executable: rgbColor(187, 154, 247),
  subcommand: rgbColor(104, 195, 223),
  dim: rgbColor(88, 88, 88),
  muted: rgbColor(160, 160, 160),
  accent: rgbColor(...tangerine),
  success: rgbColor(48, 220, 125),
  handoff: rgbColor(98, 205, 227),
  error: rgbColor(255, 92, 95),
  text: rgbColor(204, 204, 204),
};
const light = {
  background: rgbColor(250, 250, 250),
  panel: rgbColor(231, 234, 239),
  warning: rgbColor(145, 83, 0),
  shell: rgbColor(176, 24, 79),
  executable: rgbColor(102, 62, 160),
  subcommand: rgbColor(0, 100, 140),
  dim: rgbColor(130, 130, 130),
  muted: rgbColor(85, 85, 85),
  success: rgbColor(0, 116, 62),
  handoff: rgbColor(0, 103, 130),
  error: rgbColor(181, 32, 42),
  text: rgbColor(32, 32, 32),
};
const linear = (channel: number) => {
  const value = channel / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
};
// Relative luminance in linear sRGB. Adjust only UI ink, never the saved color or swatch.
export function luminance({ r, g, b }: RgbColor) {
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}
function readableAccent([r, g, b]: RGB, background: RgbColor) {
  const base = luminance(background) + 0.05;
  const target = base * base > 0.05 * 1.05 ? 0 : 255;
  // Move toward the higher-contrast endpoint until normal text reaches 4.5:1.
  for (let step = 0; step < 100; step++) {
    const mix = (v: number) => Math.round(v + ((target - v) * step) / 100);
    const color = rgbColor(mix(r), mix(g), mix(b));
    const ink = luminance(color) + 0.05;
    if (Math.max(base, ink) >= 4.5 * Math.min(base, ink)) {
      return color;
    }
  }
  return rgbColor(target, target, target);
}
export let palette = dark;
export function setPalette(
  isLight: boolean,
  accent: RGB,
  background?: RgbColor,
) {
  const tones = isLight ? light : dark;
  palette = {
    ...tones,
    accent: readableAccent(accent, background ?? tones.background),
  };
  setActivityColors(isLight, accent);
  rail = paint("dim", " │");
  branch = paint("dim", " ├─ ");
  indent = rail + "  ";
}
export function paint(key: keyof typeof palette, text: string) {
  return monochrome ? text : styleText(text, { fg: palette[key] }, "truecolor");
}
export function outputDivider(width: number) {
  return paint("dim", "─".repeat(Math.min(24, width)));
}
export function clean(text: string) {
  return stripTerminalSequences(text).replaceAll(/(?!\n)\p{Cc}/gu, " ");
}
export let rail = paint("dim", " │");
export let branch = paint("dim", " ├─ ");
export let indent = rail + "  ";
export function lines(render: (width: number) => Array<string>): Component {
  return {
    render: (width) => (width < 6 ? [] : render(width)),
    invalidate() {},
  };
}

// Pi caches rendered Markdown by text and width. Reuse the styled copy during
// activity frames, without mutating Pi's rows or changing Markdown layout.
