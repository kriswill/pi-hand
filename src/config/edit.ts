// Changes one value in the text of a settings file, and no other byte. This finds places
// only. Whether the result is right, the file's own parser decides.
import { isDeepStrictEqual } from "node:util";
import { isRecord } from "../values.ts";
import { ConfigProblem } from "./file.ts";
import { readToml } from "./toml.ts";
import { parseSettings } from "./schema.ts";

/** A key with its value. `from` and `to` are around the value, `start` is before the key. */
type Entry = {
  path: Array<string>;
  start: number;
  from: number;
  to: number;
  /** In an inline table: what is in it. */
  inner?: Array<Entry>;
};
/** A table's header, and the keys below it. The first has none. */
type Section = {
  path: Array<string>;
  end: number;
  entries: Array<Entry>;
  list?: boolean;
};

const strings = [
  /"""(?:[^\\"]|\\[\s\S]|"(?!""))*"""(?:"{0,2})/y,
  /'''(?:[^']|'(?!''))*'''(?:'{0,2})/y,
  /"(?:[^\\"\n]|\\.)*"/y,
  /'[^'\n]*'/y,
];
const only = "has a form that only an editor can change";
function unquoted(key: string) {
  if (!key.startsWith('"')) {
    return key.slice(1, -1);
  }
  try {
    return String(JSON.parse(key));
  } catch {
    throw new ConfigProblem(only);
  }
}
class Scanner {
  at = 0;
  constructor(private readonly text: string) {}
  private take(pattern: RegExp) {
    pattern.lastIndex = this.at;
    const found = pattern.exec(this.text)?.[0];
    this.at += found?.length ?? 0;
    return found;
  }
  private need(pattern: RegExp) {
    const found = this.take(pattern);
    if (!found) {
      throw new ConfigProblem(only);
    }
    return found;
  }
  private string() {
    for (const pattern of strings) {
      const found = this.take(pattern);
      if (found) {
        return found;
      }
    }
    return undefined;
  }
  /** Blanks, line ends and comments. */
  private space() {
    this.take(/(?:\s|#[^\n]*)*/y);
  }
  private key() {
    const path: Array<string> = [];
    do {
      this.take(/[ \t]*/y);
      const quoted = this.string();
      path.push(quoted === undefined ? this.need(/[\w-]+/y) : unquoted(quoted));
      this.take(/[ \t]*/y);
    } while (this.take(/\./y));
    return path;
  }
  private entry(): Entry {
    const start = this.at;
    const path = this.key();
    this.need(/=[ \t]*/y);
    const from = this.at;
    const inner = this.value();
    return { path, start, from, to: this.at, ...(inner ? { inner } : null) };
  }
  private value() {
    if (this.string() !== undefined) {
      return undefined;
    }
    if (this.take(/\[/y)) {
      this.items("]", () => this.value());
      return undefined;
    }
    if (this.take(/\{/y)) {
      return this.items("}", () => this.entry());
    }
    // A date can have a blank in it.
    this.need(/[^\s,\]}#]+(?: \d[^\s,\]}#]*)?/y);
    return undefined;
  }
  private items<T>(close: "]" | "}", read: () => T) {
    const all: Array<T> = [];
    const end = close === "]" ? /\]/y : /\}/y;
    for (;;) {
      this.space();
      if (this.take(end)) {
        return all;
      }
      all.push(read());
      this.space();
      this.take(/,/y);
    }
  }
  sections() {
    let now: Section = { path: [], end: 0, entries: [] };
    const all = [now];
    for (;;) {
      this.space();
      if (this.at >= this.text.length) {
        return all;
      }
      const open = this.take(/\[\[?/y);
      if (open) {
        const path = this.key();
        this.need(/\]\]?/y);
        now = { path, end: this.at, entries: [], list: open === "[[" };
        all.push(now);
      } else {
        now.entries.push(this.entry());
      }
    }
  }
}

const same = (a: ReadonlyArray<string>, ...b: Array<string>) =>
  isDeepStrictEqual([...a], b);
export function places(text: string, table: string, key: string) {
  const sections = new Scanner(text).sections().filter(({ list }) => !list);
  const entries = sections.flatMap((section) =>
    section.entries.map((entry) => ({
      ...entry,
      path: [...section.path, ...entry.path],
    })),
  );
  const inline = entries.find(({ path, inner }) => inner && same(path, table));
  return {
    line: entries.find(({ path }) => same(path, table, key)),
    inline,
    within: inline?.inner?.find(({ path }) => same(path, key)),
    section: sections.find(({ path }) => same(path, table)),
    dotted: sections[0]?.entries.findLast(({ path }) => path[0] === table),
  };
}
const splice = (text: string, from: number, to: number, by = "") =>
  text.slice(0, from) + by + text.slice(to);
const lineStart = (text: string, at: number) =>
  text.lastIndexOf("\n", at - 1) + 1;
function lineEnd(text: string, at: number) {
  const end = text.indexOf("\n", at);
  return end < 0 ? text.length : end + 1;
}
/** A line of its own after the one at `after`, indented and ended like that one. */
function below(text: string, line: string, after: number, indent = "") {
  const at = lineEnd(text, after);
  const end = ending(text.slice(0, at)) ?? ending(text) ?? "\n";
  const ended = text[at - 1] === "\n";
  return splice(text, at, at, `${ended ? "" : end}${indent}${line}${end}`);
}
const ending = (text: string) => /\r?\n(?=[^\n]*$)/u.exec(text)?.[0];

function write(text: string, table: string, key: string, value: string) {
  const { line, within, inline, section, dotted } = places(text, table, key);
  const old = line ?? within;
  if (old) {
    return splice(text, old.from, old.to, value);
  }
  const pair = `${key} = ${value}`;
  if (inline) {
    const at = inline.inner?.at(-1)?.to;
    return at === undefined
      ? splice(text, inline.from + 1, inline.from + 1, ` ${pair} `)
      : splice(text, at, at, `, ${pair}`);
  }
  const last = section ? section.entries.at(-1) : dotted;
  if (last) {
    const indent = text.slice(lineStart(text, last.start), last.start);
    return below(text, section ? pair : `${table}.${pair}`, last.to, indent);
  }
  return section ? below(text, pair, section.end) : append(text, table, pair);
}
function append(text: string, table: string, pair: string) {
  const end = ending(text) ?? "\n";
  const gap = !text ? "" : text.endsWith("\n") ? end : end + end;
  return `${text}${gap}[${table}]${end}${pair}${end}`;
}
function erase(text: string, table: string, key: string) {
  const { line, within, inline } = places(text, table, key);
  if (line) {
    const end = lineEnd(text, line.to);
    const comment = text.slice(line.to, end).indexOf("#");
    return comment < 0
      ? splice(text, lineStart(text, line.start), end)
      : splice(text, line.start, line.to + comment);
  }
  const all = inline?.inner ?? [];
  const at = within ? all.indexOf(within) : -1;
  if (!within) {
    return text;
  }
  const next = all[at + 1];
  const from = next ? within.start : (all[at - 1]?.to ?? within.start);
  const to = next ? next.start : within.to;
  const around = text.slice(from, within.start) + text.slice(within.to, to);
  if (around.includes("#")) {
    throw new ConfigProblem("has a comment where the value would go");
  }
  return splice(text, from, to);
}

/** The values of a file with one of them changed. An empty table is like none. */
function tree(root: object, table: string, change?: [string, unknown]) {
  const all = new Map<string, unknown>(Object.entries(root));
  const old = all.get(table);
  const inner = new Map<string, unknown>(
    isRecord(old) ? Object.entries(old) : [],
  );
  if (change?.[1] !== undefined) {
    inner.set(...change);
  } else if (change) {
    inner.delete(change[0]);
  }
  all.delete(table);
  return inner.size ? all.set(table, inner) : all;
}
export const literal = (value: string | boolean) => JSON.stringify(value);
/** The text with one value set, or taken out without one. Throws if anything else would
 * be different, or if the launch would refuse the result. */
export async function edited(
  text: string,
  [table, key]: readonly [string, string],
  value?: string | boolean,
) {
  // The parsers take a byte order mark, and it stays.
  const mark = text.startsWith("\ufeff") ? "\ufeff" : "";
  const body = text.slice(mark.length);
  const before = await readToml(body);
  const next =
    value === undefined
      ? erase(body, table, key)
      : write(body, table, key, literal(value));
  let after: object;
  try {
    after = await readToml(next);
  } catch {
    throw new ConfigProblem(only);
  }
  // Only the last part is what the user asked for.
  if (
    !isDeepStrictEqual(tree(after, table), tree(before, table, [key, value]))
  ) {
    throw new ConfigProblem(only);
  }
  await parseSettings(next);
  return mark + next;
}
