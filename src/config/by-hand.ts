// What to do in an editor when the file cannot be changed here. That depends on what it
// has: a second table or key would make it invalid.
import { readFileSync, statSync } from "node:fs";
import { field, isRecord } from "../values.ts";
import { literal, places } from "./edit.ts";
import { readToml } from "./toml.ts";

type Value = string | boolean | undefined;
/** Also through a link, and whoever owns it: nothing of it is used or shown. */
function look(path: string) {
  try {
    const { size } = statSync(path);
    return statSync(path).isFile() && size <= 65_536
      ? new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(path))
      : undefined;
  } catch (error) {
    return field(error, "code") === "ENOENT" ? "" : undefined;
  }
}
async function parsed(text: string) {
  try {
    return await readToml(text);
  } catch {
    return undefined;
  }
}
function found(text: string, table: string, key: string) {
  try {
    return places(text, table, key);
  } catch {
    return undefined;
  }
}
function unknown(table: string, key: string, value: Value) {
  return value === undefined
    ? `To do it by hand, take ${key} out of [${table}].`
    : `To do it by hand: if the file has ${key} under ${table}, change its value to ${literal(value)}. If not, put this line below [${table}], with that header above it if the file has none. In a table written as ${table} = { ... }, put it between the braces, with a comma only between two entries:\n${key} = ${literal(value)}`;
}
function added(
  text: string,
  table: string,
  key: string,
  value: string | boolean,
) {
  const at = found(text, table, key);
  const line = `${key} = ${literal(value)}`;
  if (!at) {
    return unknown(table, key, value);
  }
  if (at.section) {
    return `To do it by hand, put this line below [${table}]:\n${line}`;
  }
  if (at.inline) {
    const comma = at.inline.inner?.length
      ? ", with a comma between two entries"
      : "";
    return `To do it by hand, put this between the braces of ${table}${comma}:\n${line}`;
  }
  return at.dotted
    ? `To do it by hand, put this line next to the one that starts with ${table}. and a name:\n${table}.${line}`
    : `To do it by hand, put these lines at the end of the file:\n[${table}]\n${line}`;
}
export async function byHand(
  path: string,
  [table, key]: readonly [string, string],
  value: Value,
) {
  const text = look(path);
  const root = text === undefined ? undefined : await parsed(text);
  if (text === undefined || !root) {
    return unknown(table, key, value);
  }
  const inside = field(root, table);
  if (inside !== undefined && !isRecord(inside)) {
    return `${table} is not a table in this file. Correct that first.`;
  }
  const old = field(inside, key);
  if (old === value) {
    return value === undefined
      ? `The file does not set ${key}, so there is nothing to do.`
      : `The file already says ${key} = ${literal(value)}, so there is nothing to do.`;
  }
  if (value === undefined) {
    return `To do it by hand, take ${table}.${key} out of the file.`;
  }
  return old === undefined
    ? added(text, table, key, value)
    : `To do it by hand, change the value that the file has for ${key} under ${table} to this:\n${literal(value)}`;
}
