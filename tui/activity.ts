import {
  rgbColor,
  styleText,
  truncateToWidth,
  visibleWidth,
} from "@earendil-works/pi-tui";

import { hand } from "./blood.ts";
import { tangerine } from "./highlight.ts";
import type { RGB } from "./highlight.ts";
export let accent: RGB = tangerine;
export let lightMode = false;
export function setActivityColors(light: boolean, rgb: RGB) {
  lightMode = light;
  accent = rgb;
}
export function blend(channel: number, strength: number) {
  const base = lightMode ? 24 : 255;
  return base - Math.round((base - channel) * strength);
}

// The scripted provider and its edit animation must advance at the same rate.
export const demoRate = process.env.PI_HAND_FAST_DEMO === "1" ? 4 : 1;

export const monochrome = !!process.env.NO_COLOR || process.env.TERM === "dumb";
export const motion = !monochrome && process.env.PI_HAND_REDUCED_MOTION !== "1";

// Blood draws the moving colors. See blood/activity.blood for this layout.
const flags = { light: 1, animate: 2, spinner: 4 };
function draw(
  name: "hand_wordmark" | "hand_activity",
  options: number,
  seconds: number,
  label = "",
) {
  const text = new TextEncoder().encode(label);
  const input = new Uint8Array(12 + text.length);
  input[0] = options | (lightMode ? flags.light : 0);
  input.set(accent, 1);
  new DataView(input.buffer).setFloat64(4, seconds, true);
  input.set(text, 12);
  try {
    return new TextDecoder().decode(hand(name, input));
  } catch {
    // Without the module, keep working with plain text.
    return undefined;
  }
}

// Use the activity clock only while working. Idle and reduced motion keep the gradient.
export function wordmark(
  seconds?: number,
  animate = motion,
  plain = monochrome,
) {
  const moving = animate && seconds !== undefined;
  const drawn = plain
    ? undefined
    : draw("hand_wordmark", moving ? flags.animate : 0, seconds ?? 0);
  return drawn ?? "π   pi-hand";
}

// Keep the cursor and layout still. Only the dot and phase label change color.
export function activity(
  phase: string,
  seconds: number,
  tokens: TurnTokens,
  width: number,
  animate = motion,
  plain = monochrome,
) {
  const tint = (text: string, r: number, g = r, b = r) =>
    plain ? text : styleText(text, { fg: rgbColor(r, g, b) }, "truecolor");
  const muted = lightMode ? 90 : 160;
  const label = `${phase}…`;
  const spinner = phase === "Running" ? flags.spinner : 0;
  const drawn =
    animate && !plain
      ? draw("hand_activity", flags.animate | spinner, seconds, label)
      : undefined;
  const title = drawn ?? tint("● ", ...accent) + tint(label, muted);
  const time = Math.floor(seconds);
  const elapsed =
    time < 60
      ? `${time}s`
      : `${Math.floor(time / 60)}m ${String(time % 60).padStart(2, "0")}s`;
  const base = title + tint(`  ${elapsed}`, muted);
  const keys = tokens.escape === false ? quiet : interrupt;
  const suffix = usageSuffix(tokens, width - visibleWidth(base), keys);
  return truncateToWidth(base + tint(suffix, muted), width);
}

export function activityClock(redraw: () => void, animate = motion) {
  let timer: ReturnType<typeof setInterval> | undefined;
  return (visible: boolean) => {
    if (visible && timer === undefined) {
      timer = setInterval(redraw, animate ? 100 : 1000);
    }
    if (!visible && timer !== undefined) {
      clearInterval(timer);
      timer = undefined;
    }
  };
}

type TurnTokens = {
  fresh: number;
  cached: number;
  written: number;
  output: number;
  // False while Escape would do something other than interrupt the run.
  escape?: boolean;
};
const compact = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 1,
});
function amount(n: number) {
  return compact.format(n).replace("K", "k");
}
const interrupt = { stop: " · esc to interrupt", short: " · esc" };
const quiet = { stop: "", short: "" };
function usageSuffix(
  { fresh, cached, written, output }: TurnTokens,
  room: number,
  { stop, short }: typeof interrupt,
) {
  if (fresh || cached || written || output) {
    const reads = cached ? ` · cached ${amount(cached)}` : "";
    const writes = written ? ` · written ${amount(written)}` : "";
    const count = ` · turn ↑ ${amount(fresh)} fresh${reads}${writes} · ↓ ${amount(output)}`;
    if (room >= visibleWidth(count + short)) {
      return count + (room >= visibleWidth(count + stop) ? stop : short);
    }
    const brief =
      count.replaceAll(" · ", " ").replace(" written ", " write ") + short;
    if (room >= visibleWidth(brief)) {
      return brief;
    }
  }
  return room >= stop.length ? stop : room >= short.length ? short : "";
}
