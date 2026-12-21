import type { Entry, Snapshot } from "../src/context/inspector.ts";
import { present } from "../src/values.ts";

export const filters = [
  "All",
  "Commands",
  "Conversation",
  "Images",
  "Edited",
  "Omitted",
];
function includes(entry: Entry, filter: number) {
  switch (filter) {
    case 1:
      return (
        entry.role === "Bash" ||
        entry.role === "bashExecution" ||
        entry.role === "Private !!"
      );
    case 2:
      return (
        entry.role === "user" || entry.role === "assistant" || !!entry.picture
      );
    case 3:
      return !!entry.picture;
    case 4:
      return !!entry.summary || entry.omitted;
    case 5:
      return entry.omitted;
    default:
      return true;
  }
}
export function original(e: Entry) {
  return e.command ? `Command\n${e.command}\n\nOutput\n${e.body}` : e.body;
}
export function size(bytes: number) {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  return bytes < 1_048_576
    ? `${(bytes / 1024).toFixed(1)} KiB`
    : `${(bytes / 1_048_576).toFixed(1)} MiB`;
}
// A Unicode lowercase mapping can expand a code point (İ → i + dot).
// Keep the pre-folded list index fast; only remap offsets for preview hits.
export function previewHit(text: string, query: string) {
  const folded = text.toLowerCase();
  const hit = findText(folded, query);
  if (!hit || folded.length === text.length || !hit.length) {
    return hit;
  }
  let original = 0,
    offset = 0,
    start = 0;
  for (const point of text) {
    if (offset <= hit.start) {
      start = original;
    }
    offset += point.toLowerCase().length;
    original += point.length;
    if (offset >= hit.start + hit.length) {
      break;
    }
  }
  return { ...hit, start, length: original - start };
}
// Keep fuzzy matches near each other: a long build log shouldn't match every query.
export function findText(text: string, query: string) {
  const needle = query.trim().toLowerCase();
  const exact =
    needle.startsWith('"') && needle.endsWith('"') && needle.length > 1;
  const term = exact ? needle.slice(1, -1) : needle;
  const start = text.indexOf(term);
  if (start !== -1) {
    return { start, length: term.length, rank: 0 };
  }
  if (exact) {
    return;
  }
  let first = -1,
    index = 0;
  for (let i = 0; i < text.length; i++) {
    if (i - first > term.length * 3 + 8 || text[i] === "\n") {
      index = 0;
      first = -1;
    }
    if (text[i] !== term[index]) {
      continue;
    }
    if (index === 0) {
      first = i;
    }
    if (++index === term.length) {
      return { start: first, length: i - first + 1, rank: 1 };
    }
  }
  return undefined;
}
export function bookmark(token: string) {
  return {
    token,
    filter: 0,
    id: "",
    query: "",
    offset: 0,
    expanded: false,
    raw: false,
    largest: false,
  };
}
export type Bookmark = ReturnType<typeof bookmark>;
export class InspectorModel {
  readonly index;
  readonly edits;
  rows: Array<number> = [];
  position = 0;
  editing = false;
  help = false;
  helpOffset = 0;
  get full() {
    return (
      this.state.expanded ||
      !!this.snapshot.proposal ||
      this.help ||
      !this.entry
    );
  }
  notice = "";
  seek = false;
  constructor(
    readonly snapshot: Snapshot,
    readonly state: Bookmark,
  ) {
    this.index = snapshot.entries.map((e) =>
      `${e.title}\n${e.summary}\n${original(e)}\n${e.blocks?.map((b) => b.value).join("\n") ?? ""}`.toLowerCase(),
    );
    this.edits = snapshot.entries.filter(
      (e) => !!e.summary || e.omitted,
    ).length;
    this.refresh(true);
  }
  get entry() {
    const index = this.rows[this.position];
    return index === undefined ? undefined : this.snapshot.entries[index];
  }
  refresh(restore = false) {
    const { query, filter, id } = this.state;
    const exact: Array<number> = [],
      fuzzy: Array<number> = [];
    for (const [i, e] of this.snapshot.entries.entries()) {
      if (!includes(e, filter)) {
        continue;
      }
      const hit = findText(present(this.index[i]), query);
      if (hit) {
        (hit.rank ? fuzzy : exact).push(i);
      }
    }
    if (this.state.largest) {
      const bytes = (i: number) => present(this.snapshot.entries[i]).bytes;
      for (const group of [exact, fuzzy]) {
        group.sort((a, b) => bytes(b) - bytes(a));
      }
    }
    this.rows = [...exact, ...fuzzy];
    const saved = restore
      ? this.rows.findIndex((i) => this.snapshot.entries[i]?.id === id)
      : -1;
    if (saved >= 0) {
      this.position = saved;
      return;
    }
    if (!this.rows.length) {
      this.state.expanded = false;
    }
    this.select(0);
  }
  select(position: number) {
    this.position = Math.max(0, Math.min(position, this.rows.length - 1));
    this.state.id = this.entry?.id ?? "";
    this.state.offset = 0;
    this.seek = !!this.state.query;
  }
  filter(delta: number) {
    this.state.filter =
      (this.state.filter + delta + filters.length) % filters.length;
    this.refresh();
  }
  escape() {
    if (this.help) {
      this.help = false;
    } else if (this.state.expanded) {
      this.state.expanded = false;
    } else if (this.editing || this.state.query) {
      this.state.query = "";
      this.editing = false;
      this.refresh(true);
    } else {
      return false;
    }
    return true;
  }
}
