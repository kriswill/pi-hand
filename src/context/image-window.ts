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
import { activeDecisions, readView } from "./projection.ts";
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
  key: string;
  destination: string;
  signal?: AbortSignal;
};
const receipt =
  "Image requested for this call only. No pixels stored in this receipt.";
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
function restored(ctx: ExtensionContext) {
  const pins = new Map<string, Set<number>>();
  const manager = ctx.sessionManager;
  const restores = activeDecisions(manager).filter(
    ({ data }) => field(data, "v") === 4 && field(data, "omit") === false,
  );
  if (!restores.length) {
    return pins;
  }
  // Match a restore to the original source, then key the pin by what the
  // request actually contains after applying any sibling omissions.
  const { rows, images } = readView(manager);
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
  key?: string,
) {
  const latest = messages.findLastIndex((m) => m.role === "user");
  const end = messages.findLastIndex(
    (m, i) => i < latest && m.role === "assistant" && m.stopReason === "stop",
  );
  let used = false;
  return messages.map((m, i) => {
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
      if (!used && key === ref) {
        used = true;
        return part;
      }
      return { type: "text" as const, text: `[Image evicted: ${ref}]` };
    });
    return { ...m, content };
  });
}
function activeDisplay(messages: Messages, key: string) {
  return messages.some(
    (m) =>
      m.role === "toolResult" &&
      !m.isError &&
      field(m.details, "piHandShow") === 1 &&
      field(m.details, "displayId") === key,
  );
}
function apply(messages: Messages, ctx: ExtensionContext, p?: Pending) {
  const pins = restored(ctx);
  if (!p) {
    return foldImages(messages, pins);
  }
  const manager = ctx.sessionManager;
  const result = bashReceipt(manager, p, receipt);
  const index = messages.findLastIndex((m) => m.role !== "system");
  const last = messages[index];
  if (
    !result ||
    last?.role !== "toolResult" ||
    !isDeepStrictEqual(result.result, last) ||
    !uniqueCall(readView(manager), p)
  ) {
    return foldImages(messages, pins);
  }
  const next = foldImages(messages, pins, p.key);
  const item = stores.get(manager)?.cache.get(p.key);
  if (item?.destination === p.destination && activeDisplay(messages, p.key)) {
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
  return makeOffer(pi, work, available);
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
    const key = /^pictx image (img-[0-9a-f]{20}-\d+|show-[\da-f-]{18})$/u.exec(
      command,
    )?.[1];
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
      key,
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
      return reply("Request one image alone.");
    }
    work.store(pending);
    return reply(receipt, false);
  };
  return offer;
}
