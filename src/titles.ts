import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";

const marker = "pi-hand:auto-title";

// Ownership follows a specific name entry, not its text. Even a same-text
// manual rename (or an explicit clear) supersedes our marker.
function managed(manager: ExtensionContext["sessionManager"]) {
  const entries = manager.getEntries();
  const index = entries.findLastIndex((e) => e.type === "session_info");
  if (index < 0) return true;
  const next = entries[index + 1];
  return (
    next?.type === "custom" &&
    next.customType === marker &&
    next.parentId === entries[index]!.id
  );
}

export function setupTitles(pi: ExtensionAPI) {
  let session: string | undefined;
  let suggestion: string | undefined;
  let eligible: (() => boolean) | undefined;
  pi.on("session_start", () => {
    eligible = undefined;
    session = suggestion = undefined;
  });
  // Pi resolves prompt overrides after before_agent_start. Filter only the
  // request copy, including historical declarations replayed on resume.
  pi.on("context_with_system", ({ messages }, ctx) => {
    if (!eligible) return;
    if (
      session === ctx.sessionManager.getSessionId() &&
      eligible() &&
      managed(ctx.sessionManager)
    )
      return;
    return {
      messages: messages.map((message) => {
        if (message.role !== "system" || !message.toolsAdded) return message;
        return {
          ...message,
          toolsAdded: message.toolsAdded.map((tool) => {
            const schema = tool.parameters;
            if (
              tool.name !== "bash" ||
              !("properties" in schema) ||
              !schema.properties ||
              typeof schema.properties !== "object" ||
              !("sessionTitle" in schema.properties)
            )
              return tool;
            const properties: Record<string, unknown> = {
              ...schema.properties,
            };
            delete properties.sessionTitle;
            return { ...tool, parameters: { ...tool.parameters, properties } };
          }),
        };
      }),
    };
  });
  pi.on("tool_result", (event) => {
    if (
      !session ||
      !eligible?.() ||
      event.toolName !== "bash" ||
      event.isError ||
      event.parentToolCallId
    )
      return;
    const title = event.input.sessionTitle;
    if (
      typeof title === "string" &&
      !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(title) &&
      [...title].length <= 60 &&
      /[\p{L}\p{N}]/u.test(title)
    )
      suggestion = title.trim().replace(/\s+/gu, " ");
  });
  pi.on("agent_settled", ({ aborted }, ctx) => {
    const title = suggestion;
    const manager = ctx.sessionManager;
    suggestion = undefined;
    if (
      !title ||
      aborted ||
      session !== manager.getSessionId() ||
      !ctx.isProjectTrusted() ||
      title === manager.getSessionName() ||
      !managed(manager)
    )
      return;
    // A synchronous session_info_changed listener may append its own name,
    // even with identical text. Claim only a single, uncontested append.
    const count = manager.getEntries().length;
    pi.setSessionName(title);
    const entries = manager.getEntries();
    const entry = entries[count];
    if (
      entries.length === count + 1 &&
      entry?.type === "session_info" &&
      entry.name === title &&
      session === manager.getSessionId()
    )
      pi.appendEntry(marker, {});
  });
  return (ctx: ExtensionContext, allowed: () => boolean) => {
    eligible = allowed;
    suggestion = undefined;
    session =
      ctx.mode === "rpc" &&
      ctx.isProjectTrusted() &&
      ctx.sessionManager.getSessionFile() &&
      eligible() &&
      managed(ctx.sessionManager)
        ? ctx.sessionManager.getSessionId()
        : undefined;
  };
}
