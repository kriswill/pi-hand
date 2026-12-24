import { isKeyRepeat, matchesKey } from "@earendil-works/pi-tui";
import type { Client } from "./client.ts";
import { resolveCommand } from "./commands.ts";
import type { Drafts } from "./drafts.ts";
import type { FollowUpKey } from "./platform.ts";

export function isCtrlQ(data: string, key: FollowUpKey) {
  return key === "Ctrl+Q" && matchesKey(data, "ctrl+q");
}

// Only text the model reads later. Never run a local, shell or extension
// command from this key: "/quit" must stay a deliberate Enter.
function queueable(client: Client, text: string) {
  const action = resolveCommand(text.trim(), client.menu.items, true);
  return (
    action.kind === "text" ||
    (action.kind === "remote" && action.source !== "extension")
  );
}

function covered(client: Client, drafts: Drafts) {
  const { dialog, menu, ui, editor } = client;
  return (
    dialog.active ||
    menu.active ||
    drafts.paste.active ||
    drafts.readingClipboard ||
    ui.hasOverlay() ||
    editor.isShowingAutocomplete()
  );
}

// These checks run before touching the editor. A later refusal by the image
// check puts the text and pictures back but moves the cursor to the end. The
// isolated guest's command filter does not restore text. Alt+Enter keeps its
// existing route.
export function sendFollowUp(
  client: Client,
  drafts: Drafts,
  submit: (text: string, followUp: boolean) => void,
  data: string,
) {
  const { editor, run, session, chat } = client;
  if (isKeyRepeat(data) || !run.busy || covered(client, drafts)) {
    return;
  }
  const text = editor.getExpandedText();
  if (!text.trim()) {
    return;
  }
  if (!queueable(client, text)) {
    chat.note("Ctrl+Q queues prompts. Press Enter to run a command.");
  } else if (!session.ready || drafts.pending || session.shell.running) {
    chat.note("Not queued yet. Press Ctrl+Q again when ready.");
  } else {
    editor.setText("");
    submit(text, true);
  }
}
