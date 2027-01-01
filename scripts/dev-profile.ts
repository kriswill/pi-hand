// Loaded only by the live dev RPC launcher, never by extension discovery or a release.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { ImageContent } from "@earendil-works/pi-ai";
import type { driver } from "../dev/driver.ts";
import type { terminals } from "../dev/blootty.ts";
import { resolve } from "node:path";
import { devCheckpoints } from "../dev/checkpoint-default.ts";
import { contextWorkspace } from "../dev/context-workspace.ts";
import { setupStandalone } from "../src/standalone.ts";
import { developmentHint } from "../src/prompt.ts";

export default function devProfile(pi: ExtensionAPI) {
  const root = resolve(import.meta.dirname, "..");
  if (typeof Bun === "undefined" || process.cwd() !== root) {
    setupStandalone(pi, true);
    return;
  }
  devCheckpoints(pi, root, () => installProfile(pi, root));
}
function result({ text, image }: { text: string; image?: ImageContent }) {
  return {
    content: [{ type: "text" as const, text }, ...(image ? [image] : [])],
    details: undefined,
  };
}
function installProfile(pi: ExtensionAPI, root: string) {
  if (process.platform === "win32") {
    setupStandalone(pi, true);
    return;
  }
  let instance: ReturnType<typeof driver> | undefined;
  let tty: ReturnType<typeof terminals> | undefined;
  pi.on("session_shutdown", async () => {
    await Promise.all([instance?.stop(), tty?.stop()]);
  });
  setupStandalone(pi, true, {
    names: ["pi-hand:drive", "pi-hand:tty"],
    hint: developmentHint,
    workspace: contextWorkspace,
    enabled: (ctx) =>
      ctx.cwd === root &&
      ctx.sessionManager.getCwd() === root &&
      ctx.sessionManager.getHeader()?.cwd === root,
    async run(name, input, ctx, signal) {
      try {
        if (name === "pi-hand:tty") {
          tty ??= (await import("../dev/blootty.ts")).terminals(root);
          return result(await tty.run(input, signal));
        }
        instance ??= (await import("../dev/driver.ts")).driver();
        return result(await instance.run(input, ctx.ui, signal));
      } catch (error) {
        return {
          content: [{ type: "text", text: String(error) }],
          isError: true,
          details: undefined,
        };
      }
    },
  });
}
