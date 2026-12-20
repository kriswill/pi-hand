import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { isDeepStrictEqual } from "node:util";
import type { readView } from "./projection.ts";

type View = ReturnType<typeof readView>;
export type BashCall = {
  session: string;
  leaf: string;
  call: string;
  command: string;
};

export function uniqueCall(
  view: View,
  p: Pick<BashCall, "leaf" | "call" | "command">,
) {
  const row = view.rows.find((r) => r.id === p.leaf);
  if (
    !row?.original ||
    row.message.role !== "assistant" ||
    row.message.stopReason !== "toolUse"
  ) {
    return false;
  }
  const calls = row.message.content.filter((c) => c.type === "toolCall");
  const [call] = calls;
  if (
    !call ||
    calls.length !== 1 ||
    call.id !== p.call ||
    call.name !== "bash" ||
    call.arguments.command !== p.command
  ) {
    return false;
  }
  return !view.rows.some(
    (r) =>
      r.id !== p.leaf &&
      r.message.role === "assistant" &&
      r.message.content.some((c) => c.type === "toolCall" && c.id === p.call),
  );
}

// Structural evidence only. Each consumer must recheck its live permissions,
// projection, cancellation and retry rules before acting on this result.
export function bashReceipt(
  manager: ExtensionContext["sessionManager"],
  p: BashCall,
  text: string,
) {
  if (manager.getSessionId() !== p.session) {
    return;
  }
  const leaf = manager.getBranch().at(-1);
  if (
    leaf?.type !== "message" ||
    leaf.id !== manager.getLeafId() ||
    leaf.parentId !== p.leaf
  ) {
    return;
  }
  const result = leaf.message;
  if (
    result.role !== "toolResult" ||
    result.toolCallId !== p.call ||
    result.toolName !== "bash" ||
    result.isError !== false ||
    !isDeepStrictEqual(result.content, [{ type: "text", text }])
  ) {
    return;
  }
  return { id: leaf.id, result };
}
