// Edits that the model makes right after an output, also in a turn that is not over. They
// replace only the output.
import type { Batch } from "./batch.ts";
import type { inventory, Pair, Row } from "./inventory.ts";
import type { Decision } from "./projection.ts";

const outputOnly = (pair: Pair): Pair => ({
  ...pair,
  keepsReply: true,
  outputOnly: true,
});
type Pairs = Pick<
  ReturnType<typeof inventory>,
  "pairs" | "reused" | "open" | "openReused"
>;
// Edits that replace only an output also apply in a turn that is not over. With such an
// edit the pair is like any other that can be edited, and in its place among them.
export function openEdited(
  { pairs, reused, open, openReused }: Pairs,
  rows: Array<Row>,
  active: Map<string, Decision>,
) {
  for (const { id, output } of active.values()) {
    const unique = pairs.get(id) ?? open.get(id);
    const again = reused.get(id) ?? openReused.get(id);
    if (output && unique) {
      pairs.set(id, outputOnly(unique));
    } else if (output && again) {
      reused.set(id, outputOnly(again));
    }
  }
  return new Map(
    rows.flatMap(({ id }) => {
      const pair = pairs.get(id);
      return pair ? [[id, pair] as const] : [];
    }),
  );
}
// A pair whose call ID came up again is open only to take its edit back. One of a turn
// that is not over is open to do an edit again that has just been taken back.
export function pairFor(
  view: {
    pairs: Map<string, Pair>;
    reused: Map<string, Pair>;
    open: Map<string, Pair>;
    active: Map<string, Decision>;
    undo?: Decision | Batch;
  },
  id: string,
  action: string | undefined,
) {
  const { undo } = view;
  if (
    undo?.v === 1 &&
    undo.output &&
    undo.id === id &&
    undo.action === action
  ) {
    const pair = view.pairs.get(id) ?? view.open.get(id);
    return pair && outputOnly(pair);
  }
  return (
    view.pairs.get(id) ??
    (action === "restore" && view.active.has(id)
      ? view.reused.get(id)
      : undefined)
  );
}
