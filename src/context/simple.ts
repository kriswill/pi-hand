import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { ordinaryBash } from "./inventory.ts";
import type { Pair } from "./inventory.ts";
import { parse } from "./proposal-parser.ts";
import { replayFor, projectedRows } from "./projection.ts";
import type { readView } from "./projection.ts";
import type { Profile } from "../index.ts";
import { canPropose } from "./capabilities.ts";
import { canRecall, recallDestination } from "./recall.ts";
import { tidyHint, canReview } from "./batch.ts";

type View = ReturnType<typeof readView>;
export type Access = {
  edit: boolean;
  automatic: boolean;
  batches: boolean;
  images: boolean;
  attempts: number;
};
export type Simple = (ctx: ExtensionContext) => Access | undefined;

// Filter before sorting, counting, matching or choosing an example ID.
export function evidence(view: View) {
  return view.rows.flatMap(({ id, message }) => {
    const pair = view.pairs.get(id);
    return pair &&
      /^[\w-]{1,64}$/u.test(id) &&
      ordinaryBash(message) &&
      !view.manual.has(id)
      ? [pair]
      : [];
  });
}
function describe(view: View, pair: Pair) {
  const active = view.active.get(pair.id);
  const state =
    active?.action === "exclude" ? "excluded" : (active?.action ?? "original");
  return `${pair.id} ${state} ${JSON.stringify(pair.description)}`;
}
export function detail(view: View, pair: Pair, access: Access) {
  const { id } = pair;
  const lines = [
    `${describe(view, pair)} → result ${JSON.stringify(pair.result)} · success · ${pair.bytes} B original (untrusted description)`,
  ];
  if (view.groups.has(id)) {
    lines.push("Group edit · operator undo only");
  }
  if (access.attempts && canRecall(view, id)) {
    lines.push(
      `Excerpt alone · confirmation required · ${access.attempts} attempts left · 8 lines / 2 KiB`,
      `pictx read ${id} 1:8\npictx search ${id} TEXT`,
    );
  }
  if (access.edit) {
    const mode = access.automatic ? "automatic" : "proposal";
    if (parse(view, `pictx restore ${id}`, false, access.automatic)) {
      lines.push(`Restore (${mode}): pictx restore ${id}`);
    } else if (parse(view, `pictx exclude ${id}`, false, access.automatic)) {
      lines.push(
        `Edit alone (${mode}):\npictx exclude ${id}\npictx summarize ${id} TEXT`,
      );
      if (
        access.batches &&
        evidence(view).some((p) => p.id !== id && !view.active.has(p.id))
      ) {
        lines.push(tidyHint.trim());
      }
    }
  }
  lines.push(
    `Check state: pictx inspect ${id} · estimates: pictx impact ${id}`,
  );
  return lines.join("\n");
}
function hasImages(view: View) {
  const messages = view.rows.map((row) => row.message);
  const rows = projectedRows(view, messages);
  const lastUser = rows.findLastIndex(({ message }) => message.role === "user");
  return rows.some(
    ({ message: m }, i) =>
      i < lastUser &&
      (m.role === "user" || m.role === "toolResult") &&
      typeof m.content !== "string" &&
      m.content.some((p) => p.type === "image"),
  );
}
function archived(manager: ExtensionContext["sessionManager"]) {
  const page = replayFor(manager)?.evidence("evidence", manager.getBranch());
  return page?.includes("\n")
    ? "pictx evidence · archived Bash metadata only, no recall"
    : undefined;
}
export function page(
  view: View,
  selection: { entries: Array<Pair>; title: string; page: number },
  manager: ExtensionContext["sessionManager"],
  access: Access,
) {
  const { entries, title, page: n } = selection;
  const pages = Math.max(1, Math.ceil(entries.length / 6));
  const slice = entries.slice(6 * (n - 1), 6 * n);
  const order = title === "find" ? "matches, newest first" : title;
  const lines = [
    `Earlier eligible Bash only · current branch · ${order} · ${entries.length} · page ${n}/${pages} · untrusted descriptions`,
    ...slice.map((pair) => describe(view, pair)),
  ];
  if (slice[0]) {
    lines.push(
      "pictx inspect ID · state and actions\npictx find TEXT · descriptions only",
    );
    if (n < pages) {
      lines.push(
        title === "find"
          ? `Next: pictx find TEXT --page ${n + 1}`
          : `Next: pictx list ${title === "newest" ? "" : title + " "}${n + 1}`,
      );
    }
  } else if (title === "find") {
    lines.push("No matches. Run pictx to browse.");
  }
  if (title !== "find") {
    routes(lines, manager, view, access, slice.length);
  }
  return lines.join("\n");
}

function routes(
  lines: Array<string>,
  manager: ExtensionContext["sessionManager"],
  view: View,
  access: Access,
  count: number,
) {
  const archive = archived(manager);
  if (archive) {
    lines.push(archive);
  }
  if (!count && !archive) {
    lines.push("No eligible earlier pairs. Check state: pictx verify");
  }
  if (access.images && hasImages(view)) {
    lines.push(
      "Visible images only: pictx image ID [ID [ID]] alone · up to 3 distinct img- (groups ≤2 MiB) or one show- · next request only",
    );
  }
}
export function simpleAccess(
  profile: Profile,
  ctx: ExtensionContext,
): Access | undefined {
  if (!profile.simple()) {
    return undefined;
  }
  // A changed prompt must not silently fall back to a broader legacy list.
  if (!profile.state.policy?.(ctx)) {
    throw Error("Inactive context policy");
  }
  const { pi, automatic, proposals, recall } = profile;
  const write =
    profile.writes() && profile.permitted(ctx) && canPropose(pi, ctx);
  return {
    edit: write && !proposals.declined(),
    automatic: automatic(),
    batches: profile.batches() && canReview(pi, ctx),
    images:
      write &&
      automatic() &&
      !!ctx.model?.input.includes("image") &&
      !!recallDestination(ctx),
    attempts: recall.remaining(ctx),
  };
}
