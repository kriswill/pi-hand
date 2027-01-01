// The text form of /hand context: its list, and the decision a line asks for.
import type { Batch } from "./batch.ts";
import type { Pair } from "./inventory.ts";
import { pairFor } from "./open-pairs.ts";
import { validSummary } from "./projection.ts";
import type { Decision, readView } from "./projection.ts";
import { present } from "../values.ts";

const help =
  "/hand context [list [page] | inspect ID | exclude ID | summarize ID text | restore ID | undo | verify | reset]";
type View = ReturnType<typeof readView>;
export function list(view: View, page: number) {
  const size = 12;
  const rows = view.rows.slice().reverse();
  const pages = Math.max(1, Math.ceil(rows.length / size));
  if (!Number.isInteger(page) || page < 1 || page > pages) {
    return `Choose page 1–${pages}`;
  }
  return [
    `Working context · ${rows.length} messages · ${view.pairs.size} eligible · ${view.active.size + view.images.size} edits`,
    `Newest first · page ${page}/${pages} · system instructions protected`,
    ...rows.slice((page - 1) * size, page * size).map(({ id, message }) => {
      const pair = pairFor(view, id, "restore");
      const only = view.pairs.has(id) ? "" : " · restore only";
      return (
        `${id}  ${message.role}  ` +
        (pair
          ? `Bash pair · ${pair.bytes} bytes · ${view.active.get(id)?.action ?? "eligible"}${only}`
          : "protected")
      );
    }),
    help,
  ].join("\n");
}

export function proposal(view: View, args: string): Decision | Batch | string {
  if (args === "undo") {
    return view.undo ?? "No decision to undo";
  }
  const match = /^(inspect|restore|exclude|summarize) (\S+)(?: (.+))?$/.exec(
    args,
  );
  if (!match) {
    return help;
  }
  const [, op, target, text] = match;
  const pair = pairFor(view, present(target), op);
  if (!pair) {
    return "Protected or unknown ID. Choose an eligible Bash pair.";
  }
  return pairProposal(view, pair, op, text);
}
function pairProposal(
  view: View,
  pair: Pair,
  op: string | undefined,
  text: string | undefined,
): Decision | Batch | string {
  const { id, digest } = pair;
  const current = view.active.get(id);
  const group = view.groups.get(id);
  if (group) {
    return op === "restore" && !text
      ? group
      : "Batch member: restore the entire group first.";
  }
  if (op === "summarize") {
    return alike(pair, summary(id, digest, text));
  }
  if (text) {
    return help;
  }
  if (op === "inspect") {
    return `Bash pair ${id} + ${pair.result} · ${pair.bytes} output bytes · ${current?.action ?? "original"}\nDescription: ${pair.description}`;
  }
  return alike(pair, toggle(view, id, digest, op));
}
/** What replaces an edit of only the output is one, too. */
const alike = ({ outputOnly }: Pair, next: Decision | string) =>
  typeof next === "string" || next.action === "restore" || !outputOnly
    ? next
    : { ...next, output: true as const };
function toggle(
  view: View,
  id: string,
  digest: string,
  op: string | undefined,
): Decision | string {
  const current = view.active.get(id);
  if (op === "restore" && !current) {
    return "Already original";
  }
  if (op === "exclude" && current?.action === "exclude") {
    return "Already excluded";
  }
  return { v: 1, id, digest, action: op === "restore" ? "restore" : "exclude" };
}

function summary(
  id: string,
  digest: string,
  text: string | undefined,
): Decision | string {
  if (!validSummary(text)) {
    return "Supply a single-line summary (1–500 characters).";
  }
  return { v: 1, id, digest, action: "summary", text };
}
