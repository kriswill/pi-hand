import { clientAttached } from "../client-channel.ts";
import { estimateTokens } from "@earendil-works/pi-coding-agent";
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { kind, projectedRows, readView } from "./projection.ts";

// The meter compares like with like on the same branch. It is not provider
// accounting: system content and transient feedback are outside this projection.
function measure(ctx: ExtensionContext) {
  const view = readView(ctx.sessionManager);
  const rows = projectedRows(
    view,
    view.rows.map((r) => r.message),
  );
  return rows.reduce((n, row) => n + estimateTokens(row.message), 0);
}

// Keep display errors out of the authorization path. appendEntry is still
// synchronous; only a successful append can produce a committed edit event.
export function saveEdit(
  pi: ExtensionAPI,
  ctx: ExtensionContext,
  decision: object,
  actor: "model" | "operator",
) {
  let before: number | undefined;
  const window = ctx.model?.contextWindow;
  try {
    // Pi already projects the latest checkpoint summary and retained tail.
    // Compare that same base on both sides, never the pre-compaction history.
    if (clientAttached(pi, ctx) && window) {
      before = measure(ctx);
    }
  } catch {
    /* unmeasurable, e.g. recovering a stale branch */
  }
  pi.appendEntry(kind, decision);
  if (before === undefined) {
    return;
  }
  try {
    const after = measure(ctx);
    if (before !== after) {
      ctx.ui.setStatus(
        "pi-hand:edit-v1",
        JSON.stringify({ actor, before, after, window }),
      );
    }
  } catch {
    /* the existing confirmation notice still reports the decision */
  }
}
