import { present } from "../values.ts";
import { clientAttached } from "../client-channel.ts";
import { createHash, randomUUID } from "node:crypto";
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import type { Pair } from "./inventory.ts";

const limits = { 2: 3, 3: 12 } as const;
export const tidyLimit = limits[3];
export function validGroup(
  version: 2 | 3,
  ids: Array<unknown>,
): ids is Array<string> {
  return (
    ids.length >= 2 &&
    ids.length <= limits[version] &&
    ids.every((id) => typeof id === "string" && /^[\w-]{1,64}$/.test(id)) &&
    new Set(ids).size === ids.length
  );
}
// Inverse records instead require the exact group stored at the original edit.
export function unlocked(
  ids: Array<string>,
  active: ReadonlyMap<string, unknown>,
  manual: ReadonlySet<string>,
) {
  return ids.every((id) => !active.has(id) && !manual.has(id));
}
export const tidyHint = ` For 1-${limits[3]} edits use one atomic pictx tidy ["ID",["ID2","fact"]] (string excludes, pair summarizes; distinct IDs; from 2 on, operator undo only).`;
export type Target = Pick<Pair, "id" | "digest"> & { text?: string };
export type Batch = (
  { v: 2; action: "exclude" | "restore" } | { v: 3; action: "tidy" | "restore" }
) & { targets: Array<Target> } & (
    | {
        action: "exclude" | "tidy";
        origin: "model";
        authorization: "confirmed" | "automatic";
      }
    | { previous: string }
  );
export const batchHint = `One exclusion may name 2-${limits[2]} IDs for joint confirmation.`;
export const reviewPrefix = "pi-hand-review-v1:";
export const response = (challenge: string, title: string) =>
  "yes:" +
  createHash("sha256")
    .update(JSON.stringify([challenge, title]))
    .digest("hex");

// This is an operator-trusted RPC client capability, not client authentication.
export function canReview(pi: ExtensionAPI, ctx: ExtensionContext) {
  return (
    clientAttached(pi, ctx) &&
    ctx.hasUI &&
    pi.getFlag("hand-review-v1") === true
  );
}

export async function reviewBatch(
  ctx: ExtensionContext,
  batch: Batch,
  pairs: Map<string, Pair>,
  timeout?: number,
  final = false,
) {
  const members = batch.targets.map((t) => present(pairs.get(t.id)));
  const total = members.reduce((n, p) => n + p.bytes, 0);
  const action =
    batch.action === "exclude"
      ? "Omit"
      : batch.action === "tidy"
        ? "Edit"
        : "Restore";
  const title = [
    `${"previous" in batch ? "Operator reversal" : "Model proposal"}: ${action} ALL ${members.length} Bash pairs in requests?`,
    "Untrusted descriptions:",
    ...members.map((p, i) => {
      const text = present(batch.targets[i]).text;
      const effect =
        batch.action !== "tidy"
          ? ""
          : text === undefined
            ? "Omit: "
            : `Summarize as ${JSON.stringify(text)}: `;
      const omits = batch.action !== "restore" && text === undefined;
      const kept = omits && p.keepsReply ? " · reply stays, output goes" : "";
      return `${effect}${p.id} + ${p.result} (${p.bytes} B) ${JSON.stringify(p.description)}${kept}`;
    }),
    `${total} original output bytes, not net savings. History stays intact.`,
    `One decision. ${final ? "This restore cannot be undone: a call ID came up again." : "/hand context undo reverses the group."} Type yes to confirm.`,
  ].join("\n");
  const challenge = reviewPrefix + randomUUID();
  return (
    (await ctx.ui.input(title, challenge, { signal: ctx.signal, timeout })) ===
    response(challenge, title)
  );
}
