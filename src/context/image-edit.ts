import { createHash } from "node:crypto";
import { getImageDimensions } from "@earendil-works/pi-tui";
import type { Photo } from "./inspector.ts";
import { field } from "../values.ts";
import type { Row } from "./inventory.ts";
export type ImageEdit = {
  v: 4;
  id: string;
  index: number;
  digest: string;
  omit: boolean;
};
// Its place among all pictures of the message, also omitted ones, tells apart
// two of the same size.
function placeOf(row: Row, index: number) {
  const { message: m } = row;
  const places =
    m.role === "user" && typeof m.content !== "string"
      ? m.content.flatMap(({ type }, i) => (type === "image" ? [i] : []))
      : [];
  return places.length > 1
    ? ` · ${places.indexOf(index) + 1} of ${places.length}`
    : "";
}
export function imageTitle({ data, mimeType }: Photo, row: Row, index: number) {
  const dims = getImageDimensions(data, mimeType);
  const size = dims ? `${dims.widthPx}×${dims.heightPx}` : "Unknown dimensions";
  return `${mimeType.slice(6).toUpperCase()} · ${size}${placeOf(row, index)}`;
}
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
// A native edit may have changed a restored target. Validate record shape
// and transitions here, and only check live targets after all records replay.
export function replayImage(data: unknown, images: Map<string, ImageEdit>) {
  const id = field(data, "id"),
    index = field(data, "index"),
    omit = field(data, "omit"),
    digest = field(data, "digest");
  if (
    typeof id !== "string" ||
    !id ||
    typeof index !== "number" ||
    !Number.isSafeInteger(index) ||
    index < 0 ||
    typeof omit !== "boolean" ||
    typeof digest !== "string" ||
    !/^[a-f0-9]{64}$/.test(digest)
  ) {
    throw Error("Invalid image decision");
  }
  return applyImage(images, { v: 4, id, index, omit, digest });
}
function applyImage(images: Map<string, ImageEdit>, target: ImageEdit) {
  const { id, index, omit, digest } = target;
  const key = imageKey(id, index);
  if (omit ? images.has(key) : images.get(key)?.digest !== digest) {
    throw Error("Invalid image transition");
  }
  if (omit) {
    images.set(key, target);
  } else {
    images.delete(key);
  }
  return { ...target, omit: !omit };
}
export function liveImage(rows: Array<Row>, edit: ImageEdit) {
  const i = rows.findIndex((row) => row.id === edit.id);
  const row = rows[i];
  return (
    !!row &&
    i < rows.findLastIndex((r) => r.message.role === "user") &&
    imageTarget(row, edit.index, edit.omit)?.digest === edit.digest
  );
}
export function checkImages(
  rows: Array<Row>,
  images: Map<string, ImageEdit>,
  undo?: ImageEdit,
) {
  for (const edit of images.values()) {
    if (!liveImage(rows, edit)) {
      throw Error("Stale image decision");
    }
  }
  return undo && liveImage(rows, undo) ? undo : undefined;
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
