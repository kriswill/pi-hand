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

const exactName =
  "Not queued. Ctrl+Q needs the exact name of a template or skill.";

// Enter would clear an unsupported name and report an error, so never suggest it.
// Arguments do not matter here: "/new now" still names a known command.
function unsupportedName({ config, menu }: Client, text: string) {
  const [name = ""] = text.trim().split(/\s/, 1);
  return (
    name.startsWith("/") &&
    resolveCommand(name, menu.items, !!config.devReload).kind === "error"
  );
}

function covered(client: Client, drafts: Drafts) {
  const { dialog, menu, ui, editor } = client;
  return (
    dialog.active ||
    (menu.active && !menu.suggesting && !menu.take) ||
    drafts.paste.active ||
    drafts.readingClipboard ||
    ui.hasOverlay() ||
    editor.isShowingAutocomplete()
  );
}

// Suggestions open while a slash name is typed. Queue only the exact name typed,
// never the highlighted one.
function suggestionHint({ menu }: Client, text: string) {
  if (!menu.suggesting) {
    return;
  }
  if (!menu.items.some(({ name }) => "/" + name === text)) {
    return exactName;
  }
  if (menu.selectedOther(text)) {
    return "Not queued. Another suggestion is selected. Tab uses it; Esc keeps your text.";
  }
  return;
}

// These checks run before touching the editor. A later refusal by the image
// check or the isolated guest's filter puts the text and pictures back but moves
// the cursor to the end. Alt+Enter keeps its existing route.
export function sendFollowUp(
  client: Client,
  drafts: Drafts,
  submit: (text: string, followUp: boolean) => void,
  data: string,
) {
  const { editor, run, session, chat } = client;
  if (isKeyRepeat(data) || !run.working || covered(client, drafts)) {
    return;
  }
  const text = editor.getExpandedText();
  if (!text.trim()) {
    return;
  }
  const hint = suggestionHint(client, text);
  if (hint) {
    chat.note(hint);
  } else if (!queueable(client, text)) {
    chat.note(
      unsupportedName(client, text)
        ? exactName
        : "Ctrl+Q queues prompts. Press Enter to run a command.",
    );
  } else if (!session.ready || drafts.pending || session.shell.running) {
    chat.note("Not queued yet. Press Ctrl+Q again when ready.");
  } else {
    editor.setText("");
    submit(text, true);
    if (editor.getText()) {
      drafts.held.returned();
    }
  }
}
