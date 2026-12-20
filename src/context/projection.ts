import { present } from "../values.ts";
import { validGroup, unlocked } from "./batch.ts";
import type { Batch } from "./batch.ts";
import { isDeepStrictEqual } from "node:util";
import type {
  ContextEvent,
  ExtensionContext,
  SessionEntry,
} from "@earendil-works/pi-coding-agent";
import { inventory } from "./inventory.ts";

const bad = () => {
  throw new Error("invalid or overlapping batch decision");
};

export const kind = "pi-hand:context";
export const resetDecision = { v: 1, action: "reset" } as const;
export type Decision = {
  origin?: "model";
  authorization?: "confirmed" | "delegated" | "automatic";
  v: 1;
  id: string;
  digest: string;
} & (
  | { action: "exclude" | "restore" }
  | { action: "summary"; text: string; author?: "model" }
);
export const validSummary = (s: unknown): s is string =>
  typeof s === "string" &&
  s.trim().length > 0 &&
  s.length <= 500 &&
  !/\p{Cc}/u.test(s);

export const validModelSummary = (text: unknown): text is string =>
  validSummary(text) && !/[\p{Cf}\p{Zl}\p{Zp}\p{Cs}]/u.test(text);

// A checkpoint is a new base, not an instruction to reapply decisions to
// retained fragments. Real Pi compaction always sees the authoritative history.
export function decisions(branch: Array<SessionEntry>) {
  const entries = [];
  for (const entry of branch) {
    if (entry.type === "compaction") {
      entries.length = 0;
    }
    if (entry.type === "custom" && entry.customType === kind) {
      if (isDeepStrictEqual(entry.data, resetDecision)) {
        entries.length = 0;
      } else {
        entries.push(entry);
      }
    }
  }
  return entries;
}

function validate(data: unknown): Decision {
  const d = data as Partial<Decision> | undefined;
  if (
    d?.v !== 1 ||
    ((d.origin !== undefined || d.authorization !== undefined) &&
      !(
        d.origin === "model" &&
        (d.authorization === "confirmed" ||
          d.authorization === "automatic" ||
          (d.authorization === "delegated" && d.action === "exclude"))
      )) ||
    typeof d.id !== "string" ||
    !d.id ||
    typeof d.digest !== "string" ||
    !/^[a-f0-9]{64}$/.test(d.digest) ||
    !(
      d.action === "exclude" ||
      d.action === "restore" ||
      (d.action === "summary" && validSummary(d.text))
    )
  ) {
    throw new Error("invalid or stale context decision");
  }
  return d as Decision;
}

export function readView(
  manager: Pick<
    ExtensionContext["sessionManager"],
    "buildSessionProjection" | "getBranch"
  >,
) {
  const { rows, pairs } = inventory(manager.buildSessionProjection());
  const active = new Map<string, Decision>();
  const manual = new Set<string>();
  const groups = new Map<string, Batch>(); // exact inverse for each active member
  let undo: Decision | Batch | undefined;
  for (const entry of decisions(manager.getBranch())) {
    const version = (entry.data as { v?: number })?.v;
    if (version === 2 || version === 3) {
      const batch = entry.data as Batch;
      const { targets, action } = batch;

      if (!Array.isArray(targets)) {
        throw Error("invalid batch targets");
      }
      const ids = targets.map((t) => t?.id);
      if (
        !validGroup(version, ids) ||
        targets.some(
          (t) =>
            !t ||
            typeof t.digest !== "string" ||
            !/^[a-f0-9]{64}$/.test(t.digest) ||
            !isDeepStrictEqual(
              t,
              version === 3 && validModelSummary(t.text)
                ? { id: t.id, digest: t.digest, text: t.text }
                : { id: t.id, digest: t.digest },
            ),
        )
      ) {
        bad();
      }
      const inverse: Batch = {
        previous: entry.id,
        targets,
        ...(version === 3
          ? { v: 3, action: action === "restore" ? "tidy" : "restore" }
          : { v: 2, action: action === "restore" ? "exclude" : "restore" }),
      };
      if ("previous" in batch) {
        // Restore by any active member; re-exclusion only as an immediate undo.
        if (
          action === "restore"
            ? !targets.every((t) => isDeepStrictEqual(groups.get(t.id), batch))
            : !isDeepStrictEqual(undo, batch)
        ) {
          bad();
        }
      } else if (
        !isDeepStrictEqual(batch, {
          v: version,
          targets,
          action: version === 3 ? "tidy" : "exclude",
          origin: "model",
          authorization:
            batch.authorization === "automatic" ? "automatic" : "confirmed",
        }) ||
        !unlocked(ids, active, manual)
      ) {
        bad();
      }
      for (const t of targets) {
        if ("previous" in batch) {
          manual.add(t.id);
        }
        if (action === "restore") {
          active.delete(t.id);
          groups.delete(t.id);
        } else {
          active.set(
            t.id,
            t.text === undefined
              ? { v: 1, ...t, action: "exclude" }
              : {
                  v: 1,
                  ...t,
                  text: t.text,
                  action: "summary",
                  author: "model",
                },
          );
          groups.set(t.id, inverse);
        }
      }
      undo = inverse;
      continue;
    }
    const d = validate(entry.data);
    if (groups.has(d.id)) {
      throw new Error("individual edit overlaps batch");
    }
    if (d.origin === "model" && manual.has(d.id)) {
      throw new Error("manual decision conflict");
    }
    if (!d.origin) {
      manual.add(d.id);
    }
    if (active.has(d.id) && active.get(d.id)?.digest !== d.digest) {
      throw new Error("stale context fingerprint");
    }
    undo = active.get(d.id) ?? {
      v: 1,
      id: d.id,
      digest: d.digest,
      action: "restore",
    };
    if (d.action === "restore") {
      active.delete(d.id);
    } else {
      active.set(d.id, d);
    }
  }
  // Validate record shapes during replay, but only require targets that still
  // affect the projection. A restored target may since have been edited by Pi.
  for (const d of active.values()) {
    if (pairs.get(d.id)?.digest !== d.digest) {
      throw new Error("invalid or stale context decision");
    }
  }
  if (
    undo &&
    (undo.v !== 1 ? undo.targets : [undo]).some(
      (t) => pairs.get(t.id)?.digest !== t.digest,
    )
  ) {
    undo = undefined;
  }
  return { rows, pairs, active, undo, manual, groups };
}

export function project(
  view: ReturnType<typeof readView>,
  messages: ContextEvent["messages"],
) {
  // Even a final restore or declined proposal needs a verified prefix before reporting.
  if (
    messages.length !== view.rows.length ||
    view.rows.some((r, i) => !isDeepStrictEqual(r.message, messages[i]))
  ) {
    throw new Error("request differs from Pi projection");
  }
  if (!view.active.size) {
    return;
  }
  return { messages: projectedRows(view, messages).map((r) => r.message) };
}

// Keep source IDs available for read-only estimates. On the request path always
// use Pi's request copy, not references to the durable session projection.
export function projectedRows(
  view: ReturnType<typeof readView>,
  messages: ContextEvent["messages"],
) {
  const skip = new Set<string>();
  const replace = new Map<string, string>();
  for (const d of view.active.values()) {
    const pair = present(view.pairs.get(d.id));
    if (d.action === "exclude") {
      skip.add(pair.id);
      skip.add(pair.result);
    }
    if (d.action === "summary") {
      replace.set(
        pair.result,
        `[${d.origin === "model" || d.author === "model" ? "Model" : "Manual"} summary of Bash output] ${d.text}`,
      );
    }
  }
  const output: Array<{
    id: string;
    message: ContextEvent["messages"][number];
  }> = [];
  for (const [i, { id }] of view.rows.entries()) {
    if (skip.has(id)) {
      continue;
    }
    const text = replace.get(id);
    const m = present(messages[i]);
    output.push({
      id,
      message:
        text && m.role === "toolResult"
          ? { ...m, content: [{ type: "text", text }] }
          : m,
    });
  }
  return output;
}
