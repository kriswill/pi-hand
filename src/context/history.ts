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
import { inspectorTitle } from "./inspector.ts";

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
// Stay in the same select dialog family. Never feed a history reply into
// the mutation parser. The only exit to editing is a fresh inspector select.
export async function historyDialog(
  ctx: ExtensionContext,
  view: View,
  filter: string,
  current: () => boolean,
  unchanged: (joins?: Joins) => Array<Entry> | undefined,
  parent: string,
) {
  const joins: Joins = new Map();
  const fresh = unchanged(joins);
  if (!fresh) {
    return false;
  }
  const original = build(ctx, view, fresh, filter, current, joins);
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
    return false;
  }
  return browse(ctx, valid, series, targets, parent);
}
async function browse(
  ctx: ExtensionContext,
  valid: () => boolean,
  series: object,
  targets: Map<number, Entry>,
  parent: string,
) {
  const token = crypto.randomUUID();
  const ask = (page: string, data?: object) =>
    ctx.ui.select(inspectorTitle, [JSON.stringify({ page, token, ...data })], {
      signal: ctx.signal,
    });
  let action = await ask("history", { series, parent });
  while (action && valid()) {
    if (action === `back:${token}`) {
      return true;
    }
    const match = /^preview:([^:]+):(\d+)$/.exec(action);
    const entry =
      match?.[1] === token ? targets.get(Number(match[2])) : undefined;
    if (!entry) {
      return false;
    }
    if (
      (await ask("working", { preview: preview(entry) })) !== `back:${token}` ||
      !valid()
    ) {
      return false;
    }
    action = await ask("chart");
  }
  return false;
}
