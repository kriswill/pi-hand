import {
  wrapTextWithAnsi,
  stripTerminalSequences,
} from "@earendil-works/pi-tui";
import type { Block, Entry } from "../src/context/inspector.ts";
import { syntaxLines } from "./syntax.ts";
import { paint } from "./view-style.ts";
import { Reply } from "./view-reply.ts";
import { size } from "../src/values.ts";
import { previewHit, original } from "./inspector-model.ts";
import type { InspectorModel } from "./inspector-model.ts";

const languages = new Map([
  ["ts", "typescript"],
  ["tsx", "typescript"],
  ["js", "javascript"],
  ["mjs", "javascript"],
  ["py", "python"],
  ["sh", "bash"],
  ["rs", "rust"],
  ["go", "go"],
  ["json", "json"],
  ["css", "css"],
  ["yml", "yaml"],
  ["yaml", "yaml"],
  ["html", "html"],
]);
function output(e: Entry) {
  if (
    /^git (?:diff|show)\b/.test(e.command) ||
    e.body.startsWith("diff --git ")
  ) {
    return syntaxLines(e.body, "diff");
  }
  const ext = /^cat\s+(?:--\s+)?[\w./-]+\.(\w+)$/.exec(e.command)?.[1];
  const language = ext ? languages.get(ext) : undefined;
  if (language) {
    return syntaxLines(e.body, language);
  }
  if (/^\s*[{[]/.test(e.body) && e.body.length <= 16_384) {
    try {
      JSON.parse(e.body);
      return syntaxLines(e.body, "json");
    } catch {
      /* Not complete JSON. */
    }
  }
  return e.body.split("\n").map((line) => {
    if (line.length > 2048) {
      return line;
    }
    if (/^\s*(?:\(fail\)|FAIL\b|error:|.+:\d+:\d+: error)/.test(line)) {
      return paint("error", line);
    }
    return /^\s*(?:\(pass\)|PASS\b|\d+ pass$)/.test(line)
      ? paint("success", line)
      : line;
  });
}
function blockRows(block: Block, width: number): ReadonlyArray<string> {
  const { kind, value } = block;
  if (kind === "note") {
    return [paint("muted", value)];
  }
  if (kind === "markdown" && value.length <= 32_768) {
    return new Reply(value).render(width);
  }
  if (kind === "bash" || kind === "json") {
    return syntaxLines(value, kind);
  }
  return value.split("\n");
}
function assistantRows(blocks: Array<Block>, width: number) {
  const rows: Array<string> = [];
  for (const block of blocks) {
    if (rows.length) {
      rows.push("");
    }
    if (block.label) {
      rows.push(paint("muted", `── ${block.label}`));
    }
    for (const line of blockRows(block, width)) {
      rows.push(line);
    }
  }
  return rows;
}
function formatted(e: Entry, width: number): ReadonlyArray<string> {
  if (e.blocks?.length) {
    return assistantRows(e.blocks, width);
  }
  if (e.command) {
    return [
      ...(e.reply
        ? [paint("muted", "── Reply"), ...e.reply.split("\n"), ""]
        : []),
      paint("muted", "── Command"),
      ...syntaxLines(e.command, "bash"),
      "",
      paint(
        "muted",
        e.summary || e.omitted ? "── Original output" : "── Output",
      ),
      ...output(
        e.outputLength === undefined
          ? e
          : { ...e, body: e.body.slice(0, e.outputLength) },
      ),
    ];
  }
  if (
    (e.role === "user" || e.role === "assistant") &&
    e.body.length <= 32_768
  ) {
    return new Reply(e.body).render(width);
  }
  return e.body.split("\n");
}
function lines(e: Entry, width: number, raw: boolean, proposal: string) {
  const rows: Array<string> = [];
  if (proposal) {
    rows.push(proposal, "", paint("muted", "── Original"));
  }
  if (e.summary) {
    rows.push(
      e.summary,
      "",
      paint(
        "muted",
        `── Original · ${size(e.bytes)} → ${size(Buffer.byteLength(e.summary))} summary`,
      ),
    );
  }
  if (e.outcome) {
    rows.push(paint("accent", `${e.outcome} · ${e.title}`), "");
  }
  const source = raw ? original(e).split("\n") : formatted(e, width);
  return [...rows, ...source];
}
// Search the logical lines before wrapping. Map the hit back to display rows
// without counting terminal styling, or treating soft breaks as newlines.
function wrappedMatch(
  text: string,
  start: number,
  length: number,
  width: number,
) {
  const end = start + length;
  const marked =
    text.slice(0, start) +
    paint("accent", text.slice(start, end)) +
    text.slice(end);
  const rows = wrapTextWithAnsi(marked, width);
  let first = -1,
    last = 0,
    cursor = 0;
  for (const [i, line] of rows.entries()) {
    const plain = stripTerminalSequences(line);
    const at = text.indexOf(plain, cursor);
    if (at >= 0) {
      cursor = at + plain.length;
    }
    if (cursor > start && first < 0) {
      first = i;
    }
    if (at < end) {
      last = i;
    }
    if (cursor >= end) {
      break;
    }
  }
  return { rows, first: Math.max(0, first), last };
}
function wrap(source: Array<string>, query: string, width: number) {
  const rows: Array<string> = [];
  let first = -1,
    last = -1,
    best = 2;
  for (const line of source) {
    const text = query ? stripTerminalSequences(line) : "";
    const hit = query ? previewHit(text, query) : undefined;
    if (!hit) {
      for (const part of wrapTextWithAnsi(line, width)) {
        rows.push(part);
      }
      continue;
    }
    const match = wrappedMatch(text, hit.start, hit.length, width);
    if (hit.rank < best) {
      first = rows.length + match.first;
      last = rows.length + match.last;
      best = hit.rank;
    }
    for (const part of match.rows) {
      rows.push(part);
    }
  }
  return { rows, first, last };
}
export class Preview {
  private key = "";
  private base: Array<string> = [];
  private search = "";
  private display = { rows: Array<string>(), first: -1, last: -1 };
  invalidate() {
    this.key = "";
  }
  render(model: InspectorModel, width: number, height: number) {
    const { entry, state, snapshot } = model;
    if (!entry) {
      return { rows: [], total: 0 };
    }
    const query = snapshot.proposal ? "" : state.query.trim();
    const key = JSON.stringify([entry.id, width, state.raw, snapshot.proposal]);
    const changed = this.key !== key || this.search !== query;
    if (changed) {
      if (this.key !== key) {
        this.base = lines(entry, width, state.raw, snapshot.proposal);
      }
      this.key = key;
      this.search = query;
      this.display = wrap(this.base, query, width);
      if (query && !state.raw && this.display.first < 0) {
        this.display = wrap(lines(entry, width, true, ""), query, width);
      }
    }
    return this.page(model, entry, width, height);
  }
  private page(
    model: InspectorModel,
    entry: Entry,
    width: number,
    height: number,
  ) {
    const { state } = model;
    const { rows, first, last } = this.display;
    const old = model.reading;
    const keep =
      old?.id === entry.id &&
      old.offset === state.offset &&
      old.query === this.search &&
      old.raw === state.raw &&
      !model.seek;
    if (model.seek) {
      const lead = Math.min(2, Math.max(0, height - (last - first + 1)));
      state.offset = Math.max(0, first - lead);
      model.seek = false;
    }
    const total = rows.length;
    // Reflow only when geometry changes. Keep the original row for an exact
    // return, even if a taller pane temporarily clamps the scroll position.
    if (keep && (old.lastWidth !== width || old.lastHeight !== height)) {
      state.offset =
        old.width === width
          ? old.top
          : locate(rows, distance(old.rows, old.top));
    }
    state.offset = Math.max(0, Math.min(state.offset, total - height));
    if (keep) {
      old.offset = state.offset;
      old.lastWidth = width;
      old.lastHeight = height;
    } else {
      model.reading = {
        id: entry.id,
        offset: state.offset,
        rows,
        top: state.offset,
        width,
        lastWidth: width,
        lastHeight: height,
        raw: state.raw,
        query: this.search,
      };
    }
    return { rows: rows.slice(state.offset, state.offset + height), total };
  }
}
function lengthOf(row: string) {
  return stripTerminalSequences(row).replaceAll(/\s/gu, "").length;
}
function distance(rows: ReadonlyArray<string>, offset: number) {
  let chars = 0;
  for (let i = 0; i < offset; i++) {
    chars += lengthOf(rows[i] ?? "");
  }
  return chars;
}
function locate(rows: Array<string>, chars: number) {
  if (!chars) {
    return 0;
  }
  for (const [i, row] of rows.entries()) {
    chars -= lengthOf(row);
    if (chars < 0) {
      return i;
    }
  }
  return rows.length;
}
