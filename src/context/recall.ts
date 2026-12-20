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
import { uniqueCall } from "./proposals.ts";

type View = ReturnType<typeof readView>;
type Pending = {
  query: Selection;
  digest: string;
  session: string;
  leaf: string;
  call: string;
  command: string;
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
}
const fingerprint = (rows: View["rows"]) =>
  createHash("sha256").update(JSON.stringify(rows)).digest("hex");

// readView already authenticates adjacency, source IDs, call uniqueness and output digest.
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
  const a = view.rows.find((r) => r.id === id)?.message;
  const b = view.rows.find((r) => r.id === pair.result)?.message;
  if (a?.role !== "assistant" || b?.role !== "toolResult") {
    return;
  }
  const output = b.content[0];
  if (!ordinaryBash(a) || output?.type !== "text") {
    return;
  }
  return { digest: pair.digest, text: output.text };
}

export function setupRecall(
  pi: ExtensionAPI,
  enabled: (ctx: ExtensionContext) => boolean,
  confirm = () => false,
) {
  let pending: Pending | undefined;
  let remaining = 4; // per loaded extension; navigating the tree never replenishes it
  let epoch = 0;
  let declined = false;
  const expire = () => {
    epoch++;
    pending = undefined;
  };
  // Pi also starts an agent on internal retries and continuations.
  pi.on("agent_start", expire);
  const reset = () => {
    declined = false;
    expire();
  };
  pi.on("agent_settled", reset);
  pi.on("session_start", reset);
  pi.on("session_tree", expire);
  pi.on("session_shutdown", expire);
  pi.on("session_before_compact", expire);
  pi.on("session_compact", expire);
  pi.on("model_select", expire);
  const allowed = (ctx: ExtensionContext) =>
    enabled(ctx) &&
    (!confirm() || (ctx.hasUI && !declined)) &&
    liveContext(pi, ctx);
  const offer: Helper = async (command, call, ctx, signal) => {
    expire();
    const reject = {
      content: [
        {
          type: "text" as const,
          text: "Recall unavailable: invalid, protected or budget exhausted.",
        },
      ],
      details: undefined,
      isError: true,
    };
    const query = selection(command),
      model = recallDestination(ctx),
      manager = ctx.sessionManager;
    const session = manager.getSessionId(),
      leaf = manager.getLeafId();
    if (
      !allowed(ctx) ||
      !remaining ||
      signal?.aborted ||
      !query ||
      !call ||
      !model ||
      !session ||
      !leaf
    ) {
      return reject;
    }
    const view = readView(manager);
    if (
      !uniqueCall(view, { command, call, leaf }) ||
      view.rows.at(-1)?.id !== leaf
    ) {
      return reject;
    }
    const target = source(view, query.id);
    if (!target) {
      return reject;
    }
    remaining--;
    if (confirm()) {
      const version = epoch;
      const pair = view.pairs.get(query.id)!;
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
        version !== epoch ||
        !allowed(ctx) ||
        signal?.aborted ||
        manager.getSessionId() !== session ||
        manager.getLeafId() !== leaf ||
        recallDestination(ctx) !== model
      ) {
        return reject;
      }
      if (answer !== "yes") {
        declined = true;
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
    }
    pending = {
      query,
      digest: target.digest,
      session,
      leaf,
      call,
      command,
      model,
      prefix: fingerprint(view.rows),
      signal,
    };
    return {
      content: [{ type: "text", text: placeholder }],
      details: undefined,
      isError: false,
    };
  };

  // Only after project() verified every request message. Bind even exact retries
  // to the original prefix and one successful, direct receipt child.
  function report(
    view: View,
    messages: ContextEvent["messages"],
    ctx: ExtensionContext,
  ) {
    const p = pending;
    expire();
    if (
      !p ||
      !allowed(ctx) ||
      p.signal?.aborted ||
      recallDestination(ctx) !== p.model
    ) {
      return;
    }
    const manager = ctx.sessionManager,
      leaf = manager.getBranch().at(-1),
      last = messages.at(-1);
    if (
      manager.getSessionId() !== p.session ||
      leaf?.type !== "message" ||
      leaf.parentId !== p.leaf ||
      leaf.id !== manager.getLeafId() ||
      view.rows.at(-1)?.id !== leaf.id ||
      !view.rows.at(-1)?.original ||
      last?.role !== "toolResult" ||
      last.toolCallId !== p.call ||
      last.toolName !== "bash" ||
      last.isError !== false ||
      !isDeepStrictEqual(leaf.message, last) ||
      !isDeepStrictEqual(last.content, [{ type: "text", text: placeholder }]) ||
      !uniqueCall(view, p) ||
      fingerprint(view.rows.slice(0, -1)) !== p.prefix
    ) {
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
    pending = { ...p, retry };
    return {
      messages: [
        ...messages.slice(0, -1),
        { ...last, content: [{ type: "text" as const, text }] },
      ],
    };
  }
  return {
    offer,
    report,
    expire,
    pending: () => !!pending,
    remaining: (ctx: ExtensionContext) =>
      allowed(ctx) && recallDestination(ctx) ? remaining : 0,
  };
}
