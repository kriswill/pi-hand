import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
// Separate probe for a native command-context path, not an experiment command.
export default function probe(pi: ExtensionAPI) {
  pi.registerCommand("test-checkpoint-tree", {
    handler: async (_, ctx) => {
      const target = ctx.sessionManager
        .getBranch()
        .find((e) => e.type === "message" && e.message.role === "user");
      if (
        !target ||
        ctx.model?.provider !== "localtest" ||
        !/^http:\/\/127\.0\.0\.1:\d+\/v1$/u.test(ctx.model.baseUrl)
      ) {
        throw Error("Expected synthetic branch");
      }
      const before = ctx.sessionManager.getLeafId();
      const result = await ctx.navigateTree(target.id, { summarize: true });
      if (result.cancelled && ctx.sessionManager.getLeafId() === before) {
        ctx.ui.notify("Tree summary cancelled", "info");
      }
    },
  });
}
