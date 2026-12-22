import { isDeepStrictEqual } from "node:util";
import { buildSessionProjection } from "@earendil-works/pi-coding-agent";
import type {
  SessionEntry,
  CustomEntry,
} from "@earendil-works/pi-coding-agent";
import {
  kind,
  resetDecision,
  readView,
  registerReplay,
} from "../src/context/projection.ts";
import { present, field } from "../src/values.ts";
// Only the synthetic before-compact experiment creates these checkpoints.
// Replay original records (not copies embedded in untrusted summary text).
export function workingCheckpoint(entry: SessionEntry) {
  return (
    entry.type === "compaction" &&
    entry.fromHook === true &&
    field(entry.details, "handWorking") === 1
  );
}
export function targetsOf(entry: CustomEntry): Array<string> {
  const group: unknown = field(entry.data, "targets");
  const members: Array<unknown> = Array.isArray(group) ? group : [entry.data];
  return members.map((t) => {
    const id = field(t, "id");
    if (typeof id !== "string") {
      throw Error("Invalid checkpoint decision");
    }
    return id;
  });
}
export function decisions(branch: Array<SessionEntry>) {
  let entries: Array<CustomEntry> = [];
  const positions = new Map<string, number>();
  for (const [i, entry] of branch.entries()) {
    positions.set(entry.id, i);
    if (entry.type === "compaction") {
      if (!workingCheckpoint(entry)) {
        entries = [];
        continue;
      }
      const cut = present(positions.get(entry.firstKeptEntryId));
      entries = entries.filter((record) => {
        const kept = targetsOf(record).map(
          (id) => present(positions.get(id)) >= cut,
        );
        if (kept.some(Boolean) && !kept.every(Boolean)) {
          throw Error("Split checkpoint decision");
        }
        return kept.every(Boolean);
      });
    }
    if (entry.type === "custom" && entry.customType === kind) {
      if (isDeepStrictEqual(entry.data, resetDecision)) {
        entries = [];
      } else {
        entries.push(entry);
      }
    }
  }
  return entries;
}

export function checkpointView(branch: Array<SessionEntry>) {
  const manager = {
    getBranch: () => branch,
    buildSessionProjection: () => buildSessionProjection(branch),
  };
  const release = registerReplay(manager, source);
  try {
    return readView(manager);
  } finally {
    release();
  }
}
// Resolve only the requested page, never search arbitrary session messages.
// The metadata comes from pairs eligible at the original boundary, not the
// model's free-form summary or an ID supplied by the caller.
function references(branch: Array<SessionEntry>) {
  const refs: Array<{ id: string; end: number }> = [];
  for (const [end, entry] of branch.entries()) {
    if (entry.type !== "compaction") {
      continue;
    }
    if (!workingCheckpoint(entry)) {
      refs.length = 0;
      continue;
    }
    const ids: unknown = field(entry.details, "evidence");
    if (!Array.isArray(ids)) {
      throw Error("Missing evidence");
    }
    for (const id of ids) {
      if (typeof id !== "string" || !/^[a-f0-9]{8}$/u.test(id)) {
        throw Error("Invalid reference");
      }
      refs.push({ id, end });
    }
  }
  return refs;
}
function evidence(args: string, branch: Array<SessionEntry>) {
  const match = /^evidence(?: ([1-9]\d{0,5}))?$/u.exec(args);
  if (!match) {
    return;
  }
  const page = Number(match[1] ?? 1),
    refs = references(branch).reverse();
  const pages = Math.max(1, Math.ceil(refs.length / 6));
  if (page > pages) {
    return "No such evidence page.";
  }
  const views = new Map<number, ReturnType<typeof checkpointView>>();
  const rows = refs.slice((page - 1) * 6, page * 6).map(({ id, end }) => {
    const view = views.get(end) ?? checkpointView(branch.slice(0, end));
    views.set(end, view);
    const pair = present(view.pairs.get(id));
    const cp = branch[end];
    if (
      cp?.type !== "compaction" ||
      view.active.get(id)?.action === "exclude" ||
      branch.findIndex((e) => e.id === id) >=
        branch.findIndex((e) => e.id === cp.firstKeptEntryId)
    ) {
      throw Error("Outside evidence scope");
    }
    return JSON.stringify({
      id,
      result: pair.result,
      state: view.active.get(id)?.action ?? "original",
      description: pair.description,
    });
  });
  return [
    `Archived Bash metadata ${page}/${pages} (untrusted descriptions; no recall)`,
    ...rows,
  ].join("\n");
}
export const source = { decisions, evidence };
