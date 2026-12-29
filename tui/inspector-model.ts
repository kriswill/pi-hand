import { category, Hive, logOutput } from "./hive.ts";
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
const hiveTabs = [
  "All",
  "Shell",
  "Chat",
  "Images",
  "Edited",
  "Omitted",
  "Editable",
  "Latest",
  "Locks",
  "Logs",
  "Summaries",
  "Other",
  "Marked",
];
function includes(entry: Entry, m: InspectorModel) {
  switch (m.tab) {
    case "Shell":
    case "Chat":
    case "Other":
      return category(entry) === m.tab;
    case "Editable":
      return entry.actions.includes("d") || entry.actions.includes("e");
    case "Latest":
      return !!entry.latest;
    case "Locks":
      return !!entry.lock;
    case "Logs":
      return logOutput(entry);
    case "Summaries":
      return !!entry.summary;
    case "Marked":
      return m.state.hive.marks.has(entry.id);
    default:
      return baseFilter(entry, m.state.filter);
  }
}
function baseFilter(entry: Entry, filter: number) {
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
  const reply = e.reply ? `Reply\n${e.reply}\n\n` : "";
  return e.command
    ? `${reply}Command\n${e.command}\n\nOutput\n${e.body}`
    : e.body;
}
// A note can accompany visible blocks. Use only the supplied entry total,
// never a reconstruction from the blocks or from the protected placeholder.
function placeholderOnly(e: Entry) {
  const blocks = e.blocks;
  if (blocks?.at(-1)?.kind !== "note") {
    return false;
  }
  return (
    e.role !== "assistant" ||
    !blocks.some((block) => {
      if (block.kind === "note") {
        return false;
      }
      if (block.kind !== "markdown") {
        return !!(block.label.trim() || block.value.trim());
      }
      const text = block.value.trim();
      return !!text && text !== "[Protected reasoning]";
    })
  );
}
// Only rank costs represented in the List. A local receipt isn't a zero-cost request entry.
export function working(e: Entry) {
  if (
    e.role === "Private !!" ||
    (e.body === "Hidden extension message" && e.role === "custom") ||
    (e.body === "Protected entry" &&
      !["user", "assistant", "toolResult", "Bash", "custom"].includes(
        e.role,
      )) ||
    placeholderOnly(e)
  ) {
    return undefined;
  }
  return e.tokens;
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
    hive: new Hive(),
    filter: 0,
    id: "",
    query: "",
    offset: 0,
    expanded: false,
    raw: false,
    largest: false,
    // Where the newest-first list was left for the largest.
    cameFrom: "",
  };
}
export type Bookmark = ReturnType<typeof bookmark>;
export class InspectorModel {
  readonly index;
  readonly edits;
  largestMatch: Entry | undefined;
  rows: Array<number> = [];
  position = 0;
  editing = false;
  help = false;
  helpOffset = 0;
  get tabs() {
    return this.state.hive.active ? hiveTabs : filters;
  }
  get tab() {
    return this.tabs[this.state.filter];
  }
  get mapping() {
    return (
      this.state.hive.active &&
      !this.help &&
      !this.snapshot.proposal &&
      !this.state.expanded
    );
  }
  get full() {
    return (
      this.state.expanded ||
      !!this.snapshot.proposal ||
      this.help ||
      (!this.rows.length && !this.mapping)
    );
  }
  notice = "";
  seek = false;
  constructor(
    readonly snapshot: Snapshot,
    readonly state: Bookmark,
  ) {
    if (state.token !== snapshot.token) {
      Object.assign(state, bookmark(snapshot.token));
    }
    this.index = snapshot.entries.map((e) =>
      `${e.title}\n${e.summary}\n${original(e)}\n${e.blocks?.map((b) => b.value).join("\n") ?? ""}`.toLowerCase(),
    );
    this.edits = snapshot.entries.filter(
      (e) => !!e.summary || e.omitted,
    ).length;
    if (state.hive.marks.size) {
      const ids = new Set(snapshot.entries.map((e) => e.id));
      for (const id of state.hive.marks) {
        if (!ids.has(id)) {
          state.hive.marks.delete(id);
        }
      }
    }
    this.refresh(true);
  }
  get hidden() {
    return this.position < 0;
  }
  // Only display coordinates and already-rendered text, never actions or marks.
  reading?: {
    id: string;
    offset: number;
    rows: ReadonlyArray<string>;
    top: number;
    width: number;
    lastWidth: number;
    lastHeight: number;
    raw: boolean;
    query: string;
  };
  private returnTo?: Pick<
    Bookmark,
    "id" | "offset" | "filter" | "query" | "raw" | "largest"
  > & {
    mapping: boolean;
    original: boolean;
    reading: InspectorModel["reading"];
  };
  get hasDetour() {
    return !!this.returnTo;
  }
  get canBack() {
    return !!this.returnTo || (this.hidden && !!this.state.id);
  }
  detour() {
    if (this.entry && !this.returnTo) {
      const { id, offset, filter, query, raw, largest, hive } = this.state;
      this.returnTo = {
        id,
        offset,
        filter,
        query,
        raw,
        largest,
        reading: this.reading && { ...this.reading },
        mapping: hive.active,
        original: hive.original,
      };
    }
  }
  back() {
    const saved = this.returnTo;
    this.returnTo = undefined;
    if (saved) {
      const { mapping, original, reading, ...state } = saved;
      this.reading = reading;
      Object.assign(this.state, state);
      const hive = this.state.hive;
      if (hive.active !== mapping) {
        hive.marks.clear();
      }
      hive.active = mapping;
      hive.original = original;
      if (this.tab === "Marked" && !hive.marks.has(state.id)) {
        this.state.filter = 0;
      }
    } else {
      this.state.filter = 0;
      this.state.query = "";
    }
    this.seek = false;
    this.refresh(true);
  }
  get entry() {
    const index = this.rows[this.position];
    return index === undefined ? undefined : this.snapshot.entries[index];
  }
  private considerMatch(e: Entry) {
    if (
      !this.state.hive.active &&
      !e.omitted &&
      (working(e) ?? 0) > (this.largestMatch?.tokens ?? 0)
    ) {
      this.largestMatch = e;
    }
  }
  refresh(restore = false) {
    const { query, hive } = this.state;
    this.largestMatch = undefined;

    const exact: Array<number> = [],
      fuzzy: Array<number> = [];
    for (const [i, e] of this.snapshot.entries.entries()) {
      if (!includes(e, this)) {
        continue;
      }
      const hit = findText(present(this.index[i]), query);
      if (hit) {
        (hit.rank ? fuzzy : exact).push(i);
        this.considerMatch(e);
      }
    }
    if (this.state.largest && !hive.active) {
      const cost = (i: number) =>
        working(present(this.snapshot.entries[i])) ?? -1;
      for (const group of [exact, fuzzy]) {
        group.sort((a, b) => cost(b) - cost(a));
      }
    }
    this.rows = hive.active
      ? hive.arrange(this, new Set([...exact, ...fuzzy]))
      : [...exact, ...fuzzy];
    // A vanished ID leaves no selection. Sorting or filtering is not a selection.
    if (this.hidden && !this.state.id) {
      return;
    }
    this.restorePosition(restore);
  }
  private restorePosition(restore: boolean) {
    const { id } = this.state;
    const saved = restore
      ? this.rows.findIndex((i) => this.snapshot.entries[i]?.id === id)
      : -1;
    // The detour ends on returning to the view, even after selecting a different row.
    const point = this.returnTo;
    if (
      point &&
      point.query === this.state.query &&
      point.filter === this.state.filter &&
      point.mapping === this.mapping
    ) {
      this.returnTo = undefined;
    }
    if (saved >= 0) {
      this.position = saved;
      return;
    }
    if (id && (restore || !this.rows.length)) {
      this.state.expanded = false;
      this.position = -1;
      if (!this.snapshot.entries.some((e) => e.id === id)) {
        this.state.id = "";
        this.state.offset = 0;
        this.state.hive.marks.clear();
        this.notice = "Selection unavailable";
      }
      return;
    }
    this.select(0);
  }
  // Largest first starts at the largest. Newest first goes back to where it was.
  sort() {
    const { state } = this;
    const { id } = state;
    state.largest = !state.largest;
    if (state.hive.active) {
      state.cameFrom = "";
      this.refresh(true);
      return;
    }
    const target = state.largest ? "" : state.cameFrom;
    state.cameFrom = state.largest ? id : "";
    this.refresh(true);
    if (state.largest) {
      this.select(0);
    } else if (target) {
      const at = this.rows.findIndex(
        (i) => this.snapshot.entries[i]?.id === target,
      );
      if (at >= 0) {
        this.select(at);
      }
    }
  }
  select(position: number) {
    if (!this.rows.length) {
      return;
    }
    this.position = Math.max(0, Math.min(position, this.rows.length - 1));
    this.state.id = this.entry?.id ?? "";
    this.state.offset = 0;
    this.seek = !!this.state.query;
  }
  filter(delta: number) {
    this.detour();
    this.state.filter =
      (this.state.filter + delta + this.tabs.length) % this.tabs.length;
    this.refresh(true);
  }
  private clearSearch() {
    this.editing = false;
    const point = this.returnTo;
    if (
      this.hidden &&
      point &&
      !point.query &&
      point.id === this.state.id &&
      point.filter === this.state.filter &&
      point.mapping === this.mapping
    ) {
      this.back();
      return;
    }
    this.seek = false;
    this.state.query = "";
    this.refresh(true);
  }
  escape() {
    if (this.help) {
      this.help = false;
    } else if (this.state.expanded) {
      this.state.expanded = false;
    } else if (this.editing || this.state.query) {
      this.clearSearch();
    } else if (this.state.hive.marks.size) {
      this.state.hive.clear(this);
    } else if (this.state.hive.active) {
      this.state.hive.toggle(this);
    } else {
      return false;
    }
    return true;
  }
}

export function scrollDelta(key: string, page: number) {
  const half = Math.max(1, Math.floor(page / 2));
  return new Map([
    ["up", -1],
    ["down", 1],
    ["j", 1],
    ["k", -1],
    ["ctrl+n", 1],
    ["ctrl+p", -1],
    ["ctrl+d", half],
    ["ctrl+u", -half],
    ["pageDown", page],
    ["pageUp", -page],
    ["home", -Number.MAX_SAFE_INTEGER],
    ["end", Number.MAX_SAFE_INTEGER],
  ]).get(key);
}
