import { present } from "../values.ts";
import { pendingWork } from "./pending.ts";
import { clientAttached } from "../client-channel.ts";
import type { Pair } from "./inventory.ts";
import { bashReceipt, uniqueCall } from "./receipt.ts";
import type { BashCall } from "./receipt.ts";
import { canPropose } from "./capabilities.ts";
import { ordinaryBash } from "./inventory.ts";
import { saveEdit } from "./edit-display.ts";
import { canReview, reviewBatch, validGroup, unlocked } from "./batch.ts";
import type { Target, Batch } from "./batch.ts";
import { exclusionGrant } from "./grant.ts";
import { isDeepStrictEqual } from "node:util";
import type {
  ContextEvent,
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { kind, readView, validModelSummary } from "./projection.ts";
import type { Decision } from "./projection.ts";
import type { Helper } from "./pictx.ts";

export const proposalHint =
  "To propose one change alone, use pictx exclude ID, summarize ID TEXT, or restore ID (model edits only). Never assume approval.";
const receipt =
  "Proposal queued for pre-call validation, not an approval. Check pictx inspect before relying on it.";
type View = ReturnType<typeof readView>;
type Pending = BashCall & { decision: Decision | Batch };

function parse(
  view: View,
  command: string,
  batches: boolean,
  automatic: boolean,
): Decision | Batch | undefined {
  const eligible = (id: string) =>
    view.pairs.has(id) &&
    (!automatic ||
      view.rows.some((row) => row.id === id && ordinaryBash(row.message)));
  if (batches && command.startsWith("pictx tidy ")) {
    return tidy(view, command, automatic);
  }
  if (
    batches &&
    command.startsWith("pictx exclude ") &&
    command.slice("pictx exclude ".length).includes(" ")
  ) {
    const ids = command.split(" ").slice(2);
    if (
      !validGroup(2, ids) ||
      !unlocked(ids, view.active, view.manual) ||
      !ids.every(eligible)
    ) {
      return;
    }
    return {
      v: 2,
      action: "exclude",
      origin: "model",
      authorization: automatic ? "automatic" : "confirmed",
      targets: ids.map((id) => ({
        id,
        digest: present(view.pairs.get(id)).digest,
      })),
    };
  }
  return single(view, command, eligible);
}
function single(
  view: View,
  command: string,
  eligible: (id: string) => boolean,
): Decision | undefined {
  const match =
    /^pictx (exclude|summarize|restore) ([\w-]{1,64})(?: (.+))?$/.exec(command);
  if (!match) {
    return;
  }
  const [, op, id, text] = match;
  const pair = view.pairs.get(present(id));
  if (
    !pair ||
    !eligible(pair.id) ||
    view.manual.has(pair.id) ||
    view.groups.has(pair.id)
  ) {
    return;
  }
  return singleDecision(pair, op, text, view.active.get(pair.id));
}
function singleDecision(
  pair: Pair,
  op: string | undefined,
  text: string | undefined,
  current: Decision | undefined,
): Decision | undefined {
  const base = { v: 1 as const, id: pair.id, digest: pair.digest };
  if (op === "restore" && !text && current?.origin === "model") {
    return { ...base, action: "restore" };
  }
  if (current) {
    return;
  }
  if (op === "exclude" && !text) {
    return { ...base, action: "exclude" };
  }
  if (op === "summarize" && validModelSummary(text)) {
    return { ...base, action: "summary", text, author: "model" };
  }
}

function proposalPrompt(decision: Decision, pair: Pair) {
  const effect =
    decision.action === "summary"
      ? `Replace output with model summary: ${JSON.stringify(decision.text)}`
      : decision.action === "exclude"
        ? "Omit the call and output from requests."
        : "Restore original call and output.";
  return (
    `Model proposal: ${decision.action} ${pair.id} + ${pair.result}?\n` +
    `${pair.bytes} bytes · Description (untrusted): ${JSON.stringify(pair.description)}\n${effect}\n` +
    "History stays on this branch. /hand context undo reverses the change. Type yes to confirm."
  );
}

function expired(ctx: ExtensionContext) {
  ctx.ui.notify(
    "Context proposal expired; no change. A fresh proposal is required.",
    "warning",
  );
  return false;
}

export function setupProposals(
  pi: ExtensionAPI,
  enabled: (ctx: ExtensionContext) => boolean,
  batchEnabled = () => pi.getFlag("hand-batch") === true,
  proactive = () => false,
  automatic = () => false,
) {
  const grant = exclusionGrant();
  const batches = (ctx: ExtensionContext) =>
    batchEnabled() && canReview(pi, ctx);
  // A pending tool result is durable. Only its immediately following request
  // (or a retry at that same leaf) can carry an authoritative outcome.
  let outcome:
    | {
        session: string;
        result: string;
        call: string;
        saved?: Decision | Batch;
      }
    | undefined;
  const work = pendingWork<Pending>(pi, () => {
    grant.clear();
    outcome = undefined;
  });
  const allowed = (ctx: ExtensionContext) =>
    enabled(ctx) && canPropose(pi, ctx);
  async function permission(args: string, ctx: ExtensionContext) {
    work.expire();
    if (args === "revoke") {
      return ctx.ui.notify("Grant and pending proposal revoked.", "info");
    }
    try {
      await grant.authorize(args, ctx, () => allowed(ctx));
    } catch {
      ctx.ui.notify(
        "Grant unavailable. Check /hand context verify.",
        "warning",
      );
    }
  }
  const offer: Helper = async (command, call, ctx, signal) => {
    outcome = undefined;
    const reject = {
      content: [
        {
          type: "text" as const,
          text: "No proposal: invalid, unavailable or protected. Do not retry automatically.",
        },
      ],
      isError: true,
      details: undefined,
    };
    if (work.pending()) {
      work.expire();
      return reject;
    }
    if (work.declined() && !grant.pending()) {
      return {
        ...reject,
        content: [
          {
            type: "text",
            text: "Context edit declined this run. Do not retry automatically.",
          },
        ],
      };
    }
    if (!allowed(ctx) || signal?.aborted || !call) {
      return reject;
    }
    const manager = ctx.sessionManager;
    const view = readView(manager);
    const decision = parse(view, command, batches(ctx), automatic());
    const session = manager.getSessionId(),
      leaf = manager.getLeafId();
    if (!decision || !session || !leaf) {
      return reject;
    }
    const p = { decision, session, leaf, call, command };
    if (!uniqueCall(view, p)) {
      return reject;
    }
    work.store(p);
    return {
      content: [{ type: "text", text: receipt }],
      details: undefined,
      isError: false,
    };
  };

  function reviewSnapshot(
    p: Pending,
    messages: ContextEvent["messages"],
    ctx: ExtensionContext,
  ) {
    const fresh = work.freshness(),
      manager = ctx.sessionManager;
    const resultId = manager.getLeafId();
    const decision = p.decision;
    const verify = () => {
      if (
        !allowed(ctx) ||
        !fresh() ||
        !resultId ||
        bashReceipt(manager, p, receipt)?.id !== resultId
      ) {
        return;
      }
      const view = readView(manager);
      if (
        !uniqueCall(view, p) ||
        !isDeepStrictEqual(
          parse(view, p.command, batches(ctx), automatic()),
          decision,
        ) ||
        !isDeepStrictEqual(
          view.rows.map((row) => row.message),
          messages,
        )
      ) {
        return;
      }
      return view;
    };
    return { resultId, verify };
  }
  async function commit(
    messages: ContextEvent["messages"],
    ctx: ExtensionContext,
  ) {
    const p = work.take(); // A retry never consumes the same authorization twice.
    if (!p) {
      return false;
    }
    const { resultId, verify } = reviewSnapshot(p, messages, ctx);
    const decision = p.decision;
    const view = verify();
    if (!view || !resultId) {
      return expired(ctx);
    }
    const resolved = { session: p.session, result: resultId, call: p.call };
    const timeout = proactive() ? 60_000 : undefined;
    const declined = () => {
      if (verify()) {
        if (proactive()) {
          work.decline();
        }
        outcome = resolved;
        if (clientAttached(pi, ctx)) {
          ctx.ui.notify("Context edit declined. No change.", "info");
        }
      } else {
        return expired(ctx);
      }
      return false;
    };
    if (decision.v !== 1) {
      grant.clear();
      if (work.declined()) {
        return declined();
      }
      if (
        !automatic() &&
        !(await reviewBatch(ctx, decision, view.pairs, timeout))
      ) {
        return declined();
      }
      if (!verify()) {
        return expired(ctx);
      }
      saveEdit(pi, ctx, decision, "model");
      outcome = { ...resolved, saved: decision };
      ctx.ui.notify(
        `Model context saved: batch ${decision.action} (${decision.targets.length}) · /hand context undo`,
        "info",
      );
      return true;
    }
    const pair = view.pairs.get(decision.id);
    if (!pair) {
      return expired(ctx);
    }
    const prompt = proposalPrompt(decision, pair);
    const delegated = grant.consume(ctx, decision, p.leaf);
    if (work.declined() && !delegated) {
      return declined();
    }
    if (
      !automatic() &&
      !delegated &&
      (await ctx.ui.input(prompt, "yes", { signal: ctx.signal, timeout })) !==
        "yes"
    ) {
      return declined();
    }
    if (!verify()) {
      return expired(ctx);
    }
    const authorization = delegated
      ? "delegated"
      : automatic()
        ? "automatic"
        : "confirmed";
    const saved: Decision = { ...decision, origin: "model", authorization };
    saveEdit(pi, ctx, saved, "model");
    outcome = { ...resolved, saved };
    ctx.ui.notify(
      `Model context saved: ${decision.action} ${decision.id} (${authorization}) · /hand context undo`,
      "info",
    );
    return true;
  }
  // Called only after successful replay/projection. Never replace matching
  // text alone: bind the result and (if accepted) its exact decision child.
  function report(messages: ContextEvent["messages"], ctx: ExtensionContext) {
    if (!outcome || !allowed(ctx)) {
      return;
    }
    const { session, result, call, saved } = outcome;
    const manager = ctx.sessionManager;
    if (manager.getSessionId() !== session) {
      return;
    }
    const branch = manager.getBranch();
    const leaf = branch.at(-1);
    if (!leaf || manager.getLeafId() !== leaf.id) {
      return;
    }
    if (
      saved &&
      (leaf.type !== "custom" ||
        leaf.customType !== kind ||
        leaf.parentId !== result ||
        !isDeepStrictEqual(leaf.data, saved))
    ) {
      return;
    }
    const entry = branch.at(saved ? -2 : -1);
    const last = messages.at(-1);
    if (
      entry?.id !== result ||
      entry.type !== "message" ||
      last?.role !== "toolResult" ||
      last.toolCallId !== call ||
      !isDeepStrictEqual(entry.message, last)
    ) {
      return;
    }
    if (saved && (!("authorization" in saved) || !saved.authorization)) {
      return;
    }
    const text = !saved
      ? "Not approved. No change. Do not retry automatically."
      : `Applied: ${saved.action} (${saved.v !== 1 ? saved.targets.length + " Bash pairs" : "1 Bash pair"}, ${saved.authorization}). History preserved.`;
    const content = [{ type: "text" as const, text }];
    return { messages: [...messages.slice(0, -1), { ...last, content }] };
  }
  return {
    offer,
    commit,
    permission,
    report,
    declined: work.declined,
    hasOutcome: () => !!outcome,
  };
}

function tidy(
  view: View,
  command: string,
  automatic: boolean,
): Batch | undefined {
  let input: unknown;
  try {
    input = JSON.parse(command.slice("pictx tidy ".length));
  } catch {
    return;
  }
  if (!Array.isArray(input)) {
    return;
  }
  const targets: Array<Target> = [];
  for (const item of input) {
    const target = tidyTarget(view, item);
    if (!target) {
      return;
    }
    targets.push(target);
  }
  const ids = targets.map((t) => t.id);
  if (!validGroup(3, ids) || !unlocked(ids, view.active, view.manual)) {
    return;
  }
  return {
    v: 3,
    action: "tidy",
    origin: "model",
    authorization: automatic ? "automatic" : "confirmed",
    targets,
  };
}
function tidyTarget(view: View, item: unknown): Target | undefined {
  const id: unknown = Array.isArray(item) ? item[0] : item;
  if (typeof id !== "string") {
    return;
  }
  const pair = view.pairs.get(id);
  if (
    !pair ||
    !view.rows.some((row) => row.id === id && ordinaryBash(row.message))
  ) {
    return;
  }
  const { digest } = pair;
  if (!Array.isArray(item)) {
    return { id, digest };
  }
  const text: unknown = item[1];
  if (item.length === 2 && validModelSummary(text)) {
    return { id, digest, text };
  }
}
