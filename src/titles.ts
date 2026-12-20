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
  pi.on("tool_result", (event) => {
    if (
      !session ||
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
    pi.setSessionName(title);
    pi.appendEntry(marker, {});
  });
  return (ctx: ExtensionContext, eligible: boolean) => {
    suggestion = undefined;
    session =
      eligible && managed(ctx.sessionManager)
        ? ctx.sessionManager.getSessionId()
        : undefined;
    return !!session;
  };
}
