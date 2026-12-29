import { field, objectJSON } from "../values.ts";
import { localText } from "./browser.ts";

export const draftProgress = "pi-hand:drafting-v1";
export const inspectorTitle = "pi-hand:inspector-v1";
// Pi replaced the extension under an open question.
export const contextStale =
  "Context closed: Pi changed or reloaded the session. Enter /context to look again.";
// Never names anything from the session: it may already have been left.
export const contextClosed =
  "Context closed: its session was left. Enter /context to look again.";
export const historyClosed =
  "History closed: the session or its settings changed. Enter /context to look again.";
// Where nothing shows that either did.
export const historyFailed =
  "History could not load. Enter /context to try again.";
export interface Block {
  kind: "markdown" | "bash" | "json" | "note" | "argument";
  label: string;
  value: string;
}
export interface Photo {
  type: "image";
  mimeType: string;
  data: string;
}
export function photo(value: unknown): Photo | undefined {
  const data = field(value, "data"),
    mimeType = field(value, "mimeType");
  if (
    typeof data !== "string" ||
    typeof mimeType !== "string" ||
    !/^image\/(png|jpeg|webp|gif)$/.test(mimeType) ||
    !data ||
    /[^A-Za-z0-9+/=]/.test(data)
  ) {
    return;
  }
  return { type: "image", data, mimeType };
}
export interface Entry {
  outcome?: string;
  outputLength?: number;
  latest?: boolean;
  tokens?: number;
  originalTokens?: number;
  origin?: "manual" | "model";
  lock?: "manual" | "batch";
  grouped?: number;

  picture?: Photo;
  blocks?: Array<Block>;
  id: string;
  role: string;
  title: string;
  command: string;
  // What the reply says beside its command. An omission keeps it.
  reply?: string;
  body: string;
  summary: string;
  actions: string;
  // The rule that keeps it as it is, if nothing can be done with it.
  reason?: string;
  bytes: number;
  time: number;
  omitted: boolean;
}
export interface Snapshot {
  history?: boolean;
  token: string;
  usage: string;
  // Estimated tokens that edits took from or added to that usage since.
  uncounted?: number;
  percent: number | null;
  undo: boolean;
  // The undo on offer does the last edit again.
  redo?: boolean;
  proposal: string;
  entries: Array<Entry>;
}
function text(obj: object, key: string) {
  const value = field(obj, key);
  if (typeof value !== "string") {
    throw Error("Invalid inspector text");
  }
  return localText(value);
}
function block(raw: unknown): Block {
  if (!raw || typeof raw !== "object") {
    throw Error("Invalid inspector block");
  }
  const kind = field(raw, "kind");
  if (
    kind !== "markdown" &&
    kind !== "bash" &&
    kind !== "json" &&
    kind !== "note" &&
    kind !== "argument"
  ) {
    throw Error("Invalid inspector block type");
  }
  return {
    kind,
    label: text(raw, "label").replaceAll("\n", " "),
    value: text(raw, "value"),
  };
}
function estimate(value: unknown) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : undefined;
}
const optional = (value: unknown) =>
  typeof value === "string" ? localText(value) : undefined;
function entry(raw: string): Entry {
  const obj = objectJSON(raw);
  const { bytes, time, omitted } = obj;
  if (
    typeof bytes !== "number" ||
    typeof time !== "number" ||
    typeof omitted !== "boolean"
  ) {
    throw Error("Invalid inspector entry");
  }
  return {
    id: text(obj, "id"),
    outputLength: estimate(obj.outputLength),
    outcome:
      typeof obj.outcome === "string"
        ? localText(obj.outcome).replaceAll(/\s+/gu, " ")
        : undefined,
    latest: typeof obj.latest === "boolean" ? obj.latest : undefined,
    tokens: estimate(obj.tokens),
    originalTokens: estimate(obj.originalTokens),
    origin:
      obj.origin === "model" || obj.origin === "manual"
        ? obj.origin
        : undefined,
    lock: obj.lock === "manual" || obj.lock === "batch" ? obj.lock : undefined,
    grouped: estimate(obj.grouped),
    picture: photo(obj.picture),
    blocks: Array.isArray(obj.blocks) ? obj.blocks.map(block) : undefined,
    role: text(obj, "role").replaceAll("\n", " "),
    title: text(obj, "title").replaceAll(/\s+/g, " "),
    command: text(obj, "command"),
    reply: optional(obj.reply),
    body: text(obj, "body"),
    summary: text(obj, "summary"),
    actions: text(obj, "actions"),
    reason:
      typeof obj.reason === "string"
        ? localText(obj.reason).replaceAll(/\s+/gu, " ")
        : undefined,
    bytes,
    time,
    omitted,
  };
}
export function readSnapshot(options: Array<string>): Snapshot | undefined {
  try {
    const [header, ...rows] = options;
    const meta = objectJSON(header ?? "");
    return {
      token: text(meta, "token"),
      ...(meta.history === true ? { history: true } : null),
      usage: text(meta, "usage").replaceAll("\n", " "),
      percent:
        typeof meta.percent === "number" && Number.isFinite(meta.percent)
          ? Math.min(100, Math.max(meta.percent, 0))
          : null,
      ...(Number.isSafeInteger(meta.uncounted)
        ? { uncounted: Number(meta.uncounted) }
        : null),
      undo: meta.undo === true,
      redo: meta.redo === true,
      proposal: text(meta, "proposal"),
      entries: rows.map(entry),
    };
  } catch {
    return undefined;
  }
}
