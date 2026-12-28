import { clientAttached } from "../client-channel.ts";
import {
  calculateContextTokens,
  estimateTokens,
} from "@earendil-works/pi-coding-agent";
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { isDeepStrictEqual } from "node:util";
import {
  decisionsIn,
  kind,
  projectedRows,
  readView,
  replay,
} from "./projection.ts";
import type { Row } from "./inventory.ts";

type View = ReturnType<typeof readView>;
const total = (view: View) =>
  projectedRows(
    view,
    view.rows.map((r) => r.message),
  ).reduce((n, row) => n + estimateTokens(row.message), 0);
// The reply whose reported usage Pi's own total starts from.
const reported = ({ message: m }: Row) =>
  m.role === "assistant" &&
  m.stopReason !== "aborted" &&
  m.stopReason !== "error" &&
  calculateContextTokens(m.usage) > 0;
// Pi's total does not know pi-hand's edits. It includes those that were saved
// before the last reported request, so estimate only what changed since. An
// older image may have left the requests by itself, so then nothing is known.
export function uncounted(
  manager: ExtensionContext["sessionManager"],
  view: View,
) {
  try {
    const branch = manager.getBranch();
    const last = view.rows.findLast(reported)?.id;
    const at = branch.findIndex((entry) => entry.id === last);
    // After a change of its own, Pi counts the messages again, without edits.
    const recounted = branch
      .slice(at + 1)
      .some(({ type }) => type === "context_edit" || type === "compaction");
    const known = recounted ? [] : branch.slice(0, at + 1);
    const then = replay(decisionsIn(manager, known));
    if (!isDeepStrictEqual(then.images, view.images)) {
      return undefined;
    }
    return total(view) - total({ ...view, active: then.active }) || undefined;
  } catch {
    return undefined;
  }
}

// The meter compares like with like on the same branch. It is not provider
// accounting: system content and transient feedback are outside this projection.
function measure(ctx: ExtensionContext) {
  return total(readView(ctx.sessionManager));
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
