import { present } from "./values.ts";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import type {
  ExtensionAPI,
  ContextWithSystemEvent,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";

const marker = "pi-hand:auto-title";

// Ownership follows a specific name entry, not its text. Even a same-text
// manual rename (or an explicit clear) supersedes our marker.
function managed(manager: ExtensionContext["sessionManager"]) {
  const entries = manager.getEntries();
  const index = entries.findLastIndex((e) => e.type === "session_info");
  if (index < 0) {
    return true;
  }
  const next = entries[index + 1];
  return (
    next?.type === "custom" &&
    next.customType === marker &&
    next.parentId === present(entries[index]).id
  );
}

export function setupTitles(pi: ExtensionAPI, installed: () => boolean) {
  const state: TitleState = {};
  const reset = () => {
    state.eligible = undefined;
    state.session = state.suggestion = undefined;
  };
  pi.on("session_start", async ({ reason, previousSessionFile }, ctx) => {
    reset();
    if (reason === "fork" && ctx.mode === "rpc" && previousSessionFile) {
      // Without a name of its own, the fork keeps the one that was copied.
      await nameFork(pi, previousSessionFile, ctx).catch(() => {});
    }
  });
  pi.on("before_agent_start", reset);
  // Pi resolves prompt overrides after before_agent_start. Filter only the
  // active declaration if a late override or missing setup requires it.
  // Leave superseded declarations intact for providers with in-place updates.
  pi.on("context_with_system", ({ messages }, ctx) => {
    if (!installed()) {
      return;
    }
    if (
      state.session === ctx.sessionManager.getSessionId() &&
      state.eligible?.() &&
      managed(ctx.sessionManager)
    ) {
      return;
    }
    return withoutTitle(messages);
  });
  observeTitles(pi, state);
  return (ctx: ExtensionContext, allowed: () => boolean) => {
    state.eligible = allowed;
    state.suggestion = undefined;
    state.session =
      ctx.mode === "rpc" &&
      ctx.isProjectTrusted() &&
      ctx.sessionManager.getSessionFile() &&
      allowed() &&
      managed(ctx.sessionManager)
        ? ctx.sessionManager.getSessionId()
        : undefined;
    return !!state.session;
  };
}

function withoutTitle(messages: ContextWithSystemEvent["messages"]) {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = present(messages[i]);
    if (message.role !== "system") {
      continue;
    }
    const tool = message.toolsAdded?.find((t) => t.name === "bash");
    if (!tool) {
      if (message.toolsRemoved?.some((t) => t.name === "bash")) {
        return;
      }
      continue;
    }
    const schema = tool.parameters;
    if (
      !("properties" in schema) ||
      !schema.properties ||
      typeof schema.properties !== "object" ||
      !("sessionTitle" in schema.properties)
    ) {
      return;
    }
    const properties: { sessionTitle?: unknown } = { ...schema.properties };
    delete properties.sessionTitle;
    const toolsAdded = message.toolsAdded?.map((t) =>
      t === tool ? { ...tool, parameters: { ...schema, properties } } : t,
    );
    return { messages: messages.with(i, { ...message, toolsAdded }) };
  }
  return undefined;
}
type TitleState = {
  session?: string;
  suggestion?: string;
  eligible?: () => boolean;
};
function observeTitles(pi: ExtensionAPI, state: TitleState) {
  pi.on("tool_result", (event) => {
    if (
      !state.session ||
      !state.eligible?.() ||
      event.toolName !== "bash" ||
      event.isError ||
      event.parentToolCallId
    ) {
      return;
    }
    const title = event.input.sessionTitle;
    if (
      typeof title === "string" &&
      !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(title) &&
      Array.from(title).length <= 60 &&
      /[\p{L}\p{N}]/u.test(title)
    ) {
      state.suggestion = title.trim().replaceAll(/\s+/gu, " ");
    }
  });
  pi.on("agent_settled", ({ aborted }, ctx) => {
    const title = state.suggestion;
    const manager = ctx.sessionManager;
    state.suggestion = undefined;
    if (
      !title ||
      aborted ||
      state.session !== manager.getSessionId() ||
      !ctx.isProjectTrusted() ||
      title === manager.getSessionName() ||
      !managed(manager)
    ) {
      return;
    }
    setName(pi, manager, title);
  });
}

// Set a name that the model may change later.
function setName(
  pi: ExtensionAPI,
  manager: ExtensionContext["sessionManager"],
  title: string,
) {
  // A synchronous session_info_changed listener may append its own name,
  // even with identical text. Claim only a single, uncontested append.
  const id = manager.getSessionId();
  const count = manager.getEntries().length;
  pi.setSessionName(title);
  const entries = manager.getEntries();
  const entry = entries[count];
  if (
    entries.length === count + 1 &&
    entry?.type === "session_info" &&
    entry.name === title &&
    id === manager.getSessionId()
  ) {
    pi.appendEntry(marker, {});
  }
}

// The original decides, not the copy: a fork before the prompt that led to the
// name holds neither the name nor who gave it.
async function nameFork(
  pi: ExtensionAPI,
  file: string,
  { cwd, sessionManager: manager }: ExtensionContext,
) {
  const original = SessionManager.open(file);
  const name = original.getSessionName();
  if (!name) {
    return;
  }
  const count = manager.getEntries().length;
  const sessions = await SessionManager.list(cwd, manager.getSessionDir());
  if (
    manager
      .getEntries()
      .slice(count)
      .some((e) => e.type === "session_info")
  ) {
    return; // Another extension was faster.
  }
  const taken = new Set(sessions.map((s) => s.name));
  const base = name.replace(/ · fork \d+$/u, "");
  let n = 1;
  while (taken.has(`${base} · fork ${n}`)) {
    n++;
  }
  const title = `${base} · fork ${n}`;
  if (managed(original)) {
    setName(pi, manager, title);
  } else {
    pi.setSessionName(title);
  }
}
