import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { readView } from "./projection.ts";
import type { Decision } from "./projection.ts";

// The sole delegated operation is one exclusion. Never serialize this ability.
type Grant = {
  session: string;
  leaf: string;
  id: string;
  digest: string;
  signal: AbortSignal;
};
export function exclusionGrant() {
  let grant: Grant | undefined;
  let revision = 0;
  function clear() {
    revision++;
    grant = undefined;
  }
  async function authorize(
    args: string,
    ctx: ExtensionContext,
    allowed: () => boolean,
  ) {
    clear();
    const version = revision;
    const { sessionManager: manager, signal } = ctx;
    const id = /^grant exclude ([\w-]{1,64})$/.exec(args)?.[1];
    const session = manager.getSessionId(),
      leaf = manager.getLeafId();
    if (!id || !session || !leaf || !signal) {
      return refuse(ctx);
    }
    const target = () =>
      targetPair(
        ctx,
        id,
        () =>
          version === revision &&
          allowed() &&
          !ctx.isIdle() &&
          !signal.aborted &&
          manager.getSessionId() === session &&
          manager.getLeafId() === leaf,
      );
    const pair = target();
    if (!pair) {
      return refuse(ctx);
    }
    const prompt =
      `Delegate ONE exclusion of ${id} + ${pair.result} (${pair.bytes} bytes)?\n` +
      `Untrusted description: ${JSON.stringify(pair.description)}\n` +
      `Only the next assistant step in this run may omit ${pair.keepsReply ? "this output (its reply stays)" : "this pair"} without another prompt. Type yes to grant.`;
    if (
      (await ctx.ui.input(prompt, "yes", { signal })) !== "yes" ||
      target()?.digest !== pair.digest
    ) {
      return refuse(ctx);
    }
    grant = { session, leaf, id, digest: pair.digest, signal };
    ctx.ui.notify(
      `One exclusion granted: ${id} · /hand context revoke`,
      "info",
    );
  }
  function consume(ctx: ExtensionContext, decision: Decision, leaf: string) {
    const g = grant;
    clear();
    return matches(g, ctx, decision, leaf);
  }
  return { clear, authorize, consume, pending: () => !!grant };
}
function matches(
  g: Grant | undefined,
  ctx: ExtensionContext,
  decision: Decision,
  leaf: string,
) {
  if (!g) {
    return false;
  }
  const manager = ctx.sessionManager;
  const call = manager.getEntry(leaf);
  return (
    !g.signal.aborted &&
    manager.getSessionId() === g.session &&
    call?.parentId === g.leaf &&
    decision.action === "exclude" &&
    decision.id === g.id &&
    decision.digest === g.digest
  );
}
function targetPair(ctx: ExtensionContext, id: string, current: () => boolean) {
  if (!current()) {
    return;
  }
  const view = readView(ctx.sessionManager);
  if (!view.active.has(id) && !view.manual.has(id)) {
    return view.pairs.get(id);
  }
  return undefined;
}
function refuse(ctx: ExtensionContext) {
  ctx.ui.notify(
    "No grant. Choose an eligible ID during active work: /hand context grant exclude ID",
    "warning",
  );
}
