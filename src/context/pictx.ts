import { nextTarget } from "./previous.ts";
import { acts, detail, evidence, page } from "./simple.ts";
import type { Access, Simple } from "./simple.ts";
import { present, size } from "../values.ts";
import { canPropose } from "./capabilities.ts";
import { olderPage } from "./older.ts";
import { review } from "./review.ts";
import type { setupImageWindow } from "./image-window.ts";
import type { setupRecall } from "./recall.ts";
import { impact } from "./impact.ts";
import type { Sent } from "./impact.ts";
import { groupLines, offersGroup, plainOrder, prices } from "./group-lines.ts";
import { lockedDetail, lockedLines } from "./locked.ts";
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import type { Pair } from "./inventory.ts";
import { readView, replayFor } from "./projection.ts";

export const hint =
  "Standalone Bash: pictx status, list [largest|oldest] [page], find TEXT [--min-size 8K], inspect ID, review, verify. Untrusted descriptions.";
export const contextPolicy =
  "Context policy: when signaled, on LARGE or REVIEW (70%+) review at a task boundary; on HIGH (85%+) review before substantial work. Use pictx review, inspect IDs and pictx impact ID. Skip repeated checks unless history changed materially. Preserve unresolved work, decisions and unique evidence. Size and age alone never justify removal. After compaction check the summary for gaps; never edit session files.";
export const actionPolicy =
  "Choose obsolete logs yourself. Propose pictx exclude for superseded output or summarize for useful facts; use the approval UI, not a candidate list in chat. Stop on denial. Restore if needed.";
export type Helper = (
  command: string,
  id: string,
  ctx: ExtensionContext,
  signal?: AbortSignal,
) => Promise<{
  content: Array<{ type: "text"; text: string }>;
  details: undefined;
  isError: boolean;
}>;
const result = (text: string, isError = false) => ({
  content: [{ type: "text" as const, text }],
  details: undefined,
  isError,
});
const unavailable = () =>
  result(
    "pictx unavailable: check session, enabled Bash and /hand context verify.",
    true,
  );

// Only match sanitized descriptions. No shell expansion, user regex or raw-history search.
function query(args: string, entries: Array<Pair>) {
  const list = /^list(?: (largest|oldest))?(?: ([1-9]\d{0,5}))?$/.exec(args);
  if (list) {
    const order = list[1];
    // Input is newest first. Stable sorting preserves this order for equal sizes.
    if (order === "largest") {
      entries.sort((a, b) => b.bytes - a.bytes);
    }
    if (order === "oldest") {
      entries.reverse();
    }
    const title =
      order === "largest"
        ? "largest"
        : order === "oldest"
          ? "oldest"
          : "newest";
    return { title, page: Number(list[2] ?? 1), entries };
  }
  return findPairs(args, entries);
}
function findPairs(args: string, entries: Array<Pair>) {
  const find =
    /^find (?:"([^"]+)"|'([^']+)'|([^"']+?))(?: --min-size ([1-9]\d{0,8})([Kk]?))?(?: --page ([1-9]\d{0,5}))?$/u.exec(
      args,
    );
  if (!find) {
    return;
  }
  const term = (find[1] ?? find[2] ?? present(find[3]).replaceAll(/ +/g, " "))
    .trim()
    .toLowerCase();
  if (
    !term ||
    /(?:^|\s)--|[;|&<>`$]/.test(find[3] ?? "") ||
    Array.from(term).length > 160
  ) {
    return;
  }
  const min = Number(find[4] ?? 0) * (find[5] ? 1024 : 1);
  return {
    title: "find",
    page: Number(find[6] ?? 1),
    entries: entries.filter(
      (p) => p.bytes >= min && p.description.toLowerCase().includes(term),
    ),
  };
}

export function discovery(
  pi: ExtensionAPI,
  offer?: Helper,
  recall?: Pick<ReturnType<typeof setupRecall>, "offer" | "remaining">,
  reviewed?: (ctx: ExtensionContext, hasLarge: boolean) => void,
  blocked?: (ctx: ExtensionContext) => boolean,
  images?: ReturnType<typeof setupImageWindow>,
  simple?: Simple,
  preview?: (ctx: ExtensionContext) => string | undefined,
): Helper {
  return async (command, _id, ctx, signal) => {
    try {
      const invalid =
        validate(pi, ctx, command, signal) ??
        previewResult(command, ctx, preview);
      if (invalid) {
        return invalid;
      }
      const args = command.slice(6);
      if (images && args.startsWith("image ")) {
        return await images.offer(command, _id, ctx, signal);
      }
      const correction = images?.correction(command, ctx);
      if (correction) {
        return correction;
      }
      if (recall && /^(read|search) /.test(args)) {
        return await recall.offer(command, _id, ctx, signal);
      }
      if (offer && /^(exclude|summarize|restore|tidy) /.test(args)) {
        return await offer(command, _id, ctx, signal);
      }
      return inspectView(args, ctx, _id);
    } catch {
      return unavailable();
    }
  };
  function inspectView(args: string, ctx: ExtensionContext, call: string) {
    const offered = simple?.(ctx);
    const access = offered && { ...offered, call };
    if (!args && !access) {
      return result(hint, true);
    }
    const view = readView(ctx.sessionManager);
    const checkpoint = reinserts(ctx.sessionManager, access);
    const advice = reviewRequest(args, access);
    if (advice) {
      const text = review(view, advice[1], {
        simple: !!access,
        checkpoint,
        proposals: !!offer && !blocked?.(ctx) && canPropose(pi, ctx),
        recall: recall?.remaining(ctx) ?? 0,
        onOverview: (hasLarge) => reviewed?.(ctx, hasLarge),
      });
      return text ? result(text) : result("Unknown or protected target", true);
    }
    return browse(args, view, ctx, checkpoint, access, sentBy(images, ctx));
  }
}
/** What `drop` and `keep` act on, and whether they can now, for the plain page. */
function lastLines(view: ReturnType<typeof readView>, access: Access) {
  if (!acts(access) || !access.call) {
    return [];
  }
  const next = nextTarget(view, access.call);
  const now =
    typeof next === "string" ? `no, ${next}` : `yes, ${size(next.bytes)}`;
  return [
    "",
    "pictx drop and pictx keep TEXT act on the last Bash output, if it is eligible, whatever its size.",
    `Now: ${now}. A command can follow below a line \`pictx run\`; what is above that line never runs.`,
  ];
}
const sentBy = (
  images: ReturnType<typeof setupImageWindow> | undefined,
  ctx: ExtensionContext,
): Sent | undefined => images && ((messages) => images.sent(messages, ctx));
function reviewRequest(args: string, access?: Access) {
  if (args === "review older") {
    return undefined;
  }
  return (access ? /^review$/u : /^review(?: ([\w-]{1,64}))?$/u).exec(args);
}
function browse(
  args: string,
  view: ReturnType<typeof readView>,
  ctx: ExtensionContext,
  checkpoint: boolean,
  access?: Access,
  sent?: Sent,
) {
  const older = /^review older(?: ([1-9]\d{0,5}))?$/.exec(args);
  if (older) {
    const text = olderPage(view, Number(older[1] ?? 1));
    return text ? result(text) : result("No such older page", true);
  }
  return access
    ? simpleMetadata(
        args.replace(/^review /u, "inspect "),
        view,
        ctx,
        checkpoint,
        access,
        sent,
      )
    : metadata(args, view, ctx.sessionManager, checkpoint);
}
function validate(
  pi: ExtensionAPI,
  ctx: ExtensionContext,
  command: string,
  signal: AbortSignal | undefined,
) {
  const manager = ctx.sessionManager;
  if (
    !ctx.isProjectTrusted() ||
    signal?.aborted ||
    !pi.getActiveTools().includes("bash") ||
    !manager.getSessionId() ||
    !manager.getLeafId()
  ) {
    return unavailable();
  }
  if (
    command.length > (command.startsWith("pictx tidy ") ? 4096 : 700) ||
    /[\p{Cc}\p{Cf}]/u.test(command)
  ) {
    return result("Invalid pictx input", true);
  }
  if (command !== "pictx" && !command.startsWith("pictx ")) {
    return result(hint, true);
  }
  return undefined;
}
function simpleMetadata(
  args: string,
  view: ReturnType<typeof readView>,
  ctx: ExtensionContext,
  checkpoint: boolean,
  access: Access,
  sent?: Sent,
) {
  const manager = ctx.sessionManager;
  if (/^evidence(?: |$)/u.test(args)) {
    const text = replayFor(manager)?.evidence(args, manager.getBranch());
    return text ? result(text) : result("No archive page. Run pictx.", true);
  }
  const rows = evidence(view);
  const entries = rows.toReversed();
  if (args === "status" || args === "verify") {
    const edits = rows.filter((p) => view.active.has(p.id)).length;
    return result(
      `${rows.length} eligible earlier Bash pairs · ${edits} edited. Run pictx to browse.`,
    );
  }
  const selection =
    !args && offersGroup(access)
      ? plainOrder(view)
      : query(args || "list oldest", entries);
  if (selection) {
    if (selection.page > Math.max(1, Math.ceil(selection.entries.length / 6))) {
      return result("No such page. Run pictx.", true);
    }
    const text = page(view, selection, manager, access);
    const extra = args
      ? []
      : [
          ...groupLines(
            view,
            access,
            checkpoint,
            (freed) => prices(ctx.model, manager, freed),
            sent,
          ),
          ...lockedLines(view, access.edit, acts(access)),
          ...lastLines(view, access),
        ];
    return result([text, ...extra].join("\n"));
  }
  return target(args, view, manager, checkpoint, access);
}
function target(
  args: string,
  view: ReturnType<typeof readView>,
  manager: ExtensionContext["sessionManager"],
  checkpoint: boolean,
  access: Access,
) {
  const [, action, id = ""] =
    /^(inspect|impact) ([\w-]{1,64})$/u.exec(args) ?? [];
  if (!action) {
    return result("Run pictx for eligible evidence and controls.", true);
  }
  const pair = evidence(view).find((row) => row.id === id);
  if (pair && action === "impact") {
    return metadata(args, view, manager, checkpoint);
  }
  const text = pair
    ? detail(view, pair, access, manager)
    : action === "inspect" && lockedDetail(view, id);
  return text
    ? result(text)
    : result("Unknown or protected target. Run pictx.", true);
}
function metadata(
  args: string,
  view: ReturnType<typeof readView>,
  manager: ExtensionContext["sessionManager"],
  checkpoint: boolean,
) {
  const archive = replayFor(manager)?.evidence(args, manager.getBranch());
  if (archive !== undefined) {
    return result(archive);
  }
  const entries = [...view.pairs.values()].reverse();
  if (args === "status" || args === "verify") {
    return result(
      `${args}: ${entries.length} eligible Bash pairs, ${view.active.size} edited pairs; metadata only. Earlier completed turns, successful Bash, one call per reply; text or reasoning beside it stays. find: descriptions only. impact ID: token estimates. review [ID]: decision support.`,
    );
  }
  const describe = (p: (typeof entries)[number]) =>
    JSON.stringify({
      id: p.id,
      result: p.result,
      bytes: p.bytes,
      state: view.active.get(p.id)?.action ?? "original",
      description: p.description,
    });
  const selection = query(args, entries);
  if (selection) {
    return pageResult(selection, describe);
  }
  const estimate = /^impact ([\w-]{1,64})$/.exec(args);
  if (estimate) {
    const pair = view.pairs.get(present(estimate[1]));
    if (!pair) {
      return result("Unknown or protected target", true);
    }
    return result(impact(view, pair, checkpoint));
  }
  const inspect = /^inspect ([\w-]{1,64})$/.exec(args);
  if (inspect) {
    const pair = view.pairs.get(present(inspect[1]));
    return pair
      ? result(describe(pair))
      : result("Unknown or protected target", true);
  }
  return result(hint, true);
}
function pageResult(
  selection: NonNullable<ReturnType<typeof query>>,
  describe: (p: Pair) => string,
) {
  const { title, entries: rows, page } = selection;
  const pages = Math.max(1, Math.ceil(rows.length / 6));
  const count = rows.length;
  const label =
    title === "find"
      ? `${count} ${count === 1 ? "match" : "matches"} (descriptions only)`
      : `${count} Bash ${count === 1 ? "pair" : "pairs"} (${title})`;
  if (page > pages) {
    return result(`No such page. ${label}; ${count ? pages : 0} pages.`, true);
  }
  const header = `${label}${count ? ` · page ${page}/${pages}` : ""} · current turn excluded`;
  return result(
    [header, ...rows.slice(6 * (page - 1), 6 * page).map(describe)].join("\n"),
  );
}

function previewResult(
  command: string,
  ctx: ExtensionContext,
  preview?: (ctx: ExtensionContext) => string | undefined,
) {
  if (command !== "pictx system-prompt" || !preview) {
    return undefined;
  }
  const text = preview(ctx);
  return text ? result(text) : unavailable();
}
// After a compaction the --hand-pictx guard and a registered working checkpoint
// can put user messages back that the rows do not have. The default profile has
// no such step: there Pi sends its summary, the kept part and what followed.
function reinserts(
  manager: ExtensionContext["sessionManager"],
  access: Access | undefined,
) {
  return (
    (!access || !!replayFor(manager)?.carriedUsers) &&
    manager.getBranch().some((e) => e.type === "compaction")
  );
}
