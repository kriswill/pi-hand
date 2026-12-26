import {
  CURSOR_MARKER,
  matchesKey,
  parseKey,
  stripTerminalSequences,
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import type { Component, TuiMouseEvent } from "@earendil-works/pi-tui";
import { clean, paint } from "./view-style.ts";
import type { QueueEdit, WaitingItem } from "./waiting.ts";

type Act = (click?: TuiMouseEvent) => void;
export type Action = { label: string; x: number; act: Act };
export type Hit = { y: number; left: number; right: number; act: Act };

// Whole phrases in priority order. Never leave half a key name at the edge.
export function phrases(items: Array<string>, width: number) {
  let line = "";
  for (const item of items) {
    const next = line ? `${line} · ${item}` : ` ${item}`;
    if (visibleWidth(next) > width) {
      break;
    }
    line = next;
  }
  return line || truncateToWidth(` ${items[0] ?? ""}`, width);
}
// All that fits in a collapsed list. "Done" would apply edits nobody can see.
export function oneLine(
  unseen: boolean,
  edited: boolean,
  arrived: number,
  blocked: boolean,
  width: number,
) {
  const close = edited ? "Esc close, keep edit" : "Esc close";
  const done = blocked
    ? "Esc done, stays held"
    : arrived
      ? `Esc done, sends all ${arrived}`
      : "Esc done";
  if (!unseen && visibleWidth(` ${done}`) > width) {
    const text = width >= 16 ? "Esc hold · widen" : "Esc hold";
    return { keep: true, text: truncateToWidth(text, width) };
  }
  return {
    keep: unseen,
    text: phrases(
      [
        unseen ? close : done,
        blocked ? "waits for your next prompt" : "queue paused",
        "enlarge to edit",
      ],
      width,
    ),
  };
}
// Delivery is paused here even though the agent itself may carry on.
export function paused(blocked: boolean, finished: boolean, width: number) {
  if (blocked) {
    return ["Queue held", "waits for your next prompt"];
  }
  const working = width < 40 ? "working" : "still working";
  return ["Queue paused", `agent ${finished ? "finished" : working}`];
}
// What closing the list does. After a Stop nothing goes until the user sends.
export function closing(left: number, blocked: boolean, width: number) {
  if (!left) {
    return "Esc done";
  }
  if (!blocked) {
    return "Esc done, resumes";
  }
  return width < 40
    ? "Esc done, stays held"
    : "Esc done, waits for your next prompt";
}
// Prompts queued after the list opened are not in it, but Done releases them.
export function arrivals(count: number, blocked: boolean, width: number) {
  const them = count === 1 ? "it" : "them";
  const effect = blocked ? "held too" : `Done sends ${them} too`;
  const notice = ` +${count} new · ${effect}`;
  // A queue count is bounded by the array length (at most ten digits).
  const short = blocked ? ` +${count} new held` : ` Done sends +${count} new`;
  return paint("accent", visibleWidth(notice) <= width ? notice : short);
}
// Each button has its own column. One that appears or goes away never moves
// another under a pointer that is still clicking.
export function buttonRow(actions: Array<Action>, y: number, base = "") {
  let row = base;
  const hits = actions.map(({ label, x, act }): Hit => {
    const text = `[${label}]`;
    row = row.slice(0, x).padEnd(x) + text + row.slice(x + text.length);
    return { y, left: x, right: x + visibleWidth(text), act };
  });
  return { row, hits };
}
export function heading(items: Array<string>, count: string, width: number) {
  const tail = count ? ` ${count} ─` : "";
  const title = phrases(items, width - 3 - visibleWidth(tail));
  const fill = width - 2 - visibleWidth(title) - 1 - visibleWidth(tail);
  return `──${title} ${"─".repeat(Math.max(0, fill))}${tail}`;
}
// Keep the cursor in view when the editor is taller than the room it has.
export function aroundCursor(rows: ReadonlyArray<string>, room: number) {
  const extra = Math.max(0, rows.length - room);
  const at = rows.findIndex((row) => row.includes(CURSOR_MARKER));
  const start = Math.max(0, Math.min(extra, at, at - room + 2));
  return {
    rows: rows.slice(start, start + room),
    above: start > 0,
    below: start < extra,
  };
}

// Something the operator pressed, not a pointer move or a terminal's report.
export function pressed(data: string) {
  return (
    parseKey(data) !== undefined ||
    /^[^\p{Cc}]/u.test(data) ||
    data.startsWith("\u001b[200~")
  );
}
export function motion(key: string) {
  if (matchesKey(key, "alt+up") || matchesKey(key, "alt+k")) {
    return -1;
  }
  if (matchesKey(key, "alt+down") || matchesKey(key, "alt+j")) {
    return 1;
  }
  return 0;
}
export function title(item: WaitingItem) {
  const lane = item.lane === "steer" ? "Steer" : "Later";
  const source = item.foreign ? " (extension)" : "";
  return `#${item.id} ${lane}${source}${item.pictures.length ? ` +${item.pictures.length} img` : ""}`;
}
const label = (item: WaitingItem) =>
  `⠿ ${title(item)}  ${clean(item.text).trim().replaceAll(/\s+/gu, " ")}`;
export function listRow(item: WaitingItem, flag: string, width: number) {
  const text = truncateToWidth(`${flag} ${label(item)}`, width, "…");
  return flag === " "
    ? text
    : paint(flag === "›" ? "success" : "accent", stripTerminalSequences(text));
}
export function shortcuts(editing: boolean, edit: QueueEdit, width: number) {
  if (editing) {
    return paint("muted", phrases(["Ctrl+J new line"], width));
  }
  const move =
    edit.rows.length > 1 ? ["↑↓ select", "Alt+↑↓ reorder", "drag ⠿"] : [];
  const undo = edit.changes ? ["Ctrl+Z undo"] : [];
  return paint("muted", phrases([...move, ...undo], width));
}
export function dragHint(
  edit: QueueEdit,
  from: number,
  to: number | undefined,
  width: number,
) {
  const place =
    to === undefined
      ? "Drag within lane"
      : `Drop ${to < from ? "above" : "below"} #${edit.rows[to]?.id}`;
  return phrases([place, "Esc cancel"], width);
}
// Items never change in place, and the busy line redraws ten times a second.
const wrapped = new WeakMap<
  WaitingItem,
  { width: number; lines: Array<string> }
>();
export function details(item: WaitingItem, width: number) {
  const known = wrapped.get(item);
  if (known?.width === width) {
    return known.lines;
  }
  const lines = detailLines(item, width);
  wrapped.set(item, { width, lines });
  return lines;
}
// Repeat a prompt below the list only when its row cannot show all of it.
function detailLines(item: WaitingItem, width: number) {
  const long =
    visibleWidth(label(item)) + 2 > width || item.text.trim().includes("\n");
  const names = item.pictures.map(
    ({ name }) => clean(name).split(/[\\/]/u).at(-1) ?? "",
  );
  return [
    ...(names.length
      ? [truncateToWidth(`Images: ${names.join(", ")}`, width - 14, "…")]
      : []),
    ...(long ? wrapTextWithAnsi(clean(item.text).trim(), width - 14) : []),
  ];
}
// Same height for every selection, so choosing a row never moves the list.
export function detailView(
  lines: ReadonlyArray<string>,
  scroll: number,
  rows: number,
  width: number,
) {
  const last = Math.max(0, lines.length - rows);
  return Array.from({ length: rows }, (_, i) => {
    const line = lines[scroll + i];
    const above = i === 0 ? scroll : 0;
    const below = i === rows - 1 ? last - scroll : 0;
    const more = [above ? `↑${above}` : "", below ? `↓${below}` : ""]
      .filter(Boolean)
      .join(" ");
    const text = line === undefined ? "" : `    │ ${line}`;
    const gap = width - visibleWidth(text) - visibleWidth(more);
    return paint(
      "muted",
      more ? text + " ".repeat(Math.max(1, gap)) + more : text,
    );
  });
}
// Rows the list may use, the rows drawn beneath it, and the size of its slot
// when that is fixed. The draft below is summarized only in the last case.
export type Room = { height: number; below: number; slot?: number };
export type PanelHost = {
  valid: () => boolean;
  done: () => void;
  // Close without applying anything. The same list returns when reopened.
  keep: () => void;
  stop: () => void;
  room: (width: number) => Room;
};
export const minimumRows = 6;
const summaryRows = 3;
// The queue count is drawn directly above the prompt. After the click that
// opens the list, nothing on that row or the next one may be a button.
//
// Usually the draft keeps its height, so the list ends on the count's row with
// two rows of key hints. If a tall draft leaves too little room above, use the
// rows saved by summarizing it, so that the whole list starts below the count.
// Otherwise only the one-line way out fits.
export function placement(
  screen: { width: number; height: number },
  prompt: number,
  others: { above: number; below: number },
): Room {
  const below = others.below + prompt;
  const height = screen.height - others.above - below;
  const saved = prompt - summaryRows;
  if (screen.width < 32 || screen.height < 10) {
    return { height: 0, below };
  }
  // The closed count and its notice must have fit, or its row is not known.
  if (height < minimumRows && height >= 2 && saved >= minimumRows) {
    return {
      height: saved,
      below: others.below + summaryRows,
      slot: saved + 1,
    };
  }
  return { height, below };
}

type Draft = Component & { getExpandedText(): string };
type Pictures = { panel: Component; count: number };
// Stands in for the live prompt while the list owns the keyboard. It is not
// focusable and swallows the mouse, so neither can reach the unsent draft.
// Unless summarized, it has exactly the height of the prompt it replaces.
export function draftPreview(
  editor: Draft,
  pictures: Pictures,
  summarized: (width: number) => boolean,
): Component {
  return {
    invalidate() {},
    handleMouse: () => ({ handled: true }),
    render(width) {
      const text = editor.getExpandedText();
      const thumbnails = pictures.panel.render(width);
      const draft = editor
        .render(width)
        .map((row) => paint("dim", stripTerminalSequences(row)));
      const short = summarized(width);
      const blank = !text.trim() && draft.length === summaryRows;
      if (!short && !blank) {
        return [...thumbnails, ...draft];
      }
      const count = short ? pictures.count : 0;
      const images = count ? `${count} image${count === 1 ? "" : "s"}` : "";
      const lines = clean(text).trim().split("\n");
      const more = lines.length - 1;
      const rest = [more ? `+${more} lines` : "", images].filter(Boolean);
      const suffix = rest.length ? ` · ${rest.join(" · ")}` : "";
      const first = lines[0] || (count ? "Draft" : "Close the queue to write");
      const left = Math.max(1, width - 2 - visibleWidth(suffix));
      const rule = "─".repeat(width);
      const summary = [
        rule,
        truncateToWidth(
          `› ${truncateToWidth(first, left, "…")}${suffix}`,
          width,
        ),
        rule,
      ].map((row) => paint("dim", row));
      return short ? summary : [...thumbnails, ...summary];
    },
  };
}
