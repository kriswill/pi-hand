import type { Pair } from "./inventory.ts";
import { present } from "../values.ts";
import { saveEdit } from "./edit-display.ts";
import type { setupFocus } from "./focus.ts";
import type { setupRecall } from "./recall.ts";
import { isDeepStrictEqual } from "node:util";
import { canReview, reviewBatch } from "./batch.ts";
import type { Batch } from "./batch.ts";
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import type { setupProposals } from "./proposals.ts";
import {
  decisions,
  project,
  readView,
  resetDecision,
  validSummary,
} from "./projection.ts";
import type { Decision } from "./projection.ts";

const help =
  "/hand context [list [page] | inspect ID | exclude ID | summarize ID text | restore ID | undo | verify | reset]";
type View = ReturnType<typeof readView>;
function list(view: View, page: number) {
  const size = 12;
  const rows = view.rows.slice().reverse();
  const pages = Math.max(1, Math.ceil(rows.length / size));
  if (!Number.isInteger(page) || page < 1 || page > pages) {
    return `Choose page 1–${pages}`;
  }
  return [
    `Working context · ${rows.length} messages · ${view.pairs.size} eligible · ${view.active.size} edits`,
    `Newest first · page ${page}/${pages} · system instructions protected`,
    ...rows.slice((page - 1) * size, page * size).map(({ id, message }) => {
      const pair = view.pairs.get(id);
      return (
        `${id}  ${message.role}  ` +
        (pair
          ? `Bash pair · ${pair.bytes} bytes · ${view.active.get(id)?.action ?? "eligible"}`
          : "protected")
      );
    }),
    help,
  ].join("\n");
}

function proposal(view: View, args: string): Decision | Batch | string {
  if (args === "undo") {
    return view.undo ?? "No decision to undo";
  }
  const match = /^(inspect|restore|exclude|summarize) (\S+)(?: (.+))?$/.exec(
    args,
  );
  if (!match) {
    return help;
  }
  const [, op, target, text] = match;
  const pair = view.pairs.get(present(target));
  if (!pair) {
    return "Protected or unknown ID. Choose an eligible Bash pair.";
  }
  return pairProposal(view, pair, op, text);
}
function pairProposal(
  view: View,
  pair: Pair,
  op: string | undefined,
  text: string | undefined,
): Decision | Batch | string {
  const { id, digest } = pair;
  const current = view.active.get(id);
  const group = view.groups.get(id);
  if (group) {
    return op === "restore" && !text
      ? group
      : "Batch member: restore the entire group first.";
  }
  if (op === "summarize") {
    return summary(id, digest, text);
  }
  if (text) {
    return help;
  }
  if (op === "inspect") {
    return `Bash pair ${id} + ${pair.result} · ${pair.bytes} output bytes · ${current?.action ?? "original"}\nDescription: ${pair.description}`;
  }
  return toggle(view, id, digest, op);
}
function toggle(
  view: View,
  id: string,
  digest: string,
  op: string | undefined,
): Decision | string {
  const current = view.active.get(id);
  if (op === "restore" && !current) {
    return "Already original";
  }
  if (op === "exclude" && current?.action === "exclude") {
    return "Already excluded";
  }
  return { v: 1, id, digest, action: op === "restore" ? "restore" : "exclude" };
}

export function setupContext(
  pi: ExtensionAPI,
  enabled: () => boolean,
  proposals?: ReturnType<typeof setupProposals>,
  recall?: ReturnType<typeof setupRecall>,
  focus?: ReturnType<typeof setupFocus>,
) {
  const state = { pending: false, reviewing: false, warning: "", revision: 0 };
  const reset = (ctx: ExtensionContext) => {
    state.revision++;
    state.warning = "";
    state.pending =
      enabled() && decisions(ctx.sessionManager.getBranch()).length > 0;
  };
  pi.on("session_start", (_, ctx) => reset(ctx));
  pi.on("session_tree", (_, ctx) => reset(ctx));
  pi.on("session_compact", (_, ctx) => reset(ctx));
  pi.on("context", async ({ messages }, ctx) => {
    if (!enabled()) {
      return;
    }
    try {
      if (proposals && (await proposals.commit(messages, ctx))) {
        reset(ctx);
      }
      if (!hasWork()) {
        return;
      }
      return projection(messages, ctx);
    } catch (error) {
      recall?.expire();
      focus?.expire();
      projectionWarning(ctx, state, error);
    }
    return undefined;
  });

  const hasWork = () =>
    state.pending ||
    proposals?.hasOutcome() ||
    recall?.pending() ||
    focus?.pending();
  function projection(
    messages: Parameters<typeof project>[1],
    ctx: ExtensionContext,
  ) {
    const view = readView(ctx.sessionManager);
    const result = project(view, messages);
    state.warning = "";
    const projected = result?.messages ?? messages;
    return (
      focus?.report(view, projected, ctx) ??
      recall?.report(view, projected, ctx) ??
      proposals?.report(projected, ctx) ??
      result
    );
  }
  return operator(pi, enabled, state, reset);
}
function projectionWarning(
  ctx: ExtensionContext,
  state: { warning: string },
  error: unknown,
) {
  const reason = `Working context unchanged: ${String(error)}`;
  if (reason !== state.warning && ctx.hasUI) {
    ctx.ui.notify(reason, "warning");
  }
  state.warning = reason;
}
function operator(
  pi: ExtensionAPI,
  enabled: () => boolean,
  state: OperatorState,
  reset: (ctx: ExtensionContext) => void,
) {
  return async (args: string, ctx: ExtensionContext) => {
    const notify = (message: string) => ctx.ui.notify(message, "info");
    const manager = ctx.sessionManager;
    const session = manager.getSessionId(),
      leaf = manager.getLeafId(),
      version = state.revision;
    const request = {
      pi,
      enabled,
      state,
      reset,
      ctx,
      args,
      notify,
      manager,
      session,
      leaf,
      version,
    };
    try {
      return await execute(request);
    } catch (error) {
      ctx.ui.notify(`Context unavailable: ${String(error)}`, "warning");
    }
  };
}
type OperatorState = {
  pending: boolean;
  reviewing: boolean;
  warning: string;
  revision: number;
};
type Request = {
  pi: ExtensionAPI;
  enabled: () => boolean;
  state: OperatorState;
  reset: (ctx: ExtensionContext) => void;
  ctx: ExtensionContext;
  args: string;
  notify: (message: string) => void;
  manager: ExtensionContext["sessionManager"];
  session: string;
  leaf: string | null;
  version: number;
};
function summary(
  id: string,
  digest: string,
  text: string | undefined,
): Decision | string {
  if (!validSummary(text)) {
    return "Supply a single-line summary (1–500 characters).";
  }
  return { v: 1, id, digest, action: "summary", text };
}
async function confirm(
  { ctx, manager, notify, enabled, state, version, session, leaf }: Request,
  title: string,
  detail: string,
) {
  const idle = () => ctx.isIdle() && !ctx.hasPendingMessages();
  if (!ctx.hasUI || !idle()) {
    notify("Context changes require an idle interactive session.");
    return false;
  }
  if (!(await ctx.ui.confirm(title, detail))) {
    notify("Context change cancelled");
    return false;
  }
  if (
    !enabled() ||
    !idle() ||
    version !== state.revision ||
    session !== manager.getSessionId() ||
    leaf !== manager.getLeafId()
  ) {
    notify("Session changed; preview again.");
    return false;
  }
  return true;
}
async function execute(request: Request) {
  const { args, manager, pi, ctx, reset, notify, state } = request;
  if (args === "reset") {
    if (!decisions(manager.getBranch()).length) {
      return notify("No context decisions to reset");
    }
    if (
      !(await confirm(
        request,
        "Reset working context?",
        "Show all original pairs on this branch and retire earlier decisions, including undo.",
      ))
    ) {
      return;
    }
    saveEdit(pi, ctx, resetDecision, "operator");
    reset(ctx);
    return notify("Context reset to Pi projection");
  }
  const view = readView(manager);
  const page = /^list(?: (\d+))?$/.exec(args || "list");
  if (page) {
    return notify(list(view, Number(page[1] ?? 1)));
  }
  if (args === "verify") {
    return notify(
      state.warning ||
        `Valid decisions · ${view.active.size} active · checked again before each request`,
    );
  }
  const decision = proposal(view, args);
  if (typeof decision === "string") {
    return notify(decision);
  }
  if (decision.v !== 1) {
    return reverse(request, view, decision);
  }
  return edit(request, view, decision);
}
async function reverse(
  {
    pi,
    ctx,
    manager,
    notify,
    session,
    leaf,
    enabled,
    state,
    version,
    args,
    reset,
  }: Request,
  view: View,
  decision: Batch,
) {
  if (!canReview(pi, ctx)) {
    return notify(
      "Reopen in the standalone pi-hand client to reverse this batch.",
    );
  }
  const valid = () =>
    enabled() &&
    canReview(pi, ctx) &&
    ctx.isProjectTrusted() &&
    !ctx.signal?.aborted &&
    ctx.isIdle() &&
    !ctx.hasPendingMessages() &&
    version === state.revision &&
    manager.getSessionId() === session &&
    manager.getLeafId() === leaf &&
    isDeepStrictEqual(proposal(readView(manager), args), decision);
  if (state.reviewing || !session || !leaf || !valid()) {
    return notify("Batch reversal unavailable.");
  }
  state.reviewing = true;
  try {
    if (!(await reviewBatch(ctx, decision, view.pairs))) {
      return notify("Batch reversal cancelled.");
    }
    if (!valid()) {
      return notify("Session changed; preview again.");
    }
    saveEdit(pi, ctx, decision, "operator");
    reset(ctx);
    return notify(
      `Context saved: batch ${decision.action} (${decision.targets.length})`,
    );
  } finally {
    state.reviewing = false;
  }
}
async function edit(request: Request, view: View, decision: Decision) {
  const { pi, manager, ctx, state, notify } = request;
  const pair = present(view.pairs.get(decision.id));
  const detail =
    decision.action === "summary"
      ? `Replace output with: ${decision.text}`
      : decision.action === "exclude"
        ? "Omit both call and result from model requests."
        : "Show the original call and output to the model.";
  const confirmed = await confirm(
    request,
    `Context: ${decision.action} Bash pair ${pair.id} + ${pair.result}?`,
    `Description: ${pair.description}\n${pair.bytes} output bytes. ${detail}\nOriginal history stays on this branch. The decision is saved.`,
  );
  if (!confirmed) {
    return;
  }
  if (readView(manager).pairs.get(pair.id)?.digest !== pair.digest) {
    return notify("Session changed; preview again.");
  }
  const {
    origin: _origin,
    authorization: _authorization,
    ...manual
  } = decision;
  saveEdit(pi, ctx, manual, "operator");
  state.revision++;
  state.pending = true;
  state.warning = "";
  notify(
    `Context saved: ${decision.action} ${decision.id} · /hand context undo`,
  );
}
