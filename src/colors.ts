import type { Theme } from "@earendil-works/pi-coding-agent";
import { rgbColor as rgb } from "@earendil-works/pi-tui";

// Pi handles truecolor vs indexed terminals. Keep the host's contrast on light themes.
const dark = {
  dim: rgb(88, 88, 88),
  muted: rgb(160, 160, 160),
  accent: rgb(179, 139, 255),
  success: rgb(48, 220, 125),
};
export function ink(theme: Theme, tone: keyof typeof dark, text: string) {
  return theme.appearance === "dark"
    ? theme.style(text, { fg: dark[tone] })
    : theme.fg(tone, text);
}
