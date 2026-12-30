import type {
  ContextEvent,
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { projectImages } from "./image-edit.ts";
import { field } from "../values.ts";
import { canPropose } from "./capabilities.ts";
import { activeDecisions, readView, replayFor } from "./projection.ts";
import { recallDestination } from "./recall.ts";
import { pendingWork } from "./pending.ts";
import { bashReceipt, uniqueCall } from "./receipt.ts";
import type { BashCall } from "./receipt.ts";
import type { Helper } from "./pictx.ts";
import type { imageBytes } from "../local-image.ts";

type Messages = ContextEvent["messages"];
type Pic = ReturnType<typeof imageBytes>;
type Manager = ExtensionContext["sessionManager"];
type Pending = BashCall & {
  keys: Array<string>;
  destination: string;
  signal?: AbortSignal;
};
const receipt =
  "Image requested for this call only. No pixels stored in this receipt.";
const groupReceipt =
  "Images requested together for this call only. No pixels stored in this receipt.";
const requestText = (keys: Array<string>) =>
  keys.length > 1 ? groupReceipt : receipt;
const groupLimit = 2 * 1024 * 1024;
type Gate = (ctx: ExtensionContext) => string | false | undefined;
const stores = new WeakMap<
  Manager,
  { available: Gate; cache: Map<string, { pic: Pic; destination: string }> }
>();
export function rememberDisplay(ctx: ExtensionContext, pic: Pic) {
  const state = stores.get(ctx.sessionManager);
  const destination = state?.available(ctx);
  if (!state || !destination) {
    return;
  }
  const key = "show-" + randomUUID().slice(0, 18);
  const store = state.cache;
  store.set(key, { pic, destination });
  let bytes = 0,
    count = 0;
  for (const [id, item] of [...store].reverse()) {
    bytes += item.pic.data.length;
    if (bytes > 32 * 1024 * 1024 || ++count > 32) {
      store.delete(id);
    }
  }
  return key;
}
function verifiedCarry(manager: Manager) {
  return replayFor(manager)?.carriedUsers?.(manager.getBranch()) ?? [];
}
function restored(ctx: ExtensionContext, messages: Messages) {
  const pins = new Map<string, Set<number>>();
  const manager = ctx.sessionManager;
  const decisions = activeDecisions(manager).filter(
    ({ data }) => field(data, "v") === 4,
  );
  const carried = verifiedCarry(manager);
  if (!decisions.length && !carried.length) {
    return pins;
  }
  const { rows, images } = readView(manager);
  // Accept only the checkpoint engine's verified carry. Never infer that an
  // arbitrary prefix added by another hook is authorized user input.
  const expected = rows
    .filter((row) => row.message.role === "user")
    .map((row) => projectImages(row.id, row.message, images));
  const users = messages.filter((m) => m.role === "user");
  if (!isDeepStrictEqual(users, [...carried, ...expected])) {
    throw Error("Unverified image omissions");
  }
  const restores = decisions.filter(
    ({ data }) => field(data, "omit") === false,
  );
  // Match a restore to the original source, then key the pin by what the
  // request actually contains after applying any sibling omissions.
  const originals = new Map(
    rows.filter((row) => row.original).map((row) => [row.id, row.message]),
  );
  for (const { data } of restores) {
    const id = field(data, "id"),
      index = field(data, "index");
    if (typeof id !== "string" || typeof index !== "number") {
      continue;
    }
    const original = originals.get(id);
    if (!original || hash(original) !== field(data, "digest")) {
      continue;
    }
    const digest = hash(projectImages(id, original, images));
    const indices = pins.get(digest) ?? new Set<number>();
    indices.add(index);
    pins.set(digest, indices);
  }
  return pins;
}
const hash = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
// Only replace image parts already present after manual projection and checkpoint
// replay. Nothing here can fetch an omitted user attachment from history.
export function foldImages(
  messages: Messages,
  pins: Map<string, Set<number>>,
  key?: string | ReadonlyArray<string>,
): Messages {
  const latest = messages.findLastIndex((m) => m.role === "user");
  const end = messages.findLastIndex(
    (m, i) => i < latest && m.role === "assistant" && m.stopReason === "stop",
  );
  const keys = typeof key === "string" ? [key] : (key ?? []);
  const matches = new Set<string>();
  let bytes = 0;
  const next = messages.map((m, i) => {
    if (
      i >= end ||
      (m.role !== "user" && m.role !== "toolResult") ||
      typeof m.content === "string" ||
      !m.content.some((p) => p.type === "image")
    ) {
      return m;
    }
    const digest = hash(m);
    const content = m.content.map((part, index) => {
      if (part.type !== "image" || pins.get(digest)?.has(index)) {
        return part;
      }
      const ref = `img-${digest.slice(0, 20)}-${index}`;
      if (keys.includes(ref) && (keys.length > 1 || !matches.has(ref))) {
        if (keys.length > 1) {
          bytes += matches.has(ref)
            ? Infinity
            : Buffer.byteLength(part.data, "base64");
        }
        matches.add(ref);
        return part;
      }
      return { type: "text" as const, text: `[Image evicted: ${ref}]` };
    });
    return { ...m, content };
  });
  // Never publish a partially resolved group. Re-fold without any request.
  if (keys.length > 1 && (matches.size !== keys.length || bytes > groupLimit)) {
    return foldImages(messages, pins);
  }
  return next;
}
const hasImage = (m: Messages[number]) =>
  (m.role === "user" || m.role === "toolResult") &&
  typeof m.content !== "string" &&
  m.content.some((p) => p.type === "image");
// Pi's own notes, one for adjacent images, where it sends none.
function withoutImages(m: Messages[number], blocked: boolean) {
  if (
    (m.role !== "user" && m.role !== "toolResult") ||
    typeof m.content === "string"
  ) {
    return m;
  }
  const { content } = m;
  const text = blocked
    ? "Image reading is disabled."
    : `(${m.role === "user" ? "" : "tool "}image omitted: model does not support images)`;
  return {
    ...m,
    content: content.flatMap((part, i) =>
      part.type !== "image"
        ? [part]
        : content[i - 1]?.type === "image"
          ? []
          : [{ type: "text" as const, text }],
    ),
  };
}
export function displayText(id?: string) {
  return "Image sent to local display only." + (id ? ` Reference: ${id}` : "");
}
export function activeDisplay(
  messages: Messages,
  key: string,
  view: ReturnType<typeof readView>,
) {
  const source = view.rows.find(
    ({ original, message: m }) =>
      original &&
      m.role === "toolResult" &&
      !m.isError &&
      m.toolName === "bash" &&
      field(m.details, "piHandShow") === 1 &&
      field(m.details, "displayId") === key &&
      isDeepStrictEqual(m.content, [{ type: "text", text: displayText(key) }]),
  );
  return !!source && messages.some((m) => isDeepStrictEqual(m, source.message));
}
function apply(messages: Messages, ctx: ExtensionContext, p?: Pending) {
  const pins = restored(ctx, messages);
  if (!p) {
    return foldImages(messages, pins);
  }
  const manager = ctx.sessionManager;
  const view = readView(manager);
  const result = bashReceipt(manager, p, requestText(p.keys));
  const index = messages.findLastIndex((m) => m.role !== "system");
  const last = messages[index];
  if (
    !result ||
    last?.role !== "toolResult" ||
    !isDeepStrictEqual(result.result, last) ||
    !uniqueCall(view, p)
  ) {
    return foldImages(messages, pins);
  }
  const next = foldImages(messages, pins, p.keys);
  const key = p.keys[0] ?? "";
  const item = stores.get(manager)?.cache.get(key);
  if (
    item?.destination === p.destination &&
    activeDisplay(messages, key, view)
  ) {
    next[index] = { ...last, content: [...last.content, item.pic] };
  }
  return next;
}
function reply(text: string, isError = true) {
  return {
    content: [{ type: "text" as const, text }],
    details: undefined,
    isError,
  };
}
export function setupImageWindow(
  pi: ExtensionAPI,
  enabled: (ctx: ExtensionContext) => boolean,
) {
  const work = pendingWork<Pending>(pi);
  pi.on("model_select", work.expire);
  pi.on("session_start", (_, ctx) => {
    if (pi.getFlag("hand") === true) {
      stores.set(ctx.sessionManager, { available, cache: new Map() });
    }
  });
  pi.on("session_shutdown", (_, ctx) => {
    stores.delete(ctx.sessionManager);
  });
  const available = (ctx: ExtensionContext) =>
    enabled(ctx) &&
    ctx.isProjectTrusted() &&
    pi.getActiveTools().includes("bash") &&
    ctx.model?.input.includes("image") &&
    recallDestination(ctx);
  pi.on("context_with_system", ({ messages }, ctx) => {
    const p = work.take();
    const destination = available(ctx);
    if (!destination) {
      if (p && p.keys.length > 1) {
        ctx.abort();
        ctx.ui.notify("Image request permission changed.", "error");
      }
      return;
    }
    try {
      const valid =
        p &&
        p.destination === destination &&
        !p.signal?.aborted &&
        canPropose(pi, ctx);
      return { messages: apply(messages, ctx, valid ? p : undefined) };
    } catch {
      ctx.abort();
      ctx.ui.notify("Could not verify image projection.", "error");
      return undefined;
    }
  });
  return {
    offer: makeOffer(pi, work, available),
    sent: (messages: Messages, ctx: ExtensionContext) =>
      sentImages(pi, available, messages, ctx),
    correction(command: string, ctx: ExtensionContext) {
      const key = bareReference(command);
      if (key && available(ctx) && canPropose(pi, ctx)) {
        return reply(
          `Use pictx image ID [ID [ID]] for up to three distinct img- references or one show- reference. Run one command alone, not in parallel:\npictx image ${key}`,
        );
      }
      return undefined;
    },
  };
}
// For estimates: the same messages with the images that the next request would
// still hold, or undefined if the request itself would be refused.
function sentImages(
  pi: ExtensionAPI,
  available: Gate,
  messages: Messages,
  ctx: ExtensionContext,
) {
  if (!messages.some(hasImage)) {
    return messages;
  }
  try {
    const folded = available(ctx)
      ? foldImages(messages, restored(ctx, messages))
      : messages;
    const blocked = pi.getSettings().images?.blockImages === true;
    return blocked || !ctx.model?.input.includes("image")
      ? folded.map((m) => withoutImages(m, blocked))
      : folded;
  } catch {
    return undefined;
  }
}
// Syntax only: never resolve an ID or touch a pending offer for malformed input.
function bareReference(command: string) {
  const parts = command.split(/; */u);
  const bare =
    /^pictx (img-[0-9a-f]{20}-\d{1,10}|show-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4})$/u;
  return parts.every((part) => bare.test(part))
    ? parts[0]?.slice(6)
    : undefined;
}
function requested(command: string) {
  const keys = command.split(" ").slice(2);
  if (keys.length === 1 && /^show-[\da-f-]{18}$/u.test(keys[0] ?? "")) {
    return keys;
  }
  return keys.length <= 3 &&
    new Set(keys).size === keys.length &&
    keys.every((key) => /^img-[0-9a-f]{20}-\d+$/u.test(key))
    ? keys
    : [];
}
function expired(manager: Manager, key: string, destination: string) {
  return (
    key.startsWith("show-") &&
    stores.get(manager)?.cache.get(key)?.destination !== destination
  );
}
function makeOffer(
  pi: ExtensionAPI,
  work: ReturnType<typeof pendingWork<Pending>>,
  available: Gate,
) {
  const offer: Helper = async (command, call, ctx, signal) => {
    work.expire();
    const keys = requested(command);
    const [key] = keys;
    const destination = available(ctx),
      manager = ctx.sessionManager,
      leaf = manager.getLeafId();
    if (
      !destination ||
      !key ||
      !leaf ||
      signal?.aborted ||
      !canPropose(pi, ctx)
    ) {
      return reply("Image unavailable.");
    }
    const pending = {
      keys,
      command,
      call,
      leaf,
      session: manager.getSessionId(),
      destination,
      signal,
    };
    if (expired(manager, key, destination)) {
      return reply(
        "Displayed image expired. Show the original file again if available.",
      );
    }
    if (!uniqueCall(readView(manager), pending)) {
      return reply("Run one pictx image command alone, not in parallel.");
    }
    work.store(pending);
    return reply(requestText(keys), false);
  };
  return offer;
}
