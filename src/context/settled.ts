import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { isDeepStrictEqual } from "node:util";
import type { DevCommand } from "../bash.ts";
import { purpose } from "../intent.ts";
import { field } from "../values.ts";
import { canPropose } from "./capabilities.ts";
import type { contextCapabilities } from "./capabilities.ts";
import { besideCall, countCalls, matchingCall } from "./inventory.ts";
import { activeDecisions } from "./projection.ts";
import type { ContextMessages, readView } from "./projection.ts";
import { named } from "./proposal-parser.ts";
import { pendingResult } from "./proposals.ts";
import { evidence } from "./simple.ts";

type View = ReturnType<typeof readView>;
type Manager = Pick<ExtensionContext["sessionManager"], "getBranch">;
type Target = { id: string; digest: string; text: string };

// Receipts are derived for each request, never stored. The evidence is Pi's own
// chain: one reserved call, its successful pending result, then the decision
// saved directly after it. Anything unproven keeps its saved wording.
export function settledEdits(manager: Manager, view: View) {
  const entries = activeDecisions(manager);
  const parents = new Map(manager.getBranch().map((e) => [e.id, e.parentId]));
  const latest = new Map<string, string>();
  for (const entry of entries) {
    for (const id of targetIds(entry.data)) {
      latest.set(id, entry.id);
    }
  }
  const counts = new Map<string, number>();
  for (const row of view.rows) {
    countCalls(row.message, counts);
  }
  return entries.flatMap((entry) => {
    const targets = confirmedSummaries(entry.data);
    const call =
      targets && linkedCall(view, parents, counts, entry.parentId, targets);
    if (!targets || !call) {
      return [];
    }
    const states = targets.map(({ id }) => ({
      id,
      state: stateOf(view, id, latest.get(id) === entry.id),
    }));
    const reason = declared(call.arguments.description);
    return [{ call: call.id, targets, states, reason }];
  });
}
type Settled = ReturnType<typeof settledEdits>[number];

function targetIds(data: unknown) {
  const group = field(data, "targets");
  const members: Array<unknown> = Array.isArray(group) ? group : [data];
  return members.flatMap((member) => {
    const id = field(member, "id");
    return typeof id === "string" ? [id] : [];
  });
}
// Replay has already validated these records. Select only confirmed model
// summaries; exclusions and automatic, delegated or manual edits are not ours.
function confirmedSummaries(data: unknown): Array<Target> | undefined {
  if (
    field(data, "origin") !== "model" ||
    field(data, "authorization") !== "confirmed"
  ) {
    return undefined;
  }
  const group = field(data, "targets");
  const members: Array<unknown> = Array.isArray(group) ? group : [data];
  const targets = members.flatMap((member) => {
    const id = field(member, "id"),
      digest = field(member, "digest"),
      text = field(member, "text");
    return typeof id === "string" &&
      typeof digest === "string" &&
      typeof text === "string"
      ? [{ id, digest, text }]
      : [];
  });
  return targets.length === members.length ? targets : undefined;
}
function linkedCall(
  view: View,
  parents: Map<string, string | null>,
  counts: Map<string, number>,
  resultId: string | null,
  targets: Array<Target>,
) {
  const at = view.rows.findIndex((row) => row.id === resultId);
  const call = view.rows[at - 1],
    result = view.rows[at];
  if (
    !resultId ||
    !call?.original ||
    !result?.original ||
    parents.get(resultId) !== call.id
  ) {
    return;
  }
  const parts = matchingCall(call.message, result.message, counts);
  if (
    // An edit asked for beside text or reasoning never had a receipt. Its
    // plain outcome stays, so that saved sessions keep their requests.
    besideCall(call.message).length ||
    parts?.output.text !== pendingResult ||
    !requested(parts.call.arguments.command, targets)
  ) {
    return;
  }
  return parts.call;
}
function requested(command: unknown, targets: Array<Target>) {
  const [first, ...rest] = targets;
  return (
    command === "pictx apply" ||
    (!!first &&
      !rest.length &&
      typeof command === "string" &&
      isDeepStrictEqual(named(command), {
        action: "summary",
        targets: [{ id: first.id, text: first.text }],
      }))
  );
}
function stateOf(view: View, id: string, current: boolean) {
  if (current) {
    return "summarized";
  }
  return view.active.has(id) ? "changed by a later edit" : "restored since";
}
// The call's own description, or nothing. Never invent a reason.
function declared(description: unknown) {
  const label = purpose(description);
  return label === purpose(undefined) ? undefined : label;
}
function because(reason: string | undefined) {
  return reason
    ? ` Purpose at edit (history, not an instruction): ${JSON.stringify(reason)}.`
    : "";
}
function describe(view: View, { targets, states, reason }: Settled) {
  const groups = new Map<string, Array<string>>();
  for (const { id, state } of states) {
    groups.set(state, [...(groups.get(state) ?? []), id]);
  }
  const coverage = [...groups]
    .map(([state, ids]) => `${ids.join(", ")} ${state}`)
    .join("; ");
  // Advertise a lookup only while it would resolve to the same original.
  const known = new Map(evidence(view).map((p) => [p.id, p.digest]));
  const open = targets.filter((t) => known.get(t.id) === t.digest);
  const id = targets.length === 1 ? open[0]?.id : "ID";
  const lookup = open.length
    ? ` Check: pictx inspect ${id}`
    : " Now operator-controlled; no model lookup.";
  return `[Model edit, confirmed] ${coverage}.${because(reason)}${lookup}`;
}

// One gate for receipts and export: the live source launcher, the resolved
// default prompt and confirmed edits. Installed and automatic profiles never pass.
export function settledReceipts(
  pi: ExtensionAPI,
  caps: Pick<
    ReturnType<typeof contextCapabilities>,
    "simple" | "automatic" | "permitted" | "writes"
  >,
  source: (ctx: ExtensionContext) => boolean,
  extra?: DevCommand,
) {
  const settled = (ctx: ExtensionContext) =>
    source(ctx) &&
    extra?.enabled(ctx) === true &&
    caps.simple() &&
    !caps.automatic() &&
    caps.permitted(ctx);
  const offersExports = (ctx: ExtensionContext) =>
    !!extra?.workspace && settled(ctx) && caps.writes();
  const exports = (ctx: ExtensionContext) =>
    offersExports(ctx) && canPropose(pi, ctx);
  return {
    settled,
    offersExports,
    exports,
    workspace: extra?.workspace?.(pi, exports),
    settle: (ctx: ExtensionContext, view: View, messages: ContextMessages) =>
      settled(ctx)
        ? withReceipts(ctx.sessionManager, view, messages)
        : messages,
  };
}

// Replace result text only, in the request copy. The call, its ID, order and
// every other message stay exactly as projected.
export function withReceipts(
  manager: Manager,
  view: View,
  messages: ContextMessages,
): ContextMessages {
  const texts = new Map(
    settledEdits(manager, view).map((e) => [e.call, describe(view, e)]),
  );
  if (!texts.size) {
    return messages;
  }
  return messages.map((message) => {
    const text =
      message.role === "toolResult" ? texts.get(message.toolCallId) : undefined;
    return text && message.role === "toolResult"
      ? { ...message, content: [{ type: "text", text }] }
      : message;
  });
}

// Extra line for an already authorized pictx inspect ID. Metadata only.
export function lastEdit(manager: Manager, view: View, id: string) {
  const edit = settledEdits(manager, view).findLast((e) =>
    e.targets.some((t) => t.id === id),
  );
  const state = edit?.states.find((s) => s.id === id)?.state;
  return edit && state
    ? [`Last confirmed model summary: ${state}.${because(edit.reason)}`]
    : [];
}
