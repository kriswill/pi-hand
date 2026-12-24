// Loaded only by the live dev RPC launcher, never by extension discovery or a release.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { driver } from "../dev/driver.ts";
import { resolve } from "node:path";
import { devCheckpoints } from "../dev/checkpoint-default.ts";
import { installGuide } from "../dev/inline-guide.ts";
import { contextWorkspace } from "../dev/context-workspace.ts";
import { setupStandalone } from "../src/standalone.ts";

export default function devProfile(pi: ExtensionAPI) {
  const root = resolve(import.meta.dirname, "..");
  // Registered in every branch: the client always sends it, applied or not.
  pi.registerFlag("standalone-hand-settings", {
    type: "string",
    description: "Pinned configuration files, set by the checkout launcher",
  });
  if (typeof Bun === "undefined" || process.cwd() !== root) {
    setupStandalone(pi, true);
    return;
  }
  devCheckpoints(pi, root, () => installProfile(pi, root));
}
function installProfile(pi: ExtensionAPI, root: string) {
  if (process.platform === "win32") {
    setupStandalone(pi, true);
    return;
  }
  let instance: ReturnType<typeof driver> | undefined;
  pi.on("session_shutdown", async () => {
    await instance?.stop();
  });
  setupStandalone(pi, true, {
    prefix: "pi-hand:drive",
    hint: 'Development UI: Bash pi-hand:drive {"start":true} opens a disposable offline child. Use {"present":true} instead to show the user a live walkthrough. Use {"note":{"text":"Short explanation","target":"visible label"}} for a caption; add "at":"bottom-right" for a corner bubble. Clears on next action. During a presentation ask for explicit feedback via {"ask":{"text":"Which layout?","choices":["First","Second"]}} or omit choices for free text. Use {"screenshot":"presentation"} for the visible composed preview, or {"screenshot":"question"} for the last blank feedback form after ask, without user input. One JSON action per call: {"submit":"hello"}, {"type":"/"}, {"key":"Enter"}, {"wait":"text"}, {"click":"label"}, {"observe":true}, {"screenshot":true}, {"stop":true}. See docs/DEVELOPMENT.md. Synthetic data only.',
    guide: installGuide,
    workspace: contextWorkspace,
    enabled: (ctx) =>
      ctx.cwd === root &&
      ctx.sessionManager.getCwd() === root &&
      ctx.sessionManager.getHeader()?.cwd === root,
    async run(input, ctx, signal) {
      try {
        instance ??= (await import("../dev/driver.ts")).driver();
        const { text, image } = await instance.run(input, ctx.ui, signal);
        return {
          content: [{ type: "text", text }, ...(image ? [image] : [])],
          details: undefined,
        };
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
