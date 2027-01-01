import { editDetail, editTitle, imageQuestion, nameOf } from "./impact.ts";
import { liveImage } from "./image-edit.ts";
import type { ImageEdit } from "./image-edit.ts";
import { present } from "../values.ts";
import { clientAttached } from "../client-channel.ts";
import { promptsWait, whyBusy } from "../hold.ts";
import type { Account } from "./summary-draft.ts";
import { list, proposal } from "./command-text.ts";
import { pickContext } from "./picker.ts";
import type { Kept } from "./summary-edit.ts";
import { saveEdit } from "./edit-display.ts";
import type { setupRecall } from "./recall.ts";
import { isDeepStrictEqual } from "node:util";
import { canReview, reviewBatch } from "./batch.ts";
import type { Batch } from "./batch.ts";
import { contextStale } from "./inspector.ts";
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import type { setupProposals } from "./proposals.ts";
import {
  activeDecisions,
  authorOf,
  recordReceipt,
  project,
  readView,
  resetDecision,
} from "./projection.ts";
import type { ContextMessages, Decision, Settle } from "./projection.ts";
import { pairFor } from "./open-pairs.ts";

export function setupContext(
  pi: ExtensionAPI,
  enabled: () => boolean,
  proposals?: ReturnType<typeof setupProposals>,
  recall?: ReturnType<typeof setupRecall>,
  settle: Settle = (_ctx, _view, messages) => messages,
  history = () => false,
) {
  const state = operatorState(history);
  const reset = (ctx: ExtensionContext) => {
    state.revision++;
    state.warning = "";
    state.pending = enabled() && activeDecisions(ctx.sessionManager).length > 0;
  };
  pi.on("session_start", (_, ctx) => reset(ctx));
  pi.on("session_tree", (_, ctx) => reset(ctx));
  pi.on("session_compact", (_, ctx) => reset(ctx));
  pi.on("context", async ({ messages }, ctx) => {
    if (!enabled()) {
      return;
    }
    let quiet = false;
    try {
      if (proposals && (await proposals.commit(messages, ctx))) {
        reset(ctx);
      }
      // An old outcome text alone is no reason to report a changed request.
      quiet = !hasWork();
      if (quiet && !proposals?.pending(ctx).length) {
        return;
      }
      return projection(messages, ctx);
    } catch (error) {
      recall?.expire();
      const reason = quiet ? state.warning : unchanged(error);
      if (reason !== state.warning && ctx.hasUI) {
        ctx.ui.notify(reason, "warning");
      }
      state.warning = reason;
    }
    return undefined;
  });

  function hasWork() {
    return state.pending || proposals?.hasOutcome() || recall?.pending();
  }
  function projection(messages: ContextMessages, ctx: ExtensionContext) {
    const view = readView(ctx.sessionManager);
    const result = project(view, messages);
    state.warning = "";
    const base = result?.messages ?? messages;
    const settled = settle(ctx, view, base);
    const projected = proposals?.show(view, settled, ctx) ?? settled;
    const receipt =
      recall?.report(view, projected, ctx) ??
      proposals?.report(projected, ctx) ??
      (projected === base ? undefined : { messages: projected });
    recordReceipt(ctx.sessionManager, receipt?.messages);
    return receipt ?? result;
  }
  // `changed` is for an edit that was saved without a question or a request.
  return Object.assign(operator(pi, enabled, state, reset), { changed: reset });
}
const unchanged = (error: unknown) =>
  `Working context unchanged: ${String(error)}`;
function replaced(ctx: ExtensionContext) {
  try {
    ctx.isIdle();
    return false;
  } catch {
    return true;
  }
}
function operator(
  pi: ExtensionAPI,
  enabled: () => boolean,
  state: OperatorState,
  reset: (ctx: ExtensionContext) => void,
) {
  return async (args: string, ctx: ExtensionContext) => {
    // Pi refuses everything of a replaced `ctx`, also this property.
    const { ui } = ctx;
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
      const why = replaced(ctx)
        ? contextStale
        : `Context unavailable: ${String(error)}`;
      ui.notify(why, "warning");
    }
  };
}
type View = ReturnType<typeof readView>;
type OperatorState = ReturnType<typeof operatorState>;
function operatorState(history: () => boolean) {
  const state = { pending: false, reviewing: false, warning: "", revision: 0 };
  return { ...state, history };
}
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
  // Only while the Studio is open: it offers an unsaved summary again.
  kept?: Kept;
};
async function confirm(request: Request, title: string, detail: string) {
  const { pi, ctx, manager, notify, state, version, session, leaf } = request;
  const idle = () => ctx.isIdle() && !promptsWait(pi, ctx);
  if (!ctx.hasUI || !idle()) {
    notify(whyBusy(pi, ctx, "Context changes require an idle session."));
    return false;
  }
  if (!(await ctx.ui.confirm(title, detail))) {
    notify("Context change cancelled");
    return false;
  }
  if (
    !request.enabled() ||
    ctx.signal?.aborted ||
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
    if (!activeDecisions(manager).length) {
      return notify("No context decisions to reset");
    }
    if (
      !(await confirm(
        request,
        "Reset working context?",
        "Show all original pairs and images on this branch and retire earlier decisions, including undo.",
      ))
    ) {
      return;
    }
    saveEdit(pi, ctx, resetDecision, "operator");
    reset(ctx);
    return notify("Context reset to Pi projection");
  }
  const view = readView(manager);
  if (args === "review") {
    return review(request, view);
  }
  const page = /^list(?: (\d+))?$/.exec(args || "list");
  if (page) {
    return notify(list(view, Number(page[1] ?? 1)));
  }
  if (args === "verify") {
    return notify(
      state.warning ||
        `Valid decisions · ${view.active.size + view.images.size} active · checked again before each request`,
    );
  }
  return executeEdit(request, view);
}
async function executeEdit(request: Request, view: View) {
  const { args, notify } = request;
  if (args === "undo" && view.imageUndo) {
    await editImage(request, view.imageUndo, view, true);
    return;
  }
  const decision = proposal(view, args);
  if (typeof decision === "string") {
    return notify(decision);
  }
  if (decision.v !== 1) {
    await reverse(request, view, decision);
    return;
  }
  await edit(request, view, decision);
}
// Usage is a session entry, not a message. Only follow the exact child we
// just appended: unrelated session or leaf changes still invalidate review.
function recordUsage(request: Request, record: Parameters<Account>[0]) {
  const { manager, session, leaf, pi } = request;
  if (session !== manager.getSessionId() || leaf !== manager.getLeafId()) {
    request.notify("Session changed; draft usage not recorded.");
    return request;
  }
  pi.appendUsage(record);
  const entry = manager.getLeafEntry();
  return entry?.type === "usage" &&
    entry.parentId === leaf &&
    entry.kind === record.kind
    ? { ...request, leaf: entry.id }
    : request;
}
// An undo can bring back a summary that nobody has just written.
const isKept = ({ kept }: Request, decision: Decision) =>
  decision.action === "summary" &&
  kept?.get(decision.id)?.text.trim() === decision.text.trim();
const whyClosed = ({ pi, ctx }: Request) =>
  whyBusy(
    pi,
    ctx,
    "Review context when the current task is finished.",
    "The Studio opens when no prompts wait · ↑ review",
  );
async function review(request: Request, view: View) {
  const { ctx, notify, state, session, manager, enabled, pi } = request;
  const idle = () => ctx.isIdle() && !promptsWait(pi, ctx);
  if (!clientAttached(pi, ctx)) {
    return notify(
      "Use /context in the standalone client or /hand context list here.",
    );
  }
  if (!ctx.hasUI || !idle() || state.reviewing) {
    return notify(whyClosed(request));
  }
  const token = crypto.randomUUID(),
    gate = state.history;
  const kept: Kept = new Map();
  let current: Request = { ...request, kept };
  const account: Account = (record) => {
    current = recordUsage(current, record);
  };
  const valid = () =>
    enabled() &&
    idle() &&
    !ctx.signal?.aborted &&
    current.version === state.revision &&
    session === manager.getSessionId() &&
    current.leaf === manager.getLeafId();
  const pick = () =>
    pickContext(ctx, view, valid, token, account, pi, gate, kept);
  while (valid()) {
    state.reviewing = true;
    let selected;
    try {
      selected = await pick();
    } finally {
      state.reviewing = false;
    }
    if (!selected || !valid()) {
      return;
    }
    if (selected === "back") {
      continue;
    }
    const saved = await applySelection(current, view, selected);
    if (!valid() && !saved) {
      return;
    }
    current = {
      ...request,
      kept,
      leaf: manager.getLeafId(),
      version: state.revision,
    };
    view = readView(manager);
  }
}
function applySelection(
  request: Request,
  view: View,
  choice: NonNullable<Awaited<ReturnType<typeof pickContext>>>,
) {
  if (typeof choice !== "string" && "v" in choice) {
    return editImage(request, choice, view, choice === view.imageUndo);
  }
  const selected = typeof choice === "string" ? choice : choice.args;
  const { notify } = request;
  const next = { ...request, args: selected };
  const decision = proposal(view, selected);
  if (typeof decision === "string") {
    return notify(decision);
  }
  return decision.v === 1
    ? edit(
        next,
        view,
        typeof choice !== "string" && decision.action === "summary"
          ? { ...decision, author: choice.author }
          : decision,
      )
    : reverse(next, view, decision);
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
    !promptsWait(pi, ctx) &&
    version === state.revision &&
    manager.getSessionId() === session &&
    manager.getLeafId() === leaf &&
    isDeepStrictEqual(proposal(readView(manager), args), decision);
  if (state.reviewing || !session || !leaf || !valid()) {
    return notify("Batch reversal unavailable.");
  }
  state.reviewing = true;
  try {
    // Only what can be reversed gets here, so also a pair with a reused ID.
    const pairs = new Map([...view.reused, ...view.pairs]);
    const final = decision.targets.some(({ id }) => view.reused.has(id));
    if (!(await reviewBatch(ctx, decision, pairs, undefined, final))) {
      return notify("Batch reversal cancelled.");
    }
    if (!valid()) {
      return notify("Session changed; preview again.");
    }
    saveEdit(pi, ctx, decision, "operator");
    reset(ctx);
    notify(
      `Context saved: batch ${decision.action} (${decision.targets.length})`,
    );
    return true;
  } finally {
    state.reviewing = false;
  }
}
async function edit(request: Request, view: View, wanted: Decision) {
  const { pi, manager, ctx, state, notify } = request;
  // What is saved, so that the question shows the same: the user's decision.
  const { origin: _origin, authorization: _authorization, ...rest } = wanted;
  const decision =
    rest.action === "summary" && authorOf(wanted)
      ? { ...rest, author: authorOf(wanted) }
      : rest;
  const pair = present(pairFor(view, decision.id, decision.action));
  const confirmed = await confirm(
    request,
    editTitle(
      view,
      // Only the Studio shows a command that says nothing about itself.
      request.kept ? nameOf(view, pair) : pair.description,
      decision,
      request.args === "undo",
    ),
    editDetail(view, pair, decision, isKept(request, decision)),
  );
  if (!confirmed) {
    return;
  }
  const live = pairFor(readView(manager), pair.id, decision.action);
  if (live?.digest !== pair.digest) {
    return notify("Session changed; preview again.");
  }
  saveEdit(pi, ctx, decision, "operator");
  if (decision.action === "summary") {
    request.kept?.delete(decision.id);
  }
  state.revision++;
  state.pending = true;
  state.warning = "";
  const hint = view.reused.has(pair.id) ? "" : " · /hand context undo";
  notify(`Context saved: ${decision.action} ${decision.id}${hint}`);
  return true;
}

async function editImage(
  request: Request,
  decision: ImageEdit,
  view: View,
  undoing: boolean,
) {
  const { ctx, manager, state, pi } = request;
  const { omit } = decision;
  if (!(await confirm(request, ...imageQuestion(view, decision, undoing)))) {
    return;
  }
  if (!liveImage(readView(manager).rows, decision)) {
    return request.notify("Session changed; preview again.");
  }
  saveEdit(pi, ctx, decision, "operator");
  state.revision++;
  state.pending = true;
  request.notify(`Context saved: image ${omit ? "omitted" : "restored"}`);
  return true;
}
