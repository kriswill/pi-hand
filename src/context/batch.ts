import { createHash, randomUUID } from "node:crypto";
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import type { Pair } from "./inventory.ts";

export type Target = Pick<Pair, "id" | "digest">;
export type Batch = { v: 2; targets: Target[] } & (
  | {
      action: "exclude";
      origin: "model";
      authorization: "confirmed" | "automatic";
    }
  | { action: "exclude" | "restore"; previous: string }
);
export const batchHint =
  "One exclusion may name 2-3 IDs for joint confirmation.";
export const reviewPrefix = "pi-hand-review-v1:";
export const response = (challenge: string, title: string) =>
  "yes:" +
  createHash("sha256")
    .update(JSON.stringify([challenge, title]))
    .digest("hex");

// This is an operator-trusted RPC client capability, not client authentication.
export function canReview(pi: ExtensionAPI, ctx: ExtensionContext) {
  return (
    ctx.mode === "rpc" &&
    ctx.hasUI &&
    pi.getFlag("hand-client") === true &&
    pi.getFlag("hand-review-v1") === true
  );
}

export async function reviewBatch(
  ctx: ExtensionContext,
  batch: Batch,
  pairs: Map<string, Pair>,
  timeout?: number,
) {
  const members = batch.targets.map((t) => pairs.get(t.id)!);
  const total = members.reduce((n, p) => n + p.bytes, 0);
  const action = batch.action === "exclude" ? "Omit" : "Restore";
  const title = [
    `${"previous" in batch ? "Operator reversal" : "Model proposal"}: ${action} ALL ${members.length} Bash pairs in requests?`,
    "Untrusted descriptions:",
    ...members.map(
      (p) =>
        `${p.id} + ${p.result} (${p.bytes} B) ${JSON.stringify(p.description)}`,
    ),
    `${total} original output bytes, not net savings. History stays intact.`,
    "One decision. /hand context undo reverses the group. Type yes to confirm.",
  ].join("\n");
  const challenge = reviewPrefix + randomUUID();
  return (
    (await ctx.ui.input(title, challenge, { signal: ctx.signal, timeout })) ===
    response(challenge, title)
  );
}
