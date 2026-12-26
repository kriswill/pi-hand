import { liveImage } from "./image-edit.ts";
import type { ImageEdit } from "./image-edit.ts";
import type { Pair } from "./inventory.ts";
import { present } from "../values.ts";
import { clientAttached } from "../client-channel.ts";
import { promptsWait, whyBusy } from "../hold.ts";
import type { Account } from "./summary-draft.ts";
import { pickContext } from "./picker.ts";
import { saveEdit } from "./edit-display.ts";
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
  activeDecisions,
  recordReceipt,
  project,
  readView,
  resetDecision,
  validSummary,
} from "./projection.ts";
import type { ContextMessages, Decision, Settle } from "./projection.ts";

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
    `Working context · ${rows.length} messages · ${view.pairs.size} eligible · ${view.active.size + view.images.size} edits`,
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
  settle: Settle = (_ctx, _view, messages) => messages,
) {
  const state = { pending: false, reviewing: false, warning: "", revision: 0 };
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
      const reason = `Working context unchanged: ${String(error)}`;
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
    const projected = settle(ctx, view, base);
    const receipt =
      recall?.report(view, projected, ctx) ??
      proposals?.report(projected, ctx) ??
      (projected === base ? undefined : { messages: projected });
    recordReceipt(ctx.sessionManager, receipt?.messages);
    return receipt ?? result;
  }
  return operator(pi, enabled, state, reset);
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
    return "Supply a single-line summary (1–500 UTF-16 units).";
  }
  return { v: 1, id, digest, action: "summary", text };
}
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
    await editImage(request, view.imageUndo);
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
async function review(request: Request, view: View) {
  const { ctx, notify, state, session, manager, enabled, pi } = request;
  const idle = () => ctx.isIdle() && !promptsWait(pi, ctx);
  if (!clientAttached(pi, ctx)) {
    return notify(
      "Use /context in the standalone client or /hand context list here.",
    );
  }
  if (!ctx.hasUI || !idle() || state.reviewing) {
    return notify(
      whyBusy(pi, ctx, "Review context when the current task is finished."),
    );
  }
  const token = crypto.randomUUID();
  let current = request;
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
  while (valid()) {
    state.reviewing = true;
    let selected;
    try {
      selected = await pickContext(ctx, view, valid, token, account, pi);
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
    return editImage(request, choice);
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
    if (!(await reviewBatch(ctx, decision, view.pairs))) {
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
    `Context: ${decision.action === "exclude" ? "omit" : decision.action} Bash pair ${pair.id} + ${pair.result}?`,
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
  return true;
}

async function editImage(request: Request, decision: ImageEdit) {
  const { ctx, manager, state, pi } = request;
  const { id, index, omit } = decision;
  if (
    !(await confirm(
      request,
      `${omit ? "Omit" : "Restore"} image in future requests?`,
      `User message ${id}, part ${index + 1}.\n${omit ? "Replace only this image with a text marker." : "Send this image again."}\nOriginal history stays saved.`,
    ))
  ) {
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
