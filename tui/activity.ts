import {
  rgbColor,
  styleText,
  truncateToWidth,
  visibleWidth,
} from "@earendil-works/pi-tui";

import { devLauncher } from "./platform.ts";

// The scripted provider and its edit animation must advance at the same rate.
export const demoRate = process.env.PI_HAND_FAST_DEMO === "1" ? 4 : 1;

const ink = (ch: string, strength: number) =>
  styleText(
    ch,
    {
      fg: rgbColor(
        255 - Math.round((255 - accent[0]) * strength),
        255 - Math.round((255 - accent[1]) * strength),
        255 - Math.round((255 - accent[2]) * strength),
      ),
    },
    "truecolor",
  );

export const accent: readonly [number, number, number] = devLauncher
  ? [179, 139, 255]
  : [255, 149, 0];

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
  tokens: number,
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
  const dot = !devLauncher
    ? tint("● ", r, g + pulse, b + pulse)
    : tint("● ", r + pulse, g + Math.round(pulse / 3), b - pulse);
  const label = `${phase}…`;
  const title =
    animate && !plain
      ? Array.from(label, (letter, i) =>
          tint(letter, 160 + Math.round(81 * sweep(seconds, label.length, i))),
        ).join("")
      : tint(label, 160);
  const time = Math.floor(seconds);
  const elapsed =
    time < 60
      ? `${time}s`
      : `${Math.floor(time / 60)}m ${String(time % 60).padStart(2, "0")}s`;
  const base = dot + title + tint(`  ${elapsed}`, 160);
  const count = tokens ? ` · ↓ ${tokens} tokens` : "";
  const stop = " · esc to interrupt";
  const room = width - visibleWidth(base);
  const suffix =
    room >= (count + stop).length
      ? count + stop
      : room >= stop.length
        ? stop
        : room >= 6
          ? " · esc"
          : "";
  return truncateToWidth(base + tint(suffix, 160), width);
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
