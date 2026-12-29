import type { Client } from "./client.ts";
import type { Drafts } from "./drafts.ts";
import type { WaitingQueue } from "./waiting.ts";

// What the waiting prompts may do now, checked again at every step.
export class QueueReady {
  constructor(
    private readonly client: Client,
    private readonly drafts: Drafts,
    private readonly owner: WaitingQueue,
    private readonly windows: boolean,
  ) {}
  // There is something for the stop key to stop.
  get working() {
    const { run, session } = this.client;
    return run.working || (this.windows && session.shell.running);
  }
  // They belong to the session on screen.
  get valid() {
    const { session } = this.client;
    return (
      this.owner.available &&
      session.state?.sessionId === this.owner.sessionId &&
      !session.switching &&
      !session.closing
    );
  }
  // Pi can take one.
  get reachable() {
    const { session } = this.client;
    return (
      this.valid &&
      session.ready &&
      !session.shell.running &&
      !this.drafts.pending
    );
  }
  // Input is open, apart from the moment that a prompt waits for its reply. A
  // busy session's history and an extension command can close it for a whole run.
  get open() {
    const { session } = this.client;
    return session.ready && !session.commandPending;
  }
  // The list, or the composer, may take the keyboard.
  get available() {
    const { editor, ui, menu, dialog } = this.client;
    return (
      this.reachable &&
      !dialog.active &&
      !menu.active &&
      editor.focused &&
      !ui.hasOverlay() &&
      !ui.hasActiveSelection() &&
      !editor.isShowingAutocomplete() &&
      !this.drafts.readingClipboard &&
      !this.drafts.paste.active
    );
  }
  // Whatever is in the composer stays there.
  get drafted() {
    const { text, pictures } = this.composer;
    return !!(text || pictures.length);
  }
  get composer() {
    const text = this.client.editor.getText();
    return { text, pictures: this.drafts.pictures.current };
  }
}
