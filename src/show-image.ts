import { rememberDisplay } from "./context/image-window.ts";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { getImageDimensions } from "@earendil-works/pi-tui";
import {
  attachment,
  imageBytes,
  imagePath,
  imageProblem,
  maxImageBytes,
} from "./local-image.ts";
import { objectJSON } from "./values.ts";
export const showKey = "pi-hand:show-v1";
export const showCommand = /^pi-hand:show(?![\w-])/u;
export const showHint =
  'To display a requested local image inline, use Bash pi-hand:show {"path":"chart.png"}. Local display only; no image bytes sent to you. Prefer PNG.';
function receipt(text: string, isError = true, displayId?: string) {
  return {
    content: [{ type: "text" as const, text }],
    details: { piHandShow: 1 as const, ...(displayId ? { displayId } : null) },
    isError,
  };
}
function displayed(ctx: ExtensionContext, pic: ReturnType<typeof imageBytes>) {
  const id = rememberDisplay(ctx, pic);
  return receipt(
    "Image sent to local display only." + (id ? ` Reference: ${id}` : ""),
    false,
    id,
  );
}
function bounded(pic: ReturnType<typeof imageBytes>) {
  const size = getImageDimensions(pic.data, pic.mimeType);
  return (
    size &&
    size.widthPx > 0 &&
    size.heightPx > 0 &&
    size.widthPx * size.heightPx <= 16_000_000
  );
}
function parse(command: string) {
  const args = objectJSON(command.trimStart().slice("pi-hand:show".length));
  const path = args.path;
  if (
    Object.keys(args).length === 1 &&
    typeof path === "string" &&
    path.trim() &&
    path.length <= 4096 &&
    !/[\p{Cs}\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(path)
  ) {
    return path;
  }
  return undefined;
}
function remoteName(path: string, file: string) {
  // Check both the supplied and expanded name, including mixed Windows
  // separators and device namespaces. Never stat a UNC target.
  return (
    [path, file].some((name) => /^[\\/]{2}/u.test(name)) ||
    /^[a-z][\w+.-]*:\/\//iu.test(path)
  );
}
export function showImage(
  command: string,
  ctx: ExtensionContext,
  allowed?: (ctx: ExtensionContext) => boolean,
  signal?: AbortSignal,
) {
  if (!allowed?.(ctx) || signal?.aborted || ctx.signal?.aborted) {
    return receipt("Local display unavailable.");
  }
  let path;
  try {
    path = parse(command);
  } catch {
    path = undefined;
  }
  if (!path) {
    return receipt('Use pi-hand:show {"path":"chart.png"}.');
  }
  try {
    const file = imagePath(ctx.cwd, path);
    if (remoteName(path, file)) {
      return receipt("Use a local image path, not a network path or URL.");
    }
    const pic = attachment(file);
    if (!bounded(pic)) {
      return receipt("Choose an image up to 16 megapixels.");
    }
    ctx.ui.setStatus(
      showKey,
      JSON.stringify({ id: ctx.sessionManager.getSessionId(), data: pic.data }),
    );
    return displayed(ctx, pic);
  } catch (error) {
    return receipt(imageProblem(error, path));
  }
}
// Never resolve paths or interpret terminal sequences from an RPC status frame.
export function shownPicture(payload: string | undefined, id?: string) {
  if (
    !id ||
    !payload ||
    payload.length > Math.ceil(maxImageBytes / 3) * 4 + 1024
  ) {
    return;
  }
  try {
    const value = objectJSON(payload);
    if (value.id !== id || typeof value.data !== "string") {
      return;
    }
    const pic = imageBytes(Buffer.from(value.data, "base64"));
    return pic.data === value.data && bounded(pic) ? pic : undefined;
  } catch {
    return;
  }
}
