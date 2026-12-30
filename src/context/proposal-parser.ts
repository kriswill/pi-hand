import { present } from "../values.ts";
import { ordinaryBash } from "./inventory.ts";
import type { Pair } from "./inventory.ts";
import { unlocked, validGroup } from "./batch.ts";
import type { Batch, Target } from "./batch.ts";
import { validModelSummary } from "./projection.ts";
import type { readView, Decision } from "./projection.ts";
type View = ReturnType<typeof readView>;
const singleEdit =
  /^pictx (exclude|summarize|restore) ([\w-]{1,64})(?: (.+))?$/;
// What a saved edit command names, read without the session it was sent in.
export function named(command: string) {
  if (command.startsWith("pictx tidy ")) {
    const targets = tidyItems(command)?.map((item) => {
      const pair: Array<unknown> = Array.isArray(item)
        ? item
        : [item, undefined];
      const [id, text] = pair;
      return { id: pair.length === 2 ? id : undefined, text };
    });
    // One item is saved as the single edit that it stands for.
    const [only, ...more] = targets ?? [];
    return only && !more.length
      ? { action: only.text === undefined ? "exclude" : "summary", targets }
      : { action: "tidy", targets };
  }
  const [, op, ...ids] = command.split(" ");
  if (op === "exclude") {
    return { action: op, targets: ids.map((id) => ({ id, text: undefined })) };
  }
  const [, verb, id, text] = singleEdit.exec(command) ?? [];
  return {
    action: verb === "summarize" ? "summary" : verb,
    targets: [{ id, text }],
  };
}
export function parse(
  view: View,
  command: string,
  batches: boolean,
  automatic: boolean,
): Decision | Batch | undefined {
  const ordinary = (id: string) =>
    view.rows.some((row) => row.id === id && ordinaryBash(row.message));
  const eligible = (id: string) =>
    view.pairs.has(id) && (!automatic || ordinary(id));
  if (batches && command.startsWith("pictx tidy ")) {
    const items = tidyItems(command);
    return items?.length === 1
      ? tidyOne(view, items[0], ordinary)
      : tidy(view, items, automatic);
  }
  if (
    batches &&
    command.startsWith("pictx exclude ") &&
    command.slice("pictx exclude ".length).includes(" ")
  ) {
    const ids = command.split(" ").slice(2);
    if (
      !validGroup(2, ids) ||
      !unlocked(ids, view.active, view.manual) ||
      !ids.every(eligible)
    ) {
      return;
    }
    return {
      v: 2,
      action: "exclude",
      origin: "model",
      authorization: automatic ? "automatic" : "confirmed",
      targets: ids.map((id) => ({
        id,
        digest: present(view.pairs.get(id)).digest,
      })),
    };
  }
  return single(view, command, eligible);
}
function single(
  view: View,
  command: string,
  eligible: (id: string) => boolean,
): Decision | undefined {
  const match = singleEdit.exec(command);
  if (!match) {
    return;
  }
  const [, op, id, text] = match;
  return singleFor(view, op, present(id), text, eligible);
}
// The record is that of pictx exclude or pictx summarize. What may be edited
// is the rule of a group: ordinary Bash only, also when edits need approval.
function tidyOne(
  view: View,
  item: unknown,
  eligible: (id: string) => boolean,
): Decision | undefined {
  if (typeof item === "string") {
    return singleFor(view, "exclude", item, undefined, eligible);
  }
  const pair: Array<unknown> = Array.isArray(item) ? item : [];
  const [id, text] = pair;
  return pair.length === 2 && typeof id === "string" && typeof text === "string"
    ? singleFor(view, "summarize", id, text, eligible)
    : undefined;
}
function singleFor(
  view: View,
  op: string | undefined,
  id: string,
  text: string | undefined,
  eligible: (id: string) => boolean,
): Decision | undefined {
  const pair = view.pairs.get(id);
  if (
    !pair ||
    !eligible(pair.id) ||
    view.manual.has(pair.id) ||
    view.groups.has(pair.id)
  ) {
    return;
  }
  return singleDecision(pair, op, text, view.active.get(pair.id));
}
function singleDecision(
  pair: Pair,
  op: string | undefined,
  text: string | undefined,
  current: Decision | undefined,
): Decision | undefined {
  const base = { v: 1 as const, id: pair.id, digest: pair.digest };
  if (op === "restore" && !text && current?.origin === "model") {
    return { ...base, action: "restore" };
  }
  if (current) {
    return;
  }
  if (op === "exclude" && !text) {
    return { ...base, action: "exclude" };
  }
  if (op === "summarize" && validModelSummary(text)) {
    return { ...base, action: "summary", text, author: "model" };
  }
  return undefined;
}

function tidyItems(command: string): Array<unknown> | undefined {
  try {
    const input: unknown = JSON.parse(command.slice("pictx tidy ".length));
    return Array.isArray(input) ? input : undefined;
  } catch {
    return undefined;
  }
}
function tidy(
  view: View,
  input: Array<unknown> | undefined,
  automatic: boolean,
): Batch | undefined {
  if (!input) {
    return;
  }
  const targets: Array<Target> = [];
  for (const item of input) {
    const target = tidyTarget(view, item);
    if (!target) {
      return;
    }
    targets.push(target);
  }
  const ids = targets.map((t) => t.id);
  if (!validGroup(3, ids) || !unlocked(ids, view.active, view.manual)) {
    return;
  }
  return {
    v: 3,
    action: "tidy",
    origin: "model",
    authorization: automatic ? "automatic" : "confirmed",
    targets,
  };
}
function tidyTarget(view: View, item: unknown): Target | undefined {
  const id: unknown = Array.isArray(item) ? item[0] : item;
  if (typeof id !== "string") {
    return;
  }
  const pair = view.pairs.get(id);
  if (
    !pair ||
    !view.rows.some((row) => row.id === id && ordinaryBash(row.message))
  ) {
    return;
  }
  const { digest } = pair;
  if (!Array.isArray(item)) {
    return { id, digest };
  }
  const text: unknown = item[1];
  if (item.length === 2 && validModelSummary(text)) {
    return { id, digest, text };
  }
  return undefined;
}
