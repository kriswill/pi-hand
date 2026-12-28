import { visibleWidth } from "@earendil-works/pi-tui";
import { paint } from "./view-style.ts";

// What a footer cell shows and what clicking it does, decided together.
// Hits run left to right in terminal cells; one without a width covers the
// rest of the control. A control without hits is inert text.
export type Control = {
  readonly key: string;
  readonly label: string;
  readonly ink?: "muted";
  readonly hits: ReadonlyArray<{ action: string; width?: number }>;
};
export type ControlRow = ReadonlyArray<Control>;
const gap = "  ";

export function press(key: string, action: string, label = ""): Control {
  return { key, label, hits: [{ action }] };
}
export function relabel(control: Control, label = ""): Control {
  return { ...control, label };
}
// Emphasize the first word, as for a key, but never make it one.
export function note(text: string): Control {
  const [key = "", ...rest] = text.split(" ");
  return { key, label: rest.join(" "), hits: [] };
}

export const select: Control = {
  key: "↑↓",
  label: "Select",
  hits: [{ action: "up", width: 1 }, { action: "down" }],
};
export const scroll = relabel(select, "Scroll");
export const scrollPreview: Control = {
  key: "^N/^P",
  label: "Scroll",
  hits: [{ action: "ctrl+n", width: 3 }, { action: "ctrl+p" }],
};
export const page: Control = {
  key: "PgUp/PgDn",
  label: "Page",
  hits: [{ action: "pageUp", width: 5 }, { action: "pageDown" }],
};
export const adjacent: Control = {
  key: "[",
  label: "] Previous / next",
  hits: [{ action: "[", width: 2 }, { action: "]" }],
};
// Each letter moves its own way; the label does nothing.
export const moveCell: Control = {
  key: "hjkl",
  label: "Move",
  hits: ["left", "down", "up", "right"].map((action) => ({
    action,
    width: 1,
  })),
};
export const filter = press("Tab", "tab", "Filter");
export const search = press("/", "/", "Search");
export const sort = press("z", "z", "Sort");
export const expand = press("Enter", "enter", "Expand");
export const guide = press("?", "?", "Help");
export const back = press("Backspace", "backspace", "Back");
export const undo = (again = false) =>
  press("u", "u", again ? "Redo" : "Undo last edit");
export const escape = (label = "") => press("Esc", "escape", label);

function plain({ key, label }: Control) {
  return label ? `${key} ${label}` : key;
}
export function rowWidth(row: ControlRow) {
  return visibleWidth(row.map(plain).join(gap));
}
// Use the first variant that fits. Controls in the others get no hit area.
export function fitRow(room: number, ...variants: Array<ControlRow>) {
  return variants.find((row) => rowWidth(row) <= room) ?? [];
}
export function drawRow(row: ControlRow) {
  return row
    .map(({ key, label, ink }) => {
      const cap = key && paint(ink ?? "accent", key);
      return label ? `${cap} ${label}` : cap;
    })
    .join(gap);
}
export function rowHits(row: ControlRow, left: number) {
  let start = left;
  return row.flatMap((control) => {
    const right = start + visibleWidth(plain(control));
    let x = start;
    start = right + gap.length;
    return control.hits.map(({ action, width }) => {
      const hit = { x, end: width === undefined ? right : x + width, action };
      x = hit.end;
      return hit;
    });
  });
}
