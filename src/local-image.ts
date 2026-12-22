import { homedir } from "node:os";
import { resolve } from "node:path";
import {
  openSync,
  closeSync,
  constants,
  fstatSync,
  readSync,
  statSync,
} from "node:fs";
import { getImageDimensions } from "@earendil-works/pi-tui";
import { field } from "./values.ts";
export const maxImageBytes = 10 * 1024 * 1024;
export function imagePath(cwd: string, path: string) {
  return /^~(?:\/|$)/u.test(path) ||
    (process.platform === "win32" && path.startsWith("~\\"))
    ? resolve(homedir(), "." + path.slice(1))
    : resolve(cwd, path);
}
class ImageError extends Error {}
export function imageProblem(error: unknown, path: string) {
  if (error instanceof ImageError) {
    return error.message;
  }
  switch (field(error, "code")) {
    case "ENOENT":
    case "ENOTDIR":
      return `Image not found: ${path}`;
    case "EACCES":
    case "EPERM":
      return `Permission denied: ${path}`;
    default:
      return `Could not read image: ${path}`;
  }
}
export function attachment(path: string) {
  if (!statSync(path).isFile()) {
    throw new ImageError("Choose an image file, not a directory or device.");
  }
  const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > maxImageBytes) {
      throw new ImageError("Choose a regular image file up to 10 MiB.");
    }
    const bytes = Buffer.alloc(stat.size);
    let n = 0;
    while (n < bytes.length) {
      const got = readSync(fd, bytes, n, bytes.length - n, null);
      if (!got) {
        throw new ImageError("Image changed while reading. Try again.");
      }
      n += got;
    }
    return imageBytes(bytes);
  } finally {
    closeSync(fd);
  }
}
export function imageBytes(bytes: Uint8Array) {
  if (!bytes.length || bytes.length > maxImageBytes) {
    throw new ImageError("Expected an image up to 10 MiB.");
  }
  const data = Buffer.from(bytes).toString("base64");
  for (const mimeType of [
    "image/png",
    "image/jpeg",
    "image/gif",
    "image/webp",
  ]) {
    if (getImageDimensions(data, mimeType)) {
      return { type: "image" as const, mimeType, data };
    }
  }
  throw new ImageError("Expected a PNG, JPEG, GIF or WebP image.");
}
