import { field, objectJSON } from "../values.ts";
import { localText } from "./browser.ts";

export const draftProgress = "pi-hand:drafting-v1";
export const inspectorTitle = "pi-hand:inspector-v1";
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
  picture?: Photo;
  blocks?: Array<Block>;
  id: string;
  role: string;
  title: string;
  command: string;
  body: string;
  summary: string;
  actions: string;
  bytes: number;
  time: number;
  omitted: boolean;
}
export interface Snapshot {
  token: string;
  usage: string;
  percent: number | null;
  undo: boolean;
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
    picture: photo(obj.picture),
    blocks: Array.isArray(obj.blocks) ? obj.blocks.map(block) : undefined,
    role: text(obj, "role").replaceAll("\n", " "),
    title: text(obj, "title").replaceAll(/\s+/g, " "),
    command: text(obj, "command"),
    body: text(obj, "body"),
    summary: text(obj, "summary"),
    actions: text(obj, "actions"),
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
      usage: text(meta, "usage").replaceAll("\n", " "),
      percent:
        typeof meta.percent === "number" && Number.isFinite(meta.percent)
          ? Math.min(100, Math.max(meta.percent, 0))
          : null,
      undo: meta.undo === true,
      proposal: text(meta, "proposal"),
      entries: rows.map(entry),
    };
  } catch {
    return undefined;
  }
}
