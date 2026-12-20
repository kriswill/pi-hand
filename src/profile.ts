/** Keep this prefix stable. Project instructions and skills belong to Pi's own sections. */
const instructions = [
  "Use the shell and local documentation to discover what you need.",
  "Follow project instructions and respect the scope of the task. Inspect before changing; preserve unrelated work.",
  "Verify results. Give brief progress updates for substantial work and distinguish observations from assumptions.",
  "Report what changed, what you checked, and what remains unresolved.",
].join("\n");

export const PREAMBLE = `You are a coding agent running in Pi with the pi-hand profile. ${instructions}`;
export const STANDALONE_PREAMBLE = `You are a coding agent running in pi-hand, a terminal harness built on Pi. ${instructions}`;

/** Restrict only: never turn on a tool the caller did not select. */
export function shellOnly(names: ReadonlyArray<string>): Array<string> {
  return names.includes("bash") ? ["bash"] : [];
}

export function contextLabel(usage?: {
  tokens: number | null;
  contextWindow: number;
}): string {
  if (
    usage === null ||
    usage === undefined ||
    usage.tokens === null ||
    usage.tokens === undefined ||
    usage.contextWindow <= 0
  ) {
    return "context unknown";
  }
  return `context ${usage.tokens}/${usage.contextWindow} tokens`;
}
