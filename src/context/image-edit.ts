import { createHash } from "node:crypto";
import { field } from "../values.ts";
import type { Row } from "./inventory.ts";
export type ImageEdit = {
  v: 4;
  id: string;
  index: number;
  digest: string;
  omit: boolean;
};
export function imageKey(id: string, index: number) {
  return `${id}:image:${index}`;
}
export function imageTarget(
  row: Row,
  index: number,
  omit: boolean,
): ImageEdit | undefined {
  const m = row.message;
  if (
    !row.original ||
    m.role !== "user" ||
    typeof m.content === "string" ||
    m.content[index]?.type !== "image"
  ) {
    return;
  }
  return {
    v: 4,
    id: row.id,
    index,
    omit,
    digest: createHash("sha256").update(JSON.stringify(m)).digest("hex"),
  };
}
export function replayImage(
  rows: Array<Row>,
  data: unknown,
  images: Map<string, ImageEdit>,
) {
  const id = field(data, "id"),
    index = field(data, "index"),
    omit = field(data, "omit");
  const row = rows.find((r) => r.id === id);
  if (
    !row ||
    typeof index !== "number" ||
    typeof omit !== "boolean" ||
    !Number.isSafeInteger(index)
  ) {
    throw Error("Invalid image decision");
  }
  const target = imageTarget(row, index, omit);
  if (!target || target.digest !== field(data, "digest")) {
    throw Error("Stale image decision");
  }
  const key = imageKey(row.id, index);
  if (omit) {
    images.set(key, target);
  } else {
    images.delete(key);
  }
  return { ...target, omit: !omit };
}
export function projectImages(
  id: string,
  m: Row["message"],
  images: Map<string, ImageEdit>,
): Row["message"] {
  if (!images.size || m.role !== "user" || typeof m.content === "string") {
    return m;
  }
  return {
    ...m,
    content: m.content.map((part, i) =>
      images.has(imageKey(id, i))
        ? { type: "text" as const, text: "[Image omitted by user]" }
        : part,
    ),
  };
}
