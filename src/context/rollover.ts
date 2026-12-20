import { present, field } from "../values.ts";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { estimateTokens } from "@earendil-works/pi-coding-agent";
import type {
  ContextEvent,
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";

function stop(ctx: ExtensionContext, reason: string) {
  ctx.abort();
  ctx.ui.notify(
    `Context stopped: ${reason}. Review the session; resume on a larger model or start a new session with unresolved instructions.`,
    "error",
  );
}

type Message = ContextEvent["messages"][number];
type User = Extract<Message, { role: "user" }>;
const kind = "pi-hand:rollover";
const abandoned = "pi-hand:rollover-cancelled";
const fail = (): never => {
  throw new Error("protected user history cannot be verified");
};
const digest = (users: Array<User>) =>
  createHash("sha256").update(JSON.stringify(users)).digest("hex");

// Record intent *before* Pi writes its checkpoint. Even a branch ending at the
// checkpoint (before session_compact) has everything needed for verification.
function protectedUsers(ctx: ExtensionContext) {
  const manager = ctx.sessionManager;
  const branch = manager.getBranch();
  const cut = branch.findLastIndex((e) => e.type === "compaction");
  const visible = manager
    .buildSessionProjection()
    .entries.flatMap(({ sourceEntry, messages }) =>
      messages.flatMap((m) =>
        m.role === "user" ? [{ id: sourceEntry.id, message: m }] : [],
      ),
    );
  const missing: typeof visible = [];
  if (cut < 0) {
    return { missing, visible };
  }
  const marker = branch
    .slice(0, cut)
    .findLast(
      (e) =>
        e.type === "compaction" ||
        (e.type === "custom" &&
          (e.customType === kind || e.customType === abandoned)),
    );
  if (marker?.type !== "custom" || marker.customType === abandoned) {
    return { missing, visible };
  }
  const originals = verifyOriginals(
    branch,
    cut,
    branch.indexOf(marker),
    marker.data,
  );
  const retained = new Set(visible.map((u) => u.id));
  const omitted = originals.filter((u) => !retained.has(u.id));
  if (
    !isDeepStrictEqual(
      [...omitted, ...visible].slice(0, originals.length),
      originals,
    )
  ) {
    fail();
  }
  return { missing: omitted, visible };
}

function verifyOriginals(
  branch: ReturnType<ExtensionContext["sessionManager"]["getBranch"]>,
  cut: number,
  index: number,
  marker: unknown,
) {
  const data = {
    v: field(marker, "v"),
    ids: field(marker, "ids"),
    digest: field(marker, "digest"),
  };
  if (
    data.v !== 1 ||
    !Array.isArray(data.ids) ||
    !data.ids.every((id): id is string => typeof id === "string")
  ) {
    return fail();
  }
  const ids = new Set(data.ids);
  const source = branch.slice(0, index);
  const originals = source.flatMap((e) => {
    if (!ids.has(e.id)) {
      return [];
    }
    if (e.type !== "message" || e.message.role !== "user") {
      return fail();
    }
    return [{ id: e.id, message: e.message }];
  });
  if (
    !isDeepStrictEqual(
      originals.map((u) => u.id),
      data.ids,
    ) ||
    ids.size !== data.ids.length ||
    digest(originals.map((u) => u.message)) !== data.digest ||
    branch.some((e) => e.type === "context_edit" && ids.has(e.targetId)) ||
    branch
      .slice(source.length, cut)
      .some((e) => e.type === "message" && e.message.role === "user")
  ) {
    fail();
  }
  return originals;
}
function fits(ctx: ExtensionContext, messages: Array<Message>) {
  const model = ctx.model;
  if (!model?.contextWindow) {
    return false;
  }
  const input = messages.reduce(
    (sum, m) => sum + estimateTokens(m),
    Math.ceil(ctx.getSystemPrompt().length / 4),
  );
  return (
    input <
    model.contextWindow -
      Math.min(model.maxTokens, Math.floor(model.contextWindow / 2))
  );
}

export function setupRollover(pi: ExtensionAPI, active: () => boolean) {
  function retire(ctx: ExtensionContext) {
    const last = ctx.sessionManager
      .getBranch()
      .findLast(
        (e) =>
          e.type === "compaction" ||
          (e.type === "custom" &&
            (e.customType === kind || e.customType === abandoned)),
      );
    if (last?.type === "custom" && last.customType === kind) {
      pi.appendEntry(abandoned, { v: 1 });
    }
  }
  pi.on("session_compact_failed", (_, ctx) => {
    if (active()) {
      retire(ctx);
    }
  });
  pi.on("session_before_compact", (event, ctx) => {
    if (!active()) {
      return;
    }
    // Also cover a restart after intent but before Pi could report cancellation.
    if (event.reason === "manual") {
      retire(ctx);
      return;
    }
    try {
      const { missing, visible } = protectedUsers(ctx);
      const users = [...missing, ...visible];
      if (
        !fits(
          ctx,
          users.map((u) => u.message),
        )
      ) {
        stop(ctx, "protected input exceeds the estimated context budget");
        return { cancel: true };
      }
      pi.appendEntry(kind, {
        v: 1,
        ids: users.map((u) => u.id),
        digest: digest(users.map((u) => u.message)),
      });
    } catch {
      stop(ctx, "cannot identify protected input");
      return { cancel: true };
    }
    return undefined;
  });
  restoreProtected(pi, active);
}
function restoreProtected(pi: ExtensionAPI, active: () => boolean) {
  pi.on("context", ({ messages }, ctx) => {
    if (!active()) {
      return;
    }
    try {
      const { missing, visible } = protectedUsers(ctx);
      if (
        !isDeepStrictEqual(
          visible.map((u) => u.message),
          messages.filter((m) => m.role === "user"),
        )
      ) {
        fail();
      }
      const carry = missing.map((u) => u.message);
      const users = [...carry, ...visible.map((u) => u.message)];
      if (!fits(ctx, users)) {
        return stop(
          ctx,
          "protected input exceeds the estimated context budget",
        );
      }
      if (!carry.length) {
        return;
      }
      if (messages[0]?.role !== "compactionSummary") {
        fail();
      }
      const next = [
        present(messages[0]),
        ...structuredClone(carry),
        ...messages.slice(1),
      ];
      if (!fits(ctx, next)) {
        return stop(
          ctx,
          "protected history plus checkpoint exceeds the estimated context budget",
        );
      }
      return { messages: next };
    } catch {
      stop(ctx, "cannot verify protected user history");
    }
  });
}
