import { present } from "../values.ts";
import { ordinaryBash } from "./inventory.ts";
import type { Pair } from "./inventory.ts";
import { unlocked, validGroup } from "./batch.ts";
import type { Batch, Target } from "./batch.ts";
import { validModelSummary } from "./projection.ts";
import type { readView, Decision } from "./projection.ts";
type View = ReturnType<typeof readView>;
export function parse(
  view: View,
  command: string,
  batches: boolean,
  automatic: boolean,
): Decision | Batch | undefined {
  const eligible = (id: string) =>
    view.pairs.has(id) &&
    (!automatic ||
      view.rows.some((row) => row.id === id && ordinaryBash(row.message)));
  if (batches && command.startsWith("pictx tidy ")) {
    return tidy(view, command, automatic);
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
  const match =
    /^pictx (exclude|summarize|restore) ([\w-]{1,64})(?: (.+))?$/.exec(command);
  if (!match) {
    return;
  }
  const [, op, id, text] = match;
  const pair = view.pairs.get(present(id));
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

function tidy(
  view: View,
  command: string,
  automatic: boolean,
): Batch | undefined {
  let input: unknown;
  try {
    input = JSON.parse(command.slice("pictx tidy ".length));
  } catch {
    return;
  }
  if (!Array.isArray(input)) {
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
