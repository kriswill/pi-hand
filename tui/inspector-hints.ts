import { visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import type { InspectorModel } from "./inspector-model.ts";
import { filters } from "./inspector-model.ts";
import { paint } from "./view-style.ts";

const help = [
  "Browse entries",
  "↑↓ or k/j   Select an entry",
  "g / G       First / last entry",
  "Tab / Shift+Tab   Change filter",
  "z   Sort by size or newest first",
  '/   Search locally. Use "quotes" for an exact phrase.',
  "Enter keeps matches. Esc clears the search.",
  "Preview",
  "Enter   Expand or return to list",
  "↑↓ or k/j   Scroll when expanded",
  "[ / ]   Previous / next when expanded",
  "Ctrl+N / Ctrl+P   Down / up",
  "Ctrl+D / Ctrl+U   Half page",
  "PgDn / PgUp   Full page",
  "Home / End   Top / bottom",
  "v   Plain or formatted text",
  "y   Copy original display text",
  "Change future requests",
  "s   Ask the model for a draft",
  "e   Write or edit a summary",
  "d   Omit command and output",
  "r   Restore original content",
  "u   Undo last context edit",
  "Only eligible older Bash results can change. Protected entries stay as they are. Private !! commands stay local.",
  "Summaries replace output, not the command. Changes never erase history.",
];
export function helpRows(m: InspectorModel, width: number, height: number) {
  const rows = help.flatMap((line, i) =>
    wrapTextWithAnsi(
      [0, 7, 17].includes(i) ? paint("accent", line) : line,
      width,
    ),
  );
  m.helpOffset = Math.max(0, Math.min(m.helpOffset, rows.length - height));
  return rows.slice(m.helpOffset, m.helpOffset + height);
}
export function emptyState(m: InspectorModel) {
  if (!m.snapshot.entries.length) {
    return ["No messages yet", "Esc to return to chat"];
  }
  const tab = filters[m.state.filter];
  if (m.state.query) {
    return [`No matches in ${tab}`, "Esc to clear search"];
  }
  const labels = [
    "No messages yet",
    "No commands yet",
    "No conversation yet",
    "No images yet",
    "No saved edits",
    "No omitted entries",
  ];
  return [labels[m.state.filter] ?? "No entries", "Tab to change filter"];
}
function hints(room: number, ...options: Array<string>) {
  const line = options.find((text) => visibleWidth(text) <= room) ?? "";
  return line
    .split("  ")
    .map((item) => item.replace(/^\S+/, (key) => paint("accent", key)))
    .join("  ");
}
function actions(m: InspectorModel, room: number) {
  const e = m.entry;
  if (e?.picture) {
    return imageActions(e.actions, m.state.expanded, room);
  }
  const keys = e?.actions ?? "";
  const labels = new Map([
    ["s", "Summarize"],
    ["e", e?.summary ? "Edit summary" : "Write summary"],
    ["d", "Omit"],
    ["r", "Restore"],
  ]);
  const commands = Array.from(keys, (key) => `${key} ${labels.get(key)}`);
  const undo = m.snapshot.undo ? ["u Undo last edit"] : [];
  const all = [...commands, ...undo];
  if (!all.length) {
    return hints(
      room,
      e?.role === "Private !!"
        ? "Private command · not sent to the model"
        : "Only eligible older Bash results can be edited",
      "y Copy original text",
    );
  }
  return hints(
    room,
    all.join("  "),
    commands.join("  "),
    commands
      .join("  ")
      .replace("Write summary", "Write")
      .replace("Edit summary", "Edit"),
    "? Show actions",
  );
}
function browse(m: InspectorModel, w: number) {
  const esc = m.state.query ? "Esc Clear" : "Esc Close";
  if (!m.snapshot.entries.length) {
    return [hints(w, "? Help  Esc Close"), ""];
  }
  if (!m.entry) {
    return [
      hints(w, "Tab Filter  / Search  ? Help", "Tab Filter  / Search"),
      hints(w, esc),
    ];
  }
  const nav = hints(
    w,
    `↑↓ Select  Tab Filter  / Search  z Sort  Enter Expand  ^N/^P Scroll  ? Help  ${esc}`,
    `↑↓ Select  / Search  Tab Filter  Enter Expand  ? Help  ${esc}`,
    `↑↓ Move  / Search  ? Help  ${esc}`,
    `↑↓  /  Tab  ? Help  ${esc}`,
  );
  return [actions(m, w), nav];
}
export function footer(m: InspectorModel, w: number) {
  if (m.snapshot.proposal) {
    return [
      hints(
        w,
        "a Continue to confirmation  e Edit  g Regenerate",
        "a Continue  e Edit  g Regenerate",
        "a Review  e Edit  g Regenerate",
      ),
      hints(
        w,
        "↑↓ Scroll  Esc Cancel  ·  Confirmation required to save",
        "↑↓ Scroll  Esc Cancel",
      ),
    ];
  }
  if (m.help) {
    return [hints(w, "↑↓ Scroll  PgUp/PgDn Page"), hints(w, "Esc Back")];
  }
  if (m.editing) {
    return [
      hints(w, "Enter Keep matches  Esc Clear"),
      paint("muted", 'Use "quotes" for exact text'),
    ];
  }
  if (m.state.expanded) {
    return [
      actions(m, w),
      hints(
        w,
        "↑↓ Scroll  [ ] Previous / next  v Plain / formatted  ? Help  Esc List",
        "↑↓ Scroll  [ ] Entry  Esc List",
        "↑↓ Scroll  ? Help  Esc List",
      ),
    ];
  }
  return browse(m, w);
}

function imageActions(keys: string, expanded: boolean, room: number) {
  const action = keys === "r" ? "r Restore" : keys === "d" ? "d Omit" : "";
  const view = expanded ? "Enter Back" : "Enter Enlarge";
  return hints(room, `${view}  ${action}`);
}
