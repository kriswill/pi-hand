import {
  rgbColor,
  styleText,
  truncateToWidth,
  visibleWidth,
} from "@earendil-works/pi-tui";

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

const ink = (ch: string, strength: number) =>
  styleText(
    ch,
    {
      fg: rgbColor(
        blend(accent[0], strength),
        blend(accent[1], strength),
        blend(accent[2], strength),
      ),
    },
    "truecolor",
  );

export const monochrome = !!process.env.NO_COLOR || process.env.TERM === "dumb";
export const motion = !monochrome && process.env.PI_HAND_REDUCED_MOTION !== "1";

function sweep(seconds: number, length: number, index: number) {
  const center = ((seconds % 3) / 3) * (length + 6) - 3;
  return Math.exp(-((index - center) ** 2) / 5);
}

// Use the activity clock only while working. Idle and reduced motion keep the gradient.
export function wordmark(
  seconds?: number,
  animate = motion,
  plain = monochrome,
) {
  const name = "pi-hand";
  if (plain) {
    return `π   ${name}`;
  }

  return (
    ink("π", 0) +
    "   " +
    Array.from(name, (ch, i) => {
      const light =
        animate && seconds !== undefined ? sweep(seconds, name.length, i) : 0;
      return ink(ch, ((i + 1) / name.length) * (1 - 0.8 * light));
    }).join("")
  );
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
  const pulse = animate
    ? Math.round(21 * (1 - Math.cos(seconds * Math.PI)))
    : 0;
  const [r, g, b] = accent;
  const shift = (v: number) =>
    lightMode ? Math.max(0, v - pulse) : Math.min(255, v + pulse);
  const glyph =
    phase === "Running" && animate && !plain
      ? "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏".charAt(Math.floor(seconds * 10) % 10)
      : "●";
  const dot = tint(glyph + " ", shift(r), shift(g), shift(b));
  const muted = lightMode ? 90 : 160;
  const label = `${phase}…`;
  const title =
    animate && !plain
      ? Array.from(label, (letter, i) =>
          tint(
            letter,
            muted +
              Math.round(
                (lightMode ? -70 : 81) * sweep(seconds, label.length, i),
              ),
          ),
        ).join("")
      : tint(label, muted);
  const time = Math.floor(seconds);
  const elapsed =
    time < 60
      ? `${time}s`
      : `${Math.floor(time / 60)}m ${String(time % 60).padStart(2, "0")}s`;
  const base = dot + title + tint(`  ${elapsed}`, muted);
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
