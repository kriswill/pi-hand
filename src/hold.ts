import type {
  ExtensionAPI,
  ExtensionContext,
  SessionStartEvent,
} from "@earendil-works/pi-coding-agent";
import { clientAttached, publish } from "./client-channel.ts";

// The standalone client can take waiting prompts out of Pi's queue, for the
// user to review. They still wait, but Pi no longer counts them. So the client
// takes a hold here first, and releases it when it has none left.
//
// A hold only ever adds to what Pi says. Releasing one needs its token, which
// only the client that took it knows, so nobody can lift a rule by typing.
type Holds = { readonly open: Set<string>; readonly ended: Set<string> };
const none = (): Holds => ({ open: new Set(), ended: new Set() });
const holds = new WeakMap<ExtensionAPI, Holds>();
// Instances that Pi is about to replace. They promise nothing any more.
const over = new WeakSet<ExtensionAPI>();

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
// A reload, or the same session opened again, makes a new instance that knows
// of no hold, while the client may still have prompts. So the old one says that
// it is over, and the new one starts with a hold of its own. The client takes
// that one over or releases it.
export function endHolds(pi: ExtensionAPI, ctx: ExtensionContext) {
  over.add(pi);
  if (clientAttached(pi, ctx)) {
    publish(ctx.ui, { kind: "held", value: "" });
  }
}
export function startHolds(
  pi: ExtensionAPI,
  ctx: ExtensionContext,
  reason: SessionStartEvent["reason"],
) {
  over.delete(pi);
  const fresh = none();
  holds.set(pi, fresh);
  // At a startup the client has nothing yet.
  if (reason !== "startup" && clientAttached(pi, ctx)) {
    const token = crypto.randomUUID();
    fresh.open.add(token);
    publish(ctx.ui, { kind: "held", value: `start ${token}` });
  }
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
  const { open, ended } = holds.get(pi) ?? none();
  holds.set(pi, { open, ended });
  if (what === "release") {
    open.delete(token);
    ended.add(token);
  } else if (!ended.has(token) && !over.has(pi)) {
    // Pi can run two commands out of order as a run settles.
    open.add(token);
    publish(ctx.ui, { kind: "held", value: token });
  }
  return true;
}
