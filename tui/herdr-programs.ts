// The entry for pi-hand in the programs.json of the herdr app. The file is the user's, so
// the entry goes into its text, and every other character stays as it is.
import { isAbsolute } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { field, isRecord } from "../src/values.ts";
import { bunFlags } from "./platform.ts";

/** Where the icon goes, from the folder of the herdr app. */
export const iconPath = "my-icons/pi-hand.png";
/** One of our entries. */
export type Program = {
  key: string;
  entry: { name: string; icon: string; tint: boolean; run: Array<string> };
  /** For development: the checkout that `run` starts. */
  folder?: string;
};
export const standard: Program = {
  key: "pi-hand",
  entry: { name: "pi-hand", icon: iconPath, tint: false, run: ["pi-hand"] },
};
const cwd = "--cwd=";
/** The file, not the word `start`: for that, Bun also runs scripts of the folders above, so
 * without this checkout it could start another project. */
const launch = [...bunFlags, "./start.ts"];
/** The entry that starts this checkout as `bun start` does, wherever the app itself runs. */
export const development = (folder: string): Program => ({
  key: "pi-hand-dev",
  entry: {
    name: "pi-hand dev",
    icon: iconPath,
    tint: false,
    run: ["bun", cwd + folder, ...launch],
  },
  folder,
});
/** The checkout in a `run` of exactly that form. Any other is the user's. */
function folderOf(run: unknown) {
  const items: ReadonlyArray<unknown> = Array.isArray(run) ? run : [];
  const [bun, at, ...rest] = items;
  const ours = bun === "bun" && isDeepStrictEqual(rest, launch);
  if (!ours || typeof at !== "string" || !at.startsWith(cwd)) {
    return undefined;
  }
  const folder = at.slice(cwd.length);
  return isAbsolute(folder) ? folder : undefined;
}
type Fields = ReadonlyArray<readonly [string, unknown]>;
type Style = { eol: string; unit: string; tight: boolean };

/** A path can have characters that act on the terminal where this is shown. */
const literal = (value: unknown) =>
  JSON.stringify(value).replaceAll(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (found) =>
    Array.from(
      { length: found.length },
      (_, at) =>
        String.raw`\u${found.charCodeAt(at).toString(16).padStart(4, "0")}`,
    ).join(""),
  );
/** An object over several lines, or in one line without an indent. */
function print(fields: Fields, style: Style, indent?: string): string {
  const { eol, unit, tight } = style;
  const inner = indent === undefined ? undefined : indent + unit;
  const all = fields.map(([name, value]) =>
    member(
      name,
      isRecord(value)
        ? print(Object.entries(value), style, inner)
        : literal(value),
      tight,
    ),
  );
  if (inner === undefined) {
    return tight ? `{${all.join(",")}}` : `{ ${all.join(", ")} }`;
  }
  return `{${eol}${inner}${all.join(`,${eol}${inner}`)}${eol}${indent}}`;
}
const member = (name: string, value: string, tight: boolean) =>
  `${literal(name)}:${tight ? "" : " "}${value}`;
const plain: Style = { eol: "\n", unit: "  ", tight: false };
/** The entry as the guide shows it, for a user who adds it by hand. */
const shown = ({ key, entry }: Program) =>
  member(key, print(Object.entries(entry), plain), false);
export const entryText = shown(standard);
/** The same with the object around it, for a file that has none. */
export const programsText = ({ key, entry }: Program) =>
  member("programs", print([[key, entry]], plain, ""), false);

type Member = { name: unknown; from: number; start: number; end: number };
/** The members of the object that opens at `open`. The text has to be valid JSON. */
function scan(text: string, open: number) {
  const members: Array<Member> = [];
  const tokens = /"(?:[^"\\]|\\.)*"|[{}[\],:]|[^\s"{}[\],:]+/gu;
  tokens.lastIndex = open + 1;
  let depth = 1;
  let current: Member | undefined;
  for (let found = tokens.exec(text); found; found = tokens.exec(text)) {
    const [token] = found;
    const { index } = found;
    depth -= /^[}\]]$/u.test(token) ? 1 : 0;
    if (depth === 0) {
      return { members, close: index };
    }
    if (!current) {
      current = { name: JSON.parse(token), from: index, start: 0, end: 0 };
      members.push(current);
    } else if (depth === 1 && token === ",") {
      current = undefined;
    } else if (token !== ":" || depth > 1) {
      current.start ||= index;
      current.end = index + token.length;
    }
    depth += /^[{[]$/u.test(token) ? 1 : 0;
  }
  throw Error("Expected a JSON object");
}

/** Adds fields behind the last one, in the way that one is written. */
function insert(text: string, open: number, fields: Fields, style: Style) {
  const { members, close } = scan(text, open);
  const last = members.at(-1);
  if (!last) {
    const line = text.slice(text.lastIndexOf("\n", open) + 1, open);
    const indent = /\n/u.test(text.trim())
      ? (/^[ \t]*/u.exec(line)?.[0] ?? "")
      : undefined;
    return (
      text.slice(0, open) + print(fields, style, indent) + text.slice(close + 1)
    );
  }
  const before = text.slice(open + 1, last.from);
  const [lead = ""] = /(?:\r?\n)?[ \t]*$/u.exec(before) ?? [];
  const indent = lead.includes("\n") ? lead.replace(/^\r?\n/u, "") : undefined;
  // A file with one line for each program gets one more such line.
  const short = /^\{[^\n]*[^\s{][^\n]*\}$/u.test(
    text.slice(last.start, last.end),
  );
  const added = fields.map(
    ([name, value]) =>
      `,${lead}${member(name, isRecord(value) ? print(Object.entries(value), style, short ? undefined : indent) : literal(value), style.tight)}`,
  );
  return text.slice(0, last.end) + added.join("") + text.slice(last.end);
}

const styleOf = (text: string, parsed: unknown): Style => ({
  eol: /\r?\n/u.exec(text)?.[0] ?? "\n",
  unit: /\n([ \t]+)\S/u.exec(text)?.[1] ?? "  ",
  tight: text.trim() === JSON.stringify(parsed),
});

export type Edit = {
  /** The new text, the same one if nothing is missing. */
  text: string;
  /** What it adds, to show it. */
  added: string;
  /** Where that goes: into a new file, a file without "programs", "programs", the user's
   * own entry, or in place of its `run`. */
  place: "file" | "top" | "programs" | "entry" | "run";
  /** The checkout that the entry started so far, if only that changes. */
  from?: string;
  /** Whose icon the entry has: the one added here, one that the user's own entry names at
   * the same place, or another. */
  icon: "added" | "named" | "other";
  /** Why there is no new text. */
  problem?: string;
};
/** As long as nothing is known about the file. */
export const blank: Edit = {
  text: "",
  added: "",
  place: "file",
  icon: "added",
};
type Objects = { root: object; programs?: object; own?: object };

/** The objects on the way to the entry, as far as they are there. */
function objects(root: unknown, key: string): Objects | { problem: string } {
  if (!isRecord(root)) {
    return { problem: "it does not hold an object" };
  }
  const programs = field(root, "programs");
  if (programs === undefined) {
    return { root };
  }
  if (!isRecord(programs)) {
    return { problem: '"programs" in it is not an object' };
  }
  const own = field(programs, key);
  if (own === undefined) {
    return { root, programs };
  }
  return isRecord(own)
    ? { root, programs, own }
    : { problem: `"${key}" in it is not an object` };
}
function parse(text: string): { value: unknown } | undefined {
  try {
    return { value: JSON.parse(text) };
  } catch {
    return undefined;
  }
}
/** Where the value with this name starts. The last one counts if a name is there twice, as
 * for JSON.parse. */
const inside = (text: string, open: number, name: string) =>
  scan(text, open).members.findLast((item) => item.name === name)?.start ?? 0;
/** The text with these fields in the entry, or with the whole entry. */
function extended(
  text: string,
  { root, programs, own }: Objects,
  { key, entry }: Program,
  missing: Fields,
) {
  const style = styleOf(text, root);
  const top = text.indexOf("{");
  if (!programs) {
    return insert(text, top, [["programs", { [key]: entry }]], style);
  }
  const list = inside(text, top, "programs");
  return own
    ? insert(text, inside(text, list, key), missing, style)
    : insert(text, list, [[key, entry]], style);
}
/** The text with another checkout in the `run` of the entry, which has our form. */
function pointed(text: string, key: string, folder: string) {
  const list = inside(text, text.indexOf("{"), "programs");
  const run = inside(text, inside(text, list, key), "run");
  const from = scan(text, run).members[1]?.from ?? 0;
  const old = /^"(?:[^"\\]|\\.)*"/u.exec(text.slice(from))?.[0] ?? "";
  return (
    text.slice(0, from) + literal(cwd + folder) + text.slice(from + old.length)
  );
}
/** The file with these fields in the entry. */
const withFields = (
  { root, programs, own }: Objects,
  key: string,
  fields: object,
) => ({ ...root, programs: { ...programs, [key]: { ...own, ...fields } } });
const unsafe: Edit = { ...blank, problem: "pi-hand cannot add to it safely" };
const names = (entry: unknown) => field(entry, "icon") === iconPath;
/** Whose icon it is. Development leaves the picture of the installed pi-hand alone. */
function iconOf({ programs, own }: Objects, folder?: string): Edit["icon"] {
  if (own && Object.hasOwn(own, "icon")) {
    return names(own) ? "named" : "other";
  }
  return folder !== undefined && names(field(programs, standard.key))
    ? "named"
    : "added";
}
/** For development, an entry that has a `run`. Nothing but the checkout in it changes. */
function repoint(
  text: string,
  found: Objects,
  { key, entry: { run } }: Program,
  folder: string,
): Edit {
  const from = folderOf(field(found.own, "run"));
  const edit: Edit = {
    text,
    added: member("run", literal(run), false),
    place: "run",
    // Without the field, the entry needs no picture.
    icon: names(found.own) ? "named" : "other",
  };
  if (from === undefined) {
    const problem = `"run" in your own entry "${key}" does not have the form that pi-hand writes, so it stays as it is`;
    return { ...edit, problem };
  }
  if (from === folder) {
    return { ...edit, added: "" };
  }
  const next = pointed(text, key, folder);
  return isDeepStrictEqual(parse(next)?.value, withFields(found, key, { run }))
    ? { ...edit, text: next, from }
    : unsafe;
}
/** An entry that is new, or lacks some fields. */
function completed(text: string, found: Objects, program: Program): Edit {
  const { key, entry, folder } = program;
  const { programs, own } = found;
  const icon = iconOf(found, folder);
  const place = own ? "entry" : programs ? "programs" : "top";
  const missing = Object.entries(entry).filter(
    ([name]) => !own || !Object.hasOwn(own, name),
  );
  if (!missing.length) {
    return { text, added: "", place, icon };
  }
  const next = extended(text, found, program, missing);
  const added = own
    ? missing.map(([name, value]) => member(name, literal(value), false))
    : [shown(program)];
  const wanted = withFields(found, key, Object.fromEntries(missing));
  return isDeepStrictEqual(parse(next)?.value, wanted)
    ? { text: next, added: added.join(",\n"), place, icon }
    : unsafe;
}
/** Adds what is missing of the entry to the text of the file, if there is one. */
export function addEntry(
  text: string | undefined,
  program: Program = standard,
): Edit {
  const { key, entry, folder } = program;
  if (text === undefined) {
    const all = print([["programs", { [key]: entry }]], plain, "");
    return { ...blank, text: `${all}\n`, added: shown(program) };
  }
  const parsed = parse(text);
  if (!parsed) {
    return { ...blank, problem: "it is not valid JSON" };
  }
  const found = objects(parsed.value, key);
  if ("problem" in found) {
    return { ...blank, ...found };
  }
  return folder !== undefined && found.own && Object.hasOwn(found.own, "run")
    ? repoint(text, found, program, folder)
    : completed(text, found, program);
}
