import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { clientAttached, publish } from "./client-channel.ts";

// The standalone client can take waiting prompts out of Pi's queue, for the
// user to review. They still wait, but Pi no longer counts them. So the client
// takes a hold here first, and releases it when it has none left.
//
// A hold only ever adds to what Pi says. Releasing one needs its token, which
// only the client that took it knows, so nobody can lift a rule by typing.
type Holds = { readonly open: Set<string>; readonly ended: Set<string> };
const holds = new WeakMap<ExtensionAPI, Holds>();

// The one answer for every rule that depends on waiting prompts.
export function promptsWait(pi: ExtensionAPI, ctx: ExtensionContext) {
  return ctx.hasPendingMessages() || !!holds.get(pi)?.open.size;
}
// Prompts can also wait in an idle session, after a Stop. They were written for
// the context as it is, so changes to it wait until they are sent or removed.
export function whyBusy(
  pi: ExtensionAPI,
  ctx: ExtensionContext,
  running: string,
) {
  return ctx.isIdle() && promptsWait(pi, ctx)
    ? "Prompts are waiting. Send or remove them before changing the context."
    : running;
}
// Whatever the client held belonged to the session before.
export function endHolds(pi: ExtensionAPI) {
  holds.delete(pi);
}
export function holdCommand(
  pi: ExtensionAPI,
  args: string,
  ctx: ExtensionContext,
) {
  const [, what, token] = /^(hold|release) ([\da-f-]{36})$/u.exec(args) ?? [];
  if (!token || !clientAttached(pi, ctx)) {
    return false;
  }
  const { open, ended } = holds.get(pi) ?? {
    open: new Set<string>(),
    ended: new Set<string>(),
  };
  holds.set(pi, { open, ended });
  if (what === "release") {
    open.delete(token);
    ended.add(token);
  } else if (!ended.has(token)) {
    // Pi can run two commands out of order as a run settles.
    open.add(token);
    publish(ctx.ui, { kind: "held", value: token });
  }
  return true;
}
