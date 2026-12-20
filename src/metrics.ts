import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { branchStats, Run } from "./accounting.ts";
import { contextLabel } from "./profile.ts";

export function setupMetrics(pi: ExtensionAPI, enabled: () => boolean) {
  let run: Run | undefined;
  const reset = () => {
    run = undefined;
  };
  pi.on("session_start", reset);
  pi.on("session_tree", reset);
  pi.on("agent_start", () => {
    if (enabled() && !run?.active) {
      run = new Run();
    }
  });
  pi.on("message_end", ({ message }) => {
    if (run?.active) {
      run.record(message);
    }
  });
  pi.on("session_compact", ({ compactionEntry }) => {
    if (run?.active) {
      run.totals.auxiliary(compactionEntry.usage);
    }
  });
  pi.on("agent_settled", ({ aborted }) => {
    if (run?.active) {
      run.settle(aborted);
    }
  });
  return (ctx: ExtensionContext) => {
    const { session, last } = branchStats(ctx.sessionManager.getBranch());
    return [
      `pi-hand stats · ${contextLabel(ctx.getContextUsage())}`,
      last?.describe("Last call") ?? "Last call · none",
      run?.describe() ?? "Run · not observed",
      session.describe("Session branch"),
    ].join("\n");
  };
}
