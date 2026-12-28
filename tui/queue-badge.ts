import type { Lane } from "./waiting.ts";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import type { TuiMouseEvent } from "@earendil-works/pi-tui";
import type { QueuePanel } from "./queue-panel.ts";
import type { Room } from "./queue-layout.ts";
import { paint } from "./view.ts";

type Host = {
  panel: () => QueuePanel | undefined;
  room: (width: number) => Room;
  // Undefined while the queue belongs to another session.
  text: () => { count: string; notice: string } | undefined;
  click: () => void;
};
// Left out while the count takes no click.
export const clickHint = " · click count to ";
const escapeStops = "↓ then Esc stops the job";
// Inert: a job runs, and Escape needs another key first.
export function shown(notice: string, open: boolean, inert: boolean) {
  const stale = !inert && notice.endsWith(escapeStops);
  const edit = notice.startsWith("Edit kept")
    ? `Edit kept${clickHint}open`
    : "";
  const text = stale ? edit : notice;
  return open ? text : (text.split(clickHint, 1)[0] ?? "");
}
export const stops = (windows: boolean, kept?: QueuePanel) =>
  `${kept?.edited ? "Edit kept · " : ""}${windows ? escapeStops : "Ctrl+C stops the job"}`;
export const unsent = (lane: Lane | undefined, key: string) =>
  lane
    ? ` Unsent · ${lane === "followUp" ? `${key} later` : "Enter steers"}`
    : "";
// One slot above the prompt: the open list, or how many prompts wait.
export function queueBadge(host: Host) {
  // Blank rows drawn above a list that has a fixed slot.
  let gap = 0;
  // Columns of the count that a click may use, as last drawn.
  let reach = 0;
  return {
    invalidate: () => host.panel()?.invalidate(),
    render(width: number) {
      const panel = host.panel();
      if (panel) {
        const rows = panel.render(width);
        gap = Math.max(0, (host.room(width).slot ?? 0) - rows.length);
        return [...Array.from({ length: gap }, () => ""), ...rows];
      }
      const { count = "", notice = "" } = host.text() ?? {};
      reach = visibleWidth(count);
      // Keep the count on the last row. The open list has only its key hints
      // there, so a double-click cannot reach one of its buttons.
      return [notice, count && paint("accent", count)].flatMap((row) =>
        row ? [truncateToWidth(row, width)] : [],
      );
    },
    handleMouse(e: TuiMouseEvent) {
      const panel = host.panel();
      if (panel) {
        return panel.handleMouse({
          ...e,
          y: e.y - gap,
          height: e.height - gap,
        });
      }
      if (
        e.type === "click" &&
        e.button === "left" &&
        e.y === e.height - 1 &&
        e.x < reach
      ) {
        host.click();
      }
      return { handled: true };
    },
  };
}
