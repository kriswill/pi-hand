import { splitReceipt } from "../intent.ts";
import { pendingWork } from "./pending.ts";
import { liveContext } from "./capabilities.ts";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type {
  ContextEvent,
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { excerpt, selection } from "./excerpt.ts";
import type { Selection } from "./excerpt.ts";
import { ordinaryBash } from "./inventory.ts";
import type { Helper } from "./pictx.ts";
import { readView } from "./projection.ts";
import { uniqueCall, bashReceipt } from "./receipt.ts";
import type { BashCall } from "./receipt.ts";

type View = ReturnType<typeof readView>;
type Pending = BashCall & {
  query: Selection;
  digest: string;
  model: string;
  prefix: string;
  retry?: string;
  signal?: AbortSignal;
};
const placeholder = "Recall requested. No excerpt retained here.";
// Virtual selections can route each request to a different physical provider.
export function recallDestination(ctx: ExtensionContext) {
  const m = ctx.model;
  if (!m || m.api === "pi-virtual") {
    return;
  }
  const key = [m.provider, m.id, m.api, m.baseUrl];
  if (key.every((value) => typeof value === "string" && value.trim())) {
    return JSON.stringify(key);
  }
  return undefined;
}
const fingerprint = (rows: View["rows"]) =>
  createHash("sha256").update(JSON.stringify(rows)).digest("hex");

// readView already authenticates adjacency, source IDs, call uniqueness and output digest.
export function canRecall(view: View, id: string) {
  return source(view, id) !== undefined;
}
function source(view: View, id: string) {
  const decision = view.active.get(id),
    pair = view.pairs.get(id);
  if (
    !pair ||
    decision?.origin !== "model" ||
    decision.action !== "exclude" ||
    decision.digest !== pair.digest ||
    view.manual.has(id) ||
    view.groups.has(id)
  ) {
    return;
  }
  return readSource(view, pair);
}
function readSource(
  view: View,
  pair: NonNullable<ReturnType<View["pairs"]["get"]>>,
) {
  const { id } = pair;
  const a = view.rows.find((r) => r.id === id)?.message;
  const b = view.rows.find((r) => r.id === pair.result)?.message;
  if (a?.role !== "assistant" || b?.role !== "toolResult") {
    return;
  }
  const output = b.content[0];
  if (!ordinaryBash(a) || output?.type !== "text") {
    return;
  }
  // Authenticate the complete original as before. Only excerpt selection uses
  // the payload boundary; never guess from footer-like lines in legacy data.
  const text = splitReceipt(output.text, b.details)?.output ?? output.text;
  return { pair, digest: pair.digest, text };
}

export function setupRecall(
  pi: ExtensionAPI,
  enabled: (ctx: ExtensionContext) => boolean,
  confirm = () => false,
) {
  const budget = { remaining: 4 }; // per loaded extension; navigating the tree never replenishes it
  const work = pendingWork<Pending>(pi);
  pi.on("model_select", work.expire);
  const allowed = (ctx: ExtensionContext) =>
    enabled(ctx) &&
    (!confirm() || (ctx.hasUI && !work.declined())) &&
    liveContext(pi, ctx);
  const services = { work, allowed, confirm, budget };
  const offer = recallOffer(services);
  return {
    offer,
    report: reporter(services),
    expire: work.expire,
    pending: work.pending,
    remaining: (ctx: ExtensionContext) =>
      allowed(ctx) && recallDestination(ctx) ? budget.remaining : 0,
  };
}
type Services = {
  work: ReturnType<typeof pendingWork<Pending>>;
  allowed: (ctx: ExtensionContext) => boolean;
  confirm: () => boolean;
  budget: { remaining: number };
};
function recallOffer({ work, allowed, confirm, budget }: Services): Helper {
  return async (command, call, ctx, signal) => {
    work.expire();
    const reject = unavailable();
    if (!allowed(ctx) || !budget.remaining || signal?.aborted || !call) {
      return reject;
    }
    const request = prepare(ctx, command, call);
    if (!request) {
      return reject;
    }
    const { target, model, session, leaf, view, query } = request;
    budget.remaining--;
    if (confirm()) {
      const refusal = await consent(
        work,
        allowed,
        ctx,
        request,
        command,
        signal,
      );
      if (refusal) {
        return refusal;
      }
    }
    work.store({
      query,
      digest: target.digest,
      session,
      leaf,
      call,
      command,
      model,
      prefix: fingerprint(view.rows),
      signal,
    });
    return {
      content: [{ type: "text", text: placeholder }],
      details: undefined,
      isError: false,
    };
  };
}
function unavailable() {
  return {
    content: [
      {
        type: "text" as const,
        text: "Recall unavailable: invalid, protected or budget exhausted.",
      },
    ],
    details: undefined,
    isError: true,
  };
}
function prepare(ctx: ExtensionContext, command: string, call: string) {
  const query = selection(command),
    model = recallDestination(ctx),
    manager = ctx.sessionManager;
  const session = manager.getSessionId(),
    leaf = manager.getLeafId();
  if (!query || !model || !session || !leaf) {
    return;
  }
  const view = readView(manager);
  if (
    !uniqueCall(view, { command, call, leaf }) ||
    view.rows.at(-1)?.id !== leaf
  ) {
    return;
  }
  const target = source(view, query.id);
  if (!target) {
    return;
  }
  return { target, model, session, leaf, view, query };
}
async function consent(
  work: Services["work"],
  allowed: Services["allowed"],
  ctx: ExtensionContext,
  {
    target,
    query,
    session,
    leaf,
    model,
  }: NonNullable<ReturnType<typeof prepare>>,
  command: string,
  signal: AbortSignal | undefined,
): Promise<Awaited<ReturnType<Helper>> | undefined> {
  const reject = unavailable(),
    manager = ctx.sessionManager;
  const fresh = work.freshness();
  const { pair } = target;
  const title = [
    `Allow pictx recall from ${query.id}?`,
    `${pair.bytes} bytes · Description (untrusted): ${JSON.stringify(pair.description)}`,
    `Request (untrusted): ${JSON.stringify(command)}`,
    `Send up to 8 lines / 2 KiB to ${JSON.stringify([ctx.model?.provider, ctx.model?.id])} for this request. Type yes to confirm.`,
  ].join("\n");
  const answer = await ctx.ui.input(title, "yes", {
    signal: ctx.signal,
    timeout: 60_000,
  });
  if (
    !fresh() ||
    !allowed(ctx) ||
    signal?.aborted ||
    manager.getSessionId() !== session ||
    manager.getLeafId() !== leaf ||
    recallDestination(ctx) !== model
  ) {
    return reject;
  }
  if (answer !== "yes") {
    work.decline();
    return {
      ...reject,
      content: [
        {
          type: "text",
          text: "Recall not approved. No excerpt sent. Do not retry automatically.",
        },
      ],
    };
  }
  return undefined;
}
function reporter({ work, allowed }: Services) {
  return report; // Only after project() verified every request message. Bind even exact retries
  // to the original prefix and one successful, direct receipt child.
  function report(
    view: View,
    messages: ContextEvent["messages"],
    ctx: ExtensionContext,
  ) {
    const p = work.take();
    work.expire();
    if (
      !p ||
      !allowed(ctx) ||
      p.signal?.aborted ||
      recallDestination(ctx) !== p.model
    ) {
      return;
    }
    const last = verifiedResult(ctx, p, messages, view);
    if (!last) {
      return;
    }
    const target = source(view, p.query.id);
    if (!target || target.digest !== p.digest) {
      return;
    }
    const retry = fingerprint(view.rows.slice(-1));
    if (p.retry && p.retry !== retry) {
      return;
    }
    const text = excerpt(target.text, p.query);
    work.store({ ...p, retry });
    return {
      messages: [
        ...messages.slice(0, -1),
        { ...last, content: [{ type: "text" as const, text }] },
      ],
    };
  }
}
function verifiedResult(
  ctx: ExtensionContext,
  p: Pending,
  messages: ContextEvent["messages"],
  view: View,
) {
  const receipt = bashReceipt(ctx.sessionManager, p, placeholder);
  const last = messages.at(-1);
  const row = view.rows.at(-1);
  if (
    !receipt ||
    !row?.original ||
    row.id !== receipt.id ||
    last?.role !== "toolResult" ||
    !isDeepStrictEqual(receipt.result, last) ||
    !uniqueCall(view, p) ||
    fingerprint(view.rows.slice(0, -1)) !== p.prefix
  ) {
    return;
  }
  return last;
}
