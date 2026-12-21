import { visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import type { InspectorModel } from "./inspector-model.ts";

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
  "Only eligible older Bash results and user images can change. Private !! commands stay local.",
  "Context hive",
  "b   Switch between list and hive. Oldest at top left; z sorts by heat.",
  "Arrows or hjkl move between matches. Click to focus; Enter expands.",
  "One block per entry. Teal: shell and tools. Blue: chat. Violet: images. Amber: other. The separate header meter shows capacity.",
  "f   Show entries you can summarize or omit. Press f again for All. Edited includes entries you can restore. Latest: last turn. Locks: manual/batch decisions. Logs: large output.",
  "Color follows the strip. Click a segment or label to filter; click again for All. Stronger contrast means more tokens.",
  "t   Working or original token estimates. Heat: 0, 1+, 128+, 512+, 2k+, 8k+. Pi estimates images at 1,200 tokens. Not billing or attention.",
  "Space, Shift-click or click again to mark. Solid white or black: focus. Gold bands: marks. Monochrome: # focus, + marked, @ both. a marks all matches. m isolates marks. c or leaving Hive clears them. Marks are local; clear before editing. y copies only the focused text.",
  "Summaries replace output, not the command. Changes never erase history.",
];
export function helpRows(m: InspectorModel, width: number, height: number) {
  const rows = help.flatMap((line, i) =>
    wrapTextWithAnsi(
      [0, 7, 17, 24].includes(i) ? paint("accent", line) : line,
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
  const tab = m.tab;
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
  if (m.state.hive.marks.size) {
    return hints(room, "Clear marks to edit");
  }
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
        : "Only eligible older commands and images can be edited",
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
  if (m.mapping) {
    return hiveHints(m, w);
  }
  if (!m.snapshot.entries.length) {
    return [hints(w, "? Help  Esc Close"), ""];
  }
  if (!m.entry) {
    return [
      hints(
        w,
        "b Hive  Tab Filter  / Search  ? Help",
        "b Hive  Tab Filter  / Search",
      ),
      hints(w, esc),
    ];
  }
  const nav = hints(
    w,
    `b Hive  ↑↓ Select  Tab Filter  / Search  z Sort  Enter Expand  ^N/^P Scroll  ? Help  ${esc}`,
    `b Hive  ↑↓ Select  / Search  Tab Filter  Enter Expand  ? Help  ${esc}`,
    `b Hive  ↑↓ Move  / Search  ? Help  ${esc}`,
    `b Hive  /  Tab  ?  ${esc}`,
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

function hiveHints(m: InspectorModel, w: number) {
  const h = m.state.hive;
  const marked = h.marks.size;
  const esc = m.state.query ? "Esc Clear" : marked ? "Esc Unmark" : "Esc List";
  const heat = h.original ? "t Working" : "t Original";
  const focus = m.tab === "Marked" ? "m All" : "m Marked";
  const controls = hints(
    w,
    `b List  hjkl Move  Space Compare  ${focus}  ${heat}  z Sort  Enter Expand  ? Help  ${esc}`,
    `b List  Space Compare  ${focus}  ${heat}  / Search  ? Help  ${esc}`,
    `b List  Space Compare  ${focus}  ? Help`,
    "b List  Space Compare  ?",
  );
  const set = hints(
    w,
    `Compare only · totals for ${marked} marked  c Clear marks to edit  a Mark matches  y Copy focused`,
    `${marked} marked  c Clear marks to edit`,
    "c Clear marks to edit",
  );
  if (!m.entry && !marked) {
    return [hints(w, "Tab Filter  / Search  Esc Back"), controls];
  }
  if (marked) {
    return [set, controls];
  }
  if (m.entry && !m.entry.actions) {
    return [
      hints(
        w,
        "f Find editable commands and images" +
          (m.snapshot.undo ? "  u Undo last edit" : ""),
        "f Find editable entries",
      ),
      controls,
    ];
  }
  return [hiveActions(m, w), controls];
}
function hiveActions(m: InspectorModel, w: number) {
  const primary = actions(m, w);
  const filter = m.tab === "Editable" ? "f Show all" : "f Editable";
  return visibleWidth(primary) + filter.length + 2 <= w
    ? primary + "  " + hints(w, filter)
    : primary;
}
