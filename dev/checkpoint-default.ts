// Only the source launcher's RPC entry imports this policy. Session content
// and checkpoint tags cannot activate it in an installed profile.
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { setupCheckpoints } from "./working-checkpoint.ts";

export function devCheckpoints(
  pi: ExtensionAPI,
  root: string,
  install: () => void,
) {
  if (process.env.PI_HAND_DEV_CHECKPOINTS === "0") {
    install();
    return;
  }
  const selected = (ctx: ExtensionContext) =>
    ctx.mode === "rpc" &&
    ctx.isProjectTrusted() &&
    ctx.cwd === root &&
    ctx.sessionManager.getCwd() === root &&
    ctx.sessionManager.getHeader()?.cwd === root &&
    !!ctx.sessionManager.getSessionFile() &&
    pi.getFlag("standalone-hand") === true &&
    pi.getFlag("standalone-hand-client") === true &&
    !pi.getFlag("standalone-hand-pictx");
  setupCheckpoints(pi, selected, selected, install);
}
