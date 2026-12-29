import { parse } from "./proposal-parser.ts";
import { pendingWork } from "./pending.ts";
import { clientAttached } from "../client-channel.ts";
import type { Pair } from "./inventory.ts";
import { bashReceipt, uniqueCall } from "./receipt.ts";
import type { BashCall } from "./receipt.ts";
import { canPropose } from "./capabilities.ts";

import { saveEdit } from "./edit-display.ts";
import { canReview, reviewBatch } from "./batch.ts";
import type { Batch } from "./batch.ts";
import { exclusionGrant } from "./grant.ts";
import { isDeepStrictEqual } from "node:util";
import { field } from "../values.ts";
import type {
  ContextEvent,
  ExtensionAPI,
  ExtensionContext,
  SessionEntry,
} from "@earendil-works/pi-coding-agent";
import { kind, readView } from "./projection.ts";
import type { Decision } from "./projection.ts";
import type { Helper } from "./pictx.ts";

export const proposalHint =
  "To propose one change alone, use pictx exclude ID, summarize ID TEXT, or restore ID (model edits only). Never assume approval.";
export const pendingResult =
  "Proposal queued for pre-call validation, not an approval. Check pictx inspect before relying on it.";
const pendingContent = [{ type: "text" as const, text: pendingResult }];
const refusal = "Not approved. No change. Do not retry automatically.";
type View = ReturnType<typeof readView>;
// The parser reads request: the command itself or, for a development-only
// pictx apply, the summarize or tidy command compiled from an exported copy.
type Pending = BashCall & { decision: Decision | Batch; request: string };
type Compile = (command: string, ctx: ExtensionContext) => string;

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
  compile: Compile = (command) => command,
) {
  const grant = exclusionGrant();
  const batches = (ctx: ExtensionContext) =>
    batchEnabled() && canReview(pi, ctx);
  // A pending tool result is durable. Only its immediately following request
  // (or a retry at that same leaf) can carry this outcome. See refusals.
  const state: Services["state"] = {};
  const work = pendingWork<Pending>(pi, () => {
    grant.clear();
    state.outcome = undefined;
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
  const services = {
    pi,
    allowed,
    work,
    grant,
    batches,
    automatic,
    proactive,
    state,
    compile,
  };
  return {
    offer: proposalOffer(services),
    commit: commitProposal(services),
    permission,
    report: reporter(services),
    ...refusals(services, enabled),
    declined: work.declined,
  };
}
type Outcome = {
  session: string;
  result: string;
  call: string;
  saved?: Decision | Batch;
};
type Services = {
  pi: ExtensionAPI;
  allowed: (ctx: ExtensionContext) => boolean;
  work: ReturnType<typeof pendingWork<Pending>>;
  grant: ReturnType<typeof exclusionGrant>;
  batches: (ctx: ExtensionContext) => boolean;
  automatic: () => boolean;
  proactive: () => boolean;
  // Asking: the call whose question is still open.
  state: { outcome?: Outcome; asking?: string };
  compile: Compile;
};
function proposalOffer({
  work,
  grant,
  state,
  automatic,
  allowed,
  batches,
  compile,
}: Services): Helper {
  return async (command, call, ctx, signal) => {
    state.outcome = undefined;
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
    const request = compile(command, ctx);
    const decision = parse(view, request, batches(ctx), automatic());
    const session = manager.getSessionId(),
      leaf = manager.getLeafId();
    if (!decision || !session || !leaf) {
      return reject;
    }
    const p = { decision, request, session, leaf, call, command };
    if (!uniqueCall(view, p)) {
      return reject;
    }
    work.store(p);
    return {
      content: pendingContent,
      details: undefined,
      isError: false,
    };
  };
}
function reviewSnapshot(
  { work, allowed, batches, automatic }: Services,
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
      bashReceipt(manager, p, pendingResult)?.id !== resultId
    ) {
      return;
    }
    const view = readView(manager);
    if (
      !uniqueCall(view, p) ||
      !isDeepStrictEqual(
        parse(view, p.request, batches(ctx), automatic()),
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
function commitProposal(services: Services) {
  const { pi, work, proactive, state } = services;
  return commit;
  async function commit(
    messages: ContextEvent["messages"],
    ctx: ExtensionContext,
  ) {
    const p = work.take(); // A retry never consumes the same authorization twice.
    if (!p) {
      return false;
    }
    const { resultId, verify } = reviewSnapshot(services, p, messages, ctx);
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
        state.outcome = resolved;
        if (clientAttached(pi, ctx)) {
          ctx.ui.notify("Context edit declined. No change.", "info");
        }
      } else {
        return expired(ctx);
      }
      return false;
    };
    const review = { services, ctx, resolved, view, verify, declined, timeout };
    state.asking = p.call;
    try {
      return await (decision.v !== 1
        ? saveBatch(review, decision)
        : saveSingle(review, decision, p.leaf));
    } finally {
      state.asking = undefined;
    }
  }
}
type Review = {
  services: Services;
  ctx: ExtensionContext;
  resolved: Outcome;
  view: View;
  verify: () => View | undefined;
  declined: () => boolean;
  timeout: number | undefined;
};
async function saveBatch(
  {
    services: { grant, work, automatic, pi, state },
    ctx,
    resolved,
    view,
    verify,
    declined,
    timeout,
  }: Review,
  decision: Batch,
) {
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
  state.outcome = { ...resolved, saved: decision };
  ctx.ui.notify(
    `Model context saved: batch ${decision.action} (${decision.targets.length}) · /hand context undo`,
    "info",
  );
  return true;
}
async function saveSingle(
  {
    services: { grant, work, automatic, pi, state },
    ctx,
    resolved,
    view,
    verify,
    declined,
    timeout,
  }: Review,
  decision: Decision,
  leaf: string,
) {
  const pair = view.pairs.get(decision.id);
  if (!pair) {
    return expired(ctx);
  }
  const prompt = proposalPrompt(decision, pair);
  const delegated = grant.consume(ctx, decision, leaf);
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
  state.outcome = { ...resolved, saved };
  ctx.ui.notify(
    `Model context saved: ${decision.action} ${decision.id} (${authorization}) · /hand context undo`,
    "info",
  );
  return true;
}
function reporter({ state, allowed }: Services) {
  return report; // Called only after successful replay/projection. Never replace matching
  // text alone: bind the result and (if accepted) its exact decision child.
  function report(messages: ContextEvent["messages"], ctx: ExtensionContext) {
    const { outcome } = state;
    if (!outcome || !allowed(ctx)) {
      return;
    }
    const { saved, call } = outcome;
    const entry = verifiedLeaf(ctx, outcome);
    if (!entry) {
      return;
    }
    const { result } = outcome;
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
    const text = outcomeText(saved);
    if (!text) {
      return;
    }
    const content = [{ type: "text" as const, text }];
    return { messages: [...messages.slice(0, -1), { ...last, content }] };
  }
}
const editCall = /^pictx (?:(?:exclude|summarize|restore|tidy) |apply$)/u;
// An approved edit is saved directly after its pending result. Without that
// record this branch has no edit, whether the person declined, the question
// expired or Pi stopped. Derived for each request, so that every later one,
// also after a resume or a fork, shows the same refusal. Waiting prompts and
// other passing states must not decide this: the text would change again.
function refusals(
  { state, proactive }: Services,
  enabled: (ctx: ExtensionContext) => boolean,
) {
  const unsaved = (ctx: ExtensionContext) => {
    const branch = ctx.sessionManager.getBranch();
    return !proactive() || !enabled(ctx)
      ? []
      : branch.flatMap((entry, i) =>
          entry.type === "message" &&
          entry.message.role === "toolResult" &&
          entry.message.toolCallId !== state.asking &&
          entry.message.isError === false &&
          isDeepStrictEqual(entry.message.content, pendingContent) &&
          !modelDecision(branch[i + 1])
            ? [{ leaf: entry.parentId, message: entry.message }]
            : [],
        );
  };
  function refuse(
    view: View,
    messages: ContextEvent["messages"],
    ctx: ExtensionContext,
  ) {
    const refused = unsaved(ctx).filter(({ leaf, message }) => {
      const at = view.rows.findIndex((row) => row.id === leaf);
      const call = calledBy(view.rows[at]?.message, message.toolCallId);
      return (
        !!leaf &&
        editCall.test(call) &&
        uniqueCall(view, { leaf, call: message.toolCallId, command: call }) &&
        isDeepStrictEqual(view.rows[at + 1]?.message, message)
      );
    });
    if (!refused.length) {
      return messages;
    }
    const content = [{ type: "text" as const, text: refusal }];
    return messages.map((m) =>
      m.role === "toolResult" &&
      refused.some(({ message }) => isDeepStrictEqual(message, m))
        ? { ...m, content }
        : m,
    );
  }
  const hasOutcome = (ctx: ExtensionContext) =>
    !!state.outcome || unsaved(ctx).length > 0;
  return { refuse, hasOutcome };
}
const modelDecision = (entry: SessionEntry | undefined) =>
  entry?.type === "custom" &&
  entry.customType === kind &&
  field(entry.data, "origin") === "model";
function calledBy(
  message: View["rows"][number]["message"] | undefined,
  id: string,
) {
  const call =
    message?.role === "assistant" &&
    message.content.find((c) => c.type === "toolCall" && c.id === id);
  const command: unknown =
    call && call.type === "toolCall" ? call.arguments.command : undefined;
  return typeof command === "string" ? command : "";
}
function verifiedLeaf(ctx: ExtensionContext, outcome: Outcome) {
  const { session, result, saved } = outcome;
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
  return branch.at(saved ? -2 : -1);
}
function outcomeText(saved: Outcome["saved"]) {
  if (saved && (!("authorization" in saved) || !saved.authorization)) {
    return;
  }
  return !saved
    ? refusal
    : `Applied: ${saved.action} (${saved.v !== 1 ? saved.targets.length + " Bash pairs" : "1 Bash pair"}, ${saved.authorization}). History preserved.`;
}
