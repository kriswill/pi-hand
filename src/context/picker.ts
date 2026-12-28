import type { Joins } from "./history.ts";
import { historyAllowed, historyTrips } from "./history.ts";
import {
  annotateResult,
  resultLinks,
  protectedTitle,
} from "./inspect-results.ts";
import { lockFor } from "./impact.ts";
import { imageKey, imageTarget } from "./image-edit.ts";
import type { ImageEdit } from "./image-edit.ts";
import {
  draftSource,
  assistantBlocks,
  localText,
  pairSource,
  rowText,
} from "./browser.ts";
import type { Account } from "./summary-draft.ts";
import { draft, canDraft } from "./summary-draft.ts";
import { estimateTokens } from "@earendil-works/pi-coding-agent";
import type {
  ExtensionContext,
  ExtensionAPI,
} from "@earendil-works/pi-coding-agent";
import { uncounted } from "./edit-display.ts";
import { changedElsewhere, inLatest, ordinaryBash } from "./inventory.ts";
import type { Pair, Row } from "./inventory.ts";
import {
  projectedRows,
  readView,
  validModelSummary,
  validSummary,
} from "./projection.ts";
import { getImageDimensions } from "@earendil-works/pi-tui";
import { photo, inspectorTitle } from "./inspector.ts";
import type { Entry, Snapshot } from "./inspector.ts";
import { present } from "../values.ts";
type View = ReturnType<typeof readView>;
type Selection = ImageEdit | string | { args: string; author: "model" };
function permissions(view: View, pair: Pair, offer: boolean) {
  if (view.groups.has(pair.id)) {
    return "r";
  }
  const action = view.active.get(pair.id)?.action;
  if (action === "exclude") {
    return "r";
  }
  if (action === "summary") {
    return "edr";
  }
  return offer ? "sed" : "ed";
}
function plain(row: Row, index: number): Entry {
  const m = row.message;
  const body = localText(rowText(row));
  const blocks = assistantBlocks(row);
  const title = blocks?.find((b) => b.value.trim())?.value ?? body;
  const role =
    m.role === "bashExecution" && m.excludeFromContext ? "Private !!" : m.role;
  return {
    id: `${row.id}:${index}`,
    role,
    blocks,
    title: title.slice(0, 180).replaceAll(/\s+/g, " ").trim() || role,
    command: "",
    body,
    summary: "",
    actions: "",
    bytes: Buffer.byteLength(body),
    time: "timestamp" in m ? m.timestamp : 0,
    omitted: false,
  };
}
function decisionInfo(
  view: View,
  id: string,
): Pick<Entry, "origin" | "lock" | "grouped"> {
  const active = view.active.get(id);
  const lock = lockFor(view, id);
  return {
    origin:
      lock === "batch"
        ? "model"
        : active
          ? ((active.action === "summary" ? active.author : undefined) ??
            active.origin ??
            "manual")
          : undefined,
    lock: lock === "none" ? undefined : lock,
    grouped: view.groups.get(id)?.targets.length,
  };
}
function commandEntry(
  ctx: ExtensionContext,
  view: View,
  pair: Pair,
  row: Row,
  result: Row,
): Entry {
  const m = row.message;
  const call = m.role === "assistant" ? m.content[0] : undefined;
  const cmd = call?.type === "toolCall" ? call.arguments?.command : undefined;
  const command = localText(typeof cmd === "string" ? cmd : "");
  const body = localText(rowText(result));
  const active = view.active.get(pair.id);

  const offer = ordinaryBash(m) && canDraft(ctx, draftSource(command, result));
  return {
    id: pair.id,
    ...decisionInfo(view, pair.id),
    role: "Bash",
    title:
      pair.description === "No Bash description"
        ? command.slice(0, 160).replaceAll(/\s+/g, " ")
        : pair.description,
    command,
    body,
    summary: active?.action === "summary" ? active.text : "",
    actions: permissions(view, pair, offer),
    bytes: pair.bytes,
    time: m.timestamp,
    omitted: active?.action === "exclude",
  };
}
// Pair protected single calls for display only. They never acquire actions.
function protectedCall(
  row: Row,
  next: Row | undefined,
  index: number,
  links: ReturnType<typeof resultLinks>,
  simple: boolean,
): Entry | undefined {
  const m = row.message;
  if (!next) {
    return;
  }
  const r = next.message;
  if (
    m.role !== "assistant" ||
    m.content.length !== 1 ||
    r.role !== "toolResult" ||
    r.toolName !== "bash"
  ) {
    return;
  }
  const call = present(m.content[0]);
  if (
    call.type !== "toolCall" ||
    call.name !== "bash" ||
    call.id !== r.toolCallId ||
    typeof call.arguments?.command !== "string"
  ) {
    return;
  }
  const command = localText(call.arguments.command);
  const title = protectedTitle(call, command, simple);
  if (!links.has(next)) {
    // Preserve just the previously visible command and label, not extra arguments.
    return {
      ...plain(row, index),
      title,
      body: command,
      bytes: Buffer.byteLength(command),
      blocks: [{ kind: "bash", label: "Bash · Command", value: command }],
    };
  }
  return { ...plain(next, index), role: "Bash", command, title };
}
function attachments(
  row: Row,
  parent: Entry,
  view: View,
  older: boolean,
  targets: Map<string, ImageEdit>,
) {
  const m = row.message;
  const list: Array<Entry> = [];
  if (m.role !== "user" || typeof m.content === "string") {
    return list;
  }
  for (const [i, part] of m.content.entries()) {
    if (part.type !== "image") {
      continue;
    }
    const picture = photo(part);
    if (!picture) {
      continue;
    }
    const { data, mimeType } = picture;
    const dims = getImageDimensions(data, mimeType);
    const bytes = Buffer.from(data, "base64").length;
    const format = mimeType.slice(6).toUpperCase();
    const title = `${format} · ${dims ? `${dims.widthPx}×${dims.heightPx}` : "Unknown dimensions"}`;
    const id = imageKey(row.id, i);
    const omitted = view.images.has(id);
    const target = older ? imageTarget(row, i, !omitted) : undefined;
    if (target) {
      targets.set(id, target);
    }
    list.push({
      ...parent,
      id,
      originalTokens: estimateTokens({ ...m, content: [part] }),
      tokens: omitted ? 0 : estimateTokens({ ...m, content: [part] }),
      omitted,
      ...imageRights(target, omitted, older),
      picture,
      bytes,
      role: "Image",
      title,
      body: `${title} · ${bytes.toLocaleString("en-US")} bytes`,
    });
  }
  return list;
}
// Pi rounds the whole message, not each marker. Preserve the text cost and
// distribute only the remaining projected tokens among omitted attachments.
function allocateMarkers(photos: Array<Entry>, text: number, working: number) {
  const markers = photos.filter((p) => p.omitted);
  if (!markers.length) {
    return;
  }
  const total =
    working - text - photos.reduce((n, p) => n + (p.tokens ?? 0), 0);
  let allocated = 0;
  for (const [i, marker] of markers.entries()) {
    const through = Math.round(((i + 1) * total) / markers.length);
    marker.tokens = through - allocated;
    allocated = through;
  }
}
function reason(view: View, entry: Entry, row: Row, next?: Row) {
  if (entry.actions) {
    return undefined;
  }
  if (row.message.role === "bashExecution") {
    return row.message.excludeFromContext
      ? "private, never sent"
      : "a command you ran yourself";
  }
  return (
    view.reasons.get(row.id) ??
    view.reasons.get(next?.id ?? "") ??
    "not a command or image"
  );
}
function imageRights(target: unknown, omitted: boolean, older: boolean) {
  return target
    ? { actions: omitted ? "r" : "d" }
    : { actions: "", reason: older ? changedElsewhere : inLatest };
}
// Count each source once. A Bash cell owns its call and result; an image
// owns its own bytes and token estimate, not the surrounding user text.
function bind(joins: Joins | undefined, call: Row, result: Row, entry: Entry) {
  joins?.set(call.id, { entry, result: result.id });
}
function inventoryEntries(
  ctx: ExtensionContext,
  view: View,
  targets: Map<string, ImageEdit>,
  simple: boolean,
  joins?: Joins,
) {
  const latest = view.rows.findLastIndex((r) => r.message.role === "user");
  const projected = projectedRows(
    view,
    view.rows.map((r) => r.message),
  );
  const costs = new Map(
    projected.map((r) => [r.id, estimateTokens(r.message)]),
  );
  const entries: Array<Entry> = [];
  const links = resultLinks(view.rows);
  for (let i = 0; i < view.rows.length; i++) {
    const row = present(view.rows[i]);
    const pair = view.pairs.get(row.id);
    const next = view.rows[i + 1];
    const cell = pair
      ? commandEntry(ctx, view, pair, row, present(next))
      : protectedCall(row, next, i, links, simple);
    const grouped = cell?.role === "Bash";
    const entry = cell ?? plain(row, i);
    if (simple) {
      annotateResult(links, entry, grouped ? next : row);
    }
    entry.latest = latest >= 0 && i >= latest;
    const result = grouped ? next : undefined;
    entry.reason = reason(view, entry, row, result);
    const photos = attachments(row, entry, view, i < latest, targets);
    const original = estimateTokens(row.message);
    const working = costs.get(row.id) ?? 0;
    entry.originalTokens = Math.max(
      0,
      original - photos.reduce((n, p) => n + (p.originalTokens ?? 0), 0),
    );
    allocateMarkers(photos, entry.originalTokens, working);
    entry.tokens = Math.max(
      0,
      working - photos.reduce((n, p) => n + (p.tokens ?? 0), 0),
    );
    if (result) {
      bind(joins, row, result, entry);
      entry.originalTokens += estimateTokens(result.message);
      entry.tokens += costs.get(result.id) ?? 0;
      i++;
    }
    entries.push(...photos.reverse(), entry);
  }
  return entries.reverse();
}
export function snapshot(
  ctx: ExtensionContext,
  view: View,
  token: string,
  targets = new Map<string, ImageEdit>(),
  simple = false,
): Snapshot {
  const entries = inventoryEntries(ctx, view, targets, simple);
  const usage = ctx.getContextUsage();
  const label =
    usage && usage.tokens !== null
      ? `~${usage.tokens.toLocaleString("en-US")} / ${usage.contextWindow.toLocaleString("en-US")} tokens`
      : "Usage unknown";
  return {
    token,
    entries,
    usage: label,
    uncounted:
      usage && usage.tokens !== null
        ? uncounted(ctx.sessionManager, view)
        : undefined,
    undo: !!view.undo || !!view.imageUndo,
    redo: view.redo,
    proposal: "",
    percent: usage?.percent ?? null,
  };
}
async function summarize(
  ctx: ExtensionContext,
  pair: Pair,
  source: string,
  valid: () => boolean,
  agent: boolean,
  previous: string,
  propose: (text: string) => Promise<string | undefined>,
  account: Account,
): Promise<Selection | undefined> {
  const fresh = () => {
    if (!valid()) {
      return false;
    }
    const live = readView(ctx.sessionManager);
    return (
      !live.active.has(pair.id) &&
      live.pairs.get(pair.id)?.digest === pair.digest &&
      pairSource(live, pair) === source
    );
  };
  const text = agent
    ? await draft(ctx, source, fresh, propose, account)
    : await ctx.ui.editor(
        "Summary for future requests · one line, up to 500 UTF-16 units",
        previous,
      );
  if (text === undefined) {
    return;
  }
  if (!(agent ? validModelSummary(text) : validSummary(text))) {
    ctx.ui.notify(
      agent
        ? "No change. Use 1–500 UTF-16 units without control, format or line separator characters."
        : "No change. Use one line of 1–500 UTF-16 units without control characters.",
      "warning",
    );
    return;
  }
  const args = `summarize ${pair.id} ${text}`;
  return agent ? { args, author: "model" } : args;
}

function guard(
  ctx: ExtensionContext,
  current: () => boolean,
  rows: Array<string>,
  simple: boolean,
) {
  // Pi can invalidate a target without changing the handle. Compare to the
  // immutable serialized inspector, not mutable references into the branch.
  return function unchanged(joins?: Joins) {
    if (!current()) {
      return;
    }
    const fresh = inventoryEntries(
      ctx,
      readView(ctx.sessionManager),
      new Map(),
      simple,
      joins,
    );
    return fresh.length === rows.length &&
      fresh.every((e, i) => JSON.stringify(e) === rows[i]) &&
      current()
      ? fresh
      : undefined;
  };
}
function dialogs(
  ctx: ExtensionContext,
  view: View,
  valid: () => boolean,
  entries: Array<Entry>,
  meta: Omit<Snapshot, "entries">,
  history: () => boolean,
  simple: boolean,
  pi?: ExtensionAPI,
) {
  const rows = entries.map((e) => JSON.stringify(e));
  const current = () => !!pi && history() && valid() && historyAllowed(ctx, pi);
  const enabled = current(),
    unchanged = guard(ctx, current, rows, simple);

  function show(proposal: string) {
    const header = {
      ...meta,
      proposal,
      history: enabled && !proposal ? true : undefined,
    };
    return ctx.ui.select(inspectorTitle, [JSON.stringify(header), ...rows], {
      signal: ctx.signal,
    });
  }
  const browse = async () =>
    historyTrips(ctx, view, await show(""), {
      token: meta.token,
      enabled,
      current,
      unchanged,
    });
  return { show, browse };
}

export async function pickContext(
  ctx: ExtensionContext,
  view: View,
  valid: () => boolean,
  token: string,
  account: Account,
  pi?: ExtensionAPI,
  history = () => false,
): Promise<Selection | undefined> {
  const simple = !!pi && pi.getFlag("hand-pictx") !== true;
  const targets = new Map<string, ImageEdit>();
  const { entries, ...meta } = snapshot(ctx, view, token, targets, simple);
  const { show, browse } = dialogs(
    ctx,
    view,
    valid,
    entries,
    meta,
    history,
    simple,
    pi,
  );
  const response = await browse();
  if (!response || !valid()) {
    return;
  }
  if (response === "undo" && meta.undo) {
    return view.imageUndo ?? response;
  }
  const match = /^([sedr]):(\d+)$/.exec(response);
  if (!match) {
    return;
  }
  const action = present(match[1]);
  const entry = entries[Number(match[2])];
  if (!entry?.actions.includes(action)) {
    return;
  }
  if (entry.picture) {
    return targets.get(entry.id);
  }
  return bashSelection(ctx, view, entry, action, valid, show, account);
}
async function bashSelection(
  ctx: ExtensionContext,
  view: View,
  entry: Entry,
  action: string,
  valid: () => boolean,
  show: (text: string) => Promise<string | undefined>,
  account: Account,
) {
  const pair = present(view.pairs.get(entry.id));
  if (action === "d" || action === "r") {
    return `${action === "d" ? "exclude" : "restore"} ${pair.id}`;
  }
  const source = present(pairSource(view, pair));
  return (
    (await summarize(
      ctx,
      pair,
      source,
      valid,
      action === "s",
      entry.summary,
      show,
      account,
    )) ?? "back"
  );
}
