import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { paint } from "./view.ts";

const shortcuts = [
  ["/", "commands"],
  ["!cmd", "Bash → context"],
  ["!!cmd", "Bash (no context)"],
  ["!shell:", "e.g. !!pwsh: pwd"],
  ["@", "find a file"],
  ["enter", "send or steer"],
  ["alt+enter", "queue follow-up"],
  ["↑ ↓", "history or select"],
  ["tab", "complete"],
  ["esc", "dismiss or stop"],
  ["f7", "context (keeps draft)"],
  ["ctrl+o", "tool details"],
  ["ctrl+v", "paste image"],
  ["pgup pgdn", "scroll"],
  process.platform === "win32"
    ? ["/quit", "exit (or /exit)"]
    : ["ctrl+d", "quit when empty"],
  ["?", "shortcuts"],
] as const;
export function keys(width: number, followUp: string) {
  const cols = Math.min(3, Math.max(1, Math.floor(width / 31)));
  const n = Math.ceil(shortcuts.length / cols),
    size = Math.floor(width / cols);
  return Array.from({ length: n }, (_, i) =>
    Array.from({ length: cols }, (_, j) => {
      const entry = shortcuts[i + n * j];
      if (!entry) {
        return "";
      }
      const label =
        entry[0] === "alt+enter" ? followUp.toLowerCase() : entry[0];
      const row = truncateToWidth(
        "  " + paint("accent", label.padEnd(11)) + paint("muted", entry[1]),
        size,
      );
      return row + " ".repeat(Math.max(0, size - visibleWidth(row)));
    }).join(""),
  );
}
