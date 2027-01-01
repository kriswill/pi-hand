// Retained inspector measurements. Access is supplied only by the trusted local host,
// never by an RPC payload. No access callback means no session reads.
import type {
  ExtensionContext,
  SessionEntry,
} from "@earendil-works/pi-coding-agent";
import { inspectProjection } from "./projection.ts";
import { countCalls, matchingCall, ordinaryBash } from "./inventory.ts";
import type { Pair, Row } from "./inventory.ts";
import { editTrace } from "./retained-edits.ts";

type Manager = Pick<
  ExtensionContext["sessionManager"],
  "getBranch" | "getLeafId" | "getSessionId" | "buildSessionProjection"
>;
type Access = {
  // Recheck trust, idle, restrictions and snapshot on entry and exit.
  current: () => boolean;
  // Retained input and event authority, independent of filter membership.
  permits: (id: string) => boolean;
  // A stricter working-view check, including active filter/query and pair identity.
  visible: (call: string, result: string, ordinal: number) => boolean;
};
type Assistant = Extract<Row["message"], { role: "assistant" }>;
type Flags = { checkpoint: boolean; edit: boolean };
export type Sample = Flags & {
  input: number | null;
  change: number | null;
  link: number | null;
};
const empty = (): Flags => ({ checkpoint: false, edit: false });
function input(m: Assistant) {
  const u = m.usage;
  if (!u || !["stop", "length", "toolUse"].includes(m.stopReason)) {
    return null;
  }
  if (
    ![u.input, u.cacheRead, u.cacheWrite, u.output].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    )
  ) {
    return null;
  }
  const n = u.input + u.cacheRead + u.cacheWrite;
  return n > 0 && Number.isSafeInteger(n) ? n : null;
}
function comparable(a: Assistant, b: Assistant) {
  return (
    typeof a.provider === "string" &&
    !!a.provider.trim() &&
    a.provider === b.provider &&
    typeof a.model === "string" &&
    !!a.model.trim() &&
    a.model === b.model &&
    a.responseModel === b.responseModel &&
    (a.responseModel === undefined ||
      (typeof a.responseModel === "string" && !!a.responseModel.trim()))
  );
}
function index(branch: Array<SessionEntry>) {
  const positions = new Map<string, number>();
  let parent: string | null = null;
  for (const [i, e] of branch.entries()) {
    if (!e.id || positions.has(e.id) || e.parentId !== parent) {
      throw Error("Invalid branch");
    }
    positions.set(e.id, i);
    parent = e.id;
  }
  return positions;
}
type View = ReturnType<typeof inspectProjection>;
// Protected folding alone does not establish a current turn. Never infer one
// from the start of a kept fragment or an invisible user boundary.
function latestCalls(
  branch: Array<SessionEntry>,
  rows: ReadonlyMap<string, Row>,
  access: Access,
) {
  const ids = new Set<string>();
  for (let i = branch.length - 1; i >= 0; i--) {
    const e = branch[i];
    if (!e || e.type === "compaction" || e.type === "branch_summary") {
      break;
    }
    if (e.type !== "message") {
      continue;
    }
    if (e.message.role === "user") {
      if (rows.has(e.id) && access.permits(e.id) === true) {
        return ids;
      }
      break;
    }
    if (e.message.role === "assistant" && rows.has(e.id)) {
      ids.add(e.id);
    }
  }
  return new Set<string>();
}
function links(view: View, access: Access, latest: ReadonlySet<string>) {
  const counts = new Map<string, number>();
  for (const row of view.rows) {
    countCalls(row.message, counts);
  }

  function allowed(call: Row, result: Row, ordinal: number) {
    return (
      (view.pairs.get(call.id)?.result === result.id || latest.has(call.id)) &&
      view.active.get(call.id)?.action !== "exclude" &&
      ordinaryBash(call.message) &&
      !!matchingCall(call.message, result.message, counts) &&
      access.visible(call.id, result.id, ordinal) === true
    );
  }
  return { allowed };
}
// System messages are deliberately absent from inventory. Verify membership
// via the native projection, without adding their text to the series.
function visibleRecord(e: SessionEntry) {
  if (e.type === "custom_message") {
    return e.display === true;
  }
  if (e.type !== "message") {
    return false;
  }
  const m = e.message;
  return (
    (m.role === "system" && typeof m.content === "string") ||
    (m.role === "bashExecution" &&
      (m.excludeFromContext === false || m.excludeFromContext === undefined))
  );
}
function removeEdited(
  branch: Array<SessionEntry>,
  retained: ReadonlySet<string>,
  rows: Map<string, Row>,
  bookkeeping: Set<string>,
  suppressed: Set<string>,
) {
  const edited = new Set<string>();
  for (const e of branch) {
    if (e.type === "context_edit" && retained.has(e.id)) {
      if (edited.has(e.targetId)) {
        suppressed.delete(e.targetId);
      }
      edited.add(e.targetId);
      rows.delete(e.targetId);
      bookkeeping.delete(e.targetId);
    }
  }
}
function retainedInventory(manager: Manager) {
  const branch = manager.getBranch(),
    positions = index(branch);
  if (branch.at(-1)?.id !== manager.getLeafId()) {
    throw Error("Stale branch");
  }
  const projection = manager.buildSessionProjection();
  const retained = new Set<string>();
  const bookkeeping = new Set<string>();
  const suppressed = new Set<string>();
  for (const { sourceEntry, messages } of projection.entries) {
    const position = positions.get(sourceEntry.id);
    if (position === undefined || branch[position] !== sourceEntry) {
      throw Error("Unverified projection");
    }
    if (sourceEntry.type === "custom" && messages.length) {
      throw Error("Unexpected bookkeeping projection");
    }
    retained.add(sourceEntry.id);
    if (sourceEntry.type === "message" && messages.length === 0) {
      suppressed.add(sourceEntry.id);
    }
    if (visibleRecord(sourceEntry) && messages.length === 1) {
      bookkeeping.add(sourceEntry.id);
    }
  }
  const view = inspectProjection(manager, projection);
  const rows = new Map(
    view.rows.filter((r) => r.original).map((r) => [r.id, r]),
  );

  removeEdited(branch, retained, rows, bookkeeping, suppressed);
  return { branch, positions, retained, bookkeeping, suppressed, view, rows };
}
function source(manager: Manager, access: Access) {
  const { branch, positions, retained, bookkeeping, suppressed, view, rows } =
    retainedInventory(manager);
  const evidence = links(view, access, latestCalls(branch, rows, access));
  const verified = new Map<string, Pair>();
  const replayOnly = new Set<string>();
  const events = editTrace({
    replayOnly,
    pairs: verified,
    live: (id) => view.pairs.get(id) ?? view.open.get(id),
    positions,
    rows,
    permits: (id) => access.permits(id),
  });
  return {
    branch,
    rows,
    retained,
    evidence,
    events,
    bookkeeping,
    suppressed,
    verified,
    replayOnly,
    pairs: view.pairs,
  };
}
type Source = ReturnType<typeof source>;
function difference(
  prior: Row | undefined,
  m: Assistant,
  value: number | null,
  previous: number | null | undefined,
) {
  return prior?.message.role === "assistant" &&
    comparable(prior.message, m) &&
    value !== null &&
    typeof previous === "number"
    ? value - previous
    : null;
}
function readings(data: Source) {
  const samples: Array<Sample> = [];
  let pending = empty();
  let prior: Row | undefined,
    result: Row | undefined,
    blocked = false;
  function interrupt() {
    prior = undefined;
    result = undefined;
    blocked = true;
  }
  function barrier() {
    interrupt();
    pending = empty();
  }
  function response(row: Row, m: Assistant) {
    const value = input(m),
      change = difference(prior, m, value, samples.at(-1)?.input);
    // The local response ordinal doubles as a snapshot-local selection handle.
    const link =
      change !== null &&
      prior &&
      result &&
      !blocked &&
      data.evidence.allowed(prior, result, samples.length + 1)
        ? samples.length + 1
        : null;
    samples.push({ ...pending, input: value, change, link });
    pending = empty();
    prior = row;
    result = undefined;
    blocked = false;
  }
  function observe(row: Row) {
    const m = row.message;
    if (m.role === "assistant") {
      response(row, m);
      return;
    }
    if (m.role === "toolResult") {
      blocked ||= !!result;
      result = row;
      return;
    }
    blocked = true;
  }

  return {
    observe,
    interrupt,
    barrier,
    checkpoint() {
      interrupt();
      pending.checkpoint = true;
    },
    edit() {
      pending.edit = true;
    },
    finish: () => ({ samples, pending }),
  };
}
// Closing a turn establishes durable ordering for those targets. A later
// gap cuts only the open turn, not a previously verified user boundary.
function boundaries(data: Source) {
  let lastUser = -1,
    open = false,
    interrupted = false,
    candidates: Array<Pair> = [];
  function cut() {
    open = false;
    interrupted = false;
    candidates = [];
  }
  function observe(row: Row, i: number) {
    if (row.message.role === "user") {
      for (const pair of candidates) {
        data.verified.set(pair.id, pair);
        if (interrupted) {
          data.replayOnly.add(pair.id);
        }
      }
      cut();
      open = true;
      lastUser = i;
    } else if (open) {
      const pair = data.pairs.get(row.id);
      if (pair) {
        candidates.push(pair);
      }
    }
  }
  function gap(i: number) {
    // A permitted, immediately suppressed error can explain a missing row.
    // Never compare across it or attest this turn. Preserve only the ability
    // to check an independent later decision against valid replay state.
    const e = data.branch[i],
      next = data.branch[i + 1];
    if (
      open &&
      e?.type === "message" &&
      e.message.role === "assistant" &&
      e.message.stopReason === "error" &&
      data.suppressed.has(e.id) &&
      next?.type === "context_edit" &&
      next.targetId === e.id &&
      next.replacement === null &&
      data.retained.has(next.id)
    ) {
      interrupted = true;
    } else {
      cut();
    }
  }
  return { cut, observe, gap, lastUser: () => lastUser };
}
function transition(e: SessionEntry, data: Source) {
  if (e.type === "model_change") {
    return typeof e.provider === "string" &&
      e.provider.trim() &&
      typeof e.modelId === "string" &&
      e.modelId.trim()
      ? "interrupt"
      : "barrier";
  }
  if (data.bookkeeping.has(e.id)) {
    return "interrupt";
  }
  if (e.type === "message") {
    const row = data.rows.get(e.id);
    if (row && ["assistant", "toolResult", "user"].includes(row.message.role)) {
      return row;
    }
    return "barrier";
  }
  // Unknown entry kinds are not evidence of uninterrupted order.
  return [
    "thinking_level_change",
    "usage",
    "context_edit",
    "label",
    "session_info",
  ].includes(e.type)
    ? "metadata"
    : "barrier";
}
function collect(data: Source, access: Access) {
  const out = readings(data),
    turn = boundaries(data);
  function barrier() {
    out.barrier();
    turn.cut();
  }
  for (const [i, e] of data.branch.entries()) {
    if (!data.retained.has(e.id)) {
      barrier();
      continue;
    }
    if (e.type === "compaction") {
      // Reset replay, not a verified retained user boundary.
      data.events.clear();
      if (access.permits(e.id) === true) {
        out.checkpoint();
      } else {
        barrier();
      }
      continue;
    }
    if (access.permits(e.id) !== true) {
      if (e.type === "custom") {
        data.events.record(e, turn.lastUser());
      }
      barrier();
      continue;
    }
    if (e.type === "custom") {
      if (data.events.record(e, turn.lastUser())) {
        out.edit();
      }
      continue;
    }
    const next = transition(e, data);
    if (next === "barrier") {
      out.barrier();
      turn.gap(i);
    } else if (next === "interrupt") {
      out.interrupt();
    } else if (next !== "metadata") {
      turn.observe(next, i);
      out.observe(next);
    }
  }
  return out.finish();
}

export function retainedSeries(manager: Manager, access?: Access) {
  try {
    if (access?.current() !== true) {
      return;
    }
    const session = manager.getSessionId(),
      leaf = manager.getLeafId();
    if (!session || !leaf) {
      return;
    }
    const series = collect(source(manager, access), access);
    if (
      access.current() === true &&
      manager.getSessionId() === session &&
      manager.getLeafId() === leaf
    ) {
      return series;
    }
  } catch {
    /* Unknown provenance or stale state: no partial data. */
  }
  return;
}
