// What ? shows in the inspector.
import { wrapTextWithAnsi } from "@earendil-works/pi-tui";
import type { InspectorModel } from "./inspector-model.ts";
import { paint } from "./view-style.ts";

const help = [
  "Browse entries",
  "Pi estimates its own context in tokens. The header can lag working edits and does not predict the next request. A number behind it, such as −9,535, estimates what edits changed since Pi’s last report.",
  "↑↓ or k/j   Select an entry",
  "g / G       First / last entry",
  "Tab / Shift+Tab   Filter · Backspace returns from a detour",
  "z   List: the largest working entry first, then back to where you were, within each search tier. Exact before fuzzy. ? = not shown or unavailable; Local = private. Largest match uses displayed whole-entry estimates, excluding omitted entries.",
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
  "d   Omit command and output. A reply that also has text or reasoning stays, with its command; only the output goes.",
  "r   Restore original content",
  "u   Undo the last edit, or redo it after an undo",
  "Editable: a Bash result or your image, which you can change now. Not yet: in the latest turn, and checked again after your next message. Protected: stays, and the reason says why. Conversation: never edited. Restorable: changed already, and only r is left. Private !! commands stay local.",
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
