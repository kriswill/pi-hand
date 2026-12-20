import type { Client } from "./client.ts";
import type { Drafts } from "./drafts.ts";

// Recompute after every async picker step. A provider filter isn't a draft,
// and resume separately validates the editor and target after selection.
export function interruption(
  action: "reload" | "login" | "resume",
  {
    session,
    run,
    editor,
    checkpoint,
    dialog,
    menu,
  }: Pick<
    Client,
    "session" | "run" | "editor" | "checkpoint" | "dialog" | "menu"
  >,
  drafts: Pick<
    Drafts,
    "pending" | "hasRejected" | "pictures" | "paste" | "readingClipboard"
  >,
) {
  if (action === "reload" && editor.getText()) {
    return "clear draft";
  }
  if (drafts.hasRejected) {
    return "recover draft";
  }
  if (drafts.pictures.count) {
    return "detach images";
  }
  if (checkpoint?.active) {
    return "resolve checkpoint";
  }
  if (drafts.readingClipboard) {
    return "wait for clipboard";
  }
  if (drafts.paste.active) {
    return "finish paste";
  }
  if (dialog.active) {
    return "finish dialog";
  }
  if (session.shell.running) {
    return "wait for shell";
  }
  if (drafts.pending || run.busy) {
    return "wait for run";
  }
  if (!session.ready || session.closing) {
    return "wait for session";
  }
  if (action === "resume") {
    return;
  }
  return idleBlocker(action, session, run.queued, menu.active);
}
function idleBlocker(
  action: "reload" | "login",
  session: Client["session"],
  queued: number,
  active: boolean,
) {
  if (session.syncing || session.switching || session.syncFailed) {
    return "wait for sync";
  }
  if (queued) {
    return "wait for queue";
  }
  if (action === "reload" && active) {
    return "close menu";
  }
}
