/** Keep this prefix stable. Project instructions and skills belong to Pi's own sections. */
export const PREAMBLE = [
  "You are a coding agent working in a terminal. Use the shell and local documentation to discover what you need.",
  "Follow project instructions and respect the scope of the task. Inspect before changing; preserve unrelated work.",
  "Verify results. Give brief progress updates for substantial work and distinguish observations from assumptions.",
  "Report what changed, what you checked, and what remains unresolved.",
].join("\n");

/** Restrict only: never turn on a tool the caller did not select. */
export function shellOnly(names: readonly string[]): string[] {
  return names.includes("bash") ? ["bash"] : [];
}

export function contextLabel(usage?: {
  tokens: number | null;
  contextWindow: number;
}): string {
  if (usage == null || usage.tokens == null || usage.contextWindow <= 0)
    return "context unknown";
  return `context ${usage.tokens}/${usage.contextWindow} tokens`;
}
