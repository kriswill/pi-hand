import { isDeepStrictEqual } from "node:util";
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { clientAttached } from "../client-channel.ts";
import { liveContext } from "./capabilities.ts";
import { retainedSeries } from "./retained-series.ts";
import type { readView } from "./projection.ts";
import type { Entry } from "./inspector.ts";
import { historyClosed, historyFailed, inspectorTitle } from "./inspector.ts";

export function historyAllowed(ctx: ExtensionContext, pi: ExtensionAPI) {
  const m = ctx.sessionManager;
  return (
    clientAttached(pi, ctx) &&
    ctx.hasUI &&
    ctx.isIdle() &&
    liveContext(pi, ctx) &&
    pi.getFlag("hand-read-only") !== true &&
    m.getCwd() === ctx.cwd &&
    m.getHeader()?.cwd === ctx.cwd &&
    !!m.getSessionId() &&
    !!m.getLeafId()
  );
}
type View = ReturnType<typeof readView>;
export type Joins = Map<string, { result: string; entry: Entry }>;
// Only the host's own retained inventory and existing grouped cells can
// authorize links. Client-side filter membership can only subtract rows.
function selected(entries: Array<Entry>, filter: string) {
  const visible = new Set<Entry>();
  const indices: unknown = JSON.parse(filter);
  if (
    !Array.isArray(indices) ||
    indices.length > entries.length ||
    new Set(indices).size !== indices.length
  ) {
    throw Error("Invalid filter");
  }
  for (const i of indices) {
    if (typeof i !== "number" || !Number.isSafeInteger(i) || !entries[i]) {
      throw Error("Invalid row");
    }
    const entry = entries[i];
    if (entry.role === "Bash" && !entry.omitted) {
      visible.add(entry);
    }
  }
  return visible;
}
function authorized(ctx: ExtensionContext, listed: Set<string>) {
  const policy = new Set<string>();
  for (const e of ctx.sessionManager.getBranch()) {
    if (e.type === "message") {
      const m = e.message;
      if (
        m.role === "system" ||
        (m.role === "assistant" && m.stopReason === "error") ||
        (listed.has(e.id) &&
          !(m.role === "bashExecution" && m.excludeFromContext))
      ) {
        policy.add(e.id);
      }
    } else if (e.type !== "custom_message" || e.display === true) {
      // Plain custom records produce no messages. Permit order only;
      // editTrace alone recognizes and validates pi-hand decisions.
      policy.add(e.id);
    }
  }
  return policy;
}
function build(
  ctx: ExtensionContext,
  view: View,
  entries: Array<Entry>,
  filter: string,
  current: () => boolean,
  grouped: Joins,
) {
  const listed = new Set(view.rows.map((r) => r.id));
  const visible = selected(entries, filter);
  const policy = authorized(ctx, listed);
  const targets = new Map<number, Entry>();
  const series = retainedSeries(ctx.sessionManager, {
    current,
    permits: (id) => policy.has(id),
    visible: (id, result, n) => {
      const pair = grouped.get(id);
      if (!pair || pair.result !== result || !visible.has(pair.entry)) {
        return false;
      }
      targets.set(n, pair.entry);
      return true;
    },
  });
  return { series, targets };
}
function preview(e: Entry) {
  return {
    title: e.title,
    working: e.summary || e.body.slice(0, e.outputLength),
    summary: !!e.summary,
    protected: !e.actions,
    tokens: e.tokens,
    original: e.originalTokens,
  };
}
// Fixed sentences. They fit the inspector's notice line at 80 columns, and none
// tells an omitted result from a filtered one.
const reasons = {
  empty: "History is empty: no model response here yet. Send a prompt first.",
  order:
    "History can't confirm the order of these records. The list still works.",
  retired: "No model responses left to chart.",
  load: "History could not load. Press H to try again.",
  reading: "That reading can't be opened. Press H to load History again.",
};
type Reason = keyof typeof reasons;
type Unchanged = (joins?: Joins) => Array<Entry> | undefined;
// "back" and every reason lead to the inspector if that is still valid.
// "changed" closes it, and undefined means that the user did.
type Outcome = "back" | "changed" | Reason | undefined;

// Stay in the same select dialog family. Never feed a history reply into
// the mutation parser. The only exit to editing is a fresh inspector select.
async function historyDialog(
  ctx: ExtensionContext,
  view: View,
  filter: string,
  current: () => boolean,
  unchanged: Unchanged,
  parent: string,
): Promise<Outcome> {
  const joins: Joins = new Map();
  const fresh = unchanged(joins);
  if (!fresh) {
    return "changed";
  }
  let original: ReturnType<typeof build>;
  try {
    original = build(ctx, view, fresh, filter, current, joins);
  } catch {
    return "load";
  }
  const { series, targets } = original;
  function valid() {
    const live: Joins = new Map();
    const now = unchanged(live);
    return (
      !!now &&
      isDeepStrictEqual(original, build(ctx, view, now, filter, current, live))
    );
  }
  if (!series) {
    return "order";
  }
  if (!series.samples.length) {
    // A checkpoint retires the responses before it.
    return ctx.sessionManager.getBranch().some((e) => e.type === "compaction")
      ? "retired"
      : "empty";
  }
  return browse(ctx, valid, series, targets, parent);
}
async function browse(
  ctx: ExtensionContext,
  valid: () => boolean,
  series: object,
  targets: Map<number, Entry>,
  parent: string,
): Promise<Outcome> {
  const token = crypto.randomUUID();
  const back = `back:${token}`;
  const ask = (page: string, data?: object) =>
    ctx.ui.select(inspectorTitle, [JSON.stringify({ page, token, ...data })], {
      signal: ctx.signal,
    });
  let action = await ask("history", { series, parent });
  while (valid()) {
    if (!action || action === back) {
      return action ? "back" : undefined;
    }
    const match = /^preview:([^:]+):(\d+)$/.exec(action);
    const entry =
      match?.[1] === token ? targets.get(Number(match[2])) : undefined;
    if (!entry) {
      return "reading";
    }
    const reply = await ask("working", { preview: preview(entry) });
    if (!valid()) {
      break;
    }
    if (reply !== back) {
      return reply ? "reading" : undefined;
    }
    action = await ask("chart");
  }
  return "changed";
}
function close(ctx: ExtensionContext, why = historyClosed) {
  try {
    ctx.ui.notify(why, "warning");
  } catch {
    // Pi refuses a context whose session was replaced. The client says it then.
  }
  return undefined;
}
type Trip = {
  token: string;
  enabled: boolean;
  current: () => boolean;
  unchanged: Unchanged;
};
// One visit. The list's next reply, or "changed" if it no longer holds.
async function visit(
  ctx: ExtensionContext,
  view: View,
  filter: string,
  { token, current, unchanged }: Trip,
) {
  let outcome: Outcome;
  try {
    outcome = await historyDialog(ctx, view, filter, current, unchanged, token);
  } catch {
    outcome = "load";
  }
  if (!outcome || outcome === "changed") {
    return outcome;
  }
  if (!unchanged()) {
    return "changed";
  }
  const reason = outcome === "back" ? undefined : reasons[outcome];
  const response = await ctx.ui.select(
    inspectorTitle,
    [JSON.stringify({ page: "resume", token, reason })],
    { signal: ctx.signal },
  );
  return !response || unchanged() ? response : "changed";
}
// Pi refuses every question about a session that it has replaced.
function still({ unchanged }: Trip) {
  try {
    return !!unchanged();
  } catch {
    return false;
  }
}
// The inspector's own reply, once the user has come back from History.
export async function historyTrips(
  ctx: ExtensionContext,
  view: View,
  first: string | undefined,
  trip: Trip,
) {
  const prefix = `history:${trip.token}:`;
  let response = first;
  try {
    while (trip.enabled && response?.startsWith(prefix)) {
      response = await visit(ctx, view, response.slice(prefix.length), trip);
    }
  } catch {
    return close(ctx, still(trip) ? historyFailed : historyClosed);
  }
  return response === "changed" || response?.startsWith("history:")
    ? close(ctx)
    : response;
}
