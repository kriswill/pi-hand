import { present } from "../values.ts";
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
  const { id, digest } = pair;
  const current = view.active.get(id);
  const group = view.groups.get(id);
  if (group) {
    return op === "restore" && !text
      ? group
      : "Batch member: restore the entire group first.";
  }
  if (op === "summarize") {
    if (!validSummary(text)) {
      return "Supply a single-line summary (1–500 characters).";
    }
    return { v: 1, id, digest, action: "summary", text };
  }
  if (text) {
    return help;
  }
  if (op === "inspect") {
    return `Bash pair ${id} + ${pair.result} · ${pair.bytes} output bytes · ${current?.action ?? "original"}\nDescription: ${pair.description}`;
  }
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
) {
  let pending = false,
    reviewing = false;
  let warning = "";
  let revision = 0;
  const reset = (ctx: ExtensionContext) => {
    revision++;
    warning = "";
    pending = enabled() && decisions(ctx.sessionManager.getBranch()).length > 0;
  };
  pi.on("session_start", (_, ctx) => {
    reset(ctx);
  });
  pi.on("session_tree", (_, ctx) => {
    reset(ctx);
  });
  pi.on("session_compact", (_, ctx) => {
    reset(ctx);
  });
  pi.on("context", async ({ messages }, ctx) => {
    if (!enabled()) {
      return;
    }
    try {
      if (proposals && (await proposals.commit(messages, ctx))) {
        reset(ctx);
      }
      if (!pending && !proposals?.hasOutcome() && !recall?.pending()) {
        return;
      }
      const view = readView(ctx.sessionManager);
      const result = project(view, messages);
      warning = "";
      const projected = result?.messages ?? messages;
      return (
        recall?.report(view, projected, ctx) ??
        proposals?.report(projected, ctx) ??
        result
      );
    } catch (error) {
      recall?.expire();
      const reason = `Working context unchanged: ${String(error)}`;
      if (reason !== warning && ctx.hasUI) {
        ctx.ui.notify(reason, "warning");
      }
      warning = reason;
    }
  });

  return async (args: string, ctx: ExtensionContext) => {
    const notify = (message: string) => ctx.ui.notify(message, "info");
    const manager = ctx.sessionManager;
    const session = manager.getSessionId(),
      leaf = manager.getLeafId(),
      version = revision;
    async function confirm(title: string, detail: string) {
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
        version !== revision ||
        session !== manager.getSessionId() ||
        leaf !== manager.getLeafId()
      ) {
        notify("Session changed; preview again.");
        return false;
      }
      return true;
    }
    try {
      if (args === "reset") {
        if (!decisions(manager.getBranch()).length) {
          return notify("No context decisions to reset");
        }
        if (
          !(await confirm(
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
          warning ||
            `Valid decisions · ${view.active.size} active · checked again before each request`,
        );
      }
      const decision = proposal(view, args);
      if (typeof decision === "string") {
        return notify(decision);
      }
      if (decision.v !== 1) {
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
          version === revision &&
          manager.getSessionId() === session &&
          manager.getLeafId() === leaf &&
          isDeepStrictEqual(proposal(readView(manager), args), decision);
        if (reviewing || !session || !leaf || !valid()) {
          return notify("Batch reversal unavailable.");
        }
        reviewing = true;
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
          reviewing = false;
        }
      }
      const pair = present(view.pairs.get(decision.id));
      const detail =
        decision.action === "summary"
          ? `Replace output with: ${decision.text}`
          : decision.action === "exclude"
            ? "Omit both call and result from model requests."
            : "Show the original call and output to the model.";
      const confirmed = await confirm(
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
      revision++;
      pending = true;
      warning = "";
      notify(
        `Context saved: ${decision.action} ${decision.id} · /hand context undo`,
      );
    } catch (error) {
      ctx.ui.notify(`Context unavailable: ${String(error)}`, "warning");
    }
  };
}
