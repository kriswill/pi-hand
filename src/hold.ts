import type {
  ExtensionAPI,
  ExtensionContext,
  SessionStartEvent,
} from "@earendil-works/pi-coding-agent";
import { clientAttached, publish, waitingTitle } from "./client-channel.ts";

// The standalone client can take waiting prompts out of Pi's queue, for the
// user to review. They still wait, but Pi no longer counts them. So one question
// stands open here: do any wait? The client answers when that changes. This is
// all that the extension knows of the queue, and it only refuses edits with it.
type Asked = { waiting: boolean; readonly end: AbortController };
const asked = new WeakMap<ExtensionAPI, Asked>();

// The one answer for every rule that depends on waiting prompts.
export function promptsWait(pi: ExtensionAPI, ctx: ExtensionContext) {
  return ctx.hasPendingMessages() || !!asked.get(pi)?.waiting;
}
// Prompts can also wait in an idle session, after a Stop. They were written for
// the context as it is, so changes to it wait until they are sent or removed.
export function whyBusy(
  pi: ExtensionAPI,
  ctx: ExtensionContext,
  running: string,
  waiting = "Prompts are waiting. Send or remove them before changing the context.",
) {
  return ctx.isIdle() && promptsWait(pi, ctx) ? waiting : running;
}
// An instance that replaces another assumes the worst until the client answers.
export function askWaiting(
  pi: ExtensionAPI,
  ctx: ExtensionContext,
  reason: SessionStartEvent["reason"],
) {
  if (clientAttached(pi, ctx)) {
    const own = {
      waiting: reason !== "startup",
      end: new AbortController(),
    };
    asked.set(pi, own);
    void ask(own, ctx.ui, ctx.sessionManager.getSessionId());
  }
}
// Each question also confirms the answer to the one before.
async function ask(
  own: Asked,
  ui: Pick<ExtensionContext["ui"], "input">,
  session: string,
  noted = "new",
): Promise<void> {
  const answer = await ui.input(
    waitingTitle,
    `${waitingTitle} ${noted} ${session}`,
    { signal: own.end.signal },
  );
  // None once the question has ended. And another client may cancel what it
  // does not know, so do not ask it again.
  if (answer === "waiting" || answer === "clear") {
    own.waiting = answer === "waiting";
    void ask(own, ui, session, answer);
  }
}
// Pi drops the question without a word, so tell the client.
export function endWaiting(pi: ExtensionAPI, ctx: ExtensionContext) {
  asked.get(pi)?.end.abort();
  if (clientAttached(pi, ctx)) {
    publish(ctx.ui, { kind: "over", value: "1" });
  }
}
// Pi announces every prompt it took from its queue before it builds a request,
// and takes no more until that turn ends. Tell the client when that is done.
export function announceTurns(pi: ExtensionAPI) {
  pi.on("context_with_system", (_event, ctx) => {
    if (clientAttached(pi, ctx)) {
      publish(ctx.ui, { kind: "announced", value: "1" });
    }
  });
}
