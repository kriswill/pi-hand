import type { Entry } from "../src/context/inspector.ts";
import { present } from "../src/values.ts";
import type { InspectorModel } from "./inspector-model.ts";

export function logOutput(e: Entry) {
  return (
    ["Bash", "toolResult", "bashExecution"].includes(e.role) && e.bytes >= 8192
  );
}
// The ID of a picture is its message's, then its place there.
const messageOf = (e: Entry | undefined) =>
  e?.picture ? e.id.replace(/:image:\d+$/u, "") : e?.id;
export function weight(e: Entry, original: boolean) {
  return (original ? e.originalTokens : e.tokens) ?? 0;
}
export function density(tokens: number) {
  return tokens
    ? Math.min(5, 1 + Math.max(0, Math.floor(Math.log2(tokens / 32) / 2)))
    : 0;
}
// Each row contributes to exactly one segment, even when edited.
export function category(e: Entry) {
  if (e.picture) {
    return "Images";
  }
  switch (e.role) {
    case "Bash":
    case "bashExecution":
    case "toolResult":
    case "Private !!":
      return "Shell";
    case "user":
    case "assistant":
      return "Chat";
    default:
      return "Other";
  }
}
// Slots are snapshot indices, never edit targets. Only the original selection
// path in Inspector can emit an action. Marks stay local to this review.
export class Hive {
  active = false;
  original = false;
  marks = new Set<string>();
  slots: Array<number> = [];
  positions = new Map<number, number>();
  top = 0;
  arrange(m: InspectorModel, hits: Set<number>) {
    const entries = m.snapshot.entries;
    // Oldest first, but the pictures of one message as they were attached.
    this.slots = entries
      .map((_, i) => i)
      .sort((a, b) =>
        messageOf(entries[a]) === messageOf(entries[b]) ? a - b : b - a,
      );
    if (m.state.largest) {
      this.slots.sort(
        (a, b) =>
          weight(present(entries[b]), this.original) -
          weight(present(entries[a]), this.original),
      );
    }
    const rows = this.slots.filter((i) => hits.has(i));
    this.positions = new Map(rows.map((index, pos) => [index, pos]));
    return rows;
  }
  toggle(m: InspectorModel) {
    if (this.marks.size) {
      m.notice = `${this.marks.size} marks cleared · List view`;
    }
    const previous = m.tab;
    this.active = !this.active;
    this.marks.clear();
    this.top = 0;
    m.state.filter = Math.max(0, m.tabs.indexOf(previous ?? "All"));
    m.refresh(true);
  }
  markMatches(m: InspectorModel) {
    for (const index of m.rows) {
      this.marks.add(present(m.snapshot.entries[index]).id);
    }
  }
  mark(m: InspectorModel) {
    const e = m.entry;
    if (!e) {
      return;
    }
    if (!this.marks.delete(e.id)) {
      this.marks.add(e.id);
    }
    const pos = m.position;
    if (m.tab === "Marked") {
      if (!this.marks.size) {
        this.clear(m);
      } else {
        m.refresh();
        m.select(pos);
      }
    }
  }
  clear(m: InspectorModel) {
    this.marks.clear();
    if (m.tab === "Marked") {
      m.state.filter = 0;
    }
    m.refresh(true);
  }
}
export function hiveGrid(width: number, height: number, total: number) {
  const legend = height >= 12 ? 3 : height >= 6 ? 1 : 0;
  const header = height >= 4 ? 2 : 1;
  const room = Math.max(1, height - header - legend);
  // Terminal cells are roughly twice as tall as wide. Balance a compact
  // rectangle from the unfiltered slots, not the current match count.
  const columns = Math.min(
    Math.max(1, width - 2),
    Math.max(1, Math.ceil(Math.sqrt(2 * total)), Math.ceil(total / room)),
  );
  return { columns, rows: room, header, legend };
}
const directions = new Map([
  ["h", "left"],
  ["j", "down"],
  ["k", "up"],
  ["l", "right"],
]);
export function hiveKey(m: InspectorModel, key: string, columns: number) {
  const hive = m.state.hive;
  if (key === "b") {
    hive.toggle(m);
    return true;
  }
  if (!hive.active) {
    return false;
  }
  switch (key) {
    case "a":
      hive.markMatches(m);
      return true;
    case "space":
      hive.mark(m);
      return true;
    case "c":
      hive.clear(m);
      return true;
    case "f":
    case "m": {
      m.detour();
      const tab = key === "f" ? "Editable" : "Marked";
      m.state.filter = m.tab === tab ? 0 : m.tabs.indexOf(tab);
      m.refresh(true);
      return true;
    }
    case "t":
      hive.original = !hive.original;
      m.refresh(true);
      return true;
    default:
      return moveHive(m, directions.get(key) ?? key, columns);
  }
}
// Skip holes left by search. Vertical moves choose the nearest occupied
// column in the next nonempty row; horizontal moves follow reading order.
export function moveHive(m: InspectorModel, key: string, columns: number) {
  const hive = m.state.hive;
  if (key === "left" || key === "right") {
    m.select(m.position + (key === "left" ? -1 : 1));
    return true;
  }
  if (key !== "up" && key !== "down") {
    return false;
  }
  if (m.hidden) {
    m.select(0);
    return true;
  }
  const delta = key === "up" ? -1 : 1;
  const at = hive.slots.indexOf(m.rows[m.position] ?? -1);
  const col = at % columns;
  for (
    let row = Math.floor(at / columns) + delta;
    row >= 0 && row * columns < hive.slots.length;
    row += delta
  ) {
    const next = nearest(hive, row, columns, col);
    if (next !== undefined) {
      m.select(next);
      return true;
    }
  }
  return true;
}
function nearest(hive: Hive, row: number, columns: number, col: number) {
  let best,
    dist = Infinity;
  for (let i = 0; i < columns; i++) {
    const pos = hive.positions.get(hive.slots[row * columns + i] ?? -1);
    const distance = Math.abs(i - col);
    if (pos !== undefined && distance < dist) {
      dist = distance;
      best = pos;
    }
  }
  return best;
}
