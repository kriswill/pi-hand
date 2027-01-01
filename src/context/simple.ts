import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { size } from "../values.ts";
import { ordinaryBash } from "./inventory.ts";
import type { Pair } from "./inventory.ts";
import { parse } from "./proposal-parser.ts";
import { replayFor, projectedRows } from "./projection.ts";
import type { readView } from "./projection.ts";
import { lastEdit } from "./settled.ts";
import type { Profile } from "../index.ts";
import { canPropose } from "./capabilities.ts";
import { canRecall, recallDestination } from "./recall.ts";
import { tidyHint, canReview } from "./batch.ts";

type View = ReturnType<typeof readView>;
export type Access = {
  settled?: boolean;
  exports?: boolean;
  pendingApply?: boolean;
  paused?: boolean;
  edit: boolean;
  automatic: boolean;
  batches: boolean;
  images: boolean;
  attempts: number;
  /** The strategy `selective`. */
  selective?: boolean;
};
/** Whether the model can edit the output before with the first line of a command. */
export const acts = (access: Access) =>
  !!access.selective && access.edit && access.automatic;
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
function stateOf(view: View, pair: Pair) {
  const action = view.active.get(pair.id)?.action;
  return action === "exclude" ? "excluded" : (action ?? "original");
}
// The size is always that of the original output.
const describe = (view: View, pair: Pair) =>
  `${pair.id} ${stateOf(view, pair)} ${size(pair.bytes)} ${JSON.stringify(pair.description)}`;
export function detail(
  view: View,
  pair: Pair,
  access: Access,
  manager: ExtensionContext["sessionManager"],
) {
  const { id } = pair;
  const lines = [
    `${id} ${stateOf(view, pair)} ${JSON.stringify(pair.description)} → result ${JSON.stringify(pair.result)} · success · ${pair.bytes} B original (untrusted description)`,
  ];
  if (access.settled) {
    lines.push(...lastEdit(manager, view, id));
  }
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
// The first look usually has nothing to list. Name only commands this session
// accepts; limits and formats belong to each command's own response.
function section(title: string, rows: Array<[string, string]>) {
  return [
    "",
    title,
    ...rows.map(([command, use]) => `  pictx ${command.padEnd(17)}  ${use}`),
  ];
}
export function reference(access: Access, archive = false, image = false) {
  const { edit, exports } = access;
  const discover: Array<[string, string]> = [
    ["review", "Rank earlier results by size"],
    [
      "inspect ID",
      edit ? "Show state and available actions" : "Show state and size",
    ],
  ];
  if (archive) {
    discover.push(["evidence", "List archived Bash metadata, no recall"]);
  }
  if (image) {
    discover.push(["image ID", "Send a visible older image once"]);
  }
  return [
    ...section("Discover", discover),
    ...(edit ? manage(exports, access.pendingApply, acts(access)) : []),
    "",
    ...rules(access),
    ...(acts(access)
      ? [
          "drop and keep work now, also at the start of an ordinary command.",
          "The facts of keep end at a line that is only `--`.",
          "Commands with an ID: successful Bash steps from earlier completed turns.",
        ]
      : ["Eligible: successful Bash steps from earlier completed turns."]),
    "The step must be the only call of its reply. Text or reasoning",
    "beside it always stays; exclude then hides only the output.",
  ];
}
function emptyGuide(view: View, access: Access, archive: boolean) {
  const { edit } = access;
  return [
    "pictx · Context Management",
    edit
      ? "Reduce working context while preserving historical evidence."
      : "Browse earlier Bash results. Historical evidence is preserved.",
    ...reference(access, archive, access.images && hasImages(view)),
    acts(access)
      ? "No results for commands with an ID yet: they open after a later user turn. drop and keep work now."
      : "No eligible results yet. Return after a later user turn.",
  ];
}
function manage(exports?: boolean, pending?: boolean, previous = false) {
  const before: Array<[string, string]> = [
    ["drop", "Hide the Bash output just before"],
    ["keep TEXT", "Replace it with the facts that matter"],
  ];
  const script: Array<[string, string]> = [
    ["export", "Export eligible results to JSON"],
    ["apply", "Submit the summaries you filled in"],
  ];
  return section("Manage", [
    ...(previous ? before : []),
    ...(exports ? script : pending ? script.slice(1) : []),
    ["summarize ID TEXT", "Replace a result with a summary"],
    ["exclude ID", "Hide a result from working context"],
    ["restore ID", "Restore your own single edit"],
  ]);
}
function rules(access: Access) {
  if (!access.edit) {
    return [
      access.paused
        ? "Edits are unavailable right now. Check again in a later turn."
        : "Metadata only. This session does not offer model edits.",
    ];
  }
  if (access.automatic) {
    return ["Run edits alone. They apply without asking."];
  }
  return [
    ...(access.exports
      ? [
          "In the JSON, fill in summary only. Never change the originals.",
          "Run edits alone. Export and edits need separate approvals.",
          "Only the operator can undo a group applied together.",
        ]
      : ["Run edits alone. Each needs operator approval."]),
    ...(access.settled
      ? ["Confirmed summaries leave receipts with item IDs."]
      : []),
  ];
}
export function page(
  view: View,
  selection: {
    entries: Array<Pair>;
    title: string;
    page: number;
    next?: string;
  },
  manager: ExtensionContext["sessionManager"],
  access: Access,
) {
  const { entries, title, page: n } = selection;
  const pages = Math.max(1, Math.ceil(entries.length / 6));
  const slice = entries.slice(6 * (n - 1), 6 * n);
  const order = title === "find" ? "matches, newest first" : title;
  if (!slice[0] && title !== "find") {
    return emptyGuide(view, access, !!archived(manager)).join("\n");
  }
  const lines = [
    `Earlier eligible Bash only · current branch · ${order} · ${entries.length} · page ${n}/${pages} · untrusted descriptions`,
    ...slice.map((pair) => describe(view, pair)),
  ];
  if (slice[0]) {
    lines.push(
      `pictx inspect ${slice[0].id} · state and actions, for any listed ID\npictx find TEXT · descriptions only`,
    );
    if (n < pages) {
      lines.push(
        title === "find"
          ? `Next: pictx find TEXT --page ${n + 1}`
          : `Next: ${selection.next ?? `pictx list ${title === "newest" ? "" : title + " "}${n + 1}`}`,
      );
    }
  } else if (title === "find") {
    lines.push("No matches. Run pictx to browse.");
  }
  if (title !== "find") {
    routes(lines, manager, view, access);
  }
  return lines.join("\n");
}

function routes(
  lines: Array<string>,
  manager: ExtensionContext["sessionManager"],
  view: View,
  access: Access,
) {
  const archive = archived(manager);
  if (archive) {
    lines.push(archive);
  }
  const unedited = evidence(view).some((p) => !view.active.has(p.id));
  if (access.edit && access.exports && unedited) {
    lines.push(
      "Script edits (operator approval): pictx export alone, set summaries in its JSON, then pictx apply alone",
    );
  }
  if (access.images && hasImages(view)) {
    lines.push(
      "Visible images only: pictx image ID [ID [ID]] alone · up to 3 distinct img- (groups ≤2 MiB) or one show- · next request only",
    );
  }
}
// Paused: this session offers edits, but one was declined or input is queued.
function editing(profile: Profile, ctx: ExtensionContext, edit: boolean) {
  return { edit, paused: !edit && profile.advertise(ctx).edit };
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
    settled: profile.settled(ctx),
    ...scriptAccess(profile, ctx),
    ...editing(profile, ctx, write && !proposals.declined()),
    automatic: automatic(),
    batches: profile.batches() && canReview(pi, ctx),
    images:
      write &&
      automatic() &&
      !!ctx.model?.input.includes("image") &&
      !!recallDestination(ctx),
    attempts: recall.remaining(ctx),
    selective: profile.selective(),
  };
}
// What the session offers, for the system prompt. A waiting prompt, a declined
// edit or an open export must not change it: that would cost the provider's
// prompt cache. Each command still checks simpleAccess or its own gate.
export function offeredAccess(
  profile: Profile,
  ctx: ExtensionContext,
): Access | undefined {
  const now = simpleAccess(profile, ctx);
  const edit =
    profile.writes() &&
    profile.permitted(ctx) &&
    ctx.isProjectTrusted() &&
    profile.pi.getActiveTools().includes("bash");
  return (
    now && {
      ...now,
      ...editing(profile, ctx, edit),
      exports: profile.offersExports(ctx),
    }
  );
}

function scriptAccess(profile: Profile, ctx: ExtensionContext) {
  const allowed = profile.exports(ctx),
    workspace = profile.workspace;
  return {
    exports: allowed && !workspace?.declined() && !workspace?.pending(),
    pendingApply: allowed && workspace?.pending(),
  };
}
