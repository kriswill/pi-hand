import { clientAttached } from "../client-channel.ts";
import { promptsWait } from "../hold.ts";
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";

// Discovery can precede resolution of the final system prompt. Never cache its
// answer as permission to act: other extensions may replace that prompt.
export function contextCapabilities(
  pi: ExtensionAPI,
  standalone: boolean,
  enabled: () => boolean,
  pictx: () => boolean,
  policy: (ctx: ExtensionContext) => boolean,
) {
  pi.registerFlag("hand-simple-context", {
    type: "boolean",
    default: false,
    description:
      "Compatibility flag: evidence-first pictx is already the default",
  });
  const reads = () =>
    writable() && (proactive() || pi.getFlag("hand-recall") === true);
  const proactive = () => enabled() && !pictx();
  const automatic = () =>
    proactive() && pi.getFlag("hand-confirm-edits") !== true;
  // The model judges each large output when it arrives.
  const selective = () =>
    proactive() && pi.getFlag("hand-strategy") === "selective";
  const writable = () => enabled() && pi.getFlag("hand-read-only") !== true;
  const writes = () =>
    writable() && (proactive() || pi.getFlag("hand-proposals") === true);
  const batches = () => proactive() || pi.getFlag("hand-batch") === true;
  // Raw RPC reports hasUI even when nobody handles dialog requests.
  const interactive = (ctx: ExtensionContext) =>
    ctx.hasUI &&
    (ctx.mode !== "rpc" || (standalone && pi.getFlag("hand-client") === true));
  const permitted = (ctx: ExtensionContext) =>
    pictx() || (interactive(ctx) && policy(ctx));
  function advertise(ctx: ExtensionContext) {
    const available = pictx() || interactive(ctx);
    return {
      edit: available && writes(),
      recall: available && reads(),
      images: !!ctx.model?.input.includes("image"),
    };
  }
  return {
    simple: proactive,
    proactive,
    automatic,
    selective,
    writes,
    reads,
    batches,
    advertise,
    permitted,
  };
}

// A saved session of the live source launcher. Installed clients never pass dev.
export function sourceSession(
  pi: ExtensionAPI,
  source: boolean,
  installed: () => boolean,
) {
  return (ctx: ExtensionContext) =>
    source &&
    installed() &&
    clientAttached(pi, ctx) &&
    ctx.isProjectTrusted() &&
    !!ctx.sessionManager.getSessionFile() &&
    pi.getActiveTools().includes("bash");
}

// Re-evaluate at every offer and commit, including after an approval dialog.
export function liveContext(pi: ExtensionAPI, ctx: ExtensionContext) {
  return (
    ctx.isProjectTrusted() &&
    pi.getActiveTools().includes("bash") &&
    !ctx.signal?.aborted &&
    !promptsWait(pi, ctx)
  );
}
export function canPropose(pi: ExtensionAPI, ctx: ExtensionContext) {
  return ctx.hasUI && liveContext(pi, ctx);
}
