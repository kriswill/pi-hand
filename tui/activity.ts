import { rgbColor, styleText, truncateToWidth, visibleWidth } from '@earendil-works/pi-tui';

export const monochrome = !!process.env.NO_COLOR || process.env.TERM === 'dumb';
export const motion = !monochrome && process.env.PI_HAND_REDUCED_MOTION !== '1';

// Keep the cursor and layout still. Only the dot and phase label change color.
export function activity(phase: string, seconds: number, tokens: number, width: number,
  animate = motion, plain = monochrome) {
  const tint = (text: string, r: number, g = r, b = r) => plain ? text :
    styleText(text, { fg: rgbColor(r, g, b) }, 'truecolor');
  const pulse = animate ? Math.round(21 * (1 - Math.cos(seconds * Math.PI))) : 0;
  const dot = tint('● ', 179 + pulse, 139 + Math.round(pulse / 3), 255 - pulse);
  const label = `${phase}…`;
  const center = (seconds % 3) / 3 * (label.length + 6) - 3;
  const title = animate && !plain ? Array.from(label, (letter, i) =>
    tint(letter, 160 + Math.round(81 * Math.exp(-((i - center) ** 2) / 5)))).join('') : tint(label, 160);
  const time = Math.floor(seconds);
  const elapsed = time < 60 ? `${time}s` : `${Math.floor(time / 60)}m ${String(time % 60).padStart(2, '0')}s`;
  const base = dot + title + tint(`  ${elapsed}`, 160);
  const count = tokens ? ` · ↓ ${tokens} tokens` : '';
  const stop = ' · esc to interrupt';
  const room = width - visibleWidth(base);
  const suffix = room >= (count + stop).length ? count + stop : room >= stop.length ? stop : room >= 6 ? ' · esc' : '';
  return truncateToWidth(base + tint(suffix, 160), width);
}

export function activityClock(redraw: () => void, animate = motion) {
  let timer: ReturnType<typeof setInterval> | undefined;
  return (visible: boolean) => {
    if (visible && timer === undefined) timer = setInterval(redraw, animate ? 100 : 1000);
    if (!visible && timer !== undefined) {
      clearInterval(timer);
      timer = undefined;
    }
  };
}
