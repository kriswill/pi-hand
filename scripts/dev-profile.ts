// Loaded only by the live dev RPC launcher, never by extension discovery or a release.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { driver } from "../dev/driver.ts";
import { resolve } from "node:path";
import { setupStandalone } from "../src/standalone.ts";

export default function devProfile(pi: ExtensionAPI) {
  const root = resolve(import.meta.dirname, "..");
  if (
    process.platform === "win32" ||
    typeof Bun === "undefined" ||
    process.cwd() !== root
  ) {
    setupStandalone(pi, true);
    return;
  }
  let instance: ReturnType<typeof driver> | undefined;
  pi.on("session_shutdown", async () => {
    await instance?.stop();
  });
  setupStandalone(pi, true, {
    prefix: "pi-hand:drive",
    hint: 'Development UI: Bash pi-hand:drive {"start":true} opens a disposable offline child. One JSON action per call: {"submit":"hello"}, {"type":"/"}, {"key":"Enter"}, {"wait":"text"}, {"click":"label"}, {"observe":true}, {"screenshot":true}, {"stop":true}. See docs/DEVELOPMENT.md. Synthetic data only.',
    enabled: (ctx) =>
      ctx.cwd === root &&
      ctx.sessionManager.getCwd() === root &&
      ctx.sessionManager.getHeader()?.cwd === root,
    async run(input, _ctx, signal) {
      try {
        instance ??= (await import("../dev/driver.ts")).driver();
        const { text, image } = await instance.run(input, signal);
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
