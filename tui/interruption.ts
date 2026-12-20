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
  if (drafts.pending) {
    return "wait for run";
  }
  const reason = exclusive({ session, run });
  if (reason) {
    return reason;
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

// Session writes and replacement are exclusive. Read-only pickers may be
// cancelled; steering and follow-ups intentionally bypass this policy.
export function exclusive({ session, run }: Pick<Client, "session" | "run">) {
  if (session.shell.running) {
    return "wait for shell";
  }
  if (run.compacting) {
    return "wait for compaction";
  }
  if (session.setting) {
    return "wait for settings";
  }
  if (run.busy) {
    return "wait for run";
  }
  if (!session.ready || session.closing) {
    return "wait for session";
  }
}
