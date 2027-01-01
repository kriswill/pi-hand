// The entry for pi-hand in the programs.json of the herdr app. The file is the user's, so
// the entry goes into its text, and every other character stays as it is.
import { isDeepStrictEqual } from "node:util";
import { field, isRecord } from "../src/values.ts";

/** Where the icon goes, from the folder of the herdr app. */
export const iconPath = "my-icons/pi-hand.png";
export const entry = {
  name: "pi-hand",
  icon: iconPath,
  tint: false,
  run: ["pi-hand"],
};
const key = "pi-hand";
type Fields = ReadonlyArray<readonly [string, unknown]>;
type Style = { eol: string; unit: string; tight: boolean };

const literal = (value: unknown) => JSON.stringify(value);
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
/** The entry as the guide shows it, for a user who adds it by hand. */
export const entryText = member(
  key,
  print(Object.entries(entry), { eol: "\n", unit: "  ", tight: false }),
  false,
);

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
  /** Whose icon the entry has: the one added here, one that the user's own entry names at
   * the same place, or another. */
  icon: "added" | "named" | "other";
  /** Why there is no new text. */
  problem?: string;
};
/** As long as nothing is known about the file. */
export const blank: Edit = { text: "", added: "", icon: "added" };
type Objects = { root: object; programs?: object; own?: object };

/** The objects on the way to the entry, as far as they are there. */
function objects(root: unknown): Objects | { problem: string } {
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
/** The text with these fields in the entry, or with the whole entry. */
function extended(
  text: string,
  { root, programs, own }: Objects,
  missing: Fields,
) {
  const style = styleOf(text, root);
  // The last one counts if a name is there twice, as for JSON.parse.
  const inside = (open: number, name: string) =>
    scan(text, open).members.findLast((item) => item.name === name)?.start ?? 0;
  const top = text.indexOf("{");
  if (!programs) {
    return insert(text, top, [["programs", { [key]: entry }]], style);
  }
  const list = inside(top, "programs");
  return own
    ? insert(text, inside(list, key), missing, style)
    : insert(text, list, [[key, entry]], style);
}
/** Adds what is missing of the entry to the text of the file, if there is one. */
export function addEntry(text: string | undefined): Edit {
  if (text === undefined) {
    const style = { eol: "\n", unit: "  ", tight: false };
    const all = print([["programs", { [key]: entry }]], style, "");
    return { ...blank, text: `${all}\n`, added: entryText };
  }
  const parsed = parse(text);
  if (!parsed) {
    return { ...blank, problem: "it is not valid JSON" };
  }
  const found = objects(parsed.value);
  if ("problem" in found) {
    return { ...blank, ...found };
  }
  const { root, programs, own } = found;
  const missing = Object.entries(entry).filter(
    ([name]) => !own || !Object.hasOwn(own, name),
  );
  const icon =
    !own || !Object.hasOwn(own, "icon")
      ? "added"
      : field(own, "icon") === iconPath
        ? "named"
        : "other";
  if (!missing.length) {
    return { text, added: "", icon };
  }
  const next = extended(text, found, missing);
  const added = own
    ? missing.map(([name, value]) => member(name, literal(value), false))
    : [entryText];
  const wanted = {
    ...root,
    programs: {
      ...programs,
      [key]: { ...own, ...Object.fromEntries(missing) },
    },
  };
  return isDeepStrictEqual(parse(next)?.value, wanted)
    ? { text: next, added: added.join(",\n"), icon }
    : { ...blank, problem: "pi-hand cannot add to it safely" };
}
