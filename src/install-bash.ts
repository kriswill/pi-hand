// Puts our own Bash, with what this session offers in it, in the place of Pi's.
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { registerBash } from "./bash.ts";
import { clientAttached } from "./client-channel.ts";
import { discovery } from "./context/pictx.ts";
import { simpleAccess } from "./context/simple.ts";
import type { Profile } from "./index.ts";
import type { activity } from "./tool-view.ts";

export function questions(
  { pi, standalone, state, enabled }: Profile,
  ctx: ExtensionContext,
) {
  return (
    standalone &&
    enabled() &&
    state.installed &&
    clientAttached(pi, ctx) &&
    ctx.hasUI &&
    ctx.isProjectTrusted() &&
    pi.getActiveTools().includes("bash")
  );
}
/** Whether the tool names `pictx drop` and `pictx keep`: only where such an edit applies. */
export const offersPrevious = (
  { selective, automatic, advertise }: Profile,
  ctx: ExtensionContext,
  // Whether the session has our own prompt.
  prompted: boolean,
) =>
  prompted &&
  selective() &&
  automatic() &&
  advertise(ctx).edit &&
  ctx.isProjectTrusted();
export function installBash(
  profile: Profile,
  ctx: ExtensionContext,
  compact: ReturnType<typeof activity> | undefined,
  canReload: (ctx: ExtensionContext) => boolean,
) {
  const { pi, state, feedback, writes, proposals, reads, recall } = profile;
  const { proactive, monitor, permitted } = profile;
  const helper = discovery(
    pi,
    writes() ? proposals.offer : undefined,
    reads() ? recall : undefined,
    proactive() ? monitor.reviewed : undefined,
    (current) => !writes() || !permitted(current) || proposals.declined(),
    profile.images,
    (current) => simpleAccess(profile, current),
    state.preview,
  );
  return registerBash(
    pi,
    ctx.cwd,
    compact,
    feedback.completed,
    profile.workspace?.route(helper, proposals.offer) ?? helper,
    profile.dev ? canReload : undefined,
    profile.extra,
    profile.standalone ? (current) => questions(profile, current) : undefined,
    profile.simple(),
    profile.selective() ? profile.previous : undefined,
  );
}
