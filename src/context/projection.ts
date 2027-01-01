import { checkImages, replayImage, projectImages } from "./image-edit.ts";
import type { ImageEdit } from "./image-edit.ts";
import { present, field, isRecord } from "../values.ts";
import { validGroup, unlocked } from "./batch.ts";
import type { Batch, Target } from "./batch.ts";
import { isDeepStrictEqual } from "node:util";
import { buildSessionProjection } from "@earendil-works/pi-coding-agent";
import type {
  ContextEvent,
  ExtensionContext,
  SessionEntry,
  CustomEntry,
  SessionProjection,
} from "@earendil-works/pi-coding-agent";
import { inventory, usesCall } from "./inventory.ts";
import type { Pair, Row } from "./inventory.ts";
import { replaced } from "../notes.ts";
import { openEdited, pairFor } from "./open-pairs.ts";

function bad(): never {
  throw new Error("invalid or overlapping batch decision");
}

export const kind = "pi-hand:context";
export const resetDecision = { v: 1, action: "reset" } as const;
export type Decision = {
  origin?: "model";
  authorization?: "confirmed" | "delegated" | "automatic";
  v: 1;
  id: string;
  digest: string;
  // Made right after the output: see `outputOnly` of a pair.
  output?: true;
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

// Session data cannot opt in; only a local registration can select replay.
type ReplaySource = {
  carriedUsers?: (branch: Array<SessionEntry>) => ContextEvent["messages"];
  /** What the lines under Bash results change in a request. */
  feedback?: (
    manager: object,
    before: ContextEvent["messages"],
    after: ContextEvent["messages"],
  ) => void;
  decisions: typeof decisions;
  evidence: (args: string, branch: Array<SessionEntry>) => string | undefined;
};
// Only the already authorized request-time receipt can differ from replay.
const receipts = new WeakMap<object, ContextEvent["messages"]>();
export function takeReceipt(manager: object) {
  const value = receipts.get(manager);
  receipts.delete(manager);
  return value;
}
export function recordReceipt(
  manager: object,
  messages?: ContextEvent["messages"],
) {
  if (messages && sources.has(manager)) {
    receipts.set(manager, structuredClone(messages));
  }
}
const sources = new WeakMap<object, ReplaySource>();
export function registerReplay(manager: object, source: ReplaySource) {
  sources.set(manager, source);
  return () => {
    if (sources.get(manager) === source) {
      sources.delete(manager);
      receipts.delete(manager);
    }
  };
}
export function replayFor(manager: object) {
  return sources.get(manager);
}
export function activeDecisions(
  manager: Pick<ExtensionContext["sessionManager"], "getBranch">,
) {
  return decisionsIn(manager, manager.getBranch());
}
export function decisionsIn(manager: object, branch: Array<SessionEntry>) {
  return (replayFor(manager)?.decisions ?? decisions)(branch);
}

function authorized(d: object) {
  const origin = field(d, "origin"),
    auth = field(d, "authorization");
  return (
    (origin === undefined && auth === undefined) ||
    (origin === "model" &&
      (auth === "confirmed" ||
        auth === "automatic" ||
        (auth === "delegated" && field(d, "action") === "exclude")))
  );
}
function fingerprint(d: object) {
  const digest = field(d, "digest");
  return typeof digest === "string" && /^[a-f0-9]{64}$/.test(digest);
}
const outputOf = (d: object) =>
  field(d, "output") === undefined ||
  (field(d, "output") === true && field(d, "action") !== "restore");
function decision(d: unknown): d is Decision {
  if (
    !isRecord(d) ||
    field(d, "v") !== 1 ||
    !authorized(d) ||
    !fingerprint(d)
  ) {
    return false;
  }
  const id = field(d, "id"),
    action = field(d, "action");
  return (
    typeof id === "string" &&
    !!id &&
    outputOf(d) &&
    (action === "exclude" ||
      action === "restore" ||
      (action === "summary" && validSummary(field(d, "text"))))
  );
}
function validate(d: unknown) {
  if (!decision(d)) {
    throw new Error("invalid or stale context decision");
  }
  return d;
}
function validTarget(t: unknown, version: number): t is Target {
  if (!isRecord(t) || !fingerprint(t)) {
    return false;
  }
  const id = field(t, "id"),
    digest = field(t, "digest"),
    text = field(t, "text");
  return (
    typeof id === "string" &&
    isDeepStrictEqual(
      t,
      version === 3 && validModelSummary(text)
        ? { id, digest, text }
        : { id, digest },
    )
  );
}
function isBatch(data: unknown, version: 2 | 3): data is Batch {
  const targets = field(data, "targets");
  if (!Array.isArray(targets)) {
    throw Error("invalid batch targets");
  }
  if (
    !targets.every((t) => validTarget(t, version)) ||
    !validGroup(
      version,
      targets.map((t) => t.id),
    )
  ) {
    return false;
  }
  const action = field(data, "action");
  const original = version === 3 ? "tidy" : "exclude";
  const previous = field(data, "previous");
  if (typeof previous === "string") {
    return (
      (action === "restore" || action === original) &&
      isDeepStrictEqual(data, { previous, targets, action, v: version })
    );
  }
  return isDeepStrictEqual(data, {
    v: version,
    targets,
    action: original,
    origin: "model",
    authorization:
      field(data, "authorization") === "automatic" ? "automatic" : "confirmed",
  });
}
export function readView(
  manager: Pick<
    ExtensionContext["sessionManager"],
    "buildSessionProjection" | "getBranch"
  >,
) {
  return inspectProjection(manager, manager.buildSessionProjection());
}
export function targetIds(data: unknown) {
  const group = field(data, "v") === 1 ? undefined : field(data, "targets");
  const members: Array<unknown> = Array.isArray(group) ? group : [data];
  return members.flatMap((member) => {
    const id = field(member, "id");
    return typeof id === "string" ? [id] : [];
  });
}
// Whether only this pair used its call ID when its active edit was saved. The
// order of the branch shows that, timestamps do not.
function uniqueThen(
  branch: Array<SessionEntry>,
  saved: Array<CustomEntry>,
  rows: Array<Row>,
  { id, result }: Pair,
) {
  const last = saved.findLast((entry) => targetIds(entry.data).includes(id));
  const at = branch.findIndex((entry) => entry.id === last?.id);
  const message = rows.find((row) => row.id === result)?.message;
  if (at < 0 || message?.role !== "toolResult") {
    return false;
  }
  const { entries } = buildSessionProjection(branch.slice(0, at));
  const uses = entries.flatMap(({ sourceEntry, messages }) =>
    messages.some((m) => usesCall(m, message.toolCallId))
      ? [sourceEntry.id]
      : [],
  );
  return isDeepStrictEqual(uses, [id, result]);
}
const applies = (view: Parameters<typeof pairFor>[0], undo: Decision | Batch) =>
  (undo.v !== 1 ? undo.targets : [undo]).every(
    ({ id, digest }) => pairFor(view, id, undo.action)?.digest === digest,
  );
export function inspectProjection(
  manager: Pick<ExtensionContext["sessionManager"], "getBranch">,
  projection: SessionProjection,
) {
  const found = inventory(projection);
  const { rows, reused, open, refused, reasons } = found;
  const branch = manager.getBranch();
  const saved = decisionsIn(manager, branch);
  const state = replay(saved);
  const { active, images } = state;
  const pairs = openEdited(found, rows, active);
  let { undo } = state;
  // Validate record shapes during replay, but only require targets that still
  // affect the projection. A restored target may since have been edited by Pi.
  for (const d of active.values()) {
    const again = reused.get(d.id);
    const pair = again ?? pairs.get(d.id);
    if (
      pair?.digest !== d.digest ||
      (again && !uniqueThen(branch, saved, rows, again))
    ) {
      throw new Error("invalid or stale context decision");
    }
    // It is edited, so it is not on the list of what cannot be.
    reasons.delete(pair.id);
    reasons.delete(pair.result);
  }
  if (undo && !applies({ pairs, reused, open, active, undo }, undo)) {
    undo = undefined;
  }
  return {
    ...state,
    rows,
    pairs,
    reused,
    open,
    refused,
    reasons,
    undo,
    imageUndo: checkImages(rows, images, state.imageUndo),
  };
}
// Whoever wrote a summary first stays its author, also after a manual edit, an
// undo or a redo. Decisions of the model name it as their origin.
export const authorOf = (d: object): "model" | undefined =>
  field(d, "action") === "summary" &&
  (field(d, "origin") === "model" || field(d, "author") === "model")
    ? "model"
    : undefined;
// A decision taken back by hand is saved without who made it. Up to 0.5.0 that
// also dropped the author.
const unsigned = (d: object) => ({
  ...d,
  origin: undefined,
  authorization: undefined,
  author: undefined,
});
const reverses = (data: unknown, undo: object | undefined) =>
  isRecord(data) && !!undo && isDeepStrictEqual(unsigned(data), unsigned(undo));
// What the saved decisions add up to, before any check against live entries.
export function replay(entries: Array<CustomEntry>) {
  const active = new Map<string, Decision>();
  const manual = new Set<string>();
  const groups = new Map<string, Batch>(); // exact inverse for each active member
  const images = new Map<string, ImageEdit>();
  let imageUndo: ImageEdit | undefined;
  let undo: Decision | Batch | undefined;
  // The last decision took back the one before, so its undo is a redo.
  let redo = false;
  for (const entry of entries) {
    redo = !redo && reverses(entry.data, undo ?? imageUndo);
    const version = field(entry.data, "v");
    if (version === 4) {
      imageUndo = replayImage(entry.data, images);
      undo = undefined;
      continue;
    }
    imageUndo = undefined;
    undo = replayBash(entry, { active, groups, manual, undo });
  }
  return { active, undo, redo, manual, groups, images, imageUndo };
}

export type ContextMessages = ContextEvent["messages"];
// A last, request-only step after saved decisions have been projected.
export type Settle = (
  ctx: ExtensionContext,
  view: ReturnType<typeof readView>,
  messages: ContextMessages,
) => ContextMessages;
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
  if (!view.active.size && !view.images.size) {
    return;
  }
  return { messages: projectedRows(view, messages).map((r) => r.message) };
}

// Stands for the output if the reply stays for its text or reasoning.
export const omittedOutput = "[Bash output omitted]";
// Keep source IDs available for read-only estimates. On the request path always
// use Pi's request copy, not references to the durable session projection.
export function projectedRows(
  view: ReturnType<typeof readView>,
  messages: ContextEvent["messages"],
) {
  const skip = new Set<string>();
  const replace = new Map<string, string>();
  for (const d of view.active.values()) {
    const pair = present(view.pairs.get(d.id) ?? view.reused.get(d.id));
    if (d.action === "exclude" && pair.keepsReply) {
      replace.set(pair.result, omittedOutput);
    } else if (d.action === "exclude") {
      skip.add(pair.id);
      skip.add(pair.result);
    }
    if (d.action === "summary") {
      replace.set(
        pair.result,
        `[${authorOf(d) ? "Model" : "Manual"} summary of Bash output] ${d.text}`,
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
    const m = projectImages(id, present(messages[i]), view.images);
    output.push({
      id,
      message: text && m.role === "toolResult" ? replaced(m, text) : m,
    });
  }
  return output;
}

type Replay = {
  active: Map<string, Decision>;
  manual: Set<string>;
  groups: Map<string, Batch>;
  undo?: Decision | Batch;
};
// Shared record validation and state transitions. Callers still verify target
// membership and digests against their own retained inventory.
export function replayBash(entry: CustomEntry, state: Replay) {
  const version = field(entry.data, "v");
  if (version === 2 || version === 3) {
    if (!isBatch(entry.data, version)) {
      return bad();
    }
    return applyGroup(entry.data, entry.id, state);
  }
  return applyDecision(validate(entry.data), state);
}
function applyGroup(
  batch: Batch,
  id: string,
  { active, groups, manual, undo }: Replay,
) {
  const { v: version, targets, action } = batch;
  const inverse: Batch = {
    previous: id,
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
    !unlocked(
      targets.map((t) => t.id),
      active,
      manual,
    )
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
  return inverse;
}
function applyDecision(
  d: Decision,
  { active, groups, manual }: Replay,
): Decision {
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
  const undo: Decision = active.get(d.id) ?? {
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
  return undo;
}
