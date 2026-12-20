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
type Pending = {
  decision: Decision | Batch;
  session: string;
  leaf: string;
  call: string;
  command: string;
};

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
    let input: unknown;
    try {
      input = JSON.parse(command.slice("pictx tidy ".length));
    } catch {
      return;
    }
    if (!Array.isArray(input)) {
      return;
    }
    const ids = input.map((item) => (Array.isArray(item) ? item[0] : item));
    if (!validGroup(3, ids) || !unlocked(ids, view.active, view.manual)) {
      return;
    }
    const targets: Array<Target> = [];
    for (const item of input) {
      const summary = Array.isArray(item);
      if (summary && (item.length !== 2 || !validModelSummary(item[1]))) {
        return;
      }
      const id = summary ? item[0] : item;
      if (
        !view.pairs.has(id) ||
        !view.rows.some((row) => row.id === id && ordinaryBash(row.message))
      ) {
        return;
      }
      const digest = view.pairs.get(id)!.digest;
      targets.push(summary ? { id, digest, text: item[1] } : { id, digest });
    }
    return {
      v: 3,
      action: "tidy",
      origin: "model",
      authorization: automatic ? "automatic" : "confirmed",
      targets,
    };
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
      targets: ids.map((id) => ({ id, digest: view.pairs.get(id)!.digest })),
    };
  }
  const match =
    /^pictx (exclude|summarize|restore) ([\w-]{1,64})(?: (.+))?$/.exec(command);
  if (!match) {
    return;
  }
  const [, op, id, text] = match;
  const pair = view.pairs.get(id!);
  if (
    !pair ||
    !eligible(pair.id) ||
    view.manual.has(pair.id) ||
    view.groups.has(pair.id)
  ) {
    return;
  }
  const current = view.active.get(pair.id);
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

export function uniqueCall(
  view: View,
  p: Pick<Pending, "leaf" | "call" | "command">,
) {
  const row = view.rows.find((r) => r.id === p.leaf);
  if (
    !row?.original ||
    row.message.role !== "assistant" ||
    row.message.stopReason !== "toolUse"
  ) {
    return false;
  }
  const calls = row.message.content.filter((c) => c.type === "toolCall");
  if (
    calls.length !== 1 ||
    calls[0]!.id !== p.call ||
    calls[0]!.name !== "bash" ||
    calls[0]!.arguments.command !== p.command
  ) {
    return false;
  }
  return !view.rows.some(
    (r) =>
      r.id !== p.leaf &&
      r.message.role === "assistant" &&
      r.message.content.some((c) => c.type === "toolCall" && c.id === p.call),
  );
}

export function setupProposals(
  pi: ExtensionAPI,
  enabled: (ctx: ExtensionContext) => boolean,
  batchEnabled = () => pi.getFlag("hand-batch") === true,
  proactive = () => false,
  automatic = () => false,
) {
  const grant = exclusionGrant();
  let declinedThisRun = false;
  const batches = (ctx: ExtensionContext) =>
    batchEnabled() && canReview(pi, ctx);
  let pending: Pending | undefined;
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
  let epoch = 0;
  const expire = () => {
    grant.clear();
    pending = undefined;
    outcome = undefined;
    epoch++;
  };
  // Pi also starts an agent on internal retries and continuations.
  pi.on("agent_start", expire);
  const reset = () => {
    declinedThisRun = false;
    expire();
  };
  pi.on("session_start", reset);
  pi.on("session_tree", expire);
  pi.on("session_shutdown", expire);
  pi.on("session_before_compact", expire);
  pi.on("session_compact", expire);
  pi.on("agent_settled", reset);
  const allowed = (ctx: ExtensionContext) =>
    enabled(ctx) && canPropose(pi, ctx);
  async function permission(args: string, ctx: ExtensionContext) {
    expire();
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
    if (pending) {
      expire();
      return reject;
    }
    if (declinedThisRun && !grant.pending()) {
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
    pending = p;
    return {
      content: [{ type: "text", text: receipt }],
      details: undefined,
      isError: false,
    };
  };

  async function commit(
    messages: ContextEvent["messages"],
    ctx: ExtensionContext,
  ) {
    const p = pending;
    pending = undefined; // A retry never consumes the same authorization twice.
    if (!p) {
      return false;
    }
    const version = epoch,
      manager = ctx.sessionManager;
    const resultId = manager.getLeafId();
    const decision = p.decision;
    const verify = () => {
      if (
        !allowed(ctx) ||
        version !== epoch ||
        manager.getSessionId() !== p.session ||
        !resultId ||
        manager.getLeafId() !== resultId
      ) {
        return;
      }
      const last = manager.getBranch().at(-1);
      if (
        last?.type !== "message" ||
        last.id !== resultId ||
        last.parentId !== p.leaf
      ) {
        return;
      }
      const r = last.message;
      if (
        r.role !== "toolResult" ||
        r.toolCallId !== p.call ||
        r.toolName !== "bash" ||
        r.isError !== false ||
        !isDeepStrictEqual(r.content, [{ type: "text", text: receipt }])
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
    const stale = () => {
      ctx.ui.notify(
        "Context proposal expired; no change. A fresh proposal is required.",
        "warning",
      );
      return false;
    };
    const view = verify();
    if (!view) {
      return stale();
    }
    const resolved = { session: p.session, result: resultId!, call: p.call };
    const timeout = proactive() ? 60_000 : undefined;
    const declined = () => {
      if (verify()) {
        declinedThisRun = proactive();
        outcome = resolved;
        if (ctx.mode === "rpc" && pi.getFlag("hand-client") === true) {
          ctx.ui.notify("Context edit declined. No change.", "info");
        }
      } else {
        return stale();
      }
      return false;
    };
    if (decision.v !== 1) {
      grant.clear();
      if (declinedThisRun) {
        return declined();
      }
      if (
        !automatic() &&
        !(await reviewBatch(ctx, decision, view.pairs, timeout))
      ) {
        return declined();
      }
      if (!verify()) {
        return stale();
      }
      saveEdit(pi, ctx, decision, "model");
      outcome = { ...resolved, saved: decision };
      ctx.ui.notify(
        `Model context saved: batch ${decision.action} (${decision.targets.length}) · /hand context undo`,
        "info",
      );
      return true;
    }
    const pair = view.pairs.get(decision.id)!;
    const effect =
      decision.action === "summary"
        ? `Replace output with model summary: ${JSON.stringify(decision.text)}`
        : decision.action === "exclude"
          ? "Omit the call and output from requests."
          : "Restore original call and output.";
    const prompt =
      `Model proposal: ${decision.action} ${pair.id} + ${pair.result}?\n` +
      `${pair.bytes} bytes · Description (untrusted): ${JSON.stringify(pair.description)}\n${effect}\n` +
      "History stays on this branch. /hand context undo reverses the change. Type yes to confirm.";
    const delegated = grant.consume(ctx, decision, p.leaf);
    if (declinedThisRun && !delegated) {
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
      return stale();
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
    declined: () => declinedThisRun,
    hasOutcome: () => !!outcome,
  };
}
