import type { Entry } from "../src/context/inspector.ts";
import { visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { working } from "./inspector-model.ts";
import type { InspectorModel } from "./inspector-model.ts";
import {
  adjacent,
  back,
  escape,
  expand,
  filter,
  fitRow,
  guide,
  moveCell,
  note,
  page,
  press,
  relabel,
  rowWidth,
  scroll,
  scrollPreview,
  search,
  select,
  sort,
  undo,
} from "./inspector-controls.ts";
import type { Control, ControlRow } from "./inspector-controls.ts";

import { paint } from "./view-style.ts";

const help = [
  "Browse entries",
  "Pi estimates its own context in tokens. The header can lag working edits and does not predict the next request. A number behind it, such as −9,535, estimates what edits changed since Pi’s last report.",
  "↑↓ or k/j   Select an entry",
  "g / G       First / last entry",
  "Tab / Shift+Tab   Filter · Backspace returns from a detour",
  "z   List: working tokens ↓ or newest first within each search tier. Exact before fuzzy. ? = not shown or unavailable; Local = private. Largest match uses displayed whole-entry estimates, excluding omitted entries.",
  '/   Search locally. Use "quotes" for an exact phrase.',
  "Enter keeps matches without selecting another entry. ↑↓ or click to select. Esc clears search.",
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
  "u   Undo the last edit, or redo it after an undo",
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
      [0, 8, 18, 25].includes(i) ? paint("accent", line) : line,
      width,
    ),
  );
  if (m.snapshot.history) {
    rows.splice(
      1,
      0,
      ...wrapTextWithAnsi(
        "H   Retained input history from List or Hive",
        width,
      ),
    );
  }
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
export const protection = (e: Entry) =>
  e.reason ? `Protected · ${e.reason}` : "Protected";
function protectedRow(m: InspectorModel, e: Entry, room: number) {
  const why = note(protection(e));
  const brief = note(e.reason ?? "Protected");
  const last = m.snapshot.undo ? [undo(m.snapshot.redo)] : [];
  const copy = press("y", "y", "Copy original text");
  return fitRow(
    room,
    [why, ...last, copy],
    [why, ...last],
    [brief, ...last],
    [why],
    [brief],
    [note("Protected")],
  );
}
// The answer to a key that this entry does not take.
export function refusal(e: Entry, key: string) {
  if (!e.actions) {
    return protection(e);
  }
  if (e.omitted) {
    return "Omitted already · r restores it";
  }
  if (key === "r") {
    return "Nothing to restore";
  }
  return e.picture
    ? "An image can only be omitted"
    : "No model draft for this entry · e writes a summary";
}
function actions(m: InspectorModel, room: number) {
  if (m.state.hive.marks.size) {
    return fitRow(room, [note("Clear marks to edit")]);
  }
  const e = m.entry;
  if (e?.picture) {
    return imageActions(e, m.state.expanded, room);
  }
  if (e && !e.actions) {
    return protectedRow(m, e, room);
  }
  return editActions(m, room);
}
function editCommands(keys: string, edit: string) {
  const labels = new Map([
    ["s", "Summarize"],
    ["e", edit],
    ["d", "Omit"],
    ["r", "Restore"],
  ]);
  return Array.from(keys).flatMap((key) => {
    const label = labels.get(key);
    return label ? [press(key, key, label)] : [];
  });
}
function editActions(m: InspectorModel, room: number) {
  const keys = m.entry?.actions ?? "";
  const edit = m.entry?.summary ? "Edit" : "Write";
  const commands = editCommands(keys, `${edit} summary`);
  const all = m.snapshot.undo ? [...commands, undo(m.snapshot.redo)] : commands;
  if (!all.length) {
    return fitRow(room, [press("y", "y", "Copy original text")]);
  }
  return fitRow(room, all, commands, editCommands(keys, edit), [
    relabel(guide, "Show actions"),
  ]);
}
function switchView(m: InspectorModel) {
  const view = press("b", "b", m.mapping ? "List" : "Hive");
  return m.snapshot.history ? [view, press("H History", "H")] : [view];
}
function browse(m: InspectorModel, w: number): [ControlRow, ControlRow] {
  const view = switchView(m);
  const esc = escape(m.state.query ? "Clear" : "Close");
  if (m.mapping) {
    return hiveHints(m, w);
  }
  if (!m.snapshot.entries.length) {
    return [fitRow(w, [guide, escape("Close")]), []];
  }
  const tab = relabel(filter);
  const slash = relabel(search);
  const help = relabel(guide);
  if (!m.entry) {
    return [
      fitRow(
        w,
        [...view, filter, search, guide],
        [...view, filter, search],
        [...view, slash, tab, help],
      ),
      fitRow(w, [esc]),
    ];
  }
  const move = relabel(select, "Move");
  const arrows = relabel(select);
  const nav = fitRow(
    w,
    [...view, select, filter, search, sort, expand, scrollPreview, guide, esc],
    [...view, select, search, filter, expand, guide, esc],
    [...view, move, filter, search, expand, help, esc],
    [...view, arrows, filter, search, expand, help, esc],
    [...view, move, search, guide, esc],
    [...view, slash, tab, help, esc],
    [...view, slash, help, escape()],
  );
  return [actions(m, w), nav];
}
function hiddenHint(m: InspectorModel, w: number) {
  const recover = m.hasDetour ? back : relabel(back, "Show selection");
  return fitRow(w, m.rows.length ? [select, recover] : [recover], [recover]);
}
function hiddenControls(mode: ControlRow, w: number, esc: Control) {
  return fitRow(
    w,
    [...mode, filter, search, esc],
    [...mode, filter, esc],
    [...mode, relabel(filter), relabel(search), escape()],
  );
}
function proposalControls(w: number) {
  const edit = press("e", "e", "Edit");
  const regenerate = press("g", "g", "Regenerate");
  const accept = (label: string) => [press("a", "a", label), edit, regenerate];
  const leave = [scroll, escape("Cancel")];
  return [
    fitRow(
      w,
      accept("Continue to confirmation"),
      accept("Continue"),
      accept("Review"),
    ),
    fitRow(
      w,
      [...leave, note("·"), note("Confirmation required to save")],
      leave,
    ),
  ];
}
// The same rows supply the footer text and its hit areas.
export function footer(m: InspectorModel, w: number): Array<ControlRow> {
  if (m.snapshot.proposal) {
    return proposalControls(w);
  }
  if (m.help) {
    return [fitRow(w, [scroll, page]), fitRow(w, [escape("Back")])];
  }
  if (m.editing) {
    const keep = relabel(expand, "Keep matches");
    return [
      fitRow(w, [keep, select, escape("Clear")], [keep, escape("Clear")]),
      [
        {
          key: 'Use "quotes" for exact text',
          label: "",
          ink: "muted",
          hits: [],
        },
      ],
    ];
  }
  if (m.hidden && m.state.id) {
    const esc = m.state.query
      ? "Clear"
      : m.state.hive.marks.size
        ? "Unmark"
        : m.mapping
          ? "List"
          : "Close";
    const mode = switchView(m);
    return [hiddenHint(m, w), hiddenControls(mode, w, escape(esc))];
  }
  if (m.state.expanded) {
    const list = escape("List");
    const format = press("v", "v", "Plain / formatted");
    return [
      actions(m, w),
      fitRow(
        w,
        [scroll, adjacent, format, guide, list],
        [scroll, relabel(adjacent, "] Entry"), list],
        [scroll, guide, list],
      ),
    ];
  }
  return withBack(m, w);
}
function withBack(m: InspectorModel, w: number) {
  const [primary, secondary] = browse(m, w);
  if (m.canBack && !m.state.hive.marks.size) {
    const extended = [...primary, back];
    if (rowWidth(extended) <= w) {
      return [extended, secondary];
    }
    if (!m.entry?.actions && !m.snapshot.undo) {
      return [[back], secondary];
    }
  }
  return [primary, secondary];
}

function imageActions(e: Entry, expanded: boolean, room: number) {
  const keys = e.actions;
  const action =
    keys === "r"
      ? press("r", "r", "Restore")
      : keys === "d"
        ? press("d", "d", "Omit")
        : note(protection(e));
  const view = relabel(expand, expanded ? "Back" : "Enlarge");
  return fitRow(room, [view, action], [action], [view]);
}

function hiveControls(m: InspectorModel, w: number) {
  const h = m.state.hive;
  const esc = escape(
    m.state.query ? "Clear" : h.marks.size ? "Unmark" : "List",
  );
  // Pad to the width of "Original" so toggling heat never moves its neighbors.
  const heat = press("t", "t", h.original ? "Working " : "Original");
  const focus = press("m", "m", m.tab === "Marked" ? "All" : "Marked");
  const view = switchView(m);
  const compare = press("Space", "space", "Compare");
  const mark = relabel(compare, "Mark");
  const space = relabel(compare);
  const help = relabel(guide);
  return fitRow(
    w,
    [...view, moveCell, compare, focus, heat, sort, expand, guide, esc],
    [...view, compare, focus, heat, search, guide, esc],
    [...view, compare, focus, heat, search, help, esc],
    [...view, mark, focus, heat, search, help, esc],
    [...view, space, focus, heat, search, help, esc],
    [...view, compare, focus, guide],
    [...view, compare, help],
    [...view, space, help],
  );
}
function hiveHints(m: InspectorModel, w: number): [ControlRow, ControlRow] {
  const marked = m.state.hive.marks.size;
  const controls = hiveControls(m, w);
  if (marked) {
    const clear = press("c", "c", "Clear marks to edit");
    const markAll = press("a", "a", "Mark matches");
    const copy = press("y", "y", "Copy focused");
    const totals = note(`Compare only · totals for ${marked} marked`);
    return [
      fitRow(
        w,
        [totals, clear, markAll, copy],
        [note(`${marked} marked`), clear],
        [clear],
      ),
      controls,
    ];
  }
  if (!m.entry) {
    return [fitRow(w, [filter, search, escape("Back")]), controls];
  }
  if (!m.entry.actions) {
    const editable = press("f", "f", "Find editable commands and images");
    const find = relabel(editable, "Find editable entries");
    const last = m.snapshot.undo ? [undo(m.snapshot.redo)] : [];
    return [
      fitRow(
        w,
        [note(protection(m.entry)), find, ...last],
        [editable, ...last],
        [find],
      ),
      controls,
    ];
  }
  return [hiveActions(m, w), controls];
}
function hiveActions(m: InspectorModel, w: number) {
  const primary = actions(m, w);
  const show = m.tab === "Editable" ? "Show all" : "Editable";
  return fitRow(w, [...primary, press("f", "f", show)], primary);
}

export function form(e: Entry) {
  if (e.role === "Private !!") {
    return "Local only";
  }
  if (e.omitted) {
    return e.picture ? "Image omitted · marker" : "Omitted · original below";
  }
  if (e.summary) {
    return e.origin ? "Command + summary · " + e.origin : "Command + summary";
  }
  if (e.role === "compactionSummary" || e.role === "branchSummary") {
    return "Summary";
  }
  return e.role === "Bash" || e.role === "Image" ? "Original" : "Included";
}

const dim = (s: string) => paint("dim", s);
export function actor(e: Entry) {
  switch (e.role) {
    case "user":
      return "You";
    case "assistant":
      return "Pi";
    case "Bash":
      return "Bash";
    case "toolResult":
      return "Tool";
    case "Image":
      return "Image";
    case "Private !!":
      return "!!";
    default:
      return "Other";
  }
}
function weight(e: Entry) {
  const value = working(e);
  return value === undefined ? "?" : "~" + value.toLocaleString("en-US");
}
function stateCue(e: Entry) {
  if (e.omitted) {
    return "Omitted";
  }
  if (e.summary) {
    return "Summary";
  }
  return e.actions ? "" : "Protected";
}
export function listRule(m: InspectorModel, width: number) {
  const border = (s: string) =>
    dim("╭─") + s + dim("─".repeat(width - 3 - visibleWidth(s)) + "╮");
  if (m.full || m.mapping) {
    return border("");
  }
  const lead = m.state.largest
    ? " Working ↓ · tokens "
    : " Newest · Working tokens ";
  const peak = m.largestMatch;
  if (peak && m.rows.length > 1 && !m.editing && !m.notice) {
    const state = stateCue(peak);
    const info = actor(peak) + " " + weight(peak);
    const full =
      " Largest match · " + info + (state ? " · " + state : "") + " ";
    const compact = " Max match " + info + " ";
    const cue = [full, compact].find(
      (text) => visibleWidth(lead + text) + 5 <= width,
    );
    if (cue) {
      return border(paint("muted", lead) + dim("──") + paint("muted", cue));
    }
  }
  return border(paint("muted", lead));
}
const icons = new Map([
  ["Bash", "❯_"],
  ["Image", "▧"],
  ["assistant", "✦"],
  ["user", "●"],
  ["Private !!", "◌"],
  ["bashExecution", "!"],
  ["toolResult", "↳"],
  ["compactionSummary", "◆"],
]);
export function icon(e: Entry) {
  if (e.omitted) {
    return paint("muted", "⊘");
  }
  if (e.summary) {
    return paint("success", "≋");
  }
  return paint("muted", icons.get(e.role) ?? "◇");
}
export function listCost(e: Entry, width: number) {
  if (e.role === "Private !!") {
    return "Local";
  }
  const cue = stateCue(e);
  const cost = weight(e);
  // Reserve the full title or twenty cells before repeating the permission.
  const reserve =
    cue === "Protected" ? 10 + Math.min(20, visibleWidth(e.title)) : 15;
  return cue && cost.length + cue.length + reserve <= width
    ? cue + " " + cost
    : cost;
}
