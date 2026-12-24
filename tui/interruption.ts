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
  }: Pick<Client, "session" | "run" | "editor" | "dialog" | "menu"> & {
    checkpoint?: { active: boolean };
  },
  drafts: Pick<
    Drafts,
    "pending" | "hasRejected" | "pictures" | "paste" | "readingClipboard"
  > & { hasParked?: boolean },
) {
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
  const reason = replacementBlocker(session, run);
  if (reason) {
    return reason;
  }
  if (action === "resume") {
    return;
  }
  return idleBlocker(
    action,
    session,
    run.queued,
    menu.active,
    editor.getText(),
    drafts.hasParked,
  );
}
function idleBlocker(
  action: "reload" | "login",
  session: Client["session"],
  queued: number,
  active: boolean,
  text: string,
  parked?: boolean,
) {
  if (parked) {
    return "recover parked work";
  }
  if (action === "reload" && text) {
    return "clear draft";
  }
  if (session.syncing || session.switching || session.syncFailed) {
    return "wait for sync";
  }
  if (queued) {
    return "wait for queue";
  }
  if (action === "reload" && active) {
    return "close menu";
  }
  return undefined;
}

function replacementBlocker(session: Client["session"], run: Client["run"]) {
  return session.queue?.pending
    ? "resolve queued here first"
    : exclusive({ session, run });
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
  return undefined;
}
